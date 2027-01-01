fn main() {
    #[cfg(target_os = "macos")]
    {
        println!("cargo:rerun-if-changed=../../gateway/native/StillCapture.h");
        println!("cargo:rerun-if-changed=../../gateway/native/StillCapture.m");
        cc::Build::new()
            .file("../../gateway/native/StillCapture.m")
            .flag("-fobjc-arc")
            .compile("fauve_capture");
        println!("cargo:rustc-link-lib=framework=CoreImage");
        println!("cargo:rustc-link-lib=framework=ApplicationServices");
        println!("cargo:rustc-link-arg=-Wl,-weak_framework,ScreenCaptureKit");
    }
    if std::env::var_os("CARGO_FEATURE_CLIENT_ONLY").is_some() {
        let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
        for path in [
            "../build-coder.mjs",
            "../../../scripts/bundle-safety.mjs",
            "../../gateway/src",
            "../../../packages/shared/dist",
            "../../../pnpm-lock.yaml",
        ] {
            println!("cargo:rerun-if-changed={path}");
        }
        let bundled = std::process::Command::new("node")
            .arg("../build-coder.mjs")
            .arg(out.join("coder-client.cjs"))
            .status()
            .expect("Node is required to build the standalone Coder worker");
        assert!(
            bundled.success(),
            "Failed to bundle the standalone Coder worker"
        );
    }
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "desktop_update_settings",
            "desktop_update_check",
            "desktop_update_restart_check",
            "desktop_update_restart",
            "coder_connect",
            "coder_profile",
            "gateway_candidates",
            "phone_address",
            "phone_certificate",
            "connection_defaults",
            "gateway_supervisor_status",
            "host_setup_state",
            "host_setup_data_dir",
            "host_setup_finish",
            "host_setup_hide",
            "host_setup_open_log",
            "host_setup_start_server",
            "host_setup_codex_login",
            "open_tmux",
            "keychain_set",
            "keychain_get",
            "keychain_delete",
            "oauth_loopback_start",
            "oauth_loopback_wait",
            "oauth_loopback_capture",
            "oauth_loopback_cancel",
            "region_select",
            "region_shortcut",
            "notch_show",
            "notch_current",
            "notch_hide",
            "notch_reply",
            "notch_open",
            "notch_layout",
            "computer_status",
            "computer_request_permission",
            "computer_perform",
            "clipboard_copy_file",
            "attachment_open",
            "mail_open",
        ]),
    ))
    .expect("failed to build the Fauve desktop shell");
}
