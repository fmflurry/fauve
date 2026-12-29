//! The release PR promotes a signed version and SHA256SUMS together. The
//! gateway, renderer and feed cannot select a download host or local path.
use super::{install, read, Package, ACCESS, INVALID, STORAGE};
use base64::{engine::general_purpose::STANDARD, Engine};
use ring::{digest, signature};
use semver::Version;
use std::{io::Write, path::PathBuf, time::Duration};

const FEED: &str =
    "https://raw.githubusercontent.com/fmflurry/fauve/master/scripts/client-update.txt";
const DOWNLOADS: &str = "https://github.com/fmflurry/fauve/releases/download";
const KEY: &str = include_str!("../../client-update.pub");
const INSTALL_FAILED: &str =
    "Could not install Fauve Client. Check disk space and permissions, then try again.";

pub fn destination(app: &tauri::AppHandle) -> Option<PathBuf> {
    use tauri::Manager;
    if option_env!("FAUVE_CLIENT_RELEASE") != Some("1") {
        return None;
    }
    let exe = tauri::utils::platform::current_exe().ok()?;
    install::target(&exe).or_else(|| {
        // A mounted Linux AppImage runs from a read-only temporary mount.
        // Prefer the marked extracted layout when launched via AppRun.
        if cfg!(target_os = "linux") && exe.starts_with(std::env::temp_dir()) {
            install::target(&tauri::process::current_binary(&app.env()).ok()?)
        } else {
            None
        }
    })
}

#[derive(Debug)]
pub struct Release {
    pub version: String,
    hash: String,
}

fn latest(feed: &[u8], key: &[u8], current: &Version) -> Result<Option<Release>, &'static str> {
    let (encoded, payload) = std::str::from_utf8(feed)
        .map_err(|_| INVALID)?
        .split_once('\n')
        .ok_or(INVALID)?;
    let sig = STANDARD.decode(encoded).map_err(|_| INVALID)?;
    signature::UnparsedPublicKey::new(&signature::ED25519, key)
        .verify(payload.as_bytes(), &sig)
        .map_err(|_| INVALID)?;

    let mut lines = payload.lines();
    let tag = lines
        .next()
        .and_then(|line| line.strip_prefix("client-v"))
        .ok_or(INVALID)?;
    let version = Version::parse(tag).map_err(|_| INVALID)?;
    if !version.pre.is_empty() || !version.build.is_empty() {
        return Err(INVALID);
    }
    let mut hashes = std::collections::BTreeMap::new();
    for line in lines {
        let (hash, file) = line.split_once("  ").ok_or(INVALID)?;
        if hash.len() != 64
            || !hash.bytes().all(|b| b.is_ascii_hexdigit())
            || hashes.insert(file, hash).is_some()
        {
            return Err(INVALID);
        }
    }
    let hash = hashes.get(install::ASSET).ok_or(INVALID)?;
    Ok((&version > current).then(|| Release {
        version: version.to_string(),
        hash: hash.to_string(),
    }))
}

impl Release {
    fn url(&self) -> String {
        format!("{DOWNLOADS}/client-v{}/{}", self.version, install::ASSET)
    }

    fn verify(&self, bytes: &[u8]) -> Result<(), &'static str> {
        let hash: String = digest::digest(&digest::SHA256, bytes)
            .as_ref()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        if bytes.is_empty() || self.hash != hash {
            return Err(INVALID);
        }
        Ok(())
    }

    fn stage(self, bytes: &[u8], destination: PathBuf) -> Result<Package, &'static str> {
        self.verify(bytes)?;
        let mut file = tempfile::tempfile().map_err(|_| STORAGE)?;
        file.write_all(bytes).map_err(|_| STORAGE)?;
        Ok(Package::Client {
            release: self,
            file,
            destination,
        })
    }

    pub fn install(
        &self,
        file: &mut std::fs::File,
        destination: &std::path::Path,
    ) -> Result<(), &'static str> {
        let bytes = read(file).map_err(|_| STORAGE)?;
        self.verify(&bytes)?;
        install::replace(destination, &bytes, &self.version).map_err(|error| {
            eprintln!("Fauve Client update failed: {error}");
            INSTALL_FAILED
        })
    }
}

async fn get(
    http: &reqwest::Client,
    url: &str,
    limit: usize,
    seconds: u64,
) -> Result<Vec<u8>, &'static str> {
    let mut response = http
        .get(url)
        .timeout(Duration::from_secs(seconds))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| ACCESS)?;
    let mut bytes = vec![];
    while let Some(chunk) = response.chunk().await.map_err(|_| ACCESS)? {
        if chunk.len() > limit - bytes.len() {
            return Err(INVALID);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn http_client() -> Result<reqwest::Client, &'static str> {
    // The full desktop plugin normally initializes this itself. The standalone
    // path must work on a cold start without ever invoking the full updater.
    reqwest::Client::builder()
        .https_only(true)
        .user_agent("Fauve-Client")
        .build()
        .map_err(|_| ACCESS)
}

pub async fn download(app: tauri::AppHandle) -> Result<Option<Package>, &'static str> {
    let destination = destination(&app).ok_or(INVALID)?;
    let http = http_client()?;
    let feed = get(&http, FEED, 16 * 1024, 30).await?;
    let key = STANDARD.decode(KEY.trim()).map_err(|_| INVALID)?;
    let Some(release) = latest(&feed, &key, &app.package_info().version)? else {
        return Ok(None);
    };
    let bytes = get(&http, &release.url(), 256 * 1024 * 1024, 900).await?;
    tauri::async_runtime::spawn_blocking(move || release.stage(&bytes, destination))
        .await
        .map_err(|_| STORAGE)?
        .map(Some)
}

#[cfg(test)]
mod tests;
