use serde::Serialize;
use serde_json::Value;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

pub const NOTCH_LABEL: &str = "notch";
const MAIN_LABEL: &str = "main";
const NOTICE_MAX_BYTES: usize = 8192;
const REPLY_MAX_CHARS: usize = 8000;
const WIDTH: f64 = 420.0;
const MIN_BODY: f64 = 64.0;
const MAX_BODY: f64 = 480.0;

#[derive(Default)]
pub struct NotchSlot(Mutex<Shown>);

#[derive(Default, Clone)]
struct Shown {
    notice: Option<Value>,
    top_inset: f64,
    body: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotchCurrent {
    notice: Option<Value>,
    top_inset: f64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ReplyEvent {
    bot_id: String,
    text: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct OpenEvent {
    bot_id: String,
}

#[tauri::command]
pub fn notch_show<R: Runtime>(app: AppHandle<R>, notice: Value) -> Result<bool, String> {
    if let Some(reason) = notice_rejection(&notice) {
        return Err(reason.to_string());
    }
    present(app, notice)
}

#[tauri::command]
pub fn notch_current(slot: State<'_, NotchSlot>) -> NotchCurrent {
    let shown = slot.0.lock().map(|shown| shown.clone()).unwrap_or_default();
    NotchCurrent {
        notice: shown.notice,
        top_inset: shown.top_inset,
    }
}

#[tauri::command]
pub fn notch_hide<R: Runtime>(app: AppHandle<R>, slot: State<'_, NotchSlot>) {
    hide(&app, &slot, Focus::GiveBack);
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Focus {
    GiveBack,
    Keep,
}

fn hide<R: Runtime>(app: &AppHandle<R>, slot: &State<'_, NotchSlot>, focus: Focus) {
    if let Ok(mut shown) = slot.0.lock() {
        shown.notice = None;
        shown.body = MIN_BODY;
    }
    let Some(window) = app.get_webview_window(NOTCH_LABEL) else {
        return;
    };
    let pill_focused = window.is_focused().unwrap_or(false);
    let _ = window.hide();
    if focus == Focus::GiveBack && pill_focused {
        give_focus_back(app);
    }
}

#[cfg(target_os = "macos")]
fn give_focus_back<R: Runtime>(app: &AppHandle<R>) {
    let main_visible = app
        .get_webview_window(MAIN_LABEL)
        .and_then(|window| window.is_visible().ok())
        .unwrap_or(false);
    if !main_visible {
        let _ = app.hide();
    }
}

#[cfg(not(target_os = "macos"))]
fn give_focus_back<R: Runtime>(_app: &AppHandle<R>) {}

#[tauri::command]
pub fn notch_reply<R: Runtime>(
    app: AppHandle<R>,
    slot: State<'_, NotchSlot>,
    bot_id: String,
    text: String,
) -> Result<(), String> {
    if let Some(reason) = reply_rejection(&bot_id, &text) {
        return Err(reason.to_string());
    }
    app.emit_to(MAIN_LABEL, "notch://reply", ReplyEvent { bot_id, text })
        .map_err(|error| error.to_string())?;
    hide(&app, &slot, Focus::GiveBack);
    Ok(())
}

#[tauri::command]
pub fn notch_open<R: Runtime>(
    app: AppHandle<R>,
    slot: State<'_, NotchSlot>,
    bot_id: String,
) -> Result<(), String> {
    if !bot_id_ok(&bot_id) {
        return Err("The agent id is invalid".to_string());
    }
    if let Some(main) = app.get_webview_window(MAIN_LABEL) {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
    app.emit_to(MAIN_LABEL, "notch://open", OpenEvent { bot_id })
        .map_err(|error| error.to_string())?;
    hide(&app, &slot, Focus::Keep);
    Ok(())
}

#[tauri::command]
pub fn notch_layout<R: Runtime>(app: AppHandle<R>, slot: State<'_, NotchSlot>, body: f64) {
    let body = body_height(body);
    if let Ok(mut shown) = slot.0.lock() {
        shown.body = body;
    }
    #[cfg(target_os = "macos")]
    macos::relayout(app, body);
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

#[cfg(target_os = "macos")]
fn present<R: Runtime>(app: AppHandle<R>, notice: Value) -> Result<bool, String> {
    macos::present(app, notice)?;
    Ok(true)
}

#[cfg(not(target_os = "macos"))]
fn present<R: Runtime>(_app: AppHandle<R>, _notice: Value) -> Result<bool, String> {
    Ok(false)
}

fn notice_rejection(notice: &Value) -> Option<&'static str> {
    if !notice.is_object() {
        return Some("The notice is invalid");
    }
    match serde_json::to_vec(notice) {
        Ok(bytes) if bytes.len() <= NOTICE_MAX_BYTES => None,
        _ => Some("The notice is too long"),
    }
}

fn bot_id_ok(bot_id: &str) -> bool {
    bot_id.len() == 36
        && bot_id
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
}

fn reply_rejection(bot_id: &str, text: &str) -> Option<&'static str> {
    if !bot_id_ok(bot_id) {
        return Some("The agent id is invalid");
    }
    if text.trim().is_empty() {
        return Some("The reply is empty");
    }
    if text.chars().count() > REPLY_MAX_CHARS {
        return Some("The reply is too long");
    }
    None
}

fn body_height(body: f64) -> f64 {
    if body.is_finite() {
        body.clamp(MIN_BODY, MAX_BODY)
    } else {
        MIN_BODY
    }
}

fn window_height(top_inset: f64, body: f64) -> f64 {
    let inset = if top_inset.is_finite() && top_inset > 0.0 {
        top_inset
    } else {
        0.0
    };
    inset + body_height(body)
}

fn window_origin(screen: (f64, f64, f64, f64), height: f64) -> (f64, f64) {
    let (x, y, width, screen_height) = screen;
    (x + (width - WIDTH) / 2.0, y + screen_height - height)
}

#[cfg(target_os = "macos")]
mod macos {
    use super::{window_height, window_origin, NotchSlot, MIN_BODY, NOTCH_LABEL, WIDTH};
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSScreen, NSStatusWindowLevel, NSWindow, NSWindowCollectionBehavior};
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    use serde_json::Value;
    use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindow};

    pub fn present<R: Runtime>(app: AppHandle<R>, notice: Value) -> Result<(), String> {
        let window = match app.get_webview_window(NOTCH_LABEL) {
            Some(window) => window,
            None => {
                tauri::WebviewWindowBuilder::new(&app, NOTCH_LABEL, WebviewUrl::App("notch".into()))
                    .title("Fauve")
                    .decorations(false)
                    .transparent(true)
                    .shadow(false)
                    .resizable(false)
                    .skip_taskbar(true)
                    .always_on_top(true)
                    .visible_on_all_workspaces(true)
                    .accept_first_mouse(true)
                    .focused(false)
                    .visible(false)
                    .inner_size(WIDTH, window_height(0.0, MIN_BODY))
                    .build()
                    .map_err(|error| error.to_string())?
            }
        };
        on_main(&app, move |app, mtm| {
            let top_inset = notch_screen(mtm).map_or(0.0, |screen| screen_inset(&screen));
            let mut body = MIN_BODY;
            if let Ok(mut shown) = app.state::<NotchSlot>().0.lock() {
                shown.notice = Some(notice.clone());
                shown.top_inset = top_inset;
                if window.is_visible().unwrap_or(false) && shown.body > 0.0 {
                    body = shown.body;
                } else {
                    shown.body = body;
                }
            }
            place(&window, mtm, body, true);
            let _ = app.emit_to(NOTCH_LABEL, "notch://notice", notice);
        });
        Ok(())
    }

    pub fn relayout<R: Runtime>(app: AppHandle<R>, body: f64) {
        let Some(window) = app.get_webview_window(NOTCH_LABEL) else {
            return;
        };
        on_main(&app, move |_, mtm| place(&window, mtm, body, false));
    }

    fn on_main<R: Runtime>(
        app: &AppHandle<R>,
        work: impl FnOnce(&AppHandle<R>, MainThreadMarker) + Send + 'static,
    ) {
        if let Some(mtm) = MainThreadMarker::new() {
            work(app, mtm);
            return;
        }
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(mtm) = MainThreadMarker::new() {
                work(&handle, mtm);
            }
        });
    }

    fn notch_screen(mtm: MainThreadMarker) -> Option<objc2::rc::Retained<NSScreen>> {
        NSScreen::screens(mtm)
            .iter()
            .find(|screen| screen_inset(screen) > 0.0)
            .or_else(|| NSScreen::mainScreen(mtm))
    }

    fn screen_inset(screen: &NSScreen) -> f64 {
        screen.safeAreaInsets().top
    }

    fn place<R: Runtime>(window: &WebviewWindow<R>, mtm: MainThreadMarker, body: f64, show: bool) {
        let Some(screen) = notch_screen(mtm) else {
            return;
        };
        let Ok(pointer) = window.ns_window() else {
            return;
        };
        let ns_window: &NSWindow = unsafe { &*pointer.cast::<NSWindow>() };
        let frame = screen.frame();
        let height = window_height(screen_inset(&screen), body);
        let (x, y) = window_origin(
            (
                frame.origin.x,
                frame.origin.y,
                frame.size.width,
                frame.size.height,
            ),
            height,
        );
        ns_window.setLevel(NSStatusWindowLevel);
        ns_window.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::Stationary
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::IgnoresCycle,
        );
        ns_window.setFrame_display(
            NSRect::new(NSPoint::new(x, y), NSSize::new(WIDTH, height)),
            true,
        );
        if show {
            ns_window.orderFrontRegardless();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        body_height, bot_id_ok, notice_rejection, reply_rejection, window_height, window_origin,
    };
    use serde_json::json;

    const BOT: &str = "6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6";

    #[test]
    fn accepts_only_uuid_shaped_golem_ids() {
        assert!(bot_id_ok(BOT));
        assert!(!bot_id_ok(""));
        assert!(!bot_id_ok("../../etc/passwd-xxxxxxxxxxxxxxxxxxxx"));
        assert!(!bot_id_ok(&format!("{BOT}0")));
    }

    #[test]
    fn refuses_a_blank_or_oversized_reply() {
        assert_eq!(reply_rejection(BOT, "ship it"), None);
        assert_eq!(reply_rejection(BOT, "  \n"), Some("The reply is empty"));
        assert_eq!(
            reply_rejection(BOT, &"é".repeat(8001)),
            Some("The reply is too long")
        );
        assert_eq!(reply_rejection(BOT, &"é".repeat(8000)), None);
        assert_eq!(
            reply_rejection("nope", "hi"),
            Some("The agent id is invalid")
        );
    }

    #[test]
    fn refuses_a_notice_that_is_not_an_object_or_too_big() {
        assert_eq!(
            notice_rejection(&json!({ "botId": BOT, "name": "Bug Fixer" })),
            None
        );
        assert_eq!(
            notice_rejection(&json!("hi")),
            Some("The notice is invalid")
        );
        assert_eq!(
            notice_rejection(&json!({ "text": "x".repeat(9000) })),
            Some("The notice is too long")
        );
    }

    #[test]
    fn grows_the_window_by_the_notch_and_the_pill() {
        assert_eq!(window_height(32.0, 64.0), 96.0);
        assert_eq!(window_height(32.0, 210.0), 242.0);
        assert_eq!(window_height(0.0, 64.0), 64.0);
        assert_eq!(window_height(f64::NAN, 64.0), 64.0);
    }

    #[test]
    fn keeps_the_pill_between_one_line_and_a_cap() {
        assert_eq!(body_height(10.0), 64.0);
        assert_eq!(body_height(5000.0), 480.0);
        assert_eq!(body_height(f64::NAN), 64.0);
        assert_eq!(body_height(f64::INFINITY), 64.0);
        assert_eq!(body_height(200.0), 200.0);
    }

    #[test]
    fn centres_the_window_against_the_top_of_its_screen() {
        assert_eq!(
            window_origin((0.0, 0.0, 1512.0, 982.0), 96.0),
            (546.0, 886.0)
        );
        assert_eq!(
            window_origin((-1920.0, 200.0, 1920.0, 1080.0), 64.0),
            (-1170.0, 1216.0)
        );
    }
}
