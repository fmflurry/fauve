use super::selection;
use std::ptr::{null, null_mut};
use windows_sys::{
    core::w,
    Win32::{
        Foundation::HWND,
        Graphics::{Dwm::DwmFlush, Gdi::*},
        System::SystemServices::{SS_BLACKRECT, SS_NOTIFY},
        UI::{
            HiDpi::*,
            Input::KeyboardAndMouse::{
                GetCapture, ReleaseCapture, SetCapture, SetFocus, VK_ESCAPE,
            },
            WindowsAndMessaging::*,
        },
    },
};

type Rect = (i32, i32, i32, i32);

pub(super) fn select_region() -> Result<Vec<u8>, String> {
    // Keep the native message queue and DPI context off Tauri's window thread.
    std::thread::spawn(|| unsafe {
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let width = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let height = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        let window = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
            w!("STATIC"),
            w!("Fauve · Drag to select, Esc to cancel"),
            WS_POPUP | SS_BLACKRECT | SS_NOTIFY,
            x,
            y,
            width,
            height,
            null_mut(),
            null_mut(),
            null_mut(),
            null(),
        );
        if window.is_null() {
            return Err("Selection unavailable".into());
        }
        let result = drag(window, (x, y, x + width, y + height));
        if GetCapture() == window {
            ReleaseCapture();
        }
        DestroyWindow(window);
        let Some(rect) = result? else {
            return Ok(Vec::new());
        };
        if DwmFlush() < 0 {
            return Err("Could not clear the selection overlay".into());
        }
        pixels(rect)
    })
    .join()
    .map_err(|_| "Selection interrupted")?
}

unsafe fn drag(window: HWND, bounds: Rect) -> Result<Option<Rect>, String> {
    if SetLayeredWindowAttributes(window, 0, 90, LWA_ALPHA) == 0
        || SetTimer(window, 1, 60000, None) == 0
    {
        return Err("Selection unavailable".into());
    }
    ShowWindow(window, SW_SHOW);
    SetForegroundWindow(window);
    SetFocus(window);
    let cursor = LoadCursorW(null_mut(), IDC_CROSS);
    SetCursor(cursor);
    let mut start = None;
    let mut msg = MSG::default();
    while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
        if GetForegroundWindow() != window || (start.is_some() && GetCapture() != window) {
            return Ok(None);
        }
        let point = (msg.pt.x, msg.pt.y);
        match msg.message {
            WM_KEYDOWN | WM_SYSKEYDOWN if msg.wParam == VK_ESCAPE as usize => return Ok(None),
            WM_CLOSE | WM_RBUTTONDOWN | WM_TIMER | WM_CANCELMODE => return Ok(None),
            WM_SETCURSOR => {
                SetCursor(cursor);
            }
            WM_LBUTTONDOWN => {
                SetCapture(window);
                start = Some(point);
            }
            WM_MOUSEMOVE if start.is_some() => {
                if let Some((x, y, w, h)) = start.and_then(|a| selection(a, point, bounds)) {
                    let (l, t, r, b) = bounds;
                    let mask = CreateRectRgn(0, 0, r - l, b - t);
                    let cut = CreateRectRgn(x - l, y - t, x - l + w, y - t + h);
                    let valid = !mask.is_null()
                        && !cut.is_null()
                        && CombineRgn(mask, mask, cut, RGN_DIFF) != 0;
                    DeleteObject(cut);
                    // On success the system takes ownership of the window region.
                    if !valid || SetWindowRgn(window, mask, 1) == 0 {
                        DeleteObject(mask);
                        return Err("Could not mark the selection".into());
                    }
                }
            }
            WM_LBUTTONUP => return Ok(start.and_then(|a| selection(a, point, bounds))),
            _ => {
                DispatchMessageW(&msg);
            }
        }
    }
    Ok(None)
}

unsafe fn pixels((x, y, width, height): Rect) -> Result<Vec<u8>, String> {
    let scale = (2048.0 / f64::from(width.max(height))).min(1.0);
    let w = ((f64::from(width) * scale).round() as i32).max(1);
    let h = ((f64::from(height) * scale).round() as i32).max(1);
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            ..Default::default()
        },
        ..Default::default()
    };
    let screen = GetDC(null_mut());
    if screen.is_null() {
        return Err("Desktop unavailable".into());
    }
    let target = CreateCompatibleDC(screen);
    let mut bits = null_mut();
    let bitmap = CreateDIBSection(screen, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
    let mut rgb = Vec::new();
    if !target.is_null() && !bitmap.is_null() && !bits.is_null() {
        let old = SelectObject(target, bitmap);
        if !old.is_null() {
            SetStretchBltMode(target, HALFTONE);
            if StretchBlt(
                target,
                0,
                0,
                w,
                h,
                screen,
                x,
                y,
                width,
                height,
                SRCCOPY | CAPTUREBLT,
            ) != 0
                && GdiFlush() != 0
            {
                // A top-down 32-bit DIB has exactly four bytes per pixel, with no row padding.
                let bgra = std::slice::from_raw_parts(bits.cast::<u8>(), (w * h * 4) as usize);
                rgb.reserve((w * h * 3) as usize);
                for p in bgra.as_chunks::<4>().0 {
                    rgb.extend_from_slice(&[p[2], p[1], p[0]]);
                }
            }
            SelectObject(target, old);
        }
    }
    DeleteObject(bitmap);
    DeleteDC(target);
    ReleaseDC(null_mut(), screen);
    if rgb.is_empty() {
        return Err("Could not capture the selection".into());
    }
    let mut bytes = Vec::new();
    let mut encoder = png::Encoder::new(&mut bytes, w as u32, h as u32);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    encoder
        .write_header()
        .and_then(|mut writer| writer.write_image_data(&rgb))
        .map_err(|e| e.to_string())?;
    Ok(bytes)
}
