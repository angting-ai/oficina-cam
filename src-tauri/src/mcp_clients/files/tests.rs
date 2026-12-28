use super::*;
use crate::mcp_clients::{repair_candidates, BRIDGE, NAME, RECORD};
use serde_json::{json, Value};
use Action::*;
use State::{Connected, Disconnected, Foreign, NotFound, Outdated};

fn roots(root: &Path, os: &'static str) -> Roots {
    Roots {
        os,
        home: Some(root.join("home")),
        roaming: Some(root.join("roaming")),
        local: Some(root.join("local")),
        xdg: Some(root.join("xdg")),
        atom: Some(root.join("atom")),
    }
}

const FORMATS: [(Client, &str, &str); 10] = [
    (ClaudeDesktop, "xdg/Claude/claude_desktop_config.json", "mcpServers"),
    (Cursor, "home/.cursor/mcp.json", "mcpServers"),
    (Vscode, "xdg/Code/User/mcp.json", "servers"),
    (Windsurf, "home/.codeium/windsurf/mcp_config.json", "mcpServers"),
    (Zed, "xdg/zed/settings.json", "context_servers"),
    (Opencode, "xdg/opencode/opencode.json", "mcp"),
    (Gemini, "home/.gemini/settings.json", "mcpServers"),
    (Copilot, "home/.copilot/mcp-config.json", "mcpServers"),
    (Muse, "xdg/muse/settings.json", "mcpServers"),
    (Atomcode, "atom/mcp.json", "mcpServers"),
];

fn expected(client: Client, exe: &str) -> Value {
    match client {
        Vscode | Muse => json!({"command":exe,"type":"stdio","args":[BRIDGE]}),
        Opencode => json!({"command":[exe,BRIDGE],"enabled":true,"type":"local"}),
        Copilot => json!({"tools":["*"],"type":"local","command":exe,"args":[BRIDGE]}),
        _ => json!({"command":exe,"args":[BRIDGE]}),
    }
}

pub(crate) fn round_trip(root: &Path, exe: &str) {
    let locations = roots(root, "linux");
    for (client, relative, key) in FORMATS {
        let path = root.join(relative);
        let run = |action| apply(root, client, action, &locations, Ok(exe.to_owned())).state;
        assert_eq!(run(Connect), NotFound);
        assert!(!path.parent().unwrap().exists());
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        assert_eq!(run(Status), Disconnected);
        assert!(!path.exists());
        assert_eq!(run(Connect), Connected);
        let first = fs::read(&path).unwrap();
        let data: Value = serde_json::from_slice(&first).unwrap();
        assert_eq!(data[key][NAME], expected(client, exe));
        assert_eq!(data.get("schema_version").is_some(), client == Muse);
        if client == Muse {
            assert_eq!(data["schema_version"], 1);
        }
        assert_eq!(run(Connect), Connected);
        assert_eq!(run(Status), Connected);
        assert_eq!(fs::read(&path).unwrap(), first);
        assert_eq!(run(Disconnect), Disconnected);
        assert_eq!(run(Disconnect), Disconnected);
        assert!(read_record(root).unwrap().files.is_empty());
    }
}

#[test]
fn missing_folders_files_and_legacy_records() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let path = root.join("Oficina peça 1.exe");
    let command = path.to_str().unwrap();
    fs::write(root.join(RECORD), json!({"codex":command,"claude":command}).to_string()).unwrap();
    round_trip(root, command);
    let saved = read_record(root).unwrap();
    assert_eq!(saved.cli[&Codex], command);
    assert_eq!(saved.cli[&Claude], command);
}

#[test]
fn exact_edits_repair_and_foreign_entries_in_every_format() {
    for (client, relative, key) in FORMATS {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let locations = roots(root, "linux");
        let path = root.join(relative);
        let backup = root.join(format!("{relative}.oficina-cam.bak"));
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let old = root.join("antes.exe");
        let next = root.join("depois peça.exe");
        fs::write(&old, "").unwrap();
        let run = |exe: &Path, action| apply(root, client, action, &locations, Ok(exe.to_str().unwrap().to_owned())).state;
        let header = format!("\u{feff}{{\r\n\t// keep ,}}\r\n\t\"{key}\": {{");
        let tail = "\r\n\t\t\"other\": {\"url\":\"https://private/\\\"/*\",}, /* , */\r\n\t},\r\n\t\"keep\": [1,],\r\n}\r\n";
        let original = format!("{header}{tail}");
        fs::write(&path, &original).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
        }
        assert_eq!(run(&old, Connect), Connected);
        let added = fs::read_to_string(&path).unwrap();
        assert!(added.starts_with(&format!("{header}\r\n\t\t\"{NAME}\": ")));
        assert!(added.ends_with(tail));
        #[cfg(unix)]
        for file in [&backup, &path] {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o640);
        }
        let extras = r#""env":{"API":"private"},"timeout":42,"disabled":true,/* ours */"#;
        let edited = added.replace(r#""command":"#, &format!(r#"{extras}"command":"#));
        let before = edited.replace(&json!(old).to_string(), &format!("/* exe */ {}", json!(old)));
        fs::write(&path, &before).unwrap();
        assert_eq!(run(&next, Status), Outdated);
        assert_eq!(run(&next, Repair), Outdated);
        fs::remove_file(&old).unwrap();
        assert_eq!(repair_candidates(root), vec![client]);
        assert_eq!(run(&next, Repair), Connected);
        let after = before.replace(&json!(old).to_string(), &json!(next).to_string());
        assert_eq!(fs::read_to_string(&path).unwrap(), after);
        for foreign in [
            after.replace(BRIDGE, "--other"),
            after.replace(&json!(next).to_string(), "\"private\""),
            after.replace(extras, r#""url":"https://private","#),
        ] {
            fs::write(&path, &foreign).unwrap();
            for action in [Status, Connect, Disconnect, Repair] {
                assert_eq!(run(&next, action), Foreign);
                assert_eq!(fs::read_to_string(&path).unwrap(), foreign);
            }
        }
        fs::write(&path, after).unwrap();
        assert_eq!(run(&next, Disconnect), Disconnected);
        let remaining = fs::read_to_string(&path).unwrap();
        assert_eq!(remaining, original);
        assert!(!remaining.contains(NAME));
        assert_eq!(fs::read_to_string(&backup).unwrap(), original);
        assert!(!fs::read_to_string(root.join(RECORD)).unwrap().contains("private"));
    }
}

#[test]
fn edited_required_fields_are_foreign_even_when_the_executable_is_recorded() {
    for (client, _, key) in FORMATS {
        let entry = expected(client, "current");
        for name in entry.as_object().unwrap().keys() {
            let mut changed = entry.clone();
            changed[name.as_str()] = Value::Null;
            let document = json!({(key):{(NAME):changed}}).to_string();
            for exe in ["current", "new"] {
                let plan = jsonc::plan(Some(document.as_bytes()), client, exe, Some("current"), true).unwrap();
                assert_eq!(plan.state, Foreign);
                assert!(plan.bytes.is_empty());
            }
        }
    }
}

#[test]
fn invalid_duplicate_large_and_linked_configs_are_unchanged() {
    for (client, relative, key) in FORMATS {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let path = root.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let exe = root.join("exe");
        let run = || apply(root, client, Connect, &roots(root, "linux"), Ok(exe.to_str().unwrap().to_owned()));
        for invalid in ["", " ", "[]", "{,}", "null", "{/*", "{}{}", "{\"x\":[,]}", "{\"x\":1 2}", "{\"x\":true,,}"] {
            fs::write(&path, invalid).unwrap();
            assert_eq!(run().error, Some("invalidConfig"));
            assert_eq!(fs::read_to_string(&path).unwrap(), invalid);
        }
        for invalid in [
            format!(r#"{{"{key}":[]}}"#),
            format!(r#"{{"{key}":{{}},"{key}":{{}}}}"#),
            format!(r#"{{"{key}":{{"{NAME}":null,"oficina\u002dcam":{{}}}}}}"#),
            format!(r#"{{"{key}":{{"{NAME}":{{"command":"private","command":[]}}}}}}"#),
        ] {
            fs::write(&path, &invalid).unwrap();
            assert_eq!(run().error, Some("invalidConfig"));
            assert_eq!(fs::read_to_string(&path).unwrap(), invalid);
        }
        fs::File::create(&path).unwrap().set_len(MAX_CONFIG + 1).unwrap();
        assert_eq!(run().error, Some("tooLarge"));
        assert_eq!(path.metadata().unwrap().len(), MAX_CONFIG + 1);
        fs::remove_file(&path).unwrap();
        let other = root.join("other");
        fs::write(&other, "{}").unwrap();
        fs::hard_link(&other, &path).unwrap();
        assert_eq!(run().error, Some("readFailed"));
        #[cfg(unix)]
        {
            fs::remove_file(&path).unwrap();
            std::os::unix::fs::symlink(&other, &path).unwrap();
            assert_eq!(run().error, Some("readFailed"));
        }
        assert_eq!(fs::read_to_string(other).unwrap(), "{}");
        assert!(!root.join(format!("{relative}.oficina-cam.bak")).exists());
        assert!(!root.join(RECORD).exists());
    }
}

#[test]
fn final_read_refuses_edits_and_late_creation() {
    for (_, relative, _) in FORMATS {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        for present in [false, true] {
            if present {
                fs::write(&path, "{}").unwrap();
            }
            let before = snapshot(&path).unwrap();
            let result = replace(&path, &before, b"{ }", || {
                fs::write(&path, "private").unwrap();
                true
            });
            assert_eq!(result, Err("changed"));
            assert_eq!(fs::read_to_string(&path).unwrap(), "private");
        }
    }
}

#[test]
fn windows_profiles_repair_independently_and_never_claim_an_unrecorded_copy() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let locations = roots(root, "windows");
    let configs = [
        "roaming/Claude",
        "local/Packages/Claude_123/LocalCache/Roaming/Claude",
        "local/Claude-Data/claude_second",
    ].map(|dir| root.join(dir).join("claude_desktop_config.json"));
    for file in &configs {
        fs::create_dir_all(file.parent().unwrap()).unwrap();
    }
    let run = |name: &str, action| {
        let exe = root.join(name).to_str().unwrap().to_owned();
        apply(root, ClaudeDesktop, action, &locations, Ok(exe))
    };
    assert_eq!(run("old", Connect).state, Connected);
    fs::remove_file(&configs[1]).unwrap();
    assert_eq!(run("old", Status).state, Disconnected);
    assert_eq!(run("old", Connect).state, Connected);
    let saved = fs::read(&configs[1]).unwrap();
    fs::write(&configs[1], "private").unwrap();
    let partial = run("new", Connect);
    let report = json!({"state":"error","error":"invalidConfig","available":"connected"});
    assert_eq!(serde_json::to_value(partial).unwrap(), report);
    assert_eq!(repair_candidates(root), vec![ClaudeDesktop]);
    fs::write(&configs[1], &saved).unwrap();
    assert_eq!(run("new", Status).state, Outdated);
    assert_eq!(run("new", Repair).state, Connected);
    let copy = root.join("local/Claude-Data/claude_copy/claude_desktop_config.json");
    fs::create_dir_all(copy.parent().unwrap()).unwrap();
    fs::write(&copy, &saved).unwrap();
    let partial = run("new", Disconnect);
    assert_eq!(partial.state, Foreign);
    assert_eq!(partial.available, Some(Disconnected));
    assert_eq!(fs::read(copy).unwrap(), saved);
    assert!(read_record(root).unwrap().files.is_empty());
}

#[test]
fn system_layouts_alternate_keys_and_removing_last_entries() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    for (os, client, relative) in [
        ("windows", Vscode, "roaming/Code/User/mcp.json"),
        ("windows", Zed, "roaming/Zed/settings.json"),
        ("macos", Zed, "home/.config/zed/settings.json"),
        ("macos", ClaudeDesktop, "home/Library/Application Support/Claude/claude_desktop_config.json"),
        ("macos", Vscode, "home/Library/Application Support/Code/User/mcp.json"),
        ("windows", Muse, "home/.config/muse/settings.json"),
        ("linux", Atomcode, "home/.atomcode/mcp.json"),
        ("windows", Opencode, "home/.config/opencode/opencode.jsonc"),
    ] {
        let path = root.join(relative);
        let mut locations = roots(root, os);
        locations.xdg = None;
        locations.atom = None;
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "{}").unwrap();
        assert_eq!(locations.primary(client), Ok(Some(path.clone())));
        if client == Opencode {
            let json = path.with_extension("json");
            fs::write(&json, "{}").unwrap();
            assert_eq!(locations.primary(client), Ok(Some(json)));
        }
        if client != Atomcode {
            continue;
        }
        let command = root.join("exe").to_str().unwrap().to_owned();
        for prefix in ["", "\"other\":{}, /* keep */ "] {
            for suffix in ["", " /* keep , */ ,"] {
                let member = expected(client, &command);
                let text = format!(r#"{{"servers":{{{prefix}"{NAME}":{member}{suffix}}}}}"#);
                fs::write(&path, text).unwrap();
                assert_eq!(update(root, &path, client, Status, &command), Ok(Connected));
                assert_eq!(update(root, &path, client, Disconnect, &command), Ok(Disconnected));
                let remaining = fs::read_to_string(&path).unwrap();
                assert!(!remaining.contains(NAME) && !remaining.contains("mcpServers"));
                assert_eq!(remaining.matches("keep").count(), (!prefix.is_empty() as usize) + (!suffix.is_empty() as usize));
            }
        }
    }
}
