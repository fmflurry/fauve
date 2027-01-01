use serde::{Deserialize, Serialize};

pub const SCREENSHOT_MAX_WIDTH: f64 = 1280.0;
const TYPE_MAX_CHARS: usize = 500;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerStatus {
    supported: bool,
    platform: &'static str,
    name: String,
    screen_recording: bool,
    accessibility: bool,
    screen: Option<Size>,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Size {
    width: u32,
    height: u32,
}

#[derive(Deserialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Button {
    Left,
    Right,
}

#[derive(Deserialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Modifier {
    Cmd,
    Shift,
    Alt,
    Ctrl,
}

#[derive(Deserialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum Action {
    Screenshot,
    Click {
        x: u32,
        y: u32,
        button: Button,
        double: bool,
    },
    Move {
        x: u32,
        y: u32,
    },
    Type {
        text: String,
    },
    Key {
        key: String,
        modifiers: Vec<Modifier>,
    },
    Scroll {
        x: u32,
        y: u32,
        dx: i32,
        dy: i32,
    },
    Release {},
}

impl Action {
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    fn needs_accessibility(&self) -> bool {
        !matches!(self, Action::Screenshot)
    }

    fn check(&self) -> Result<(), String> {
        match self {
            Action::Type { text } => {
                let count = text.chars().count();
                if count == 0 || count > TYPE_MAX_CHARS {
                    return Err("The text must be 1 to 500 characters".into());
                }
                if text
                    .chars()
                    .any(|c| (c.is_control() && c != '\n' && c != '\t') || hidden(c))
                {
                    return Err("The text has control characters".into());
                }
                Ok(())
            }
            Action::Key { key, .. } => key_code(key)
                .map(|_| ())
                .ok_or_else(|| "Unknown key".to_string()),
            Action::Scroll { dx, dy, .. } if dx.abs() > 50 || dy.abs() > 50 => {
                Err("A scroll moves at most 50 lines".into())
            }
            _ => Ok(()),
        }
    }
}

fn hidden(c: char) -> bool {
    matches!(
        c,
        '\u{00AD}'
            | '\u{200B}'..='\u{200F}'
            | '\u{2028}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}'
            | '\u{FEFF}'
    )
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn utf16_chunks(text: &str, max: usize) -> Vec<Vec<u16>> {
    let mut chunks: Vec<Vec<u16>> = Vec::new();
    let mut current: Vec<u16> = Vec::new();
    let mut buffer = [0u16; 2];
    for c in text.chars() {
        let units = c.encode_utf16(&mut buffer);
        if current.len() + units.len() > max && !current.is_empty() {
            chunks.push(std::mem::take(&mut current));
        }
        current.extend_from_slice(units);
    }
    if !current.is_empty() {
        chunks.push(current);
    }
    chunks
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn screenshot_width(points_width: f64) -> f64 {
    points_width.min(SCREENSHOT_MAX_WIDTH).round().max(1.0)
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn screen_point(x: u32, y: u32, points: (f64, f64)) -> (f64, f64) {
    let width = screenshot_width(points.0);
    let height = (points.1 * width / points.0).round().max(1.0);
    (
        (f64::from(x) * points.0 / width).clamp(0.0, (points.0 - 1.0).max(0.0)),
        (f64::from(y) * points.1 / height).clamp(0.0, (points.1 - 1.0).max(0.0)),
    )
}

pub fn named_key_code(key: &str) -> Option<u16> {
    match key {
        "Return" => Some(36),
        "Tab" => Some(48),
        "space" => Some(49),
        "BackSpace" => Some(51),
        "Escape" => Some(53),
        "Delete" => Some(117),
        "Home" => Some(115),
        "PageUp" => Some(116),
        "End" => Some(119),
        "PageDown" => Some(121),
        "Left" => Some(123),
        "Right" => Some(124),
        "Down" => Some(125),
        "Up" => Some(126),
        _ => None,
    }
}

pub fn key_code(key: &str) -> Option<u16> {
    if let Some(named) = named_key_code(key) {
        return Some(named);
    }
    let mut chars = key.chars();
    let (Some(only), None) = (chars.next(), chars.next()) else {
        return None;
    };
    let code = match only {
        'a' => 0,
        's' => 1,
        'd' => 2,
        'f' => 3,
        'h' => 4,
        'g' => 5,
        'z' => 6,
        'x' => 7,
        'c' => 8,
        'v' => 9,
        'b' => 11,
        'q' => 12,
        'w' => 13,
        'e' => 14,
        'r' => 15,
        'y' => 16,
        't' => 17,
        '1' => 18,
        '2' => 19,
        '3' => 20,
        '4' => 21,
        '6' => 22,
        '5' => 23,
        '=' => 24,
        '9' => 25,
        '7' => 26,
        '-' => 27,
        '8' => 28,
        '0' => 29,
        ']' => 30,
        'o' => 31,
        'u' => 32,
        '[' => 33,
        'i' => 34,
        'p' => 35,
        'l' => 37,
        'j' => 38,
        '\'' => 39,
        'k' => 40,
        ';' => 41,
        '\\' => 42,
        ',' => 43,
        '/' => 44,
        'n' => 45,
        'm' => 46,
        '.' => 47,
        '`' => 50,
        _ => return None,
    };
    Some(code)
}

fn computer_name() -> String {
    let named = std::process::Command::new("/usr/sbin/scutil")
        .args(["--get", "ComputerName"])
        .output()
        .ok()
        .filter(|out| out.status.success())
        .and_then(|out| String::from_utf8(out.stdout).ok())
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty());
    let name = named
        .or_else(|| std::env::var("COMPUTERNAME").ok())
        .or_else(|| std::env::var("HOSTNAME").ok())
        .unwrap_or_else(|| "This computer".to_string());
    name.chars()
        .filter(|c| !c.is_control())
        .take(60)
        .collect::<String>()
        .trim()
        .to_string()
}

#[tauri::command]
pub fn computer_status() -> ComputerStatus {
    platform::status()
}

#[tauri::command]
pub fn computer_request_permission(kind: String) -> Result<bool, String> {
    platform::request(&kind)
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn find_layout_key_code<F>(key: &str, mut translate: F) -> Option<u16>
where
    F: FnMut(u16, u32) -> Option<char>,
{
    if let Some(named) = named_key_code(key) {
        return Some(named);
    }
    let mut chars = key.chars();
    let (Some(target), None) = (chars.next(), chars.next()) else {
        return None;
    };
    // Scan main-keyboard virtual keycodes first (excluding keypad codes 65..=92) across the
    // unshifted layer (modifier_state = 0) and Shift layer (shiftKey >> 8 = 2) so French AZERTY
    // digits on the main row (codes 18..=29) are not shadowed by unshifted keypad digits (82..=92).
    for modifier_state in [0u32, 2u32] {
        for code in (0u16..65).chain(93u16..128) {
            if let Some(produced) = translate(code, modifier_state) {
                if produced == target
                    || (target.is_ascii_lowercase() && produced.to_ascii_lowercase() == target)
                {
                    return Some(code);
                }
            }
        }
    }
    key_code(key)
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "lowercase")]
pub enum SkipCapture {
    None,
}

#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct SequenceStep {
    id: String,
    index: u8,
    next: Option<String>,
}

#[derive(Deserialize, Debug)]
#[serde(untagged, deny_unknown_fields)]
pub enum Capture {
    Skip(SkipCapture),
    Region {
        x: u32,
        y: u32,
        width: u32,
        height: u32,
    },
}

fn capture_options(action: &Action, capture: Option<Capture>) -> Result<Option<[i32; 4]>, String> {
    match (action, capture) {
        (Action::Release {}, _) => Ok(None),
        (
            Action::Screenshot,
            Some(Capture::Region {
                x,
                y,
                width,
                height,
            }),
        ) if x <= 10000
            && y <= 10000
            && (1..=640).contains(&width)
            && (1..=640).contains(&height) =>
        {
            Ok(Some([x as i32, y as i32, width as i32, height as i32]))
        }
        (_, None) => Ok(Some([0; 4])),
        (Action::Screenshot, _) | (_, Some(Capture::Region { .. })) => {
            Err("Invalid screenshot region".into())
        }
        (_, Some(Capture::Skip(_))) => Ok(None),
    }
}

fn check_sequence(
    action: &Action,
    region: Option<[i32; 4]>,
    expected_screen: Option<Size>,
    sequence: Option<&SequenceStep>,
) -> Result<(), String> {
    if let Some(step) = sequence {
        if step.id.len() != 36
            || step.id.as_bytes().contains(&0)
            || step.index > 4
            || (step.index == 0 && step.next.is_none())
            || (step.index == 4 && step.next.is_some())
            || step.next.is_some() != region.is_none()
            || expected_screen.is_none()
            || matches!(action, Action::Release {} | Action::Screenshot)
            || !matches!(
                step.next.as_deref(),
                None | Some("type" | "key" | "scroll" | "move" | "click")
            )
        {
            return Err("Invalid sequence step".into());
        }
    } else if (expected_screen.is_some() || region.is_none())
        && !matches!(action, Action::Release {} | Action::Screenshot)
    {
        return Err("Update the gateway to use sequences with focus checks.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn computer_perform(
    app: tauri::AppHandle,
    action: serde_json::Value,
    capture: Option<Capture>,
    expected_screen: Option<Size>,
    sequence: Option<SequenceStep>,
) -> Result<tauri::ipc::Response, String> {
    let action: Action =
        serde_json::from_value(action).map_err(|_| "The action is invalid".to_string())?;
    action.check()?;
    let region = capture_options(&action, capture)?;
    check_sequence(&action, region, expected_screen, sequence.as_ref())?;
    let key_rx = match &action {
        Action::Key { key, .. } => {
            let key_owned = key.clone();
            let (tx, rx) = std::sync::mpsc::channel();
            app.run_on_main_thread(move || {
                let _ = tx.send(platform::resolve_key_code(&key_owned));
            })
            .ok()
            .map(|()| rx)
        }
        _ => None,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let resolved_key = match (&action, key_rx) {
            (Action::Key { key, .. }, Some(rx)) => rx
                .recv_timeout(std::time::Duration::from_millis(500))
                .ok()
                .flatten()
                .or_else(|| key_code(key)),
            (Action::Key { key, .. }, None) => key_code(key),
            _ => None,
        };
        platform::perform(&action, resolved_key, region, expected_screen, sequence)
    })
    .await
    .map_err(|_| "The action stopped".to_string())?
    .map(tauri::ipc::Response::new)
}

#[cfg(not(target_os = "macos"))]
mod platform {
    use super::{key_code, Action, ComputerStatus};

    pub fn status() -> ComputerStatus {
        ComputerStatus {
            supported: false,
            platform: if cfg!(target_os = "windows") {
                "windows"
            } else if cfg!(target_os = "linux") {
                "linux"
            } else {
                "other"
            },
            name: super::computer_name(),
            screen_recording: false,
            accessibility: false,
            screen: None,
        }
    }

    pub fn request(_kind: &str) -> Result<bool, String> {
        Ok(false)
    }

    pub fn resolve_key_code(key: &str) -> Option<u16> {
        key_code(key)
    }

    pub fn perform(
        _action: &Action,
        _resolved_key: Option<u16>,
        _region: Option<[i32; 4]>,
        _expected_screen: Option<super::Size>,
        _sequence: Option<super::SequenceStep>,
    ) -> Result<Vec<u8>, String> {
        Err("Computer use needs Fauve on macOS".into())
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::{
        find_layout_key_code, key_code, named_key_code, screen_point, screenshot_width,
        utf16_chunks, Action, Button, ComputerStatus, Modifier, Size,
    };
    use std::ffi::c_void;
    use std::os::unix::fs::DirBuilderExt;
    use std::process::Command;
    use std::thread::sleep;
    use std::time::Duration;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGSize {
        width: f64,
        height: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGRect {
        origin: CGPoint,
        size: CGSize,
    }

    #[repr(C)]
    struct CallBacks {
        _opaque: [u8; 0],
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGPreflightScreenCaptureAccess() -> bool;
        fn CGRequestScreenCaptureAccess() -> bool;
        fn CGMainDisplayID() -> u32;
        fn CGDisplayBounds(display: u32) -> CGRect;
        fn CGEventCreateMouseEvent(
            source: *const c_void,
            kind: u32,
            point: CGPoint,
            button: u32,
        ) -> *mut c_void;
        fn CGEventCreateKeyboardEvent(source: *const c_void, key: u16, down: bool) -> *mut c_void;
        fn CGEventKeyboardSetUnicodeString(event: *mut c_void, length: usize, text: *const u16);
        fn CGEventSetFlags(event: *mut c_void, flags: u64);
        fn CGEventSetIntegerValueField(event: *mut c_void, field: u32, value: i64);
        fn CGEventCreateScrollWheelEvent(
            source: *const c_void,
            units: u32,
            wheel_count: u32,
            wheel1: i32,
            ...
        ) -> *mut c_void;
        fn CGEventPost(tap: u32, event: *mut c_void);
        fn CGEventCreate(source: *const c_void) -> *mut c_void;
        fn CGEventGetLocation(event: *mut c_void) -> CGPoint;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFBooleanTrue: *const c_void;
        static kCFTypeDictionaryKeyCallBacks: CallBacks;
        static kCFTypeDictionaryValueCallBacks: CallBacks;
        fn CFDictionaryCreate(
            allocator: *const c_void,
            keys: *const *const c_void,
            values: *const *const c_void,
            count: isize,
            key_callbacks: *const CallBacks,
            value_callbacks: *const CallBacks,
        ) -> *const c_void;
        fn CFDataGetLength(the_data: *const c_void) -> isize;
        fn CFDataGetBytePtr(the_data: *const c_void) -> *const u8;
        fn CFRelease(value: *const c_void);
    }

    #[link(name = "Carbon", kind = "framework")]
    extern "C" {
        static kTISPropertyUnicodeKeyLayoutData: *const c_void;
        fn TISCopyCurrentKeyboardLayoutInputSource() -> *mut c_void;
        fn TISCopyCurrentASCIICapableKeyboardLayoutInputSource() -> *mut c_void;
        fn TISGetInputSourceProperty(
            input_source: *const c_void,
            property_key: *const c_void,
        ) -> *const c_void;
        fn LMGetKbdType() -> u8;
        fn UCKeyTranslate(
            key_layout_ptr: *const u8,
            virtual_key_code: u16,
            key_action: u16,
            modifier_key_state: u32,
            keyboard_type: u32,
            key_translate_options: u32,
            dead_key_state: *mut u32,
            max_string_length: usize,
            actual_string_length: *mut usize,
            unicode_string: *mut u16,
        ) -> i32;
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        static kAXTrustedCheckOptionPrompt: *const c_void;
        fn AXIsProcessTrusted() -> bool;
        fn AXIsProcessTrustedWithOptions(options: *const c_void) -> bool;
    }

    const HID_TAP: u32 = 0;
    const MOUSE_MOVED: u32 = 5;
    const LEFT_DOWN: u32 = 1;
    const LEFT_UP: u32 = 2;
    const RIGHT_DOWN: u32 = 3;
    const RIGHT_UP: u32 = 4;
    const CLICK_STATE: u32 = 1;
    const SCROLL_LINES: u32 = 1;

    fn screen_points() -> (f64, f64) {
        let bounds = unsafe { CGDisplayBounds(CGMainDisplayID()) };
        (bounds.size.width, bounds.size.height)
    }

    fn screen_recording() -> bool {
        unsafe { CGPreflightScreenCaptureAccess() }
    }

    fn accessibility() -> bool {
        unsafe { AXIsProcessTrusted() }
    }

    pub fn status() -> ComputerStatus {
        let (width, height) = screen_points();
        let shot = screenshot_width(width);
        ComputerStatus {
            supported: true,
            platform: "darwin",
            name: super::computer_name(),
            screen_recording: screen_recording(),
            accessibility: accessibility(),
            screen: (width > 0.0).then(|| Size {
                width: shot as u32,
                height: (height * shot / width).round() as u32,
            }),
        }
    }

    static PANE_OPENED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

    fn open_pane(pane: &str, by_owner: bool) {
        if PANE_OPENED.swap(true, std::sync::atomic::Ordering::SeqCst) && !by_owner {
            return;
        }
        let _ = Command::new("/usr/bin/open")
            .arg(format!(
                "x-apple.systempreferences:com.apple.preference.security?{pane}"
            ))
            .status();
    }

    fn ask_accessibility() -> bool {
        unsafe {
            let keys = [kAXTrustedCheckOptionPrompt];
            let values = [kCFBooleanTrue];
            let options = CFDictionaryCreate(
                std::ptr::null(),
                keys.as_ptr(),
                values.as_ptr(),
                1,
                std::ptr::addr_of!(kCFTypeDictionaryKeyCallBacks),
                std::ptr::addr_of!(kCFTypeDictionaryValueCallBacks),
            );
            let trusted = AXIsProcessTrustedWithOptions(options);
            if !options.is_null() {
                CFRelease(options);
            }
            trusted
        }
    }

    pub fn request(kind: &str) -> Result<bool, String> {
        ask(kind, true)
    }

    fn ask(kind: &str, by_owner: bool) -> Result<bool, String> {
        match kind {
            "screenRecording" => {
                if screen_recording() {
                    return Ok(true);
                }
                let granted = unsafe { CGRequestScreenCaptureAccess() };
                if !granted {
                    open_pane("Privacy_ScreenCapture", by_owner);
                }
                Ok(granted)
            }
            "accessibility" => {
                if accessibility() {
                    return Ok(true);
                }
                let trusted = ask_accessibility();
                if !trusted {
                    open_pane("Privacy_Accessibility", by_owner);
                }
                Ok(trusted)
            }
            _ => Err("Unknown permission".into()),
        }
    }

    const UC_KEY_ACTION_DOWN: u16 = 0;
    const UC_KEY_TRANSLATE_NO_DEAD_KEYS_MASK: u32 = 1;

    /// Must be called on the main thread (HIToolbox TIS API requirement).
    pub fn resolve_key_code(key: &str) -> Option<u16> {
        if let Some(named) = named_key_code(key) {
            return Some(named);
        }
        unsafe {
            let mut source = TISCopyCurrentKeyboardLayoutInputSource();
            let mut data = if source.is_null() {
                std::ptr::null()
            } else {
                TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData)
            };
            if data.is_null() {
                if !source.is_null() {
                    CFRelease(source);
                }
                source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource();
                data = if source.is_null() {
                    std::ptr::null()
                } else {
                    TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData)
                };
            }
            if data.is_null() {
                if !source.is_null() {
                    CFRelease(source);
                }
                return key_code(key);
            }
            let layout_len = CFDataGetLength(data);
            let layout_ptr = CFDataGetBytePtr(data);
            let kbd_type = u32::from(LMGetKbdType());
            let resolved = if layout_len <= 0 || layout_ptr.is_null() {
                key_code(key)
            } else {
                find_layout_key_code(key, |code, modifier_state| {
                    let mut dead_state: u32 = 0;
                    let mut actual_len: usize = 0;
                    let mut chars = [0u16; 4];
                    let status = UCKeyTranslate(
                        layout_ptr,
                        code,
                        UC_KEY_ACTION_DOWN,
                        modifier_state,
                        kbd_type,
                        UC_KEY_TRANSLATE_NO_DEAD_KEYS_MASK,
                        &mut dead_state,
                        chars.len(),
                        &mut actual_len,
                        chars.as_mut_ptr(),
                    );
                    if status == 0 && actual_len == 1 {
                        char::from_u32(u32::from(chars[0]))
                    } else {
                        None
                    }
                })
            };
            CFRelease(source);
            resolved
        }
    }

    extern "C" {
        fn FauveCopyTarget(
            display: u32,
            width: i32,
            height: i32,
            sequence: *const std::ffi::c_char,
            index: i32,
            x: i32,
            y: i32,
            typing: bool,
            keyboard: bool,
            next_type: bool,
            next_key: bool,
            tab: i32,
        ) -> *const c_void;
        fn FauveTargetReady(target: *const c_void) -> bool;
        fn FauveContinue(target: *const c_void) -> bool;
        fn FauveForgetTarget();
        fn FauveCopyBaseline(
            display: u32,
            width: i32,
            height: i32,
            target: *const c_void,
        ) -> *const c_void;
        fn FauveCopyScreenshot(
            display: u32,
            width: i32,
            height: i32,
            baseline: *const c_void,
            target: *const c_void,
            settle_ms: i32,
            submit: bool,
            skip: bool,
            x: i32,
            y: i32,
            w: i32,
            h: i32,
        ) -> *const c_void;
    }

    struct Data(*const c_void);

    impl Drop for Data {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) };
            }
        }
    }

    pub fn perform(
        action: &Action,
        resolved_key: Option<u16>,
        region: Option<[i32; 4]>,
        expected_screen: Option<Size>,
        sequence: Option<super::SequenceStep>,
    ) -> Result<Vec<u8>, String> {
        if !matches!(action, Action::Release {}) && !screen_recording() {
            let _ = ask("screenRecording", false);
            return Err("Fauve asked macOS for Screen Recording on this computer. Allow Fauve in System Settings › Privacy & Security › Screen Recording, reopen Fauve, then try again.".into());
        }
        if action.needs_accessibility() && !accessibility() {
            let _ = ask("accessibility", false);
            return Err("Fauve asked macOS for Accessibility on this computer. Allow Fauve in System Settings › Privacy & Security › Accessibility, then try again.".into());
        }
        let display = unsafe { CGMainDisplayID() };
        let points = screen_points();
        let width = screenshot_width(points.0) as i32;
        let height = (points.1 * f64::from(width) / points.0).round() as i32;
        if expected_screen.is_some_and(|s| s.width != width as u32 || s.height != height as u32) {
            return Err("The display changed. Take a new screenshot.".into());
        }
        let settle = match action {
            Action::Screenshot | Action::Release {} => 0,
            Action::Type { .. } => 20,
            Action::Move { .. } => 25,
            Action::Key { .. } => 40,
            Action::Click { .. } => 45,
            _ => 75,
        };
        let submit = matches!(action, Action::Key {key,..} if key=="Return")
            || matches!(action,Action::Type{text} if text.contains('\n'));
        let token = sequence
            .as_ref()
            .map(|s| std::ffi::CString::new(s.id.as_str()))
            .transpose()
            .map_err(|_| "Invalid sequence")?;
        let next = sequence.as_ref().and_then(|s| s.next.as_deref());
        let (x, y) = match action {
            Action::Click { x, y, .. } | Action::Scroll { x, y, .. } | Action::Move { x, y } => {
                (*x as i32, *y as i32)
            }
            _ => (-1, -1),
        };
        let target = Data(if settle > 0 {
            unsafe {
                FauveCopyTarget(
                    display,
                    width,
                    height,
                    token.as_ref().map_or(std::ptr::null(), |t| t.as_ptr()),
                    sequence.as_ref().map_or(0, |s| i32::from(s.index)),
                    x,
                    y,
                    matches!(action, Action::Type { .. }),
                    matches!(action, Action::Type { .. } | Action::Key { .. }),
                    next == Some("type"),
                    next == Some("key"),
                    match action {
                        Action::Key { key, modifiers } if key == "Tab" => {
                            match modifiers.as_slice() {
                                [] => 1,
                                [Modifier::Shift] => -1,
                                _ => 0,
                            }
                        }
                        _ => 0,
                    },
                )
            }
        } else {
            std::ptr::null()
        });
        if sequence.is_some() && target.0.is_null() {
            return Err("Could not verify the focused window or field. No input was sent.".into());
        }
        let unchanged = || unsafe { CGMainDisplayID() == display && screen_points() == points };
        let skip = region.is_none();
        let observe = !matches!(action, Action::Release {})
            && !(skip && matches!(action, Action::Move { .. }));
        let baseline = Data(if settle > 0 && observe {
            unsafe { FauveCopyBaseline(display, width, height, target.0) }
        } else {
            std::ptr::null()
        });
        if skip && observe && baseline.0.is_null() {
            return Err("Native screen checks unavailable. Use individual actions.".into());
        }
        if !target.0.is_null() && !unsafe { FauveTargetReady(target.0) } {
            return Err("Focus changed. No input was sent.".into());
        }
        if settle > 0 && (!unchanged() || !screen_recording() || !accessibility()) {
            return Err("The display or computer permissions changed.".into());
        }
        match action {
            Action::Screenshot => {}
            Action::Move { x, y } => post_mouse(MOUSE_MOVED, screen_point(*x, *y, points), 0, 1)?,
            Action::Click {
                x,
                y,
                button,
                double,
            } => {
                let at = screen_point(*x, *y, points);
                let (down, up, code) = match button {
                    Button::Left => (LEFT_DOWN, LEFT_UP, 0),
                    Button::Right => (RIGHT_DOWN, RIGHT_UP, 1),
                };
                post_mouse(MOUSE_MOVED, at, 0, 1)?;
                let clicks = if *double { 2 } else { 1 };
                for click in 1..=clicks {
                    post_mouse(down, at, code, click)?;
                    post_mouse(up, at, code, click)?;
                }
            }
            Action::Type { text } => type_text(text, sequence.as_ref().map(|_| &target))?,
            Action::Key { key, modifiers } => {
                let code = resolved_key
                    .or_else(|| key_code(key))
                    .ok_or_else(|| "Unknown key".to_string())?;
                press(code, flags(modifiers))?;
            }
            Action::Release {} => {
                unsafe { FauveForgetTarget() };
                release()?;
            }
            Action::Scroll { x, y, dx, dy } => {
                post_mouse(MOUSE_MOVED, screen_point(*x, *y, points), 0, 1)?;
                unsafe {
                    let event =
                        CGEventCreateScrollWheelEvent(std::ptr::null(), SCROLL_LINES, 2, -dy, -dx);
                    post(event)?;
                }
            }
        }
        let confirm = || {
            if sequence.is_some() && !unsafe { FauveContinue(target.0) } {
                return Err("Could not confirm the intended window or field. Check the screen before continuing.".into());
            }
            Ok(Vec::new())
        };
        if !observe {
            return confirm();
        }
        let [x, y, w, h] = region.unwrap_or_default();
        let png = Data(unsafe {
            FauveCopyScreenshot(
                display, width, height, baseline.0, target.0, settle, submit, skip, x, y, w, h,
            )
        });
        if !unchanged() || !screen_recording() {
            return Err("The display or computer permissions changed.".into());
        }
        if skip {
            if png.0.is_null() {
                return Err("The screen did not settle. Check it before continuing.".into());
            }
            return confirm();
        }
        if !png.0.is_null() {
            let bytes = unsafe {
                std::slice::from_raw_parts(CFDataGetBytePtr(png.0), CFDataGetLength(png.0) as usize)
            };
            return Ok(bytes.to_vec());
        }
        if w != 0 {
            return Err(
                "Could not capture that region. Regional screenshots require macOS 14 or newer."
                    .into(),
            );
        }
        screenshot(points.0)
    }

    fn flags(modifiers: &[Modifier]) -> u64 {
        modifiers.iter().fold(0, |all, modifier| {
            all | match modifier {
                Modifier::Shift => 0x0002_0000,
                Modifier::Ctrl => 0x0004_0000,
                Modifier::Alt => 0x0008_0000,
                Modifier::Cmd => 0x0010_0000,
            }
        })
    }

    unsafe fn post(event: *mut c_void) -> Result<(), String> {
        if event.is_null() {
            return Err("Could not complete the input. Check the screen before continuing.".into());
        }
        CGEventPost(HID_TAP, event);
        CFRelease(event);
        Ok(())
    }

    fn post_mouse(kind: u32, at: (f64, f64), button: u32, clicks: i64) -> Result<(), String> {
        unsafe {
            let event = CGEventCreateMouseEvent(
                std::ptr::null(),
                kind,
                CGPoint { x: at.0, y: at.1 },
                button,
            );
            if !event.is_null() {
                // A local Control key would turn a remote left click into a right click.
                CGEventSetFlags(event, 0);
                if kind != MOUSE_MOVED {
                    CGEventSetIntegerValueField(event, CLICK_STATE, clicks);
                }
            }
            post(event)?;
        }
        sleep(Duration::from_millis(30));
        Ok(())
    }

    fn press(code: u16, flags: u64) -> Result<(), String> {
        for down in [true, false] {
            unsafe {
                let event = CGEventCreateKeyboardEvent(std::ptr::null(), code, down);
                if !event.is_null() {
                    CGEventSetFlags(event, if down { flags } else { 0 });
                }
                post(event)?;
            }
        }
        sleep(Duration::from_millis(30));
        Ok(())
    }

    fn release() -> Result<(), String> {
        let mut result = Ok(());
        for code in [55u16, 54, 56, 60, 58, 61, 59, 62] {
            unsafe {
                let event = CGEventCreateKeyboardEvent(std::ptr::null(), code, false);
                if !event.is_null() {
                    CGEventSetFlags(event, 0);
                }
                result = result.and(post(event));
            }
        }
        let at = unsafe {
            let current = CGEventCreate(std::ptr::null());
            if current.is_null() {
                return Err("Could not release the mouse buttons.".into());
            }
            let at = CGEventGetLocation(current);
            CFRelease(current);
            at
        };
        result
            .and(post_mouse(LEFT_UP, (at.x, at.y), 0, 1))
            .and(post_mouse(RIGHT_UP, (at.x, at.y), 1, 1))
    }

    fn type_text(text: &str, target: Option<&Data>) -> Result<(), String> {
        let mut started = false;
        let mut before_chunk = || {
            if started
                && target.is_some_and(|t| {
                    !screen_recording() || !accessibility() || !unsafe { FauveTargetReady(t.0) }
                })
            {
                return Err("Typing interrupted. Check the screen before continuing.".to_string());
            }
            started = true;
            Ok(())
        };
        for line in text.split_inclusive(['\n', '\t']) {
            let (body, end) = match line.chars().last() {
                Some('\n') => (&line[..line.len() - 1], Some(36)),
                Some('\t') => (&line[..line.len() - 1], Some(48)),
                _ => (line, None),
            };
            for chunk in utf16_chunks(body, 16) {
                before_chunk()?;
                for down in [true, false] {
                    unsafe {
                        let event = CGEventCreateKeyboardEvent(std::ptr::null(), 0, down);
                        if !event.is_null() {
                            CGEventKeyboardSetUnicodeString(event, chunk.len(), chunk.as_ptr());
                        }
                        post(event)?;
                    }
                }
                sleep(Duration::from_millis(20));
            }
            if let Some(code) = end {
                before_chunk()?;
                press(code, 0)?;
            }
        }
        Ok(())
    }

    fn screenshot(points_width: f64) -> Result<Vec<u8>, String> {
        let dir = std::env::temp_dir().join(format!(
            "fauve-shot-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::DirBuilder::new()
            .mode(0o700)
            .create(&dir)
            .map_err(|_| "Could not take a screenshot".to_string())?;
        let file = dir.join("screen.png");
        let result = (|| {
            let shot = Command::new("/usr/sbin/screencapture")
                .args(["-x", "-m", "-t", "png"])
                .arg(&file)
                .status()
                .map_err(|_| "Could not take a screenshot".to_string())?;
            if !shot.success() {
                return Err("Could not take a screenshot".to_string());
            }
            let width = screenshot_width(points_width) as u32;
            let resized = Command::new("/usr/bin/sips")
                .args(["--resampleWidth", &width.to_string()])
                .arg(&file)
                .args(["--out"])
                .arg(&file)
                .output()
                .map_err(|_| "Could not scale the screenshot".to_string())?;
            if !resized.status.success() {
                return Err("Could not scale the screenshot".to_string());
            }
            std::fs::read(&file).map_err(|_| "Could not read the screenshot".to_string())
        })();
        let _ = std::fs::remove_dir_all(&dir);
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_release_and_only_crops_screenshots() {
        let crop = || serde_json::from_str(r#"{"x":4,"y":7,"width":200,"height":120}"#).unwrap();
        assert_eq!(capture_options(&Action::Release {}, None), Ok(None));
        assert_eq!(
            capture_options(&Action::Screenshot, Some(crop())),
            Ok(Some([4, 7, 200, 120]))
        );
        let moved = Action::Move { x: 4, y: 7 };
        assert!(capture_options(&moved, Some(crop())).is_err());
        let skip = serde_json::from_str(r#""none""#).unwrap();
        assert_eq!(capture_options(&moved, Some(skip)), Ok(None));
    }
    use serde_json::json;

    #[test]
    fn guarded_inputs_require_consistent_screen_and_sequence_metadata() {
        let action = Action::Move { x: 4, y: 7 };
        let screen = Some(Size {
            width: 1280,
            height: 720,
        });
        let mut step = SequenceStep {
            id: "11111111-1111-4111-8111-111111111111".into(),
            index: 0,
            next: Some("click".into()),
        };
        let full = Some([0; 4]);
        assert!(check_sequence(&action, None, screen, Some(&step)).is_ok());
        assert!(check_sequence(&action, None, None, Some(&step)).is_err());
        assert!(check_sequence(&action, None, screen, None).is_err());
        assert!(check_sequence(&action, full, screen, Some(&step)).is_err());
        assert!(check_sequence(&Action::Screenshot, None, screen, Some(&step)).is_err());
        step.index = 4;
        assert!(check_sequence(&action, None, screen, Some(&step)).is_err());
        step.next = None;
        assert!(check_sequence(&action, full, screen, Some(&step)).is_ok());
        step.index = 0;
        assert!(check_sequence(&action, full, screen, Some(&step)).is_err());
    }

    #[test]
    fn reads_each_action_the_gateway_sends() {
        let click: Action = serde_json::from_value(
            json!({ "kind": "click", "x": 1, "y": 2, "button": "right", "double": true }),
        )
        .unwrap();
        assert_eq!(
            click,
            Action::Click {
                x: 1,
                y: 2,
                button: Button::Right,
                double: true
            }
        );
        let key: Action =
            serde_json::from_value(json!({ "kind": "key", "key": "c", "modifiers": ["cmd"] }))
                .unwrap();
        assert_eq!(
            key,
            Action::Key {
                key: "c".into(),
                modifiers: vec![Modifier::Cmd]
            }
        );
        assert!(serde_json::from_value::<Action>(json!({ "kind": "screenshot" })).is_ok());
        assert_eq!(
            serde_json::from_value::<Action>(json!({ "kind": "release" })).unwrap(),
            Action::Release {}
        );
        assert!(serde_json::from_value::<Action>(json!({ "kind": "release", "x": 1 })).is_err());
    }

    #[test]
    fn refuses_what_the_gateway_would_refuse() {
        assert!(serde_json::from_value::<Action>(json!({ "kind": "shell" })).is_err());
        assert!(
            serde_json::from_value::<Action>(json!({ "kind": "move", "x": -1, "y": 0 })).is_err()
        );
        assert!(serde_json::from_value::<Action>(
            json!({ "kind": "move", "x": 1, "y": 1, "z": 1 })
        )
        .is_err());
        let bad_key = Action::Key {
            key: "F13".into(),
            modifiers: vec![],
        };
        assert!(bad_key.check().is_err());
        let control = Action::Type {
            text: "a\u{7}".into(),
        };
        assert!(control.check().is_err());
        let bidi = Action::Type {
            text: "a\u{202E}b".into(),
        };
        assert!(bidi.check().is_err());
        let lines = Action::Type {
            text: "a\tb\nc".into(),
        };
        assert!(lines.check().is_ok());
        let far = Action::Scroll {
            x: 0,
            y: 0,
            dx: 0,
            dy: 51,
        };
        assert!(far.check().is_err());
    }

    #[test]
    fn maps_screenshot_pixels_to_screen_points() {
        assert_eq!(screenshot_width(1512.0), 1280.0);
        assert_eq!(screenshot_width(1024.0), 1024.0);
        let (x, y) = screen_point(640, 400, (2560.0, 1440.0));
        assert_eq!((x, y), (1280.0, 800.0));
        let (_, y) = screen_point(400, 500, (1512.0, 982.0));
        assert_eq!(y, 500.0 * 982.0 / 831.0);
        assert_eq!(screen_point(10, 10, (1024.0, 768.0)), (10.0, 10.0));
        assert_eq!(screen_point(5000, 5000, (1024.0, 768.0)), (1023.0, 767.0));
    }

    #[test]
    fn never_splits_a_character_across_chunks() {
        let text = format!("{}\u{1F600}", "a".repeat(15));
        let chunks = utf16_chunks(&text, 16);
        assert_eq!(chunks.iter().map(Vec::len).collect::<Vec<_>>(), vec![15, 2]);
        assert_eq!(String::from_utf16(&chunks.concat()).unwrap(), text);
        assert!(utf16_chunks("", 16).is_empty());
    }

    #[test]
    fn knows_named_and_single_keys() {
        assert_eq!(key_code("Return"), Some(36));
        assert_eq!(key_code("a"), Some(0));
        assert_eq!(key_code("/"), Some(44));
        assert_eq!(key_code("A"), None);
        assert_eq!(key_code("ab"), None);
    }

    #[test]
    fn resolves_active_keyboard_layout_before_us_qwerty_fallback() {
        let azerty = |code: u16, modifiers: u32| -> Option<char> {
            match (code, modifiers) {
                (12, 0) => Some('a'),
                (0, 0) => Some('q'),
                (13, 0) => Some('z'),
                (6, 0) => Some('w'),
                (18, 0) => Some('&'),
                (18, 2) => Some('1'),
                // Numeric keypad keys also emit digits/slashes on layer 0 and must not shadow
                // shifted main-row keys such as AZERTY '1' (18) or '/' (47).
                (83, 0) => Some('1'),
                (75, 0) => Some('/'),
                (47, 2) => Some('/'),
                _ => None,
            }
        };
        assert_eq!(find_layout_key_code("a", azerty), Some(12));
        assert_eq!(find_layout_key_code("q", azerty), Some(0));
        assert_eq!(find_layout_key_code("z", azerty), Some(13));
        assert_eq!(find_layout_key_code("w", azerty), Some(6));
        assert_eq!(find_layout_key_code("1", azerty), Some(18));
        assert_eq!(find_layout_key_code("/", azerty), Some(47));
        assert_eq!(find_layout_key_code("Return", azerty), Some(36));
        // Falls back to US QWERTY map when layout does not report the key.
        assert_eq!(find_layout_key_code("c", azerty), Some(8));
    }
}
