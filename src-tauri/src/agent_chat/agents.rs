//! Built-in launch table and adapter-specific isolation settings.
use crate::mcp::panel::Panel;
use crate::mcp_clients::{bounded, checked_command, execute, locate, search_dirs, Checked};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

type Version = [u32; 3];

pub(super) struct Agent {
    pub id: &'static str,
    program: &'static str,
    pub args: &'static [&'static str],
    minimum: Option<(Version, Version)>,
}

pub(super) static CUSTOM: Agent = Agent { id: "custom", program: "", args: &[], minimum: None };

pub(super) const AGENTS: &[Agent] = &[
    Agent { id: "codex", program: "codex-acp", args: &[], minimum: Some(([0, 180, 0], [2, 18, 0])) },
    Agent { id: "claude", program: "claude-agent-acp", args: &[], minimum: Some(([2, 1, 358], [0, 120, 1])) },
    Agent { id: "antigravity", program: "agy", args: &["acp", "--process-per-session"], minimum: None },
    Agent { id: "opencode", program: "opencode", args: &["acp"], minimum: None },
    Agent { id: "vibe", program: "vibe-acp", args: &[], minimum: None },
    Agent { id: "grok", program: "grok", args: &["agent", "stdio"], minimum: None },
    Agent { id: "copilot", program: "copilot", args: &["--acp"], minimum: None },
    Agent { id: "gemini", program: "gemini", args: &["--acp"], minimum: None },
    Agent { id: "qwen", program: "qwen", args: &["--acp"], minimum: None },
    Agent { id: "goose", program: "goose", args: &["acp"], minimum: None },
];

#[derive(Serialize)]
pub(crate) struct Report {
    id: &'static str,
    state: &'static str,
    isolation: &'static str,
}

pub(super) fn private_dir() -> Checked<tempfile::TempDir> {
    let mut builder = tempfile::Builder::new();
    builder.prefix("oficina-chat-");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(fs::Permissions::from_mode(0o700));
    }
    builder.tempdir().map_err(|_| "unavailable")
}

fn version(text: &str) -> Option<Version> {
    let mut parts = text.trim().split('.');
    let version = [parts.next()?.parse().ok()?, parts.next()?.parse().ok()?, parts.next()?.parse().ok()?];
    parts.next().is_none().then_some(version)
}

pub(super) fn command(path: &Path, cwd: &Path, args: &[&str]) -> Checked<Command> {
    let mut cmd = checked_command(path, cwd, args).map_err(|_| "incompatible")?;
    for (key, _) in env::vars_os() {
        let name = key.to_string_lossy().to_ascii_uppercase();
        let nested = name == "CLAUDECODE" || name.starts_with("CLAUDE_CODE_") || name == "CODEX"
            || name.starts_with("CODEX_") && !matches!(name.as_str(), "CODEX_HOME" | "CODEX_API_KEY");
        if nested || matches!(name.as_str(), "INITIAL_AGENT_MODE" | "OFICINA_PANEL_BEARER" | "NODE_OPTIONS" | "NODE_PATH") {
            cmd.env_remove(key);
        }
    }
    Ok(cmd)
}

fn inspect(path: &Path, cwd: &Path, args: &[&str]) -> Option<Vec<u8>> {
    let output = execute(command(path, cwd, args).ok()?, Duration::from_secs(15)).ok()?;
    (output.code == Some(0)).then_some(output.stdout)
}

// npm launchers need not implement --version. Only inspect the matching installed package.
fn adapter_version(program: &str, path: &Path) -> Option<Version> {
    let package = format!("@agentclientprotocol/{program}");
    let dir = path.parent()?;
    let resolved = path.canonicalize().ok()?;
    let manifests = [
        dir.join("node_modules").join(&package),
        dir.join("../lib/node_modules").join(&package),
        dir.join("..").join(&package),
        resolved.parent()?.join(".."),
    ];
    manifests.iter().find_map(|root| {
        let file = fs::File::open(root.join("package.json")).ok()?;
        let bytes = bounded(file, 128 * 1024).ok()?;
        let data: Value = serde_json::from_slice(&bytes).ok()?;
        if data["name"].as_str()? != package {
            return None;
        }
        version(data["version"].as_str()?)
    })
}

fn cli_path(id: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    let path = locate(id, dirs)?;
    #[cfg(windows)]
    if path.extension()?.eq_ignore_ascii_case("cmd") {
        // The adapter spawns the underlying CLI directly and cannot use a batch file as an exe.
        if id != "codex" {
            return None;
        }
        let arch = if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" };
        let target = std::env::consts::ARCH;
        let root = path.parent()?.join("node_modules/@openai/codex/node_modules/@openai");
        let bin = root.join(format!("codex-win32-{arch}/vendor/{target}-pc-windows-msvc/bin"));
        return locate("codex", &[bin]).filter(|p| p.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("exe")));
    }
    Some(path)
}

struct Installation {
    adapter: PathBuf,
    cli: Option<PathBuf>,
}

impl Agent {
    fn discover(&self, cwd: &Path) -> Checked<Installation> {
        let dirs = search_dirs();
        let find = || if self.id == "antigravity" {
            super::antigravity::find(&dirs)
        } else {
            locate(self.program, &dirs)
        };
        let Some((min_cli, min_adapter)) = self.minimum else {
            return Ok(Installation { adapter: find().ok_or("notFound")?, cli: None });
        };
        let cli = cli_path(self.id, &dirs).ok_or("notFound")?;
        let adapter = find().ok_or("adapterMissing")?;
        let current = inspect(&cli, cwd, &["--version"]).and_then(|bytes| {
            let text = std::str::from_utf8(&bytes).ok()?.trim();
            let value = text.strip_prefix("codex-cli ").unwrap_or(text).trim_end_matches(" (Claude Code)");
            version(value)
        });
        if current < Some(min_cli) || adapter_version(self.program, &adapter) < Some(min_adapter) {
            return Err("updateRequired");
        }
        Ok(Installation { adapter, cli: Some(cli) })
    }

    pub(super) fn report(&self, cwd: &Path) -> Report {
        let state = self.discover(cwd).err().unwrap_or("ready");
        let isolation = if self.minimum.is_some() && state == "ready" { "verified" } else { "unverified" };
        Report { id: self.id, state, isolation }
    }

    pub(super) fn check_initialize(&self, result: &Value) -> Checked<()> {
        if result["protocolVersion"] != 1 || result["agentCapabilities"]["mcpCapabilities"]["http"] != true {
            return Err("incompatible");
        }
        if let Some((_, minimum)) = self.minimum {
            if result["agentInfo"]["version"].as_str().and_then(version) < Some(minimum) {
                return Err("updateRequired");
            }
        }
        Ok(())
    }

    pub(super) fn launch(&self, cwd: &Path, panel: &Panel, server: &str) -> Checked<Command> {
        let inspection = private_dir()?;
        let installation = self.discover(inspection.path())?;
        let mut cmd = command(&installation.adapter, cwd, self.args)?;
        if let Some(cli) = installation.cli {
            match self.id {
                "claude" => {
                    cmd.env("CLAUDE_CODE_EXECUTABLE", cli);
                    cmd.env("CLAUDE_CODE_DISABLE_ARTIFACT", "1");
                    cmd.env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1");
                    cmd.env("MCP_TOOL_TIMEOUT", "300000");
                    cmd.env("CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT", "300000");
                }
                "codex" => {
                    let list = inspect(&cli, inspection.path(), &["mcp", "list", "--json"]).ok_or("isolationFailed")?;
                    let config = codex_config(&list, server, &panel.url()).ok_or("isolationFailed")?;
                    cmd.env("CODEX_PATH", cli);
                    cmd.env("INITIAL_AGENT_MODE", "read-only");
                    cmd.env("CODEX_CONFIG", config.to_string());
                    cmd.env("OFICINA_PANEL_BEARER", panel.bearer());
                }
                _ => return Err("incompatible"),
            }
        }
        if fs::read_dir(cwd).map_err(|_| "unavailable")?.next().is_some() {
            return Err("isolationFailed");
        }
        Ok(cmd)
    }
}

#[derive(Deserialize)]
struct Server {
    name: String,
    transport: Transport,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Transport {
    Stdio,
    StreamableHttp { url: String },
}

fn codex_config(bytes: &[u8], server: &str, url: &str) -> Option<Value> {
    let mut servers = serde_json::Map::new();
    for item in serde_json::from_slice::<Vec<Server>>(bytes).ok()? {
        if item.name.is_empty() || item.name == server || servers.contains_key(&item.name) {
            return None;
        }
        let disabled = match item.transport {
            Transport::Stdio => json!({"enabled":false,"command":"disabled"}),
            Transport::StreamableHttp { url } if !url.is_empty() => json!({"enabled":false,"url":url}),
            _ => return None,
        };
        servers.insert(item.name, disabled);
    }
    // Some adapters deduplicate session/new against CODEX_CONFIG. Both entries target the same listener.
    // Codex omits the tool name when it asks to use an MCP tool, so the host would have to deny it.
    // Only this server skips that prompt. Its own gate still authorizes every call.
    servers.insert(server.to_owned(), json!({
        "url":url, "bearer_token_env_var":"OFICINA_PANEL_BEARER", "tool_timeout_sec":300, "default_tools_approval_mode":"approve"
    }));
    let mut features = serde_json::Map::new();
    for feature in [
        "shell_tool", "unified_exec", "view_image", "apps", "hooks", "multi_agent", "plugins", "image_generation",
        "goals", "browser_use", "browser_use_external", "browser_use_full_cdp_access", "computer_use", "in_app_browser",
        "tool_suggest", "sleep_tool", "code_mode_host", "skill_mcp_dependency_install", "remote_plugin", "workspace_dependencies",
    ] {
        features.insert(feature.to_owned(), Value::Bool(false));
    }
    Some(json!({
        "features":features, "mcp_servers":servers, "agents":{"enabled":false}, "web_search":"disabled",
        "approval_policy":"never", "sandbox_mode":"read-only", "project_doc_max_bytes":0
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn isolation_and_version_floors() {
        assert_eq!(AGENTS.len(), 10);
        assert!(AGENTS.iter().any(|a| a.id == "gemini" && a.args == ["--acp"]));
        assert_eq!(AGENTS.iter().filter(|a| a.minimum.is_some()).count(), 2);
        assert!(version("0.120.0") < version("0.120.1"));
        assert!(version("0.120.1-rc").is_none());
        let mut init = json!({
            "protocolVersion":1,"agentCapabilities":{"mcpCapabilities":{"http":true}},"agentInfo":{"version":"2.17.99"}
        });
        assert_eq!(AGENTS[0].check_initialize(&init), Err("updateRequired"));
        init["agentInfo"]["version"] = json!("2.18.0");
        assert!(AGENTS[0].check_initialize(&init).is_ok());
        init["agentCapabilities"] = json!({});
        assert_eq!(AGENTS[0].check_initialize(&init), Err("incompatible"));
    }

    #[test]
    fn server_inventory_must_be_complete() {
        let config = |bytes: &[u8]| codex_config(bytes, "panel", "http://127.0.0.1:1234/mcp");
        assert!(config(b"{}").is_none());
        assert!(config(br#"[{"name":"one"}]"#).is_none());
        assert!(config(br#"[{"name":"one","transport":{"type":"future"}}]"#).is_none());
        let value = config(br#"[
            {"name":"one","transport":{"type":"stdio","command":"private"}},
            {"name":"two","transport":{"type":"streamable_http","url":"https://example.org"}}
        ]"#).unwrap();
        assert!(!value.to_string().contains("private"));
        assert_eq!(value["mcp_servers"]["one"]["command"], "disabled");
        assert_eq!(value["mcp_servers"]["two"]["enabled"], false);
        assert_eq!(value["mcp_servers"]["panel"]["tool_timeout_sec"], 300);
        assert_eq!(value["mcp_servers"]["panel"]["default_tools_approval_mode"], "approve");
        assert!(value["mcp_servers"]["two"].get("default_tools_approval_mode").is_none());
        assert_eq!(value["features"].as_object().unwrap().len(), 20);
        assert_eq!(value["sandbox_mode"], "read-only");
    }
}
