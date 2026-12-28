use crate::clipboard_file::{decoded_name, fits_the_attachment_limit, safe_file_name};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::ipc::{InvokeBody, Request};

const NAME_HEADER: &str = "x-file-name";
const ACTION_HEADER: &str = "x-open-action";
const OPEN_FAILED: &str = "failed";
const REFUSED: &str = "refused";
const KEPT_FOR: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Action {
    Open,
    Reveal,
}

#[tauri::command]
pub async fn attachment_open(app: tauri::AppHandle, request: Request<'_>) -> Result<(), String> {
    use tauri::Manager;

    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(OPEN_FAILED.to_string());
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
    };
    let name = header(NAME_HEADER)
        .and_then(decoded_name)
        .map(|name| safe_file_name(&name))
        .ok_or_else(|| OPEN_FAILED.to_string())?;
    let action = header(ACTION_HEADER)
        .and_then(action_of)
        .ok_or_else(|| OPEN_FAILED.to_string())?;
    if runs_code(&name) {
        return Err(REFUSED.to_string());
    }
    if !fits_the_attachment_limit(bytes.len()) {
        return Err(OPEN_FAILED.to_string());
    }
    let folder = app
        .path()
        .app_cache_dir()
        .map_err(|_| OPEN_FAILED.to_string())?
        .join("opened");
    let path = stage(&folder, &name, bytes).map_err(|_| OPEN_FAILED.to_string())?;
    sweep(&folder, &path, KEPT_FOR);
    let handed = match action {
        Action::Open => tauri_plugin_opener::open_path(&path, None::<&str>),
        Action::Reveal => tauri_plugin_opener::reveal_item_in_dir(&path),
    };
    handed.map_err(|_| OPEN_FAILED.to_string())
}

fn action_of(header: &str) -> Option<Action> {
    match header {
        "open" => Some(Action::Open),
        "reveal" => Some(Action::Reveal),
        _ => None,
    }
}

fn runs_code(name: &str) -> bool {
    const RUNS: &[&str] = &[
        "app",
        "command",
        "tool",
        "terminal",
        "pkg",
        "mpkg",
        "dmg",
        "scpt",
        "scptd",
        "applescript",
        "workflow",
        "action",
        "prefpane",
        "kext",
        "fileloc",
        "inetloc",
        "webloc",
        "shortcut",
        "osax",
        "plugin",
        "sh",
        "bash",
        "zsh",
        "csh",
        "ksh",
        "fish",
        "py",
        "pyw",
        "pyc",
        "pl",
        "rb",
        "php",
        "jar",
        "js",
        "mjs",
        "jse",
        "vbs",
        "vbe",
        "wsf",
        "wsh",
        "ps1",
        "psm1",
        "exe",
        "com",
        "bat",
        "cmd",
        "msi",
        "msp",
        "scr",
        "pif",
        "lnk",
        "url",
        "reg",
        "hta",
        "cpl",
        "inf",
        "dll",
        "appx",
        "msix",
        "desktop",
        "appimage",
        "run",
        "deb",
        "rpm",
        "so",
    ];
    let lower = name.to_lowercase();
    let trimmed = lower.trim_end_matches(['.', ' ']);
    match trimmed.rsplit_once('.') {
        Some((_, extension)) => RUNS.contains(&extension),
        None => false,
    }
}

fn stage(folder: &Path, name: &str, bytes: &[u8]) -> io::Result<PathBuf> {
    if fs::symlink_metadata(folder).is_ok_and(|found| !found.is_dir()) {
        fs::remove_file(folder)?;
    }
    private_folder(folder, true)?;
    let own = folder.join(fresh_name());
    private_folder(&own, false)?;
    let path = own.join(name);
    if path.parent() != Some(own.as_path()) {
        let _ = fs::remove_dir_all(&own);
        return Err(io::Error::other("the name is not one file name"));
    }
    match write_new(&path, bytes) {
        Ok(()) => Ok(path),
        Err(error) => {
            let _ = fs::remove_dir_all(&own);
            Err(error)
        }
    }
}

#[cfg(unix)]
fn private_folder(folder: &Path, recursive: bool) -> io::Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    fs::DirBuilder::new()
        .recursive(recursive)
        .mode(0o700)
        .create(folder)
}

#[cfg(not(unix))]
fn private_folder(folder: &Path, recursive: bool) -> io::Result<()> {
    fs::DirBuilder::new().recursive(recursive).create(folder)
}

fn write_new(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o644);
    }
    let mut file = options.open(path)?;
    #[cfg(target_os = "macos")]
    crate::clipboard_file::macos::quarantine(&file)?;
    file.write_all(bytes)?;
    file.sync_all()
}

fn sweep(folder: &Path, kept_path: &Path, kept: Duration) {
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let path = entry.path();
        if kept_path.parent() == Some(path.as_path()) {
            continue;
        }
        let old = entry
            .metadata()
            .and_then(|found| found.modified())
            .ok()
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age >= kept);
        if !old {
            continue;
        }
        let is_folder = entry.file_type().is_ok_and(|kind| kind.is_dir());
        let _ = if is_folder {
            fs::remove_dir_all(&path)
        } else {
            fs::remove_file(&path)
        };
    }
}

fn fresh_name() -> String {
    static OPENS: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_nanos());
    format!("{nanos:x}-{:x}", OPENS.fetch_add(1, Ordering::Relaxed))
}

#[cfg(test)]
mod tests {
    use super::{action_of, runs_code, stage, sweep, Action};
    use crate::clipboard_file::safe_file_name;
    use std::fs;
    use std::path::PathBuf;
    use std::time::Duration;

    struct Scratch(PathBuf);

    impl Scratch {
        fn new(test: &str) -> Self {
            let folder =
                std::env::temp_dir().join(format!("fauve-open-{}-{test}", std::process::id()));
            let _ = fs::remove_dir_all(&folder);
            Self(folder)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn reads_only_the_two_actions() {
        assert_eq!(action_of("open"), Some(Action::Open));
        assert_eq!(action_of("reveal"), Some(Action::Reveal));
        assert_eq!(action_of("run"), None);
        assert_eq!(action_of(""), None);
    }

    #[test]
    fn refuses_a_file_the_system_would_run() {
        for name in [
            "setup.exe",
            "Run Me.COMMAND",
            "install.pkg",
            "tool.sh",
            "x.exe.",
            "x.exe . ",
            "evil.pdf.app",
            "link.webloc",
            "script.js",
        ] {
            assert!(runs_code(name), "{name} should be refused");
        }
        for name in [
            "report.pdf",
            "page.html",
            "chart.png",
            "notes.md",
            "deck.pptx",
            "README",
            "app.pdf",
        ] {
            assert!(!runs_code(name), "{name} should open");
        }
    }

    #[test]
    fn stages_each_copy_in_its_own_folder_under_its_name() {
        let scratch = Scratch::new("stage");
        let first = stage(&scratch.0, "report.pdf", b"%PDF-1").expect("first copy");
        let second = stage(&scratch.0, "report.pdf", b"%PDF-2").expect("second copy");
        assert_ne!(first, second);
        assert_eq!(first.file_name().unwrap(), "report.pdf");
        assert_eq!(fs::read(&first).unwrap(), b"%PDF-1");
        assert_eq!(fs::read(&second).unwrap(), b"%PDF-2");
        assert_eq!(first.parent().unwrap().parent().unwrap(), scratch.0);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&first).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o644, "never executable");
            let folder = fs::metadata(first.parent().unwrap()).unwrap().permissions();
            assert_eq!(folder.mode() & 0o777, 0o700);
        }
    }

    #[test]
    fn keeps_a_traversing_name_inside_its_folder() {
        let scratch = Scratch::new("traversal");
        for given in [
            "../../etc/passwd",
            "..",
            "/tmp/x.html",
            "..\\..\\x.pdf",
            ".hidden",
        ] {
            let name = safe_file_name(given);
            let path = stage(&scratch.0, &name, b"x").expect("staged");
            assert!(
                path.starts_with(&scratch.0),
                "{given} left the folder: {path:?}"
            );
            assert_eq!(path.parent().unwrap().parent().unwrap(), scratch.0);
        }
    }

    #[cfg(unix)]
    #[test]
    fn replaces_a_link_planted_in_the_folder_s_place() {
        let scratch = Scratch::new("link");
        let elsewhere = Scratch::new("link-target");
        fs::create_dir_all(&elsewhere.0).unwrap();
        fs::create_dir_all(&scratch.0).unwrap();
        let folder = scratch.0.join("opened");
        std::os::unix::fs::symlink(&elsewhere.0, &folder).unwrap();
        let path = stage(&folder, "a.txt", b"x").expect("staged");
        assert!(!fs::symlink_metadata(&folder)
            .unwrap()
            .file_type()
            .is_symlink());
        assert!(path.starts_with(&folder));
        assert_eq!(fs::read_dir(&elsewhere.0).unwrap().count(), 0);
    }

    #[test]
    fn sweeps_old_copies_but_never_the_new_one() {
        let scratch = Scratch::new("sweep");
        let old = stage(&scratch.0, "old.pdf", b"1").unwrap();
        let new = stage(&scratch.0, "new.pdf", b"2").unwrap();
        sweep(&scratch.0, &new, Duration::ZERO);
        assert!(!old.exists());
        assert!(new.exists());
        let other = stage(&scratch.0, "other.pdf", b"3").unwrap();
        sweep(&scratch.0, &new, Duration::from_secs(24 * 60 * 60));
        assert!(other.exists());
    }
}
