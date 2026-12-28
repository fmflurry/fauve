use std::ffi::OsString;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Bundle {
    pub node: PathBuf,
    pub script: PathBuf,
    pub web_root: Option<PathBuf>,
}

impl Bundle {
    pub fn node_dir(&self) -> PathBuf {
        self.node
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from("."))
    }
}

pub fn node_in(root: &Path) -> PathBuf {
    if cfg!(windows) {
        root.join("node").join("node.exe")
    } else {
        root.join("node").join("bin").join("node")
    }
}

pub fn locate_bundle(root: &Path) -> Option<Bundle> {
    let node = node_in(root);
    let script = root.join("app").join("dist").join("index.js");
    if !node.is_file() || !script.is_file() {
        return None;
    }
    let web = root.join("web");
    Some(Bundle {
        node,
        script,
        web_root: web.join("index.html").is_file().then_some(web),
    })
}

pub fn npm_prefix(app_data: &Path) -> PathBuf {
    app_data.join("npm-global")
}

pub fn npm_bin(prefix: &Path) -> PathBuf {
    if cfg!(windows) {
        prefix.to_path_buf()
    } else {
        prefix.join("bin")
    }
}

pub fn child_path(node_dir: &Path, npm_bin: &Path, inherited: Option<OsString>) -> OsString {
    let mut folders: Vec<PathBuf> = vec![node_dir.to_path_buf(), npm_bin.to_path_buf()];
    if let Some(inherited) = inherited {
        folders.extend(std::env::split_paths(&inherited));
    }
    if !cfg!(windows) {
        folders.push(PathBuf::from("/opt/homebrew/bin"));
        folders.push(PathBuf::from("/usr/local/bin"));
    }
    let mut unique: Vec<PathBuf> = Vec::new();
    for folder in folders {
        if !folder.as_os_str().is_empty() && !unique.contains(&folder) {
            unique.push(folder);
        }
    }
    std::env::join_paths(unique).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn scratch(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("fauve-bundle-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn touch(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "").unwrap();
    }

    #[test]
    fn a_full_bundle_is_found() {
        let root = scratch("full");
        touch(&node_in(&root));
        touch(&root.join("app/dist/index.js"));
        touch(&root.join("web/index.html"));
        let bundle = locate_bundle(&root).unwrap();
        assert_eq!(bundle.script, root.join("app/dist/index.js"));
        assert_eq!(bundle.web_root, Some(root.join("web")));
        assert_eq!(bundle.node_dir(), node_in(&root).parent().unwrap());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_bundle_without_node_or_script_is_not_one() {
        let root = scratch("partial");
        touch(&root.join("app/dist/index.js"));
        assert_eq!(locate_bundle(&root), None);
        let _ = fs::remove_dir_all(&root);
        let root = scratch("no-script");
        touch(&node_in(&root));
        assert_eq!(locate_bundle(&root), None);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_bundle_without_the_web_app_still_runs() {
        let root = scratch("no-web");
        touch(&node_in(&root));
        touch(&root.join("app/dist/index.js"));
        assert_eq!(locate_bundle(&root).unwrap().web_root, None);
        let _ = fs::remove_dir_all(root);
    }

    #[cfg(not(windows))]
    #[test]
    fn the_child_path_puts_node_and_agents_first_once() {
        let path = child_path(
            Path::new("/app/gateway/node/bin"),
            Path::new("/data/npm-global/bin"),
            Some(OsString::from("/usr/bin:/bin:/opt/homebrew/bin")),
        );
        assert_eq!(
            path,
            OsString::from(
                "/app/gateway/node/bin:/data/npm-global/bin:/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin"
            )
        );
        assert_eq!(
            npm_bin(&npm_prefix(Path::new("/data"))),
            PathBuf::from("/data/npm-global/bin")
        );
    }
}
