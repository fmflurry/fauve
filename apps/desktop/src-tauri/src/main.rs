#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // A staged package must prove it can start, without opening the webview,
    // creating user data, or contacting a gateway.
    #[cfg(feature = "client-only")]
    if let Some(arg) = std::env::args_os().nth(1) {
        if let Some(version) = arg
            .to_str()
            .and_then(|s| s.strip_prefix("--verify-fauve-client="))
        {
            let valid = option_env!("FAUVE_CLIENT_RELEASE") == Some("1")
                && version == env!("CARGO_PKG_VERSION");
            std::process::exit(if valid { 0 } else { 1 });
        }
    }
    fauve_desktop_lib::run();
}
