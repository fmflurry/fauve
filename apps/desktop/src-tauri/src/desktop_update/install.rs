//! Reuse the layouts produced by scripts/install.{sh,ps1}. Never replace a
//! checkout, a gateway, or an arbitrary parent of the running executable.
use std::{
    fs, io,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

#[cfg(target_os = "macos")]
pub const ASSET: &str = "Fauve-Client-macos-universal.zip";
#[cfg(target_os = "linux")]
pub const ASSET: &str = "Fauve-Client-linux-x64.AppImage";
#[cfg(windows)]
pub const ASSET: &str = "Fauve-Client-windows-x64.exe";

#[cfg(target_os = "macos")]
pub fn target(exe: &Path) -> Option<PathBuf> {
    let bundle = exe.ancestors().nth(3)?;
    (exe.ends_with("Contents/MacOS/fauve-desktop") && bundle.extension()? == "app")
        .then(|| bundle.to_owned())
}

#[cfg(windows)]
pub fn target(exe: &Path) -> Option<PathBuf> {
    (cfg!(target_arch = "x86_64") && exe.extension()? == "exe").then(|| exe.to_owned())
}

#[cfg(target_os = "linux")]
pub fn target(exe: &Path) -> Option<PathBuf> {
    if !cfg!(target_arch = "x86_64") {
        return None;
    }
    if exe.extension().is_some_and(|ext| ext == "AppImage") && exe.is_file() {
        return Some(exe.to_owned());
    }
    let root = exe.ancestors().nth(3)?;
    (exe.ends_with("usr/bin/fauve-desktop")
        && root.ends_with("fauve-client")
        && root.join(".fauve-client").is_file()
        && root.join("AppRun").is_file())
    .then(|| root.to_owned())
}

#[cfg(unix)]
fn swap(incoming: &Path, installed: &Path) -> io::Result<()> {
    // Same filesystem, atomic even for two non-empty directories. If the
    // filesystem cannot do this, leave the working copy untouched.
    use rustix::fs::{renameat_with, RenameFlags, CWD};
    Ok(renameat_with(
        CWD,
        incoming,
        CWD,
        installed,
        RenameFlags::EXCHANGE,
    )?)
}

#[cfg(windows)]
fn swap(incoming: &Path, installed: &Path) -> io::Result<()> {
    // Windows permits a running image to be renamed, but not overwritten.
    // Keep the last working executable outside the temporary directory.
    let backup = installed.with_extension("exe.fauve-previous");
    fs::rename(installed, &backup)?;
    if let Err(error) = fs::rename(incoming, installed) {
        fs::rename(backup, installed)?;
        return Err(error);
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn unpack(archive: &Path, work: &Path, _: &Path) -> io::Result<(PathBuf, PathBuf)> {
    let bundle = work.join("Fauve Client.app");
    if !Command::new("/usr/bin/ditto")
        .args(["-x", "-k"])
        .arg(archive)
        .arg(work)
        .status()?
        .success()
        || !Command::new("/usr/bin/codesign")
            .args(["--verify", "--strict"])
            .arg(&bundle)
            .status()?
            .success()
        || Command::new("/usr/bin/plutil")
            .args(["-extract", "CFBundleIdentifier", "raw"])
            .arg(bundle.join("Contents/Info.plist"))
            .output()?
            .stdout
            != b"app.fauve.client\n"
    {
        return Err(io::Error::other("Invalid Fauve Client bundle"));
    }
    let exe = bundle.join("Contents/MacOS/fauve-desktop");
    Ok((bundle, exe))
}

#[cfg(target_os = "linux")]
fn unpack(archive: &Path, work: &Path, installed: &Path) -> io::Result<(PathBuf, PathBuf)> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(archive, fs::Permissions::from_mode(0o755))?;
    if installed.is_file() {
        return Ok((archive.to_owned(), archive.to_owned()));
    }
    // The launcher extracts once so starting and updating work without FUSE.
    if !Command::new(archive)
        .arg("--appimage-extract")
        .current_dir(work)
        .stdout(Stdio::null())
        .status()?
        .success()
    {
        return Err(io::Error::other("Invalid Fauve Client AppImage"));
    }
    let root = work.join("squashfs-root");
    fs::write(root.join(".fauve-client"), [])?;
    let launcher = root.join("AppRun");
    Ok((root, launcher))
}

#[cfg(windows)]
fn unpack(archive: &Path, _: &Path, _: &Path) -> io::Result<(PathBuf, PathBuf)> {
    Ok((archive.to_owned(), archive.to_owned()))
}

pub fn probe(exe: &Path, version: &str) -> io::Result<()> {
    let mut command = Command::new(exe);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .arg(format!("--verify-fauve-client={version}"))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .spawn()?;
    let start = std::time::Instant::now();
    loop {
        if let Some(status) = child.try_wait()? {
            return if status.success() {
                Ok(())
            } else {
                Err(io::Error::other("Wrong client version"))
            };
        }
        if start.elapsed().as_secs() >= 20 {
            let _ = child.kill();
            let _ = child.wait();
            return Err(io::Error::other("Client failed to start"));
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
}

// Only called with verified bytes. Exercise the new executable before replacing
// anything. A failed transfer, extraction, version check or swap is retryable.
pub fn replace(installed: &Path, bytes: &[u8], version: &str) -> io::Result<()> {
    if fs::symlink_metadata(installed)?.is_symlink() {
        return Err(io::Error::other("Refusing to replace a symlink"));
    }
    let parent = installed
        .parent()
        .ok_or_else(|| io::Error::other("No install directory"))?;
    let temp = tempfile::tempdir_in(parent)?;
    let archive = temp.path().join(ASSET);
    fs::write(&archive, bytes)?;
    let (incoming, exe) = unpack(&archive, temp.path(), installed)?;
    probe(&exe, version)?;
    swap(&incoming, installed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_swap_preserves_the_installed_version() {
        let temp = tempfile::tempdir().unwrap();
        let app = temp.path().join("Fauve Client.exe");
        fs::write(&app, b"working").unwrap();
        assert!(swap(&temp.path().join("missing"), &app).is_err());
        assert_eq!(fs::read(&app).unwrap(), b"working");
        for version in [b"newer", b"again"] {
            let next = temp.path().join("next");
            fs::write(&next, version).unwrap();
            swap(&next, &app).unwrap();
            assert_eq!(fs::read(&app).unwrap(), version);
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn never_replaces_an_unmarked_linux_directory() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("fauve-client");
        fs::create_dir(&root).unwrap();
        fs::write(root.join("AppRun"), b"").unwrap();
        let exe = root.join("usr/bin/fauve-desktop");
        assert_eq!(target(&exe), None);
        fs::write(root.join(".fauve-client"), b"").unwrap();
        assert_eq!(target(&exe), Some(root));
    }
}
