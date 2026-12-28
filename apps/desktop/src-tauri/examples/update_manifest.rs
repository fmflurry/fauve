// Build the public feed only after verifying each archive against the shipping key.
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use serde_json::{json, Value};
use std::{env, error::Error, fs, path::PathBuf};

fn main() -> Result<(), Box<dyn Error>> {
    let repo = env::var("FAUVE_RELEASE_REPO")?;
    let dir = PathBuf::from(env::args_os().nth(1).ok_or("missing release directory")?);
    let config: Value = serde_json::from_str(include_str!("../tauri.conf.json"))?;
    let version = env!("CARGO_PKG_VERSION");
    if config["version"] != version {
        return Err("Tauri and Cargo versions differ".into());
    }
    let key = config["plugins"]["updater"]["pubkey"]
        .as_str()
        .ok_or("missing updater key")?;
    let key = PublicKey::decode(&String::from_utf8(STANDARD.decode(key)?)?)?;
    let mut platforms = serde_json::Map::new();
    for arch in ["aarch64", "x86_64"] {
        let name = format!("Fauve-{arch}.app.tar.gz");
        let text = fs::read_to_string(dir.join(format!("{name}.sig")))?;
        let signature = Signature::decode(&String::from_utf8(STANDARD.decode(text.trim())?)?)?;
        key.verify(&fs::read(dir.join(&name))?, &signature, true)?;
        let signed_version = signature
            .trusted_comment()
            .split('\t')
            .find_map(|field| field.strip_prefix("version:"));
        if signed_version != Some(version) {
            return Err(format!("Wrong signed version for {name}").into());
        }
        let url = format!("https://github.com/{repo}/releases/download/v{version}/{name}");
        platforms.insert(
            format!("darwin-{arch}"),
            json!({"signature": text.trim(), "url": url}),
        );
    }
    let feed = json!({"version": version, "platforms": platforms});
    fs::write(dir.join("latest.json"), serde_json::to_vec_pretty(&feed)?)?;
    Ok(())
}
