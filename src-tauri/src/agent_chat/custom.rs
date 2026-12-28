//! One local launch profile. No discovery probe and no command text parser.
use super::{agents, Checked};
use crate::mcp_clients::{bounded, locate, search_dirs};
use serde::{Deserialize, Serialize};
use std::{fs::File, path::{Component, Path, PathBuf}, process::Command, sync::Mutex};
use tauri::{AppHandle, Manager};

const INVALID: &str = "invalidCommand";
const LIMIT: u64 = 32 * 1024;
static WRITE: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Profile {
    id: String,
    name: String,
    program: String,
    args: Vec<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Settings {
    version: u8,
    profile: Option<Profile>,
}

fn resolve(program: &str, dirs: &[PathBuf]) -> Checked<PathBuf> {
    let path = Path::new(program);
    let parent;
    let search = if path.is_absolute() {
        parent = [path.parent().ok_or(INVALID)?.to_owned()];
        &parent[..]
    } else {
        if path.components().count() != 1 || !matches!(path.components().next(), Some(Component::Normal(_))) {
            return Err(INVALID);
        }
        dirs
    };
    let file = path.file_name().and_then(|s| s.to_str()).ok_or(INVALID)?;
    if !program.ends_with(file) || file.starts_with('-') || file.contains('"') {
        return Err(INVALID);
    }
    #[cfg(windows)]
    let file = {
        if file.ends_with(['.', ' ']) || file.contains([':', '*', '?']) {
            return Err(INVALID);
        }
        let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
        if ext.eq_ignore_ascii_case("bat") {
            return Err(INVALID);
        }
        if ext.eq_ignore_ascii_case("exe") || ext.eq_ignore_ascii_case("cmd") {
            let stem = path.file_stem().and_then(|s| s.to_str()).ok_or(INVALID)?;
            let found = locate(stem, search).ok_or("notFound")?;
            return found.file_name().is_some_and(|s| s.eq_ignore_ascii_case(file)).then_some(found).ok_or("notFound");
        }
        file
    };
    locate(file, search).ok_or("notFound")
}

impl Profile {
    fn validate(&self) -> Checked<()> {
        let clean = |s: &str| !s.chars().any(char::is_control);
        if self.name.trim().is_empty() || self.name.len() > 128 || !clean(&self.name)
            || self.program.trim().is_empty() || self.program.len() > 4096 || !clean(&self.program)
            || self.args.len() > 64 || self.args.iter().any(|a| a.len() > 4096 || !clean(a)) {
            return Err(INVALID);
        }
        Ok(())
    }

    pub(super) fn prepare(&self, cwd: &Path) -> Checked<Command> {
        self.validate()?;
        let program = resolve(&self.program, &search_dirs())?;
        let args: Vec<_> = self.args.iter().map(String::as_str).collect();
        agents::command(&program, cwd, &args).map_err(|_| INVALID)
    }
}

fn path(app: &AppHandle) -> Checked<PathBuf> {
    Ok(app.path().app_data_dir().map_err(|_| "unavailable")?.join("chat-command.json"))
}

fn read(path: &Path) -> Option<Profile> {
    let bytes = bounded(File::open(path).ok()?, LIMIT).ok()?;
    let settings: Settings = serde_json::from_slice(&bytes).ok()?;
    let profile = settings.profile?;
    let token = profile.id.strip_prefix("custom-")?;
    if settings.version != 1 || token.len() != 32 || !token.bytes().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    profile.validate().ok()?;
    Some(profile)
}

pub(super) fn find(app: &AppHandle, id: &str) -> Checked<Profile> {
    read(&path(app)?).filter(|p| p.id == id).ok_or(INVALID)
}

#[tauri::command]
pub(crate) fn command_load(app: AppHandle, window: tauri::WebviewWindow) -> Checked<Option<Profile>> {
    if window.label() != "main" {
        return Err(INVALID);
    }
    Ok(read(&path(&app)?))
}

#[tauri::command]
pub(crate) async fn command_save(
    app: AppHandle, window: tauri::WebviewWindow, id: String, profile: Option<Profile>,
) -> Checked<Option<Profile>> {
    if window.label() != "main" {
        return Err(INVALID);
    }
    tauri::async_runtime::spawn_blocking(move || save(&path(&app)?, &id, profile)).await.map_err(|_| "unavailable")?
}

fn save(path: &Path, id: &str, mut profile: Option<Profile>) -> Checked<Option<Profile>> {
    let _guard = WRITE.lock().map_err(|_| "busy")?;
    if read(path).map(|p| p.id).unwrap_or_default() != id {
        return Err(INVALID);
    }
    if let Some(item) = &mut profile {
        // Resolve once on explicit save. Pin the path and check batch escaping
        // without spawning anything. Repeat both checks on first send.
        item.validate()?;
        let program = resolve(&item.program, &search_dirs())?;
        item.program = program.to_str().ok_or(INVALID)?.to_owned();
        item.id = format!("custom-{}", &crate::mcp::fresh_token().map_err(|_| "unavailable")?[..32]);
        item.prepare(agents::private_dir()?.path())?;
    }
    let settings = Settings { version: 1, profile };
    let bytes = serde_json::to_vec(&settings).map_err(|_| "unavailable")?;
    if bytes.len() > LIMIT as usize {
        return Err(INVALID);
    }
    crate::storage::atomic_write(path, &bytes).map_err(|_| "unavailable")?;
    Ok(settings.profile)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn literal_arguments_and_private_settings() {
        let dir = agents::private_dir().unwrap();
        let path = dir.path().join("profile.json");
        let program = dir.path().join(if cfg!(windows) { "my agent.exe" } else { "my agent" });
        std::fs::write(&program, b"never executable code").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o700)).unwrap();
        }
        let input = serde_json::json!({
            "id":"","name":"My agent","program":program,"args":["one two","a\"b","$HOME","a&b"]
        });
        let profile = serde_json::from_value(input.clone()).unwrap();
        let saved = save(&path, "", Some(profile)).unwrap().unwrap();
        let loaded = read(&path).unwrap();
        assert_eq!(loaded.id, saved.id);
        let cmd = loaded.prepare(dir.path()).unwrap();
        assert_eq!(cmd.get_program(), program.as_os_str());
        assert!(cmd.get_args().eq(["one two", "a\"b", "$HOME", "a&b"].map(std::ffi::OsStr::new)));
        let mut invalid = input;
        invalid["env"] = serde_json::json!({"NAME":"test"});
        assert!(serde_json::from_value::<Profile>(invalid).is_err());
        assert!(save(&path, "stale", None).is_err());
        assert!(save(&path, &saved.id, None).unwrap().is_none());
        assert!(read(&path).is_none());
        assert!(resolve("not installed", &[dir.path().to_owned()]).is_err());
        assert!(resolve("../unsafe", &[]).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn batch_rules_also_apply_to_custom_profiles() {
        let dir = agents::private_dir().unwrap();
        let path = dir.path().join("my agent.cmd");
        std::fs::write(&path, b"").unwrap();
        let mut item = Profile {
            id: String::new(), name: "test".into(), program: path.to_string_lossy().into_owned(), args: vec!["two words".into()],
        };
        assert!(item.prepare(dir.path()).is_ok());
        for arg in ["%PATH%", "!", "a\"b", "line\nbreak"] {
            item.args = vec![arg.into()];
            assert!(item.prepare(dir.path()).is_err());
        }
        assert!(resolve("unsafe.bat", &[]).is_err());
    }
}
