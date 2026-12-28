//! User-scoped registration for the desktop stdio bridge.
mod files;
mod jsonc;

use crate::storage::{atomic_write, stage_write};
use serde::{de::{DeserializeSeed, IgnoredAny, MapAccess, Visitor}, Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    env, fs,
    io::{self, BufReader, Read},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{mpsc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::Manager;

const NAME: &str = "oficina-cam";
const BRIDGE: &str = "--mcp-bridge";
const RECORD: &str = "mcp-clients.json";
#[cfg(test)]
const BACKUP: &str = "config.toml.oficina-cam.bak";
const MAX_OUTPUT: u64 = 256 * 1024;
const MAX_CONFIG: u64 = 8 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(15);
static LANE: Mutex<()> = Mutex::new(());
pub(crate) type Checked<T> = Result<T, &'static str>;
type Record = BTreeMap<Client, String>;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, Eq, PartialEq, Ord, PartialOrd)]
#[serde(rename_all = "camelCase")]
pub enum Client {
    Codex,
    Claude,
    ClaudeDesktop,
    Cursor,
    Vscode,
    Windsurf,
    Zed,
    Opencode,
    Gemini,
    Copilot,
    Muse,
    Atomcode,
}

#[derive(Default, Deserialize, Serialize)]
struct Registrations {
    // Keep the step 2 keys at the top level. File clients may have several independent installations.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    files: BTreeMap<Client, BTreeMap<String, String>>,
    #[serde(flatten)]
    cli: Record,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum State {
    NotFound,
    Disconnected,
    Connected, // Configured, independent of live sessions and server availability.
    Outdated,
    Foreign,
    Error,
}

#[derive(Serialize)]
pub struct Report {
    state: State,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<&'static str>,
    // With a blocked profile, expose the remaining profiles' collective action separately.
    #[serde(skip_serializing_if = "Option::is_none")]
    available: Option<State>,
}

impl From<Checked<State>> for Report {
    fn from(result: Checked<State>) -> Self {
        match result {
            Ok(state) => Self { state, error: None, available: None },
            Err(code) => Self { state: State::Error, error: Some(code), available: None },
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Action {
    Status,
    Connect,
    Disconnect,
    Repair,
}

fn bridge_command(current: &Path, image: Option<&Path>, system: &str) -> Checked<String> {
    let mut path = current;
    if system == "linux" {
        if let Some(file) = image.filter(|p| p.is_absolute() && p.is_file()) {
            path = file;
        } else if current.iter().any(|part| part.to_string_lossy().starts_with(".mount_")) {
            return Err("temporaryLocation");
        }
    }
    if system == "macos" && (path.starts_with("/Volumes") || path.iter().any(|part| part == "AppTranslocation")) {
        return Err("temporaryLocation");
    }
    let text = path.to_str().ok_or("invalidPath")?;
    if system == "windows" {
        if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
            return Ok(format!(r"\\{unc}"));
        }
        return Ok(text.strip_prefix(r"\\?\").unwrap_or(text).to_owned());
    }
    Ok(text.to_owned())
}

fn current_command() -> Checked<String> {
    let exe = env::current_exe().map_err(|_| "invalidPath")?;
    let image = env::var_os("APPIMAGE").map(PathBuf::from);
    let command = bridge_command(&exe, image.as_deref(), env::consts::OS)?;
    if !Path::new(&command).is_absolute() || command.chars().any(char::is_control) {
        return Err("invalidPath");
    }
    Ok(command)
}

fn config_file(client: Client) -> Checked<PathBuf> {
    let (variable, fallback, file) = match client {
        Client::Codex => ("CODEX_HOME", ".codex", "config.toml"),
        Client::Claude => ("CLAUDE_CONFIG_DIR", "", ".claude.json"),
        _ => return Err("invalidPath"),
    };
    let dir = match env::var_os(variable) {
        Some(value) => PathBuf::from(value),
        None => dirs::home_dir().ok_or("invalidPath")?.join(fallback),
    };
    if !dir.is_absolute() {
        return Err("invalidPath");
    }
    Ok(dir.join(file))
}

pub(crate) fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<_> = env::split_paths(&env::var_os("PATH").unwrap_or_default()).collect();
    if let Some(home) = dirs::home_dir() {
        for bin in [".local/bin", ".npm-global/bin", ".npm/bin", ".codex/bin", ".claude/local"] {
            dirs.push(home.join(bin));
        }
    }
    if let Some(prefix) = env::var_os("NPM_CONFIG_PREFIX") {
        let prefix = PathBuf::from(prefix);
        dirs.push(if cfg!(windows) { prefix } else { prefix.join("bin") });
    }
    #[cfg(windows)]
    for (key, folder) in [
        ("APPDATA", "npm"),
        ("LOCALAPPDATA", "Microsoft/WinGet/Links"),
        ("LOCALAPPDATA", "Programs/Claude"),
        ("LOCALAPPDATA", "Programs/Codex"),
        ("ProgramFiles", "nodejs"),
    ] {
        if let Some(dir) = env::var_os(key) {
            dirs.push(PathBuf::from(dir).join(folder));
        }
    }
    #[cfg(unix)]
    for bin in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/home/linuxbrew/.linuxbrew/bin"] {
        dirs.push(PathBuf::from(bin));
    }
    dirs
}

fn executable(path: &Path) -> bool {
    let Ok(info) = path.metadata() else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if info.permissions().mode() & 0o111 == 0 {
            return false;
        }
    }
    info.is_file()
}

fn find_program(client: Client, dirs: &[PathBuf]) -> Option<PathBuf> {
    let base = match client {
        Client::Codex => "codex",
        Client::Claude => "claude",
        _ => return None,
    };
    locate(base, dirs)
}

pub(crate) fn locate(base: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    let cwd = env::current_dir().ok()?.canonicalize().ok()?;
    let extensions: &[&str] = if cfg!(windows) { &[".exe", ".cmd"] } else { &[""] };
    for ext in extensions {
        let name = format!("{base}{ext}");
        for dir in dirs.iter().filter(|dir| dir.is_absolute()) {
            let path = dir.join(&name);
            if executable(&path) && dir.canonicalize().is_ok_and(|p| p != cwd) {
                return Some(path);
            }
        }
    }
    None
}

pub(crate) struct Output {
    pub(crate) code: Option<i32>,
    pub(crate) stdout: Vec<u8>,
    pub(crate) stderr: Vec<u8>,
}

pub(crate) fn bounded(reader: impl Read, limit: u64) -> Checked<Vec<u8>> {
    let mut bytes = Vec::new();
    reader.take(limit + 1).read_to_end(&mut bytes).map_err(|_| "readFailed")?;
    if bytes.len() as u64 > limit {
        return Err("tooLarge");
    }
    Ok(bytes)
}

fn capture(pipe: impl Read + Send + 'static) -> Checked<mpsc::Receiver<Checked<Vec<u8>>>> {
    let (sender, receiver) = mpsc::channel();
    thread::Builder::new().spawn(move || {
        let _ = sender.send(bounded(pipe, MAX_OUTPUT));
    }).map_err(|_| "commandFailed")?;
    Ok(receiver)
}

// Include npm launchers and their children in the deadline.
#[cfg(unix)]
fn terminate(child: &mut Child) {
    unsafe extern "C" {
        fn kill(pid: i32, signal: i32) -> i32;
    }
    // The command started its own process group.
    unsafe { kill(-(child.id() as i32), 9) };
}

#[cfg(windows)]
#[path = "process_job.rs"]
mod job;

pub(crate) struct Process {
    pub(crate) child: Child,
    #[cfg(windows)]
    job: std::os::windows::io::OwnedHandle,
    #[cfg(unix)]
    guard: Option<Child>,
}

#[cfg(unix)]
fn watchdog() -> Checked<Child> {
    use std::os::unix::process::CommandExt;
    let mut command = Command::new(env::current_exe().map_err(|_| "commandFailed")?);
    #[cfg(not(test))]
    command.arg("--panel-watchdog");
    #[cfg(test)]
    command.args(["--exact", "mcp_clients::tests::watchdog_fixture", "--ignored"]);
    command.process_group(0).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null())
        .spawn().map_err(|_| "commandFailed")
}

// The only thing this process can target is its own dedicated process group.
// Its stdin has exactly one writer, held by the desktop process.
#[cfg(unix)]
pub fn panel_watchdog() -> i32 {
    unsafe extern "C" {
        fn getpgrp() -> i32;
        fn kill(pid: i32, signal: i32) -> i32;
    }
    if unsafe { getpgrp() } != std::process::id() as i32 {
        return 2;
    }
    let _ = io::copy(&mut io::stdin().lock(), &mut io::sink());
    unsafe { kill(0, 9) };
    1
}

impl Process {
    pub(crate) fn spawn(mut command: Command, interactive: bool) -> Checked<Self> {
        #[cfg(unix)]
        let mut guard = if interactive { Some(watchdog()?) } else { None };
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(guard.as_ref().map_or(0, |child| child.id() as i32));
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // Attach before the npm launcher can spawn any descendants.
            command.creation_flags(0x08000000 | 0x00000004);
        }
        let stdin = if interactive { Stdio::piped() } else { Stdio::null() };
        let result = command.stdin(stdin).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn();
        #[cfg(unix)]
        {
            if result.is_err() {
                if let Some(leader) = guard.as_mut() {
                    terminate(leader);
                    let _ = leader.wait();
                }
            }
            Ok(Self { child: result.map_err(|_| "commandFailed")?, guard })
        }
        #[cfg(windows)]
        {
            let mut child = result.map_err(|_| "commandFailed")?;
            let Some(job) = job::attach(&child) else {
                let _ = child.kill();
                let _ = child.wait();
                return Err("commandFailed");
            };
            Ok(Self { child, job })
        }
    }

    pub(crate) fn terminate(&mut self) {
        #[cfg(unix)]
        if let Some(leader) = self.guard.as_mut() {
            terminate(leader);
            let _ = leader.wait();
        } else {
            terminate(&mut self.child);
        }
        #[cfg(windows)]
        job::terminate(&self.job);
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub(crate) fn execute(command: Command, timeout: Duration) -> Checked<Output> {
    let deadline = Instant::now() + timeout;
    let mut process = Process::spawn(command, false)?;
    let child = &mut process.child;
    let result = (|| {
        let stdout = capture(child.stdout.take().ok_or("commandFailed")?)?;
        let stderr = capture(child.stderr.take().ok_or("commandFailed")?)?;
        // Keep the child ID reserved until both pipes close or we kill the group.
        let remaining = || deadline.saturating_duration_since(Instant::now());
        let stdout = stdout.recv_timeout(remaining()).map_err(|_| "timeout")??;
        let stderr = stderr.recv_timeout(remaining()).map_err(|_| "timeout")??;
        let status = loop {
            if Instant::now() >= deadline {
                return Err("timeout");
            }
            if let Some(status) = child.try_wait().map_err(|_| "commandFailed")? {
                break status;
            }
            thread::sleep(Duration::from_millis(15));
        };
        Ok(Output { code: status.code(), stdout, stderr })
    })();
    if result.is_err() {
        process.terminate();
    }
    result
}

fn run(program: &Path, root: &Path, args: &[&str]) -> Checked<Output> {
    execute(checked_command(program, root, args)?, TIMEOUT)
}

fn validate_path(program: &Path, root: &Path, args: &[&str]) -> Checked<()> {
    if !program.is_absolute() || !root.is_absolute() || program.to_str().is_none_or(|s| s.chars().any(char::is_control)) {
        return Err("invalidPath");
    }
    #[cfg(windows)]
    if program.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("cmd")) {
        let unsafe_char = |s: &str| s.contains(['%', '!', '"', '\r', '\n']);
        if unsafe_char(program.to_str().ok_or("invalidPath")?) || args.iter().any(|s| unsafe_char(s)) {
            return Err("invalidPath");
        }
    }
    #[cfg(unix)]
    let _ = args;
    Ok(())
}

pub(crate) fn checked_command(program: &Path, root: &Path, args: &[&str]) -> Checked<Command> {
    validate_path(program, root, args)?;
    let mut command = Command::new(program);
    let path = env::var_os("PATH").unwrap_or_default();
    let dir = program.parent().ok_or("invalidPath")?;
    let bins = std::iter::once(dir.to_owned()).chain(env::split_paths(&path).filter(|p| p.is_absolute()));
    command.env("PATH", env::join_paths(bins).map_err(|_| "invalidPath")?);
    // Keep Rust's batch argument escaping. Never construct a shell command.
    command.current_dir(root).args(args);
    Ok(command)
}

fn open_optional(path: &Path) -> Checked<Option<fs::File>> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => fs::File::open(path).map(Some).map_err(|_| "readFailed"),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        _ => Err("readFailed"),
    }
}

fn read_record(root: &Path) -> Checked<Registrations> {
    let Some(file) = open_optional(&root.join(RECORD))? else {
        return Ok(Registrations::default());
    };
    let bytes = bounded(file, MAX_OUTPUT)?;
    let record: Registrations = serde_json::from_slice(&bytes).map_err(|_| "invalidRecord")?;
    let mut commands = record.cli.values().chain(record.files.values().flat_map(|paths| paths.values()));
    if commands.any(|value| !Path::new(value).is_absolute() || value.chars().any(char::is_control)) {
        return Err("invalidRecord");
    }
    Ok(record)
}

fn save_record(root: &Path, record: &Registrations) -> Checked<()> {
    let bytes = serde_json::to_vec(record).map_err(|_| "invalidRecord")?;
    if bytes.len() as u64 > MAX_OUTPUT {
        return Err("recordFailed");
    }
    atomic_write(&root.join(RECORD), &bytes).map_err(|_| "recordFailed")
}

// Windows Permissions only carries the read-only flag. Copy the DACL before writing any bytes.
#[cfg(windows)]
fn copy_dacl(source: &fs::File, target: &Path) -> Checked<()> {
    use std::ffi::c_void;
    use std::os::windows::{fs::OpenOptionsExt, io::{AsRawHandle, RawHandle}};
    const DACL: u32 = 0x0004;
    const WRITE_DAC: u32 = 0x0004_0000;
    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn GetKernelObjectSecurity(file: RawHandle, flags: u32, data: *mut c_void, size: u32, needed: *mut u32) -> i32;
        fn SetKernelObjectSecurity(file: RawHandle, flags: u32, data: *mut c_void) -> i32;
    }
    let mut size = 0;
    let handle = source.as_raw_handle();
    unsafe { GetKernelObjectSecurity(handle, DACL, std::ptr::null_mut(), 0, &mut size) };
    if size == 0 || size > 1024 * 1024 {
        return Err("backupFailed");
    }
    let mut descriptor = vec![0u32; (size as usize).div_ceil(4)];
    let data = descriptor.as_mut_ptr().cast::<c_void>();
    // The self-relative descriptor stays alive through both calls.
    if unsafe { GetKernelObjectSecurity(handle, DACL, data, size, &mut size) } == 0 {
        return Err("backupFailed");
    }
    let dest = fs::OpenOptions::new().write(true).access_mode(WRITE_DAC).open(target).map_err(|_| "backupFailed")?;
    if unsafe { SetKernelObjectSecurity(dest.as_raw_handle(), DACL, data) } == 0 {
        return Err("backupFailed");
    }
    Ok(())
}

fn stage_config(path: &Path, source: Option<&fs::File>, bytes: &[u8]) -> Checked<tempfile::NamedTempFile> {
    stage_write(path, bytes, |temp| {
        if let Some(file) = source {
            #[cfg(windows)]
            copy_dacl(file, temp.path()).map_err(String::from)?;
            let permissions = file.metadata().map_err(|_| "backupFailed")?.permissions();
            temp.as_file().set_permissions(permissions).map_err(|_| "backupFailed")?;
        }
        Ok(())
    }).map_err(|_| "backupFailed")
}

fn backup(path: &Path, source: &fs::File, original: &[u8]) -> Checked<()> {
    let mut name = path.file_name().ok_or("invalidPath")?.to_owned();
    name.push(".oficina-cam.bak");
    let target = path.with_file_name(name);
    match fs::symlink_metadata(&target) {
        Ok(meta) if meta.is_file() => return Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        _ => return Err("backupFailed"),
    }
    let temp = stage_config(path, Some(source), original)?;
    temp.persist_noclobber(target).map_err(|_| "backupFailed")?;
    Ok(())
}

// Traverse just two object keys. Skip account data and unrelated servers in the stream.
struct ClaudeField(&'static str);

impl<'de> DeserializeSeed<'de> for ClaudeField {
    type Value = Option<Value>;

    fn deserialize<D: serde::Deserializer<'de>>(self, input: D) -> Result<Self::Value, D::Error> {
        input.deserialize_map(self)
    }
}

impl<'de> Visitor<'de> for ClaudeField {
    type Value = Option<Value>;

    fn expecting(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        out.write_str("an object")
    }

    fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
        let mut found = false;
        let mut entry = None;
        while let Some(key) = map.next_key::<String>()? {
            if key != self.0 {
                map.next_value::<IgnoredAny>()?;
                continue;
            }
            if found {
                return Err(serde::de::Error::duplicate_field(self.0));
            }
            found = true;
            entry = if self.0 == NAME {
                Some(map.next_value::<Value>()?) // Explicit null still occupies the name.
            } else {
                map.next_value_seed(ClaudeField(NAME))?
            };
        }
        Ok(entry)
    }
}

fn claude_entry(path: &Path) -> Checked<Option<Value>> {
    let Some(file) = open_optional(path)? else {
        return Ok(None);
    };
    if file.metadata().map_err(|_| "readFailed")?.len() > MAX_CONFIG {
        return Err("tooLarge");
    }
    let mut reader = BufReader::new(file).take(MAX_CONFIG + 1);
    let parsed = {
        let mut input = serde_json::Deserializer::from_reader(&mut reader);
        ClaudeField("mcpServers").deserialize(&mut input).and_then(|entry| input.end().map(|_| entry))
    };
    if reader.limit() == 0 {
        return Err("tooLarge");
    }
    parsed.map_err(|_| "invalidConfig")
}

fn codex_entry(output: Output) -> Checked<Option<Value>> {
    if output.code == Some(1) {
        let message = std::str::from_utf8(&output.stderr).map_err(|_| "commandFailed")?;
        let last = message.trim().lines().last().unwrap_or("");
        if last.strip_prefix("Error: ").unwrap_or(last) == "No MCP server named 'oficina-cam' found." {
            return Ok(None);
        }
    }
    if output.code != Some(0) {
        return Err("commandFailed");
    }
    let mut data: Value = serde_json::from_slice(&output.stdout).map_err(|_| "invalidResponse")?;
    if !data["transport"].is_object() || !data["enabled"].is_boolean() {
        return Err("invalidResponse");
    }
    if data["enabled"] != true || data.get("name").is_some_and(|v| v != NAME) {
        return Ok(Some(Value::Null));
    }
    // Reject custom timeouts and tool restrictions as well as transport edits.
    for key in ["startup_timeout_sec", "tool_timeout_sec", "enabled_tools", "disabled_tools"] {
        if !data[key].is_null() && data[key] != json!([]) {
            return Ok(Some(Value::Null));
        }
    }
    Ok(Some(data["transport"].take()))
}

fn matches_command(entry: &Value, command: &str) -> bool {
    let Some(fields) = entry.as_object() else {
        return false;
    };
    entry["type"] == "stdio" && entry["command"] == command && entry["args"] == json!([BRIDGE])
        && fields.iter().all(|(key, value)| match key.as_str() {
            "type" | "command" | "args" => true,
            "env" => value.is_null() || value == &json!({}),
            "env_vars" => value.is_null() || value == &json!([]),
            "cwd" => value.is_null(),
            _ => false,
        })
}

struct Installation<'a> {
    client: Client,
    root: &'a Path,
    config: &'a Path,
    command: &'a str,
    invoke: &'a dyn Fn(&[&str]) -> Checked<Output>,
}

impl Installation<'_> {
    fn inspect(&self, record: &Record) -> Checked<State> {
        let entry = match self.client {
            Client::Codex => codex_entry((self.invoke)(&["mcp", "get", NAME, "--json"])?)?,
            Client::Claude => claude_entry(self.config)?,
            _ => return Err("invalidPath"),
        };
        let Some(entry) = entry else {
            return Ok(State::Disconnected);
        };
        if matches_command(&entry, self.command) {
            return Ok(State::Connected);
        }
        if record.get(&self.client).is_some_and(|old| matches_command(&entry, old)) {
            return Ok(State::Outdated);
        }
        Ok(State::Foreign)
    }

    fn write(&self, add: bool) -> Checked<()> {
        let mut args = vec!["mcp", if add { "add" } else { "remove" }];
        if self.client == Client::Claude {
            args.extend(["--scope", "user"]);
        }
        args.push(NAME);
        if add {
            args.extend(["--", self.command, BRIDGE]);
        }
        if (self.invoke)(&args)?.code != Some(0) {
            return Err("commandFailed");
        }
        Ok(())
    }

    fn snapshot(&self) -> Checked<Option<Vec<u8>>> {
        if self.client == Client::Claude {
            return Ok(None);
        }
        open_optional(self.config)?.map(|file| bounded(file, MAX_CONFIG)).transpose()
    }

    fn apply(&self, action: Action) -> Checked<State> {
        let mut registrations = read_record(self.root)?;
        let record = &mut registrations.cli;
        let state = self.inspect(record)?;
        if action == Action::Status || state == State::Foreign {
            return Ok(state);
        }
        if action == Action::Repair && (state != State::Outdated || !missing(record, self.client)) {
            return Ok(state);
        }
        let add = action != Action::Disconnect;
        let expected = if add { State::Connected } else { State::Disconnected };
        if state == expected {
            if !add && record.remove(&self.client).is_some() {
                save_record(self.root, &registrations)?;
            }
            return Ok(state);
        }

        // Codex add silently replaces an existing name. Detect edits during get and backup.
        let before = self.snapshot()?;
        if self.client == Client::Codex {
            if let Some(file) = open_optional(self.config)? {
                backup(self.config, &file, before.as_deref().ok_or("changed")?)?;
            }
        }
        if self.inspect(record)? != state || self.snapshot()? != before {
            return Err("changed");
        }
        drop(before);
        if action == Action::Repair && !missing(record, self.client) {
            return Err("changed");
        }
        if add && self.client == Client::Claude && state == State::Outdated {
            self.write(false)?;
            if self.inspect(record)? != State::Disconnected {
                return Err("changed");
            }
        }
        self.write(add)?;
        let after = self.snapshot()?;
        if self.inspect(record)? != expected || self.snapshot()? != after {
            return Err("verificationFailed");
        }
        // Only record the requested command, never a path read from the CLI.
        if add {
            record.insert(self.client, self.command.to_owned());
        } else {
            record.remove(&self.client);
        }
        save_record(self.root, &registrations)?;
        Ok(expected)
    }
}

fn missing(record: &Record, client: Client) -> bool {
    record.get(&client).is_some_and(|old| matches!(Path::new(old).try_exists(), Ok(false)))
}

fn repair_candidates(root: &Path) -> Vec<Client> {
    let record = read_record(root).unwrap_or_default();
    let cli = record.cli.keys().copied().filter(|&client| missing(&record.cli, client));
    let files = record.files.iter().filter_map(|(&client, paths)| {
        paths.values().any(|old| matches!(Path::new(old).try_exists(), Ok(false))).then_some(client)
    });
    cli.chain(files).collect()
}

fn operate(root: &Path, client: Client, action: Action, program: Option<&Path>, command: Checked<String>) -> Checked<State> {
    let Some(program) = program else {
        return Ok(State::NotFound);
    };
    let command = command?;
    if !Path::new(&command).is_absolute() {
        return Err("invalidPath");
    }
    // Validate before removing an outdated Claude entry.
    validate_path(program, root, &[&command])?;
    let config = config_file(client)?;
    Installation {
        client,
        root,
        config: &config,
        command: &command,
        invoke: &|args| run(program, root, args),
    }.apply(action)
}

fn attempt(root: &Path, client: Client, action: Action) -> Report {
    if !matches!(client, Client::Codex | Client::Claude) {
        return files::apply(root, client, action, &files::Roots::system(), current_command());
    }
    let program = find_program(client, &search_dirs());
    operate(root, client, action, program.as_deref(), current_command()).into()
}

pub fn repair_on_startup(root: PathBuf) {
    let _task = tauri::async_runtime::spawn_blocking(move || {
        let Ok(_guard) = LANE.lock() else {
            return;
        };
        for client in repair_candidates(&root) {
            let _ = attempt(&root, client, Action::Repair);
        }
    });
}

async fn serialized<T: Send + 'static>(
    app: tauri::AppHandle,
    work: impl FnOnce(&Path) -> T + Send + 'static,
) -> Checked<T> {
    tauri::async_runtime::spawn_blocking(move || -> Checked<T> {
        let _guard = LANE.lock().map_err(|_| "unavailable")?;
        let root = app.path().app_data_dir().map_err(|_| "unavailable")?;
        Ok(work(&root))
    }).await.map_err(|_| "unavailable")?
}

#[tauri::command]
pub async fn mcp_clients_status(app: tauri::AppHandle) -> Checked<BTreeMap<Client, Report>> {
    serialized(app, |root| {
        [Client::Codex, Client::Claude].into_iter().chain(files::CLIENTS)
            .map(|client| (client, attempt(root, client, Action::Status))).collect()
    }).await
}

#[tauri::command]
pub async fn mcp_client_connect(app: tauri::AppHandle, client: Client) -> Checked<Report> {
    serialized(app, move |root| attempt(root, client, Action::Connect)).await
}

#[tauri::command]
pub async fn mcp_client_disconnect(app: tauri::AppHandle, client: Client) -> Checked<Report> {
    serialized(app, move |root| attempt(root, client, Action::Disconnect)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    use Client::{Claude, Codex};
    use State::{Connected, Disconnected, Foreign, NotFound, Outdated};

    #[cfg(unix)]
    #[test]
    #[ignore = "watchdog subprocess only"]
    fn watchdog_fixture() {
        std::process::exit(panel_watchdog());
    }

    fn folder() -> tempfile::TempDir {
        tempfile::Builder::new().prefix("Oficina peça ").tempdir().unwrap()
    }

    fn entry(command: &str) -> Value {
        json!({"type":"stdio","command":command,"args":[BRIDGE],"env":{}})
    }

    fn output(code: i32, text: &str) -> Output {
        Output { code: Some(code), stdout: text.as_bytes().to_vec(), stderr: b"private diagnostic".to_vec() }
    }

    fn get(value: Option<&Value>) -> Output {
        if let Some(server) = value {
            return output(0, &json!({"enabled":true,"transport":server}).to_string());
        }
        let mut missing = output(1, "");
        missing.stderr = b"Warning\nError: No MCP server named 'oficina-cam' found.\r\n".to_vec();
        missing
    }

    fn seed_claude(path: &Path, value: Value) {
        let data = json!({"account":"private","mcpServers":{"oficina-cam":value,"other":{"secret":"private"}}});
        fs::write(path, data.to_string()).unwrap();
    }

    #[test]
    fn fixed_codes_and_closed_client_names() {
        assert!(serde_json::from_str::<Client>(r#""claude --help""#).is_err());
        assert!(serde_json::from_str::<Client>(r#"{"codex":"file"}"#).is_err());
        assert_eq!(serde_json::from_str::<Client>(r#""codex""#).unwrap(), Codex);
        let root = folder();
        for client in [Codex, Claude] {
            let result = operate(root.path(), client, Action::Status, None, Err("invalidPath"));
            assert_eq!(result, Ok(NotFound));
            assert_eq!(serde_json::to_value(Report::from(result)).unwrap(), json!({"state":"notFound"}));
        }
        assert_eq!(serde_json::to_value(Report::from(Ok(Foreign))).unwrap(), json!({"state":"foreign"}));
    }

    #[test]
    fn search_and_executable_paths() {
        let temp = folder();
        let root = temp.path();
        let dirs = [PathBuf::from("."), PathBuf::new(), root.to_owned()];
        assert!(find_program(Codex, &dirs).is_none());
        let program = root.join(if cfg!(windows) { "codex.exe" } else { "codex" });
        fs::write(&program, "").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&program, fs::Permissions::from_mode(0o700)).unwrap();
        }
        #[cfg(windows)]
        fs::write(root.join("codex.cmd"), "").unwrap();
        assert_eq!(find_program(Codex, &dirs), Some(program));
        let image = root.join("Máquina 1.AppImage");
        let mount = root.join(".mount_Ofic123/usr/bin/oficina");
        assert_eq!(bridge_command(&mount, None, "linux"), Err("temporaryLocation"));
        assert_eq!(bridge_command(&mount, Some(&image), "linux"), Err("temporaryLocation"));
        fs::write(&image, "").unwrap();
        assert_eq!(bridge_command(&mount, Some(&image), "linux").unwrap(), image.to_str().unwrap());
        assert_eq!(bridge_command(&image, None, "linux").unwrap(), image.to_str().unwrap());
        for path in ["/private/var/folders/x/AppTranslocation/id/d/Oficina.app", "/Volumes/Oficina/Oficina.app"] {
            assert_eq!(bridge_command(Path::new(path), None, "macos"), Err("temporaryLocation"));
        }
        for (path, clean) in [(r"\\?\C:\p\a.exe", r"C:\p\a.exe"), (r"\\?\UNC\host\a\b", r"\\host\a\b")] {
            assert_eq!(bridge_command(Path::new(path), None, "windows").unwrap(), clean);
        }
    }

    #[test]
    fn codex_round_trip_backup_and_moved_app() {
        let temp = folder();
        let root = temp.path();
        let file = root.join("config.toml");
        let old = root.join("antigo.exe");
        let new = root.join("versão nova.exe");
        fs::write(&old, "").unwrap();
        fs::write(&file, "# original").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&file, fs::Permissions::from_mode(0o640)).unwrap();
        }
        let server = RefCell::new(None);
        let writes = Cell::new(0);
        let invoke = |args: &[&str]| {
            if args == ["mcp", "get", NAME, "--json"] {
                return Ok(get(server.borrow().as_ref()));
            }
            assert_eq!(fs::read_to_string(root.join(BACKUP)).unwrap(), "# original");
            writes.set(writes.get() + 1);
            if args[1] == "add" {
                assert_eq!(args, ["mcp", "add", NAME, "--", args[4], BRIDGE]);
                server.replace(Some(entry(args[4])));
            } else {
                assert_eq!(args, ["mcp", "remove", NAME]);
                server.replace(None);
            }
            fs::write(&file, "# changed").unwrap();
            Ok(output(0, ""))
        };
        let mut app = Installation { client: Codex, root, config: &file, command: old.to_str().unwrap(), invoke: &invoke };
        assert!(repair_candidates(root).is_empty());
        assert_eq!(app.apply(Action::Status), Ok(Disconnected));
        assert!(!root.join(BACKUP).exists());
        assert_eq!(app.apply(Action::Connect), Ok(Connected));
        assert_eq!(app.apply(Action::Connect), Ok(Connected));
        assert_eq!(writes.get(), 1);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(root.join(BACKUP).metadata().unwrap().permissions().mode() & 0o777, 0o640);
        }
        app.command = new.to_str().unwrap();
        assert!(repair_candidates(root).is_empty());
        assert_eq!(app.apply(Action::Status), Ok(Outdated));
        assert_eq!(app.apply(Action::Repair), Ok(Outdated));
        assert_eq!(writes.get(), 1);
        fs::remove_file(&old).unwrap();
        assert_eq!(repair_candidates(root), vec![Codex]);
        assert_eq!(app.apply(Action::Repair), Ok(Connected));
        assert_eq!(read_record(root).unwrap().cli[&Codex], app.command);
        assert_eq!(writes.get(), 2);
        assert_eq!(app.apply(Action::Disconnect), Ok(Disconnected));
        assert_eq!(app.apply(Action::Disconnect), Ok(Disconnected));
        assert_eq!(writes.get(), 3);
        assert!(read_record(root).unwrap().cli.is_empty());
        assert_eq!(fs::read_to_string(root.join(BACKUP)).unwrap(), "# original");
    }

    #[test]
    fn edited_entries_are_foreign_even_with_a_record() {
        let temp = folder();
        let root = temp.path();
        let config = root.join(".claude.json");
        let command = root.join("Oficina.exe");
        let command = command.to_str().unwrap();
        let cli = Record::from([(Claude, command.to_owned())]);
        save_record(root, &Registrations { cli, ..Default::default() }).unwrap();
        let invoke = |_: &[&str]| -> Checked<Output> { panic!("foreign entry must not run a command") };
        let mut app = Installation { client: Claude, root, config: &config, command, invoke: &invoke };
        for (key, value) in [
            ("type", json!("http")),
            ("command", json!("private")),
            ("args", json!([BRIDGE,"private"])),
            ("cwd", json!("private")),
            ("env", json!({"KEY":"private"})),
            ("env_vars", json!(["private"])),
            ("extra", json!(true)),
        ] {
            let mut changed = entry(command);
            changed[key] = value;
            seed_claude(&config, changed);
            let original = fs::read(&config).unwrap();
            for action in [Action::Status, Action::Connect, Action::Disconnect, Action::Repair] {
                let result = app.apply(action);
                assert_eq!(result, Ok(Foreign));
                assert_eq!(serde_json::to_value(Report::from(result)).unwrap(), json!({"state":"foreign"}));
            }
            assert_eq!(fs::read(&config).unwrap(), original);
        }
        seed_claude(&config, Value::Null);
        assert_eq!(app.apply(Action::Connect), Ok(Foreign));
        app.command = "new";
        assert_eq!(app.apply(Action::Status), Ok(Foreign));
        assert!(!fs::read_to_string(root.join(RECORD)).unwrap().contains("private"));
        assert_eq!(fs::read_dir(root).unwrap().count(), 2);
    }

    #[test]
    fn claude_refresh_checks_the_gap_before_add() {
        let temp = folder();
        let root = temp.path();
        let old = root.join("old");
        let next = root.join("nova máquina");
        let config = root.join(".claude.json");
        let command = next.to_str().unwrap();
        let race = Cell::new(true);
        let invoke = |args: &[&str]| {
            if args[1] == "remove" {
                assert_eq!(args, ["mcp", "remove", "--scope", "user", NAME]);
                if race.get() {
                    seed_claude(&config, entry("private"));
                } else {
                    fs::write(&config, "{}").unwrap();
                }
            } else {
                assert!(!race.get());
                assert_eq!(args, ["mcp", "add", "--scope", "user", NAME, "--", command, BRIDGE]);
                seed_claude(&config, entry(command));
            }
            Ok(output(0, ""))
        };
        let app = Installation { client: Claude, root, config: &config, command, invoke: &invoke };
        seed_claude(&config, entry(old.to_str().unwrap()));
        assert_eq!(app.apply(Action::Repair), Ok(Foreign));
        let record = Record::from([(Claude, old.to_str().unwrap().to_owned())]);
        save_record(root, &Registrations { cli: record.clone(), ..Default::default() }).unwrap();
        assert_eq!(app.apply(Action::Repair), Err("changed"));
        assert_eq!(app.apply(Action::Disconnect), Ok(Foreign));
        assert_eq!(read_record(root).unwrap().cli, record);
        race.set(false);
        seed_claude(&config, entry(old.to_str().unwrap()));
        assert_eq!(app.apply(Action::Repair), Ok(Connected));
        assert_eq!(read_record(root).unwrap().cli[&Claude], command);
        assert_eq!(app.apply(Action::Disconnect), Ok(Disconnected));
        assert!(!root.join(BACKUP).exists());
    }

    #[test]
    fn codex_changes_before_and_after_write_are_never_adopted_or_cleaned_up() {
        let temp = folder();
        let root = temp.path();
        let config = root.join("config.toml");
        let exe = root.join("Oficina");
        let command = exe.to_str().unwrap();
        for action in [Action::Connect, Action::Disconnect] {
            for change_at in [1, 2, 3] {
                let reads = Cell::new(0);
                let writes = Cell::new(0);
                let invoke = |args: &[&str]| {
                    if args[1] != "get" {
                        writes.set(writes.get() + 1);
                        return Ok(output(0, "private"));
                    }
                    reads.set(reads.get() + 1);
                    if reads.get() >= change_at {
                        return Ok(get(Some(&entry("private"))));
                    }
                    if action == Action::Connect {
                        return Ok(get(None));
                    }
                    Ok(get(Some(&entry(command))))
                };
                let app = Installation { client: Codex, root, config: &config, command, invoke: &invoke };
                let result = app.apply(action);
                match change_at {
                    1 => assert_eq!(result, Ok(Foreign)),
                    2 => assert_eq!(result, Err("changed")),
                    _ => assert_eq!(result, Err("verificationFailed")),
                }
                assert_eq!(writes.get(), if change_at == 3 { 1 } else { 0 });
                assert!(!serde_json::to_string(&Report::from(result)).unwrap().contains("private"));
                assert!(!root.join(RECORD).exists());
            }
        }
        fs::write(&config, "# concurrent edit").unwrap();
        let count = Cell::new(0);
        let edit = |args: &[&str]| {
            count.set(count.get() + 1);
            if count.get() == 2 {
                fs::write(&config, "# another edit").unwrap();
            }
            assert_eq!(args[1], "get");
            Ok(get(None))
        };
        let app = Installation { client: Codex, root, config: &config, command, invoke: &edit };
        assert_eq!(app.apply(Action::Connect), Err("changed"));
        let added = Cell::new(false);
        let late_edit = |args: &[&str]| {
            if added.get() {
                assert_eq!(args[1], "get");
                fs::write(&config, "# private").unwrap();
                return Ok(get(Some(&entry(command))));
            }
            if args[1] == "add" {
                added.set(true);
                return Ok(output(0, ""));
            }
            Ok(get(None))
        };
        let app = Installation { client: Codex, root, config: &config, command, invoke: &late_edit };
        assert_eq!(app.apply(Action::Connect), Err("verificationFailed"));
        assert!(!root.join(RECORD).exists());
        assert!(fs::read_to_string(config).unwrap() == "# private");
    }

    #[test]
    fn invalid_config_and_program_errors_are_redacted() {
        let temp = folder();
        let root = temp.path();
        let file = root.join(".claude.json");
        for text in ["{invalid private", "[]", "{}{}", r#"{"mcpServers":[]}"#, r#"{"mcpServers":{},"mcpServers":{}}"#] {
            fs::write(&file, text).unwrap();
            assert_eq!(claude_entry(&file), Err("invalidConfig"));
        }
        let big = fs::File::create(&file).unwrap();
        big.set_len(MAX_CONFIG + 1).unwrap();
        drop(big);
        assert_eq!(claude_entry(&file), Err("tooLarge"));
        for (code, text, reason) in [(0, "private", "invalidResponse"), (0, "{}", "invalidResponse"), (1, "private", "commandFailed")] {
            let invoke = |_: &[&str]| Ok(output(code, text));
            let app = Installation { client: Codex, root, config: &file, command: "cmd", invoke: &invoke };
            let result = app.apply(Action::Connect);
            assert_eq!(result, Err(reason));
            assert_eq!(serde_json::to_value(Report::from(result)).unwrap(), json!({"state":"error","error":reason}));
        }
        let disabled = json!({"transport":entry("cmd"),"enabled":false});
        assert_eq!(codex_entry(output(0, &disabled.to_string())).unwrap(), Some(Value::Null));
    }

    #[test]
    fn process_fixture() {
        match env::var("OFICINA_MCP_PROCESS_FIXTURE").as_deref() {
            Ok("slow") => thread::sleep(Duration::from_secs(30)),
            Ok("fail") => std::process::exit(17),
            Ok("huge") => println!("{}", "x".repeat(MAX_OUTPUT as usize + 1)),
            _ => {}
        }
    }

    #[test]
    fn bounded_process_failure_output_and_timeout() {
        let invoke = |mode: &str, duration| {
            let mut command = Command::new(env::current_exe().unwrap());
            command.args(["--exact", "mcp_clients::tests::process_fixture", "--nocapture"]);
            command.env("OFICINA_MCP_PROCESS_FIXTURE", mode);
            execute(command, duration)
        };
        assert_eq!(invoke("fail", TIMEOUT).unwrap().code, Some(17));
        assert_eq!(invoke("huge", TIMEOUT).err(), Some("tooLarge"));
        let start = Instant::now();
        assert_eq!(invoke("slow", Duration::from_millis(300)).err(), Some("timeout"));
        assert!(start.elapsed() < Duration::from_secs(10));
    }

    #[test]
    #[ignore = "CI only, with isolated CLI installations and fresh configuration directories"]
    fn real_cli() {
        assert_eq!(env::var("CI").as_deref(), Ok("true"));
        let variable = |key: &str| PathBuf::from(env::var_os(key).unwrap());
        let temp = variable("RUNNER_TEMP");
        let root = variable("OFICINA_MCP_TEST");
        assert!(temp.is_absolute() && root.is_absolute());
        assert_eq!(root.parent(), Some(temp.as_path()));
        assert!(root.file_name().unwrap().to_str().unwrap().starts_with("oficina-mcp-"));
        assert!(fs::symlink_metadata(&root).unwrap().is_dir());
        assert_eq!(variable("CODEX_HOME"), root.join("codex"));
        assert_eq!(variable("CLAUDE_CONFIG_DIR"), root.join("claude"));
        let bin = temp.join("oficina-mcp-tools/node_modules/.bin");
        let original = "# keep this comment\n[mcp_servers.other]\ncommand = 'other-command'\n";
        let file = root.join("Oficina peça 1.exe");
        let exe = bridge_command(&file, None, env::consts::OS).unwrap();
        assert!(fs::symlink_metadata(&file).unwrap().is_file());
        let profiles = tempfile::tempdir_in(&root).unwrap();
        files::tests::round_trip(profiles.path(), &exe);
        let other = root.join("another app.exe");
        let foreign = bridge_command(&other, None, env::consts::OS).unwrap();
        for client in [Codex, Claude] {
            let config = config_file(client).unwrap();
            fs::create_dir(config.parent().unwrap()).unwrap();
            let seed = match client {
                Codex => original,
                Claude => r#"{"mcpServers":{"other":{"type":"stdio","command":"other-command","args":[],"env":{}}}}"#,
                _ => unreachable!(),
            };
            fs::write(&config, seed).unwrap();
            let program = find_program(client, std::slice::from_ref(&bin)).expect("missing CI program");
            let apply = |action| operate(&root, client, action, Some(&program), Ok(exe.clone()));
            assert_eq!(apply(Action::Status), Ok(Disconnected));
            assert_eq!(apply(Action::Connect), Ok(Connected));
            assert_eq!(apply(Action::Status), Ok(Connected));
            assert_eq!(apply(Action::Connect), Ok(Connected));
            assert!(read_record(&root).unwrap().cli[&client] == exe);
            assert_eq!(apply(Action::Disconnect), Ok(Disconnected));
            assert_eq!(apply(Action::Status), Ok(Disconnected));
            let contents = fs::read_to_string(&config).unwrap();
            if client == Codex {
                assert!(contents.contains("# keep this comment"));
                assert!(contents.contains("[mcp_servers.other]") && contents.contains("other-command"));
                assert!(fs::read_to_string(config.with_file_name(BACKUP)).unwrap() == original);
            } else {
                let data: Value = serde_json::from_str(&contents).unwrap();
                assert!(data["mcpServers"]["other"]["command"] == "other-command");
                assert!(!config.with_file_name(BACKUP).exists());
            }
            let invoke = |args: &[&str]| run(&program, &root, args);
            let stranger = Installation { client, root: &root, config: &config, command: &foreign, invoke: &invoke };
            stranger.write(true).unwrap();
            let before = fs::read(&config).unwrap();
            assert_eq!(apply(Action::Connect), Ok(Foreign));
            assert_eq!(apply(Action::Disconnect), Ok(Foreign));
            assert!(fs::read(&config).unwrap() == before);
            assert!(read_record(&root).unwrap().cli.is_empty());
        }
    }
}
