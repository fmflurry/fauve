use super::*;
use ring::signature::{Ed25519KeyPair, KeyPair};
use std::fs;

fn keypair() -> Ed25519KeyPair {
    let pair = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new()).unwrap();
    Ed25519KeyPair::from_pkcs8(pair.as_ref()).unwrap()
}

fn signed(key: &Ed25519KeyPair, tag: &str, file: &str, bytes: &[u8]) -> Vec<u8> {
    let hash: String = digest::digest(&digest::SHA256, bytes)
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let payload = format!("{tag}\n{hash}  {file}\n");
    format!(
        "{}\n{payload}",
        STANDARD.encode(key.sign(payload.as_bytes()))
    )
    .into_bytes()
}

#[test]
fn accepts_only_newer_stable_standalone_versions_for_this_platform() {
    let key = keypair();
    let current = Version::new(0, 236, 9);
    for (tag, result) in [
        ("client-v0.236.10", Ok(Some("0.236.10"))),
        ("client-v0.236.9", Ok(None)),
        ("client-v0.235.0", Ok(None)),
        ("client-v0.236.10-rc.2", Err(INVALID)),
        ("client-v1.0.0+build", Err(INVALID)),
        ("client-v1.0.0/extra", Err(INVALID)),
        ("v9.9.9", Err(INVALID)),
    ] {
        let feed = signed(&key, tag, install::ASSET, b"new");
        let selected = latest(&feed, key.public_key().as_ref(), &current);
        assert_eq!(
            selected
                .as_ref()
                .map(|r| r.as_ref().map(|r| r.version.as_str()))
                .map_err(|e| *e),
            result,
            "{tag}"
        );
    }
    let missing = signed(&key, "client-v1.0.0", "Other.exe", b"new");
    assert!(latest(&missing, key.public_key().as_ref(), &current).is_err());
}

#[test]
fn rejects_untrusted_keys_modified_metadata_and_changed_bytes_even_after_staging() {
    let key = keypair();
    let mut feed = signed(&key, "client-v0.237.0", install::ASSET, b"new");
    let current = Version::new(0, 236, 9);
    let select = |bytes: &[u8]| latest(bytes, key.public_key().as_ref(), &current);
    assert!(latest(&feed, keypair().public_key().as_ref(), &current).is_err());
    assert!(select(&feed[..20]).is_err());
    let release = select(&feed).unwrap().unwrap();
    assert_eq!(
        release.url(),
        format!(
            "https://github.com/fmflurry/fauve/releases/download/client-v0.237.0/{}",
            install::ASSET
        )
    );
    assert!(release.verify(b"corrupt").is_err());
    let index = feed.iter().position(|b| *b == b'\n').unwrap() + 9;
    feed[index] = b'9';
    assert!(select(&feed).is_err());

    let temp = tempfile::tempdir().unwrap();
    let app = temp.path().join("installed");
    fs::write(&app, b"keep").unwrap();
    let mut package = release.stage(b"new", app.clone()).unwrap();
    if let Package::Client { file, .. } = &mut package {
        file.write_all(b"tampered").unwrap();
    }
    assert_eq!(package.install(), Err(INVALID));
    assert_eq!(fs::read(app).unwrap(), b"keep");
}

// Run on each native runner against the actual artifact before publication.
// A disposable test key goes through the same parser and installer as production.
#[test]
#[ignore = "requires a packaged client from the client-release workflow"]
fn upgrade_installed_client_and_launch_the_promised_version() {
    let bytes = fs::read(std::env::var_os("FAUVE_UPDATE_CANDIDATE").unwrap()).unwrap();
    let version = env!("CARGO_PKG_VERSION");
    let key = keypair();
    let feed = signed(&key, &format!("client-v{version}"), install::ASSET, &bytes);
    let current = Version::new(0, 235, 0);
    let release = latest(&feed, key.public_key().as_ref(), &current)
        .unwrap()
        .unwrap();

    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let data = root.join("setup.json");
    fs::write(&data, b"preserve my settings").unwrap();
    let (app, binary, launch) = installed_layout();
    let app = root.join(app);
    let path = |name: &str| {
        if name.is_empty() {
            app.clone()
        } else {
            app.join(name)
        }
    };
    let exe = path(binary);
    fs::create_dir_all(exe.parent().unwrap()).unwrap();
    // Run the installer from a disposable copy of this test binary. This
    // exercises replacement of a live executable (including Windows locks).
    fs::copy(std::env::current_exe().unwrap(), &exe).unwrap();
    #[cfg(target_os = "linux")]
    {
        fs::write(app.join(".fauve-client"), []).unwrap();
        fs::write(app.join("AppRun"), b"previous").unwrap();
    }
    let installed = install::target(&exe).unwrap();
    assert_eq!(installed, app);
    assert!(install::replace(&app, &bytes, "0.0.0").is_err());
    assert_eq!(release.version, version);
    let status = std::process::Command::new(&exe)
        .args([
            "--exact",
            "desktop_update::client::tests::install_over_running_copy",
            "--ignored",
        ])
        .env("FAUVE_EVAL_ROOT", root)
        .status()
        .unwrap();
    assert!(status.success());
    install::probe(&path(launch), version).unwrap();
    assert!(exe.is_file());
    assert_eq!(install::target(&exe), Some(app.clone()));
    assert_eq!(fs::read(data).unwrap(), b"preserve my settings");
    assert!(latest(
        &feed,
        key.public_key().as_ref(),
        &Version::parse(version).unwrap()
    )
    .unwrap()
    .is_none());
}

#[test]
#[ignore = "only run inside an isolated copy of the test executable"]
fn install_over_running_copy() {
    // The full suite includes ignored artifact tests. The parent test is
    // responsible for creating the copy and checking the resulting binary.
    let Some(root) = std::env::var_os("FAUVE_EVAL_ROOT") else {
        return;
    };
    let exe = std::env::current_exe().unwrap();
    let installed = install::target(&exe).unwrap();
    assert_eq!(
        installed.parent().unwrap().canonicalize().unwrap(),
        std::path::Path::new(&root).canonicalize().unwrap()
    );
    assert!(installed.parent().unwrap().join("setup.json").is_file());
    let bytes = fs::read(std::env::var_os("FAUVE_UPDATE_CANDIDATE").unwrap()).unwrap();
    let version = env!("CARGO_PKG_VERSION");
    let key = keypair();
    let feed = signed(&key, &format!("client-v{version}"), install::ASSET, &bytes);
    let release = latest(&feed, key.public_key().as_ref(), &Version::new(0, 235, 0))
        .unwrap()
        .unwrap();
    let mut package = release.stage(&bytes, installed).unwrap();
    assert_eq!(package.version(), version);
    package.install().unwrap();
}

#[test]
fn the_standalone_https_client_starts_without_the_full_updater() {
    tauri::async_runtime::block_on(async {
        http_client().unwrap();
        assert_eq!(STANDARD.decode(KEY.trim()).unwrap().len(), 32);
    });
}

fn installed_layout() -> (&'static str, &'static str, &'static str) {
    #[cfg(target_os = "macos")]
    let (app, binary, launch) = (
        "Fauve Client.app",
        "Contents/MacOS/fauve-desktop",
        "Contents/MacOS/fauve-desktop",
    );
    #[cfg(target_os = "linux")]
    let (app, binary, launch) = ("fauve-client", "usr/bin/fauve-desktop", "AppRun");
    #[cfg(windows)]
    let (app, binary, launch) = ("Fauve Client.exe", "", "");
    (app, binary, launch)
}

fn promoted() -> Release {
    let path =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../scripts/client-update.txt");
    let feed = fs::read(path).unwrap();
    let key = STANDARD.decode(KEY.trim()).unwrap();
    let release = latest(&feed, &key, &Version::new(0, 0, 0))
        .unwrap()
        .unwrap();
    let version = Version::parse(&release.version).unwrap();
    assert!(latest(&feed, &key, &version).unwrap().is_none());
    release
}

#[test]
fn the_production_key_accepts_the_promoted_release_without_an_update_loop() {
    let release = promoted();
    let built = Version::parse(env!("CARGO_PKG_VERSION")).unwrap();
    assert!(Version::parse(&release.version).unwrap() <= built);
}

// Exercise the public URL and actual production signature separately from
// the disposable key used for the unreleased candidate in the same CI job.
#[test]
#[ignore = "downloads the promoted platform asset from GitHub"]
fn download_verify_and_launch_the_promoted_client() {
    let release = promoted();
    let bytes = tauri::async_runtime::block_on(async {
        get(
            &http_client().unwrap(),
            &release.url(),
            256 * 1024 * 1024,
            900,
        )
        .await
    })
    .unwrap();
    let temp = tempfile::tempdir().unwrap();
    let (name, _, launch) = installed_layout();
    let app = temp.path().join(name);
    if launch.is_empty() {
        fs::write(&app, b"previous").unwrap();
    } else {
        fs::create_dir(&app).unwrap();
    }
    let mut package = release.stage(&bytes, app.clone()).unwrap();
    package.install().unwrap();
    let exe = if launch.is_empty() {
        app
    } else {
        app.join(launch)
    };
    install::probe(&exe, &package.version()).unwrap();
}
