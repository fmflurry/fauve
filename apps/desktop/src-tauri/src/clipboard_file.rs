use tauri::ipc::{InvokeBody, Request};

const NAME_HEADER: &str = "x-file-name";
const KIND_HEADER: &str = "x-file-kind";
pub(crate) const MAX_BYTES: usize = 50 * 1024 * 1024;
const MAX_NAME_BYTES: usize = 200;
const MAX_EXTENSION_BYTES: usize = 10;
const COPY_FAILED: &str = "The file could not be copied";
const NO_FILE_CLIPBOARD: &str = "unsupported";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum FileKind {
    Image,
    Html,
    File,
}

#[tauri::command]
pub fn clipboard_copy_file(app: tauri::AppHandle, request: Request<'_>) -> Result<(), String> {
    if !cfg!(target_os = "macos") {
        return Err(NO_FILE_CLIPBOARD.to_string());
    }
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(COPY_FAILED.to_string());
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
    };
    let name = header(NAME_HEADER)
        .and_then(decoded_name)
        .ok_or_else(|| COPY_FAILED.to_string())?;
    let kind = header(KIND_HEADER)
        .and_then(file_kind)
        .ok_or_else(|| COPY_FAILED.to_string())?;
    if !fits_the_attachment_limit(bytes.len()) {
        return Err(COPY_FAILED.to_string());
    }
    place(&app, &safe_file_name(&name), kind, bytes)
}

#[cfg(target_os = "macos")]
fn place(app: &tauri::AppHandle, name: &str, kind: FileKind, bytes: &[u8]) -> Result<(), String> {
    use tauri::Manager;

    let folder = app
        .path()
        .app_cache_dir()
        .map_err(|_| COPY_FAILED.to_string())?
        .join("clipboard");
    let path = macos::stage(&folder, name, bytes).map_err(|_| COPY_FAILED.to_string())?;
    let written = macos::write(
        &objc2_app_kit::NSPasteboard::generalPasteboard(),
        &path,
        kind,
        bytes,
    );
    match written {
        Ok(()) => macos::keep_only(&folder, &path),
        Err(_) => macos::discard(&path),
    }
    written
}

#[cfg(not(target_os = "macos"))]
fn place(_: &tauri::AppHandle, _: &str, _: FileKind, _: &[u8]) -> Result<(), String> {
    Err(NO_FILE_CLIPBOARD.to_string())
}

pub(crate) fn fits_the_attachment_limit(length: usize) -> bool {
    length > 0 && length <= MAX_BYTES
}

pub(crate) fn decoded_name(header: &str) -> Option<String> {
    percent_encoding::percent_decode_str(header)
        .decode_utf8()
        .ok()
        .map(|name| name.into_owned())
}

fn file_kind(header: &str) -> Option<FileKind> {
    match header {
        "image" => Some(FileKind::Image),
        "html" => Some(FileKind::Html),
        "file" => Some(FileKind::File),
        _ => None,
    }
}

pub(crate) fn safe_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|letter| match letter {
            '/' | '\\' | ':' => '_',
            other if other.is_control() || reorders_or_hides(other) => '_',
            other => other,
        })
        .collect();
    let cleaned = cleaned.trim().trim_start_matches('.');
    let (stem, extension) = match cleaned.rfind('.') {
        Some(dot) if cleaned.len() - dot <= MAX_EXTENSION_BYTES => cleaned.split_at(dot),
        _ => (cleaned, ""),
    };
    let mut end = stem.len().min(MAX_NAME_BYTES - extension.len());
    while !stem.is_char_boundary(end) {
        end -= 1;
    }
    let fitted = format!("{}{}", &stem[..end], extension);
    if fitted.is_empty() {
        "file".to_string()
    } else {
        fitted
    }
}

fn reorders_or_hides(letter: char) -> bool {
    matches!(
        letter,
        '\u{200B}'
            | '\u{200E}'
            | '\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{2069}'
            | '\u{FEFF}'
    )
}

#[cfg(target_os = "macos")]
pub(crate) mod macos {
    use super::{FileKind, COPY_FAILED};
    use objc2::rc::Retained;
    use objc2::runtime::ProtocolObject;
    use objc2::AnyThread;
    use objc2_app_kit::{
        NSBitmapImageRep, NSPasteboard, NSPasteboardItem, NSPasteboardTypeFileURL,
        NSPasteboardTypeHTML, NSPasteboardTypeString, NSPasteboardTypeTIFF,
    };
    use objc2_foundation::{NSArray, NSData, NSString, NSURL};
    use std::fs;
    use std::io::{self, Write};
    use std::os::fd::AsRawFd;
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    const MAX_TEXT_BYTES: usize = 1_000_000;
    const MAX_PICTURE_PIXELS: isize = 16_777_216;
    const HTML_CHARSET: &str = "<meta charset=\"utf-8\">";

    pub fn stage(folder: &Path, name: &str, bytes: &[u8]) -> io::Result<PathBuf> {
        if fs::symlink_metadata(folder).is_ok_and(|found| !found.is_dir()) {
            fs::remove_file(folder)?;
        }
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(folder)?;
        let own = folder.join(fresh_name());
        fs::DirBuilder::new().mode(0o700).create(&own)?;
        let path = own.join(name);
        match write_quarantined(&path, bytes) {
            Ok(()) => Ok(path),
            Err(error) => {
                discard(&path);
                Err(error)
            }
        }
    }

    pub fn keep_only(folder: &Path, kept: &Path) {
        let Ok(entries) = fs::read_dir(folder) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if kept.parent() == Some(path.as_path()) {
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

    pub fn discard(staged: &Path) {
        if let Some(own) = staged.parent() {
            let _ = fs::remove_dir_all(own);
        }
    }

    fn fresh_name() -> String {
        static COPIES: AtomicU64 = AtomicU64::new(0);
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_nanos());
        format!("{nanos:x}-{:x}", COPIES.fetch_add(1, Ordering::Relaxed))
    }

    fn write_quarantined(path: &Path, bytes: &[u8]) -> io::Result<()> {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o644)
            .open(path)?;
        quarantine(&file)?;
        file.write_all(bytes)
    }

    pub(crate) fn quarantine(file: &fs::File) -> io::Result<()> {
        let seconds = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_secs());
        let value = format!("0081;{seconds:08x};Fauve;");
        let status = unsafe {
            libc::fsetxattr(
                file.as_raw_fd(),
                c"com.apple.quarantine".as_ptr(),
                value.as_ptr().cast(),
                value.len(),
                0,
                0,
            )
        };
        if status == 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }

    pub(super) fn write(
        pasteboard: &NSPasteboard,
        path: &Path,
        kind: FileKind,
        bytes: &[u8],
    ) -> Result<(), String> {
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
        let address = url
            .absoluteString()
            .ok_or_else(|| COPY_FAILED.to_string())?;
        let (file_url, string, html, tiff) = unsafe {
            (
                NSPasteboardTypeFileURL,
                NSPasteboardTypeString,
                NSPasteboardTypeHTML,
                NSPasteboardTypeTIFF,
            )
        };
        let item = NSPasteboardItem::new();
        if !item.setString_forType(&address, file_url) {
            return Err(COPY_FAILED.to_string());
        }
        match kind {
            FileKind::Image => {
                if let Some(picture) = picture_of(bytes) {
                    item.setData_forType(&picture, tiff);
                }
            }
            FileKind::Html | FileKind::File => {
                if let Some(text) = text_of(bytes) {
                    if kind == FileKind::Html {
                        let page = format!("{HTML_CHARSET}{text}");
                        item.setString_forType(&NSString::from_str(&page), html);
                    }
                    item.setString_forType(&NSString::from_str(text), string);
                }
            }
        }
        pasteboard.clearContents();
        let items = NSArray::from_retained_slice(&[ProtocolObject::from_retained(item)]);
        if pasteboard.writeObjects(&items) {
            Ok(())
        } else {
            Err(COPY_FAILED.to_string())
        }
    }

    fn picture_of(bytes: &[u8]) -> Option<Retained<NSData>> {
        let picture =
            NSBitmapImageRep::initWithData(NSBitmapImageRep::alloc(), &NSData::with_bytes(bytes))?;
        if fits_a_picture(picture.pixelsWide(), picture.pixelsHigh()) {
            picture.TIFFRepresentation()
        } else {
            None
        }
    }

    pub(super) fn fits_a_picture(wide: isize, high: isize) -> bool {
        wide > 0 && high > 0 && wide.saturating_mul(high) <= MAX_PICTURE_PIXELS
    }

    fn text_of(bytes: &[u8]) -> Option<&str> {
        if bytes.len() > MAX_TEXT_BYTES || bytes.contains(&0) {
            return None;
        }
        std::str::from_utf8(bytes).ok()
    }

    #[cfg(test)]
    mod tests {
        use super::{discard, fits_a_picture, keep_only, stage, write};
        use crate::clipboard_file::FileKind;
        use objc2_app_kit::{
            NSPasteboard, NSPasteboardTypeFileURL, NSPasteboardTypeHTML, NSPasteboardTypeString,
            NSPasteboardTypeTIFF,
        };
        use std::ffi::CString;
        use std::fs;
        use std::os::unix::ffi::OsStrExt;
        use std::os::unix::fs::PermissionsExt;
        use std::path::{Path, PathBuf};

        const PNG: [u8; 70] = [
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48,
            0x44, 0x52, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00,
            0x00, 0x7b, 0x40, 0xe8, 0xdd, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78,
            0x9c, 0x63, 0xf8, 0xcf, 0x00, 0x04, 0xff, 0x01, 0x07, 0x00, 0x01, 0xff, 0xe2, 0x23,
            0x9e, 0x59, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
        ];

        struct Scratch(PathBuf);

        impl Scratch {
            fn new(test: &str) -> Self {
                let folder = std::env::temp_dir()
                    .join(format!("fauve-clipboard-{}-{test}", std::process::id()));
                let _ = fs::remove_dir_all(&folder);
                Self(folder)
            }
        }

        impl Drop for Scratch {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }

        struct Board(objc2::rc::Retained<NSPasteboard>);

        impl Board {
            fn new() -> Self {
                Self(NSPasteboard::pasteboardWithUniqueName())
            }

            fn string(&self, kind: &objc2_app_kit::NSPasteboardType) -> Option<String> {
                self.0.stringForType(kind).map(|text| text.to_string())
            }
        }

        impl Drop for Board {
            fn drop(&mut self) {
                let _: () = unsafe { objc2::msg_send![&*self.0, releaseGlobally] };
            }
        }

        fn quarantine_of(path: &Path) -> Option<String> {
            let path = CString::new(path.as_os_str().as_bytes()).ok()?;
            let mut value = [0u8; 128];
            let length = unsafe {
                libc::getxattr(
                    path.as_ptr(),
                    c"com.apple.quarantine".as_ptr(),
                    value.as_mut_ptr().cast(),
                    value.len(),
                    0,
                    0,
                )
            };
            let length = usize::try_from(length).ok()?;
            String::from_utf8(value[..length].to_vec()).ok()
        }

        fn blank_png(wide: u32, high: u32) -> Vec<u8> {
            let mut file = Vec::new();
            let mut encoder = png::Encoder::new(&mut file, wide, high);
            encoder.set_color(png::ColorType::Grayscale);
            encoder.set_depth(png::BitDepth::One);
            let mut writer = encoder.write_header().expect("a header");
            let row = (wide as usize).div_ceil(8);
            writer
                .write_image_data(&vec![0; row * high as usize])
                .expect("the pixels");
            writer.finish().expect("an end");
            file
        }

        #[test]
        fn stages_the_file_quarantined_in_a_private_folder_of_its_own() {
            let scratch = Scratch::new("stage");
            let folder = scratch.0.join("clipboard");
            let path = stage(&folder, "Fiche été.png", &PNG).expect("staged");
            let own = path.parent().expect("its own folder");
            assert_eq!(own.parent(), Some(folder.as_path()));
            assert_eq!(
                path.file_name().and_then(|name| name.to_str()),
                Some("Fiche été.png")
            );
            assert_eq!(fs::read(&path).expect("read"), PNG);
            let mode = |target: &Path| fs::metadata(target).expect("metadata").permissions().mode();
            assert_eq!(mode(&folder) & 0o777, 0o700);
            assert_eq!(mode(own) & 0o777, 0o700);
            assert_eq!(mode(&path) & 0o777, 0o644);
            let mark = quarantine_of(&path).expect("quarantined");
            assert!(mark.starts_with("0081;"), "{mark}");
            assert!(mark.ends_with(";Fauve;"), "{mark}");
        }

        #[test]
        fn an_earlier_copy_stays_until_the_new_one_is_kept() {
            let scratch = Scratch::new("replace");
            let folder = scratch.0.join("clipboard");
            let first = stage(&folder, "notes.txt", b"one").expect("staged");
            let second = stage(&folder, "notes.txt", b"two").expect("staged");
            assert_ne!(first, second);
            assert_eq!(fs::read(&first).expect("read"), b"one");
            assert_eq!(fs::read(&second).expect("read"), b"two");

            keep_only(&folder, &second);
            assert!(!first.exists());
            assert_eq!(fs::read(&second).expect("read"), b"two");
            assert_eq!(fs::read_dir(&folder).expect("listed").count(), 1);
        }

        #[test]
        fn a_copy_that_failed_is_discarded_and_the_one_before_stays() {
            let scratch = Scratch::new("discard");
            let folder = scratch.0.join("clipboard");
            let first = stage(&folder, "notes.txt", b"one").expect("staged");
            let second = stage(&folder, "notes.txt", b"two").expect("staged");
            discard(&second);
            assert!(!second.exists());
            assert_eq!(fs::read(&first).expect("read"), b"one");
            assert_eq!(fs::read_dir(&folder).expect("listed").count(), 1);
        }

        fn animated_png(side: u32, frames: u32) -> Vec<u8> {
            let mut file = Vec::new();
            let mut encoder = png::Encoder::new(&mut file, side, side);
            encoder.set_color(png::ColorType::Grayscale);
            encoder.set_depth(png::BitDepth::Eight);
            encoder.set_animated(frames, 0).expect("frames");
            let mut writer = encoder.write_header().expect("a header");
            let frame = vec![0x80; (side * side) as usize];
            for _ in 0..frames {
                writer.write_image_data(&frame).expect("a frame");
            }
            writer.finish().expect("an end");
            file
        }

        #[test]
        fn a_picture_fits_up_to_4096_by_4096_pixels() {
            assert!(fits_a_picture(4096, 4096));
            assert!(fits_a_picture(2, 1));
            assert!(!fits_a_picture(4097, 4096));
            assert!(!fits_a_picture(isize::MAX, isize::MAX));
            assert!(!fits_a_picture(0, 10));
            assert!(!fits_a_picture(10, -1));
        }

        #[test]
        fn an_image_of_many_frames_is_copied_as_its_first_picture() {
            let board = Board::new();
            let frames = animated_png(200, 60);
            write(
                &board.0,
                Path::new("/tmp/frames.png"),
                FileKind::Image,
                &frames,
            )
            .expect("written");
            let tiff = unsafe { NSPasteboardTypeTIFF };
            let picture = board.0.dataForType(tiff).expect("a picture");
            assert!(picture.len() < 400_000, "{}", picture.len());
        }

        #[test]
        fn a_link_in_the_folder_s_place_is_replaced_not_followed() {
            let scratch = Scratch::new("link");
            let elsewhere = scratch.0.join("elsewhere");
            fs::create_dir_all(&elsewhere).expect("a folder");
            fs::write(elsewhere.join("kept.txt"), b"mine").expect("a file");
            let folder = scratch.0.join("clipboard");
            std::os::unix::fs::symlink(&elsewhere, &folder).expect("a link");

            let path = stage(&folder, "notes.txt", b"one").expect("staged");
            keep_only(&folder, &path);
            assert!(fs::symlink_metadata(&folder).expect("metadata").is_dir());
            assert_eq!(fs::read(elsewhere.join("kept.txt")).expect("read"), b"mine");
            assert_eq!(fs::read_dir(&elsewhere).expect("listed").count(), 1);
        }

        #[test]
        fn a_small_file_that_claims_a_huge_picture_is_copied_as_its_file_only() {
            let board = Board::new();
            let huge = blank_png(4200, 4200);
            assert!(huge.len() < 100_000, "{}", huge.len());
            write(&board.0, Path::new("/tmp/huge.png"), FileKind::Image, &huge).expect("written");
            let (file_url, tiff) = unsafe { (NSPasteboardTypeFileURL, NSPasteboardTypeTIFF) };
            assert_eq!(
                board.string(file_url).as_deref(),
                Some("file:///tmp/huge.png")
            );
            assert!(board.0.dataForType(tiff).is_none());
        }

        #[test]
        fn a_picture_within_the_limit_made_the_same_way_keeps_its_picture() {
            let board = Board::new();
            let fits = blank_png(640, 480);
            write(&board.0, Path::new("/tmp/fits.png"), FileKind::Image, &fits).expect("written");
            let tiff = unsafe { NSPasteboardTypeTIFF };
            assert!(board.0.dataForType(tiff).is_some());
        }

        #[test]
        fn a_text_file_is_on_the_pasteboard_as_the_file_and_as_its_text() {
            let board = Board::new();
            let path = Path::new("/tmp/fauve clipboard/Notes été.txt");
            write(&board.0, path, FileKind::File, "à lire".as_bytes()).expect("written");
            let (file_url, string, html) = unsafe {
                (
                    NSPasteboardTypeFileURL,
                    NSPasteboardTypeString,
                    NSPasteboardTypeHTML,
                )
            };
            let address = board.string(file_url).expect("a file address");
            assert!(
                address.starts_with("file:///tmp/fauve%20clipboard/Notes%20"),
                "{address}"
            );
            assert!(address.ends_with(".txt"), "{address}");
            assert_eq!(board.string(string).as_deref(), Some("à lire"));
            assert_eq!(board.string(html), None);
            assert_eq!(board.0.pasteboardItems().map(|items| items.len()), Some(1));
        }

        #[test]
        fn a_page_is_also_on_the_pasteboard_as_html() {
            let board = Board::new();
            let page = b"<h1>Rapport</h1>";
            write(
                &board.0,
                Path::new("/tmp/report.html"),
                FileKind::Html,
                page,
            )
            .expect("written");
            let (file_url, string, html) = unsafe {
                (
                    NSPasteboardTypeFileURL,
                    NSPasteboardTypeString,
                    NSPasteboardTypeHTML,
                )
            };
            assert_eq!(
                board.string(file_url).as_deref(),
                Some("file:///tmp/report.html")
            );
            assert_eq!(
                board.string(html).as_deref(),
                Some("<meta charset=\"utf-8\"><h1>Rapport</h1>")
            );
            assert_eq!(board.string(string).as_deref(), Some("<h1>Rapport</h1>"));
        }

        #[test]
        fn an_image_is_also_on_the_pasteboard_as_a_picture() {
            let board = Board::new();
            write(&board.0, Path::new("/tmp/wide.png"), FileKind::Image, &PNG).expect("written");
            let (file_url, tiff) = unsafe { (NSPasteboardTypeFileURL, NSPasteboardTypeTIFF) };
            assert_eq!(
                board.string(file_url).as_deref(),
                Some("file:///tmp/wide.png")
            );
            let picture = board.0.dataForType(tiff).expect("a picture");
            let head = picture.to_vec();
            assert!(head.starts_with(b"MM\0*") || head.starts_with(b"II*\0"));
        }

        #[test]
        fn a_binary_file_is_on_the_pasteboard_as_the_file_only() {
            let board = Board::new();
            let archive = [0x50, 0x4b, 0x03, 0x04, 0x00, 0x00];
            write(
                &board.0,
                Path::new("/tmp/site.zip"),
                FileKind::File,
                &archive,
            )
            .expect("written");
            let (file_url, string, tiff) = unsafe {
                (
                    NSPasteboardTypeFileURL,
                    NSPasteboardTypeString,
                    NSPasteboardTypeTIFF,
                )
            };
            assert_eq!(
                board.string(file_url).as_deref(),
                Some("file:///tmp/site.zip")
            );
            assert_eq!(board.string(string), None);
            assert!(board.0.dataForType(tiff).is_none());
        }

        #[test]
        fn a_picture_that_does_not_decode_is_still_copied_as_its_file() {
            let board = Board::new();
            write(
                &board.0,
                Path::new("/tmp/broken.png"),
                FileKind::Image,
                b"not a png",
            )
            .expect("written");
            let (file_url, tiff) = unsafe { (NSPasteboardTypeFileURL, NSPasteboardTypeTIFF) };
            assert_eq!(
                board.string(file_url).as_deref(),
                Some("file:///tmp/broken.png")
            );
            assert!(board.0.dataForType(tiff).is_none());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        decoded_name, file_kind, fits_the_attachment_limit, safe_file_name, FileKind, MAX_BYTES,
        MAX_NAME_BYTES,
    };

    #[test]
    fn takes_a_file_up_to_the_50_mb_attachment_limit() {
        const MEGABYTE: usize = 1024 * 1024;
        assert_eq!(MAX_BYTES, 52_428_800);
        assert!(fits_the_attachment_limit(49 * MEGABYTE));
        assert!(fits_the_attachment_limit(MAX_BYTES));
        assert!(!fits_the_attachment_limit(MAX_BYTES + 1));
        assert!(!fits_the_attachment_limit(51 * MEGABYTE));
        assert!(!fits_the_attachment_limit(0));
    }

    #[test]
    fn reads_the_percent_encoded_name() {
        assert_eq!(
            decoded_name("Fiche%20%C3%A9t%C3%A9.png").as_deref(),
            Some("Fiche été.png")
        );
        assert_eq!(decoded_name("%ff%fe"), None);
    }

    #[test]
    fn knows_the_three_kinds_only() {
        assert_eq!(file_kind("image"), Some(FileKind::Image));
        assert_eq!(file_kind("html"), Some(FileKind::Html));
        assert_eq!(file_kind("file"), Some(FileKind::File));
        assert_eq!(file_kind("folder"), None);
    }

    #[test]
    fn keeps_an_ordinary_name() {
        assert_eq!(
            safe_file_name("Handoff — à lire.txt"),
            "Handoff — à lire.txt"
        );
    }

    #[test]
    fn keeps_a_name_inside_its_folder() {
        assert_eq!(safe_file_name("../../etc/passwd"), "_.._etc_passwd");
        assert_eq!(safe_file_name("a\\b:c/d.png"), "a_b_c_d.png");
        assert_eq!(safe_file_name(".."), "file");
        assert_eq!(safe_file_name(""), "file");
        assert_eq!(safe_file_name("  "), "file");
    }

    #[test]
    fn shows_a_hidden_or_control_name_as_a_plain_one() {
        assert_eq!(safe_file_name(".zshrc"), "zshrc");
        assert_eq!(safe_file_name("a\nb\0c.md"), "a_b_c.md");
    }

    #[test]
    fn shows_a_name_in_the_order_it_is_stored() {
        assert_eq!(
            safe_file_name("invoice\u{202E}fdp.command"),
            "invoice_fdp.command"
        );
        assert_eq!(
            safe_file_name("a\u{200B}b\u{2066}c\u{FEFF}.txt"),
            "a_b_c_.txt"
        );
        let family = "👨\u{200D}👩\u{200D}👧.png";
        assert_eq!(safe_file_name(family), family);
    }

    #[test]
    fn shortens_a_long_name_and_keeps_its_extension() {
        let long = format!("{}.html", "é".repeat(300));
        let fitted = safe_file_name(&long);
        assert!(fitted.len() <= MAX_NAME_BYTES, "{}", fitted.len());
        assert!(fitted.ends_with(".html"));
        assert!(fitted.starts_with("ééé"));
        let unbroken = safe_file_name(&"🙂".repeat(100));
        assert!(unbroken.len() <= MAX_NAME_BYTES);
        assert!(unbroken.chars().all(|letter| letter == '🙂'));
    }
}
