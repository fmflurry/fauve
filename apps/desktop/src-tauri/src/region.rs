use tauri::AppHandle;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows::select_region;

#[cfg(any(target_os = "macos", target_os = "windows"))]
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

#[cfg(any(target_os = "macos", target_os = "windows"))]
#[derive(Default)]
pub struct Binding(std::sync::Mutex<Option<Shortcut>>);

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn parse_shortcut(text: &str) -> Result<Shortcut, String> {
    let invalid = || "Unsupported shortcut".to_owned();
    let mut parts = text.split('+');
    let key = parts.next_back().ok_or_else(invalid)?;
    if !(matches!(key, "Space" | "Comma" | "Semicolon")
        || (key.len() == 1 && key.as_bytes()[0].is_ascii_alphanumeric()))
    {
        return Err(invalid());
    }
    let mut seen = 0;
    for part in parts {
        let bit = match part {
            "Ctrl" => 1,
            "Alt" => 2,
            "Shift" => 4,
            "Super" => 8,
            _ => return Err(invalid()),
        };
        if seen & bit != 0 {
            return Err(invalid());
        }
        seen |= bit;
    }
    if seen & 11 == 0 {
        return Err(invalid());
    }
    text.parse().map_err(|_| invalid())
}

#[tauri::command]
pub fn region_shortcut(
    app: AppHandle,
    enabled: bool,
    accelerator: String,
    probe: bool,
) -> Result<(), String> {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        use tauri::{Emitter, Manager};
        let binding = app.state::<Binding>();
        let mut current = binding.0.lock().map_err(|_| "Shortcut unavailable")?;
        let keys = app.global_shortcut();
        let key = parse_shortcut(&accelerator)?;
        if probe {
            if *current == Some(key) {
                return Ok(());
            }
            keys.register(key).map_err(|e| e.to_string())?;
            return keys.unregister(key).map_err(|e| e.to_string());
        }
        let next = enabled.then_some(key);
        if *current == next {
            return Ok(());
        }
        // Acquire the replacement first. An OS conflict must leave the working key intact.
        if let Some(new) = next {
            keys.on_shortcut(new, |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    let _ = app.emit_to("main", "mascot://select", ());
                }
            })
            .map_err(|e| e.to_string())?;
        }
        if let Some(old) = *current {
            if let Err(error) = keys.unregister(old) {
                if let Some(new) = next {
                    let _ = keys.unregister(new);
                }
                return Err(error.to_string());
            }
        }
        *current = next;
        Ok(())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (app, enabled, accelerator, probe);
        Err("Only available on macOS and Windows".into())
    }
}

#[cfg(any(target_os = "windows", test))]
fn selection(
    a: (i32, i32),
    b: (i32, i32),
    bounds: (i32, i32, i32, i32),
) -> Option<(i32, i32, i32, i32)> {
    let (left, top, right, bottom) = bounds;
    let x = a.0.min(b.0).max(left);
    let y = a.1.min(b.1).max(top);
    let w = a.0.max(b.0).min(right) - x;
    let h = a.1.max(b.1).min(bottom) - y;
    (w > 0 && h > 0).then_some((x, y, w, h))
}

#[cfg(target_os = "macos")]
fn select_region() -> Result<Vec<u8>, String> {
    use std::process::Command;
    let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
    let image = dir.path().join("region.png");
    let status = Command::new("/usr/sbin/screencapture")
        .args(["-i", "-s", "-x", "-t", "png"])
        .arg(&image)
        .status()
        .map_err(|e| e.to_string())?;
    if !status.success() || !image.exists() {
        return Ok(vec![]);
    }
    let ok = Command::new("/usr/bin/sips")
        .args(["-Z", "2048"])
        .arg(&image)
        .output()
        .map_err(|e| e.to_string())?;
    if !ok.status.success() {
        return Err("Could not prepare this selection".into());
    }
    std::fs::read(image).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn region_select(app: AppHandle) -> Result<tauri::ipc::Response, String> {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        use tauri::Manager;
        let active = *app
            .state::<Binding>()
            .0
            .lock()
            .map_err(|_| "Shortcut unavailable")?;
        if !active.is_some_and(|k| app.global_shortcut().is_registered(k)) {
            return Err("Shortcut is off".into());
        }
        let bytes = tauri::async_runtime::spawn_blocking(select_region)
            .await
            .map_err(|e| e.to_string())??;
        if !bytes.is_empty() {
            crate::tray::show_main(&app);
        }
        Ok(tauri::ipc::Response::new(bytes))
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = app;
        Err("Only available on macOS and Windows".into())
    }
}

#[cfg(all(test, any(target_os = "macos", target_os = "windows")))]
mod tests {
    use super::*;
    #[test]
    fn only_supported_modified_keys_can_be_registered() {
        for chord in [
            "Ctrl+Shift+Space",
            "Alt+Space",
            "Ctrl+Shift+J",
            "Super+Shift+K",
            "Ctrl+Shift+Semicolon",
        ] {
            assert!(parse_shortcut(chord).is_ok(), "{chord}");
        }
        for chord in [
            "",
            "Space",
            "X",
            "Shift+B",
            "Ctrl+Delete",
            "Alt+Tab",
            "Ctrl+Ctrl+X",
            "Ctrl+Alt+V+Space",
        ] {
            assert!(parse_shortcut(chord).is_err(), "{chord}");
        }
    }
    #[test]
    fn drag_across_a_negative_origin_is_clamped_and_cancellable() {
        assert_eq!(
            selection((40, 90), (-130, -100), (-100, -60, 120, 100)),
            Some((-100, -60, 140, 150))
        );
        assert_eq!(selection((10, 10), (10, 60), (0, 0, 120, 100)), None);
    }
}
