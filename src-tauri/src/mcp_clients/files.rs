//! User configuration files. Only system() reads environment paths. Tests inject every root.
use super::{
    backup, bounded, jsonc, open_optional, read_record, save_record, stage_config, Action, Checked, Client,
    Report, State, MAX_CONFIG,
};
use sha2::{Digest, Sha256};
use std::{env, fs, io, path::{Path, PathBuf}};
use Client::*;

pub(super) const CLIENTS: [Client; 10] = [
    ClaudeDesktop, Cursor, Vscode, Windsurf, Zed, Opencode, Gemini, Copilot, Muse, Atomcode,
];

pub(super) struct Roots {
    os: &'static str,
    home: Option<PathBuf>,
    roaming: Option<PathBuf>,
    local: Option<PathBuf>,
    xdg: Option<PathBuf>,
    atom: Option<PathBuf>,
}

fn absolute(path: Option<&Path>) -> Checked<&Path> {
    path.filter(|p| p.is_absolute()).ok_or("invalidPath")
}

fn linked(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0 // Includes junctions.
    }
    #[cfg(not(windows))]
    {
        meta.is_symlink()
    }
}

fn directory(path: &Path) -> Checked<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta) if linked(&meta) => Err("readFailed"),
        Ok(meta) => Ok(meta.is_dir()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err("readFailed"),
    }
}

fn existing(base: &Path, relative: &str) -> Checked<Option<PathBuf>> {
    let mut dir = absolute(Some(base))?.to_owned();
    if !directory(&dir)? {
        return Ok(None);
    }
    for part in Path::new(relative) {
        dir.push(part);
        if !directory(&dir)? {
            return Ok(None);
        }
    }
    Ok(Some(dir))
}

impl Roots {
    pub(super) fn system() -> Self {
        let path = |key: &str| env::var_os(key).filter(|s| !s.is_empty()).map(PathBuf::from);
        Self {
            os: env::consts::OS,
            home: dirs::home_dir(),
            roaming: path("APPDATA"),
            local: path("LOCALAPPDATA"),
            xdg: path("XDG_CONFIG_HOME"),
            atom: path("ATOMCODE_HOME"),
        }
    }

    fn home(&self) -> Checked<&Path> {
        absolute(self.home.as_deref())
    }

    fn config(&self) -> Checked<PathBuf> {
        match &self.xdg {
            Some(path) => Ok(absolute(Some(path))?.to_owned()),
            None => Ok(self.home()?.join(".config")),
        }
    }

    fn support(&self) -> Checked<PathBuf> {
        match self.os {
            "windows" => Ok(absolute(self.roaming.as_deref())?.to_owned()),
            "macos" => Ok(self.home()?.join("Library/Application Support")),
            _ => self.config(),
        }
    }

    fn primary(&self, client: Client) -> Checked<Option<PathBuf>> {
        let (dir, file) = match client {
            ClaudeDesktop => (existing(&self.support()?, "Claude")?, "claude_desktop_config.json"),
            Cursor => (existing(self.home()?, ".cursor")?, "mcp.json"),
            Vscode => (existing(&self.support()?, "Code/User")?, "mcp.json"),
            Windsurf => (existing(self.home()?, ".codeium/windsurf")?, "mcp_config.json"),
            Zed if self.os == "windows" => (existing(&self.support()?, "Zed")?, "settings.json"),
            Zed => (existing(&self.config()?, "zed")?, "settings.json"),
            Opencode => (existing(&self.config()?, "opencode")?, "opencode.json"),
            Gemini => (existing(self.home()?, ".gemini")?, "settings.json"),
            Copilot => (existing(self.home()?, ".copilot")?, "mcp-config.json"),
            Muse => (existing(&self.config()?, "muse")?, "settings.json"),
            Atomcode => {
                let dir = match &self.atom {
                    Some(base) => existing(base, "")?,
                    None => existing(self.home()?, ".atomcode")?,
                };
                (dir, "mcp.json")
            }
            _ => return Err("invalidPath"),
        };
        let Some(dir) = dir else {
            return Ok(None);
        };
        let path = dir.join(file);
        if client == Opencode && absent(&path)? {
            let jsonc = dir.join("opencode.jsonc");
            if !absent(&jsonc)? {
                return Ok(Some(jsonc));
            }
        }
        Ok(Some(path))
    }

    fn profiles(&self, paths: &mut Vec<Checked<PathBuf>>, folder: &str, prefix: &str, suffix: &str) -> Checked<()> {
        let Some(local) = &self.local else {
            return Ok(());
        };
        let Some(base) = existing(local, folder)? else {
            return Ok(());
        };
        for item in fs::read_dir(base).map_err(|_| "readFailed")? {
            let item = item.map_err(|_| "readFailed")?;
            let name = item.file_name();
            let matches = name.to_string_lossy().get(..prefix.len()).is_some_and(|s| s.eq_ignore_ascii_case(prefix));
            if !matches {
                continue;
            }
            if let Some(dir) = existing(&item.path(), suffix).transpose() {
                paths.push(dir.map(|p| p.join("claude_desktop_config.json")));
            }
        }
        Ok(())
    }

    fn paths(&self, client: Client) -> Vec<Checked<PathBuf>> {
        let mut paths: Vec<_> = self.primary(client).transpose().into_iter().collect();
        if client == ClaudeDesktop && self.os == "windows" {
            for (folder, prefix, suffix) in [
                ("Packages", "Claude_", "LocalCache/Roaming/Claude"),
                ("Claude-Data", "claude_", ""),
            ] {
                if let Err(code) = self.profiles(&mut paths, folder, prefix, suffix) {
                    paths.push(Err(code));
                }
            }
        }
        paths.sort();
        paths.dedup();
        paths
    }
}

fn absent(path: &Path) -> Checked<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(false),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(true),
        Err(_) => Err("readFailed"),
    }
}

#[cfg(windows)]
fn single_link(file: &fs::File) -> bool {
    use std::os::windows::io::{AsRawHandle, RawHandle};
    // BY_HANDLE_FILE_INFORMATION contains DWORDs and three two-DWORD FILETIMEs.
    #[repr(C)]
    struct Information {
        attributes: u32,
        timestamps: [u32; 6],
        volume: u32,
        size: [u32; 2],
        links: u32,
        index: [u32; 2],
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetFileInformationByHandle(handle: RawHandle, info: *mut Information) -> i32;
    }
    let mut info = std::mem::MaybeUninit::<Information>::uninit();
    // The borrowed file owns the handle. The output is initialized only on success.
    unsafe {
        GetFileInformationByHandle(file.as_raw_handle(), info.as_mut_ptr()) != 0 && info.assume_init().links == 1
    }
}

#[cfg(unix)]
fn single_link(file: &fs::File) -> bool {
    use std::os::unix::fs::MetadataExt;
    file.metadata().is_ok_and(|meta| meta.nlink() == 1)
}

struct Snapshot {
    source: fs::File,
    bytes: Vec<u8>,
}

fn snapshot(path: &Path) -> Checked<Option<Snapshot>> {
    if !directory(path.parent().ok_or("invalidPath")?)? {
        return Err("changed");
    }
    if fs::symlink_metadata(path).is_ok_and(|meta| linked(&meta)) {
        return Err("readFailed");
    }
    let Some(source) = open_optional(path)? else {
        return Ok(None);
    };
    if !single_link(&source) {
        return Err("readFailed");
    }
    let bytes = bounded(&source, MAX_CONFIG)?;
    Ok(Some(Snapshot { source, bytes }))
}

fn contents(snapshot: &Option<Snapshot>) -> Option<&[u8]> {
    snapshot.as_ref().map(|file| file.bytes.as_slice())
}

fn replace(path: &Path, before: Option<Snapshot>, bytes: &[u8], check: impl FnOnce() -> bool) -> Checked<()> {
    if bytes.len() as u64 > MAX_CONFIG {
        return Err("tooLarge");
    }
    if let Some(file) = &before {
        backup(path, &file.source, &file.bytes)?;
    }
    let temp = stage_config(path, before.as_ref().map(|file| &file.source), bytes)?;
    if !check() || contents(&snapshot(path)?) != contents(&before) {
        return Err("changed");
    }
    // Windows cannot rename over a file that is still open here.
    let existed = before.is_some();
    drop(before);
    // The mutex covers Oficina CAM only. Another writer can still win between this read and
    // the rename of an existing file. Never retry blindly or restore over the writer's edits.
    if existed {
        temp.persist(path).map_err(|_| "commandFailed")?;
    } else {
        temp.persist_noclobber(path).map_err(|e| {
            if e.error.kind() == io::ErrorKind::AlreadyExists { "changed" } else { "commandFailed" }
        })?;
    }
    if contents(&snapshot(path).map_err(|_| "verificationFailed")?) != Some(bytes) {
        return Err("verificationFailed");
    }
    Ok(())
}

fn update(root: &Path, path: &Path, client: Client, action: Action, command: &str) -> Checked<State> {
    if !root.is_absolute() || !Path::new(command).is_absolute() {
        return Err("invalidPath");
    }
    let mut record = read_record(root)?;
    let id: String = Sha256::digest(path.as_os_str().as_encoded_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    let paths = record.files.entry(client).or_default();
    let old = paths.get(&id).map(String::as_str);
    let before = snapshot(path)?;
    let disconnect = action == Action::Disconnect;
    let plan = jsonc::plan(contents(&before), client, command, old, disconnect)?;
    if action == Action::Status || plan.state == State::Foreign {
        return Ok(plan.state);
    }
    let repairable = || old.is_some_and(|exe| matches!(Path::new(exe).try_exists(), Ok(false)));
    if action == Action::Repair && (plan.state != State::Outdated || !repairable()) {
        return Ok(plan.state);
    }
    let expected = if disconnect { State::Disconnected } else { State::Connected };
    if plan.state != expected {
        let verified = jsonc::plan(Some(&plan.bytes), client, command, old, false)?;
        if verified.state != expected {
            return Err("verificationFailed");
        }
        replace(path, before, &plan.bytes, || action != Action::Repair || repairable())?;
    } else if !disconnect || old.is_none() {
        return Ok(expected);
    }
    if disconnect {
        paths.remove(&id);
        if paths.is_empty() {
            record.files.remove(&client);
        }
    } else {
        paths.insert(id, command.to_owned());
    }
    save_record(root, &record)?;
    Ok(expected)
}

pub(super) fn apply(root: &Path, client: Client, action: Action, roots: &Roots, command: Checked<String>) -> Report {
    let mut available = None;
    let mut blocked = None;
    for path in roots.paths(client) {
        let result = path.and_then(|p| update(root, &p, client, action, command.as_deref().map_err(|e| *e)?));
        match result {
            Err(code) => blocked = Some(Err(code)),
            Ok(State::Foreign) => {
                blocked.get_or_insert(Ok(State::Foreign));
            }
            Ok(state) => {
                available = Some(match available {
                    Some(State::Outdated) => State::Outdated,
                    Some(State::Disconnected) if state == State::Connected => State::Disconnected,
                    _ => state,
                });
            }
        }
    }
    if let Some(problem) = blocked {
        let mut report = Report::from(problem);
        report.available = available;
        return report;
    }
    Ok(available.unwrap_or(State::NotFound)).into()
}

#[cfg(test)]
pub(super) mod tests;
