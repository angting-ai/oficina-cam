//! Registry archive names are not sufficient evidence on PATH. Never probe
//! an ambiguous editor launcher, even with --help or --version.
use crate::mcp_clients::locate;
use std::{fs::File, io::Read, path::{Path, PathBuf}};

fn cli(path: &Path) -> Option<()> {
    let mut file = File::open(path).ok()?;
    if file.metadata().ok()?.len() > 512 * 1024 * 1024 {
        return None;
    }
    let mut magic = [0; 4];
    file.read_exact(&mut magic).ok()?;
    let native = if cfg!(windows) {
        magic.starts_with(b"MZ")
    } else if cfg!(target_os = "macos") {
        matches!(magic, [0xcf, 0xfa, 0xed, 0xfe] | [0xca, 0xfe, 0xba, 0xbe])
    } else {
        &magic == b"\x7fELF"
    };
    if !native {
        return None;
    }
    // Require both the ACP server identity and its distinctive CLI option.
    // These identify the product, not the publisher or its isolation level.
    let mut buffer = vec![0; 128 * 1024];
    let mut carry = 0;
    let mut server = false;
    let mut option = false;
    loop {
        let count = file.read(&mut buffer[carry..]).ok()?;
        if count == 0 {
            return None;
        }
        let end = carry + count;
        let text = String::from_utf8_lossy(&buffer[..end]);
        server |= text.contains("Antigravity ACP Server") || text.contains("antigravity-acp");
        option |= text.contains("process-per-session");
        if server && option {
            return Some(());
        }
        carry = end.min(32);
        buffer.copy_within(end - carry..end, 0);
    }
}

pub(super) fn find(dirs: &[PathBuf]) -> Option<PathBuf> {
    let registry = if cfg!(windows) {
        match std::env::consts::ARCH {
            "aarch64" => "cli_windows_arm64",
            "x86_64" => "cli_windows_x64",
            _ => return None,
        }
    } else {
        "antigravity"
    };
    for name in ["agy", registry] {
        if let Some(path) = locate(name, dirs) {
            if cfg!(windows) && !path.extension().is_some_and(|s| s.eq_ignore_ascii_case("exe")) {
                continue;
            }
            // The plain Unix name also belongs to the editor. Accept it only
            // inside a resolved ACP registry installation, never by name alone.
            if name == "antigravity" {
                let Ok(real) = path.canonicalize() else { continue };
                if !real.ancestors().any(|p| p.file_name().is_some_and(|s| s == "antigravity-acp")) {
                    continue;
                }
            }
            if cli(&path).is_some() {
                return Some(path);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reject_editor_wrapper_and_ambiguous_binaries_without_running_them() {
        let dir = super::super::agents::private_dir().unwrap();
        let root = dir.path().join("antigravity-acp");
        std::fs::create_dir(&root).unwrap();
        let dirs = &[root.clone()];
        let name = if cfg!(windows) { "agy.exe" } else { "antigravity" };
        let path = root.join(name);
        let magic: &[u8] = if cfg!(windows) { b"MZ00" } else if cfg!(target_os = "macos") {
            &[0xcf, 0xfa, 0xed, 0xfe]
        } else {
            b"\x7fELF"
        };
        std::fs::write(&path, b"#!/bin/sh\n# antigravity-acp process-per-session").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        }
        assert!(find(dirs).is_none());
        std::fs::write(&path, [magic, b"Editor: antigravity-acp"].concat()).unwrap();
        assert!(find(dirs).is_none());
        std::fs::write(&path, [magic, b"Antigravity ACP Server\0process-per-session"].concat()).unwrap();
        assert_eq!(find(dirs).as_ref(), Some(&path));
        #[cfg(unix)]
        {
            std::fs::copy(&path, dir.path().join(name)).unwrap();
            assert!(find(&[dir.path().to_owned()]).is_none());
        }
        assert_eq!(super::super::agents::AGENTS[2].args, &["acp", "--process-per-session"]);
    }
}
