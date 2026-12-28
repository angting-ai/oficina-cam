//! JSONC edits use byte offsets into the original UTF-8. Never reserialize a user's object.
use super::{Checked, Client, State, BRIDGE, NAME};
use serde_json::{json, value::RawValue, Value};
use std::{collections::BTreeMap, ops::Range};

const INVALID: &str = "invalidConfig";

fn token<'a, T: serde::Deserialize<'a>>(text: &'a str, pos: &mut usize) -> Checked<T> {
    let mut stream = serde_json::Deserializer::from_str(&text[*pos..]).into_iter::<T>();
    let value = stream.next().ok_or(INVALID)?.map_err(|_| INVALID)?;
    *pos += stream.byte_offset();
    Ok(value)
}

// Blank comments and trailing commas without shifting positions or joining separate tokens.
fn mask(source: &str) -> Checked<(String, Vec<usize>)> {
    let mut commas = Vec::new();
    let mut bytes = source.as_bytes().to_vec();
    let mut i = 0;
    if source.starts_with('\u{feff}') {
        bytes[..3].fill(b' ');
        i = 3;
    }
    let mut last = None;
    let mut trailing = None;
    while i < bytes.len() {
        let start = i;
        match bytes[i] {
            b' ' | b'\t' | b'\r' | b'\n' => {
                i += 1;
                continue;
            }
            b'/' => {
                match bytes.get(i + 1) {
                    Some(b'/') => {
                        i += 2;
                        while i < bytes.len() && !matches!(bytes[i], b'\r' | b'\n') {
                            i += 1;
                        }
                    }
                    Some(b'*') => {
                        i += 2;
                        i += source[i..].find("*/").ok_or(INVALID)? + 2;
                    }
                    _ => return Err(INVALID),
                }
                bytes[start..i].fill(b' ');
                continue;
            }
            b'"' => {
                token::<String>(source, &mut i)?;
            }
            b'}' | b']' => {
                if let Some(comma) = trailing {
                    commas.push(comma);
                    bytes[comma] = b' ';
                }
                i += 1;
            }
            _ => i += 1,
        }
        trailing = if bytes[start] == b',' && !matches!(last, None | Some(b'{' | b'[' | b',' | b':')) {
            Some(start)
        } else {
            None
        };
        last = Some(bytes[start]);
    }
    Ok((String::from_utf8(bytes).map_err(|_| INVALID)?, commas))
}

fn skip(text: &str, pos: &mut usize) {
    *pos = text.len() - text[*pos..].trim_start_matches([' ', '\t', '\r', '\n']).len();
}

struct Member {
    start: usize,
    value: Range<usize>,
    previous: Option<usize>,
    next: Option<usize>,
}

// Decode keys (including Unicode escapes) even when the associated value is skipped.
fn fields(text: &str, start: usize, keys: &[&str]) -> Checked<BTreeMap<String, Member>> {
    let bytes = text.as_bytes();
    if bytes.get(start) != Some(&b'{') {
        return Err(INVALID);
    }
    let mut pos = start + 1;
    let mut previous = None;
    let mut found = BTreeMap::new();
    loop {
        skip(text, &mut pos);
        if bytes.get(pos) == Some(&b'}') {
            return Ok(found);
        }
        let start = pos;
        let key = token::<String>(text, &mut pos)?;
        skip(text, &mut pos);
        if bytes.get(pos) != Some(&b':') {
            return Err(INVALID);
        }
        pos += 1;
        skip(text, &mut pos);
        let begin = pos;
        token::<&RawValue>(text, &mut pos)?;
        let value = begin..pos;
        skip(text, &mut pos);
        let next = (bytes.get(pos) == Some(&b',')).then_some(pos);
        if keys.contains(&key.as_str()) {
            let member = Member { start, value, previous, next };
            if found.insert(key, member).is_some() {
                return Err(INVALID);
            }
        }
        previous = next;
        if next.is_some() {
            pos += 1;
        } else if bytes.get(pos) != Some(&b'}') {
            return Err(INVALID);
        }
    }
}

fn field(text: &str, start: usize, name: &str) -> Checked<Option<Member>> {
    Ok(fields(text, start, &[name])?.remove(name))
}

fn entry(client: Client, command: &str) -> Value {
    match client {
        Client::Vscode | Client::Muse => json!({"type":"stdio","command":command,"args":[BRIDGE]}),
        Client::Opencode => json!({"type":"local","command":[command,BRIDGE],"enabled":true}),
        Client::Copilot => json!({"type":"local","command":command,"args":[BRIDGE],"tools":["*"]}),
        _ => json!({"command":command,"args":[BRIDGE]}),
    }
}

fn section(client: Client, text: &str, root: usize) -> Checked<&'static str> {
    Ok(match client {
        Client::Vscode => "servers",
        Client::Zed => "context_servers",
        Client::Opencode => "mcp",
        Client::Atomcode if field(text, root, "servers")?.is_some() => {
            if let Some(other) = field(text, root, "mcpServers")? {
                if field(text, other.value.start, NAME)?.is_some() {
                    return Err(INVALID);
                }
            }
            "servers"
        }
        _ => "mcpServers",
    })
}

pub(super) struct Plan {
    pub state: State,
    pub bytes: Vec<u8>,
}

fn indentation(gap: &str, empty: bool) -> String {
    let newline = if gap.contains("\r\n") { "\r\n" } else { "\n" };
    if gap.contains('\n') {
        let spaces = gap.rsplit('\n').next().unwrap_or("");
        let spaces = &spaces[..spaces.len() - spaces.trim_start_matches([' ', '\t']).len()];
        let extra = if empty { "  " } else { "" };
        format!("{newline}{spaces}{extra}")
    } else {
        String::new()
    }
}

fn insert(source: &str, text: &str, object: usize, key: &str, value: Value) -> String {
    let at = object + 1;
    let mut first = at;
    skip(text, &mut first);
    let comma = if text.as_bytes()[first] == b'}' { "" } else { "," };
    let indent = indentation(&source[at..first], comma.is_empty());
    let mut result = source.to_owned();
    result.insert_str(at, &format!("{indent}\"{key}\": {value}{comma}"));
    result
}

fn remove(source: &str, text: &str, commas: &[usize], object: usize, member: Member) -> String {
    let mut result = source.to_owned();
    let end = member.value.end;
    let mut pos = end;
    skip(text, &mut pos);
    let trailing = commas.get(commas.partition_point(|&i| i < end)).copied().filter(|&i| i < pos);
    let following = member.next.or(trailing);
    if let Some(comma) = following {
        result.remove(comma);
    }
    let mut start = member.start;
    if member.previous.is_none() {
        // Undo only the exact separator inserted before a first member. Keep adjacent comments.
        let after = following.map_or(end, |comma| comma + 1);
        let mut next = after;
        skip(text, &mut next);
        let indent = indentation(&source[after..next], text.as_bytes()[next] == b'}');
        if &source[object + 1..start] == indent.as_str() {
            start = object + 1;
        }
    }
    result.replace_range(start..end, "");
    if following.is_none() {
        if let Some(comma) = member.previous {
            result.remove(comma);
        }
    }
    result
}

// CLI tools may replace the whole entry. Here only the executable token is updated.
// Require every generated transport field and reject competing transports.
fn identify(text: &str, start: usize, client: Client, command: &str, old: Option<&str>) -> Checked<(State, Range<usize>)> {
    let foreign = (State::Foreign, 0..0);
    if text.as_bytes()[start] != b'{' {
        return Ok(foreign);
    }
    let expected = entry(client, command);
    let mut state = State::Foreign;
    let mut executable = 0..0;
    let keys = [
        "command", "args", "type", "tools", "enabled", "url", "serverUrl", "httpUrl", "transport",
        "env", "timeout", "disabled",
    ];
    let mut actual = fields(text, start, &keys)?;
    for key in ["args", "type", "url", "serverUrl", "httpUrl", "transport"] {
        if actual.contains_key(key) && expected.get(key).is_none() {
            return Ok(foreign);
        }
    }
    for (key, required) in expected.as_object().ok_or(INVALID)? {
        let Some(member) = actual.remove(key) else {
            return Ok(foreign);
        };
        let value: Value = serde_json::from_str(&text[member.value.clone()]).map_err(|_| INVALID)?;
        if key != "command" {
            if &value != required {
                return Ok(foreign);
            }
            continue;
        }
        executable = member.value;
        let path = if client == Client::Opencode {
            if !value.as_array().is_some_and(|args| args.len() == 2 && args[1] == BRIDGE) {
                return Ok(foreign);
            }
            executable.start += 1;
            skip(text, &mut executable.start);
            executable.end = executable.start;
            token::<&RawValue>(text, &mut executable.end)?;
            value[0].as_str()
        } else {
            value.as_str()
        };
        if path == Some(command) {
            state = State::Connected;
        } else if path.is_some() && path == old {
            state = State::Outdated;
        }
    }
    Ok((state, executable))
}

pub(super) fn plan(
    bytes: Option<&[u8]>, client: Client, command: &str, old: Option<&str>, disconnect: bool,
) -> Checked<Plan> {
    let initial: &[u8] = if client == Client::Muse { br#"{"schema_version":1}"# } else { b"{}" };
    let source = std::str::from_utf8(bytes.unwrap_or(initial)).map_err(|_| INVALID)?;
    let (text, commas) = mask(source)?;
    serde_json::from_str::<&RawValue>(&text).map_err(|_| INVALID)?;
    let mut root = 0;
    skip(&text, &mut root);
    let key = section(client, &text, root)?;
    let server = entry(client, command);
    let Some(group) = field(&text, root, key)? else {
        let result = insert(source, &text, root, key, json!({(NAME):server}));
        return Ok(Plan { state: State::Disconnected, bytes: result.into_bytes() });
    };
    let Some(member) = field(&text, group.value.start, NAME)? else {
        let result = insert(source, &text, group.value.start, NAME, server);
        return Ok(Plan { state: State::Disconnected, bytes: result.into_bytes() });
    };
    let (state, executable) = identify(&text, member.value.start, client, command, old)?;
    let result = match (state, disconnect) {
        (State::Connected | State::Outdated, true) => remove(source, &text, &commas, group.value.start, member),
        (State::Outdated, false) => {
            let mut result = source.to_owned();
            result.replace_range(executable, &json!(command).to_string());
            result
        }
        _ => String::new(),
    };
    Ok(Plan { state, bytes: result.into_bytes() })
}
