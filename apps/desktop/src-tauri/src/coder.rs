use crate::host::HostSetup;
use serde::Deserialize;
use serde_json::json;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::{Arc, Mutex};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

struct Client {
    child: Child,
    _worker: Option<tempfile::TempPath>,
    input: Arc<Mutex<ChildStdin>>,
    url: String,
    token: String,
}

#[derive(Default)]
pub struct CoderSlot(Mutex<Option<Client>>);

#[derive(Deserialize)]
struct Request {
    id: String,
    project: String,
    agent: String,
    model: Option<String>,
    effort: Option<String>,
    directory: String,
}

#[tauri::command]
pub async fn coder_connect(
    url: String,
    token: String,
    app: tauri::AppHandle,
    host: tauri::State<'_, Arc<HostSetup>>,
    slot: tauri::State<'_, CoderSlot>,
) -> Result<(), String> {
    let mut slot = slot.0.lock().map_err(|_| "Coder is busy")?;
    if let Some(client) = slot.as_mut() {
        if client.url == url && client.token == token && matches!(client.child.try_wait(), Ok(None))
        {
            return Ok(());
        }
    }
    if let Some(mut client) = slot.take() {
        if let Ok(mut input) = client.input.lock() {
            let _ = writeln!(input, "stop");
        }
        std::thread::spawn(move || {
            for _ in 0..30 {
                if matches!(client.child.try_wait(), Ok(Some(_))) {
                    return;
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            let _ = client.child.kill();
            let _ = client.child.wait();
        });
    }
    if token.is_empty() || url.is_empty() {
        return Ok(());
    }
    let (mut command, worker) = host
        .coder_command()
        .ok_or("Update the desktop app to use Coder discovery.")?;
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Coder discovery could not start")?;
    let output = child.stdout.take().ok_or("Missing Coder output")?;
    let mut pipe = child.stdin.take().ok_or("Missing Coder input")?;
    writeln!(pipe, "{}", json!({"url":url,"token":token}))
        .map_err(|_| "Could not connect Coder")?;
    let input = Arc::new(Mutex::new(pipe));
    *slot = Some(Client {
        child,
        _worker: worker,
        input: input.clone(),
        url: url.clone(),
        token,
    });
    std::thread::spawn(move || {
        for line in BufReader::new(output).lines().map_while(Result::ok) {
            let Ok(job) = serde_json::from_str::<Request>(&line) else {
                continue;
            };
            let message=format!("Allow one coding session on this Mac?\n\nGateway  {}\nProject  {}\nAgent  {} · {}\nReasoning effort  {}\nFolder  {}\n\nThis agent runs with your local account. Only continue if you requested this task.",url,job.project,job.agent,job.model.as_deref().unwrap_or("default"),job.effort.as_deref().unwrap_or("default"),job.directory);
            let accepted = app
                .dialog()
                .message(message)
                .title("Fauve · Coder")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    "Run once".into(),
                    "Cancel".into(),
                ))
                .blocking_show();
            if let Ok(mut pipe) = input.lock() {
                let _ = writeln!(pipe, "{}", json!({"id":job.id,"accepted":accepted}));
            }
        }
    });
    Ok(())
}

fn profile_key(id: &str) -> bool {
    let name = id
        .strip_prefix("local-")
        .or_else(|| id.strip_prefix("cloud-"));
    name.is_some_and(|s| {
        !s.is_empty()
            && s.len() <= 26
            && s.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    })
}

#[tauri::command]
pub async fn coder_profile(
    app: tauri::AppHandle,
    id: String,
    args: Vec<String>,
    remove: bool,
) -> Result<bool, String> {
    use tauri::Manager;
    if !profile_key(&id)
        || args.len() > 32
        || args
            .iter()
            .any(|a| a.len() > 256 || a.chars().any(char::is_control))
    {
        return Err("Use a short name with lowercase letters, digits and hyphens.".into());
    }
    let dir = app
        .path()
        .home_dir()
        .map_err(|_| "Home folder unavailable")?
        .join(".fauve/coder-agents");
    let file = dir.join(format!("{id}.json"));
    tauri::async_runtime::spawn_blocking(move || {
        if remove {
            if !app.dialog().message(format!("Remove {id} from this computer? Its executable and project files will stay in place.")).buttons(MessageDialogButtons::OkCancel).blocking_show(){return Ok(false);}
            std::fs::remove_file(file).map_err(|_| "Could not remove this profile.")?;
            return Ok(true);
        }
        let Some(picked) = app.dialog().file().set_title("Choose a trusted ACP executable").blocking_pick_file() else { return Ok(false); };
        let path = picked.into_path().map_err(|_| "Choose a local file.")?;
        if !path.is_absolute() || !path.is_file() { return Err("Choose an executable file."); }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if path.metadata().map_err(|_| "Cannot read this file.")?.permissions().mode() & 0o111 == 0 {return Err("The file is not executable.");}
        }
        let prompt=format!("Trust {id} on this computer?\n\n{}\nArguments  {:?}\n\nFauve will start this executable automatically to discover models. Only choose a trusted ACP server.",path.display(),args);
        if !app.dialog().message(prompt).kind(MessageDialogKind::Warning).buttons(MessageDialogButtons::OkCancelCustom("Trust agent".into(),"Cancel".into())).blocking_show(){return Ok(false);}
        std::fs::create_dir_all(dir).map_err(|_| "Cannot create the profiles folder.")?;
        let mut options=std::fs::OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        {use std::os::unix::fs::OpenOptionsExt; options.mode(0o600);}
        let mut output=options.open(file).map_err(|_| "Choose a different name or remove the existing agent first.")?;
        writeln!(output,"{}",json!({"command":path,"args":args})).map_err(|_|"Could not save this agent.")?;
        Ok(true)
    }).await.map_err(|_|"Could not open the native picker.".to_string())?.map_err(String::from)
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_profile_names_can_address_local_registrations() {
        for name in ["local-review", "cloud-acp-1"] {
            assert!(super::profile_key(name));
        }
        for name in [
            "codex",
            "local-",
            "local-../agent",
            "cloud-abc.json",
            "local-/tmp/test",
        ] {
            assert!(!super::profile_key(name));
        }
    }
}
