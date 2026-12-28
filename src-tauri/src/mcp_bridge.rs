//! Serial stdio adapter for the desktop's loopback MCP server.
use crate::mcp::{self, Configuration, CALL_TIMEOUT, MAX_BODY, MAX_HEADER, PROTOCOLS};
use serde_json::{json, Value};
use std::{
    fs::File,
    io::{self, BufRead, Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpStream},
    path::Path,
    time::{Duration, Instant},
};

const IDENTIFIER: &str = "com.alexcampos.oficinacam";
const UNAVAILABLE: &str = "Open Oficina CAM and enable MCP in Settings, then try again.";
const UNVERIFIED: &str = "Could not verify the Oficina CAM server. Check the MCP port in Settings.";
const UNCERTAIN: &str = "The command may have been executed. Inspect the project before retrying.";
const BUSY: &str = "Oficina CAM MCP is busy or restarting. Try again later.";
const SHORT: Duration = Duration::from_secs(3);
type BridgeResult<T> = Result<T, &'static str>;

pub fn mcp_bridge() -> i32 {
    let identifier = option_env!("TAURI_CONFIG")
        .and_then(|v| serde_json::from_str::<Value>(v).ok())
        .and_then(|config| config["identifier"].as_str().map(str::to_owned));
    let root = dirs::data_dir().map(|path| path.join(identifier.as_deref().unwrap_or(IDENTIFIER)));
    let mut bridge = Bridge::default();
    let _ = bridge.run(root.as_deref(), io::stdin().lock(), io::stdout().lock());
    0
}

struct Reply {
    status: u16,
    session: Option<String>,
    events: bool,
    body: Vec<u8>,
}

fn read_reply(stream: &mut TcpStream, limit: usize, timeout: Duration) -> Option<Reply> {
    let deadline = Instant::now() + timeout;
    let mut buffer = Vec::with_capacity(MAX_HEADER);
    let mut part = [0u8; 4096];
    loop {
        let remaining = MAX_HEADER - buffer.len();
        if remaining == 0 {
            return None;
        }
        stream.set_read_timeout(Some(deadline.checked_duration_since(Instant::now())?)).ok()?;
        let size = remaining.min(part.len());
        let count = stream.read(&mut part[..size]).ok()?;
        if count == 0 {
            return None;
        }
        buffer.extend_from_slice(&part[..count]);
        let mut headers = [httparse::EMPTY_HEADER; 64];
        let mut response = httparse::Response::new(&mut headers);
        let httparse::Status::Complete(offset) = response.parse(&buffer).ok()? else {
            continue;
        };
        let status = response.code?;
        let mut fields = std::collections::HashMap::new();
        for header in response.headers.iter() {
            let value = std::str::from_utf8(header.value).ok()?.trim();
            if fields.insert(header.name.to_ascii_lowercase(), value).is_some() {
                return None;
            }
        }
        if response.version != Some(1) || fields.contains_key("transfer-encoding") {
            return None;
        }
        let length = fields.get("content-length")?;
        if !length.bytes().all(|byte| byte.is_ascii_digit()) {
            return None;
        }
        let length: usize = length.parse().ok()?;
        if length > limit || buffer.len() - offset > length {
            return None;
        }
        let session = fields.get("mcp-session-id").map(|value| (*value).to_owned());
        let events = fields.get("content-type").is_some_and(|value| {
            value.split(';').next().unwrap_or("").trim().eq_ignore_ascii_case("text/event-stream")
        });
        let mut body = vec![0; length];
        let received = buffer.len() - offset;
        body[..received].copy_from_slice(&buffer[offset..]);
        let mut rest = &mut body[received..];
        while !rest.is_empty() {
            stream.set_read_timeout(Some(deadline.checked_duration_since(Instant::now())?)).ok()?;
            let count = stream.read(rest).ok()?;
            if count == 0 {
                return None;
            }
            rest = &mut rest[count..];
        }
        return Some(Reply { status, session, events, body });
    }
}

fn verify(token: &str, port: u16, challenge: &str, body: &[u8]) -> Option<()> {
    let value: Value = serde_json::from_slice(body).ok()?;
    let proof = value["proof"].as_str().filter(|s| mcp::token_valid(s))?;
    let mut tag = [0u8; 32];
    for (i, byte) in tag.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&proof[2 * i..2 * i + 2], 16).ok()?;
    }
    let (key, input) = mcp::identity_input(token, port, challenge);
    ring::hmac::verify(&key, input.as_bytes(), &tag).ok()
}

fn connect(port: u16, token: &str) -> BridgeResult<TcpStream> {
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut stream = TcpStream::connect_timeout(&address, SHORT).map_err(|_| UNAVAILABLE)?;
    stream.set_write_timeout(Some(SHORT)).map_err(|_| UNAVAILABLE)?;
    let challenge = mcp::fresh_token().map_err(|_| UNVERIFIED)?;
    let probe = format!("GET /mcp-identity HTTP/1.1\r\nHost: {address}\r\n\
        X-Oficina-Challenge: {challenge}\r\nConnection: keep-alive\r\n\r\n");
    stream.write_all(probe.as_bytes()).map_err(|_| UNVERIFIED)?;
    let reply = read_reply(&mut stream, MAX_HEADER, SHORT).ok_or(UNVERIFIED)?;
    match reply.status {
        200 => verify(token, port, &challenge, &reply.body).ok_or(UNVERIFIED)?,
        503 => return Err(BUSY),
        _ => return Err(UNVERIFIED),
    }
    Ok(stream)
}

struct Session {
    id: String,
    protocol: String,
}

fn post(root: &Path, session: Option<&Session>, body: &[u8]) -> BridgeResult<Reply> {
    let settings = File::open(root.join("mcp-settings.json")).map_err(|_| UNAVAILABLE)?;
    let mut bytes = Vec::new();
    settings.take(MAX_HEADER as u64 + 1).read_to_end(&mut bytes).map_err(|_| UNAVAILABLE)?;
    if bytes.len() > MAX_HEADER {
        return Err(UNAVAILABLE);
    }
    let config: Configuration = serde_json::from_slice(&bytes).map_err(|_| UNAVAILABLE)?;
    if !config.enabled || config.port < mcp::MIN_PORT || body.len() > MAX_BODY {
        return Err(UNAVAILABLE);
    }
    let token = mcp::read_token(&root.join("mcp-token")).map_err(|_| UNAVAILABLE)?;
    if !mcp::token_valid(&token) {
        return Err(UNAVAILABLE);
    }
    let mut stream = connect(config.port, &token)?;
    let extra = session.map(|s| format!("Mcp-Session-Id: {}\r\nMCP-Protocol-Version: {}\r\n", s.id, s.protocol))
        .unwrap_or_default();
    let headers = format!("POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {token}\r\n\
        Accept: application/json, text/event-stream\r\nContent-Type: application/json\r\n\
        Content-Length: {}\r\n{extra}Connection: close\r\n\r\n", config.port, body.len());
    let mut sent = stream.write_all(headers.as_bytes());
    if sent.is_ok() {
        sent = stream.write_all(body);
    }
    let reply = read_reply(&mut stream, MAX_BODY, mcp::REVIEW_TIMEOUT.max(CALL_TIMEOUT) + SHORT).ok_or(UNCERTAIN)?;
    // The server may refuse the headers while the body is still being sent.
    if sent.is_err() && !matches!(reply.status, 401 | 404) {
        return Err(UNCERTAIN);
    }
    match reply.status {
        200 => {
            // Never forward credentials, even if a responder reflects a header in its JSON.
            let text = std::str::from_utf8(&reply.body).map_err(|_| UNCERTAIN)?;
            if text.contains(token.as_str()) || session.is_some_and(|s| text.contains(s.id.as_str()))
                || reply.session.as_ref().is_some_and(|s| text.contains(s.as_str())) {
                return Err(UNCERTAIN);
            }
            Ok(reply)
        }
        202 | 401 | 404 => Ok(reply),
        503 => Err(BUSY),
        _ => Err(UNCERTAIN),
    }
}

impl Reply {
    fn messages(&self) -> BridgeResult<Vec<Value>> {
        if self.status == 202 {
            return Ok(Vec::new());
        }
        if self.status != 200 {
            return Err(UNAVAILABLE);
        }
        let parse = |line: &str| {
            let value: Value = serde_json::from_str(line).map_err(|_| UNCERTAIN)?;
            if value["jsonrpc"] != "2.0" {
                return Err(UNCERTAIN);
            }
            Ok(value)
        };
        let body = std::str::from_utf8(&self.body).map_err(|_| UNCERTAIN)?;
        if !self.events {
            return Ok(vec![parse(body)?]);
        }
        let messages: Vec<Value> = body.lines().filter_map(|line| line.strip_prefix("data:"))
            .map(parse).collect::<BridgeResult<_>>()?;
        if messages.is_empty() {
            return Err(UNCERTAIN);
        }
        Ok(messages)
    }

    fn negotiated(&self, message: &Value) -> BridgeResult<Session> {
        let id = self.session.as_ref().filter(|s| mcp::token_valid(s)).ok_or(UNVERIFIED)?;
        let protocol = message["result"]["protocolVersion"].as_str().filter(|p| PROTOCOLS.contains(p)).ok_or(UNVERIFIED)?;
        Ok(Session { id: id.clone(), protocol: protocol.to_owned() })
    }
}

#[derive(Default)]
struct Bridge {
    params: Option<Value>,
    session: Option<Session>,
}

impl Bridge {
    fn restore(&mut self, root: &Path, initialized: bool) -> BridgeResult<()> {
        self.session = None;
        let params = self.params.as_ref().ok_or(UNAVAILABLE)?;
        let init = json!({"jsonrpc":"2.0","id":0,"method":"initialize","params":params});
        let reply = post(root, None, init.to_string().as_bytes())?;
        let messages = reply.messages()?;
        let session = reply.negotiated(messages.first().ok_or(UNVERIFIED)?)?;
        if !initialized {
            let notice = br#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#;
            if post(root, Some(&session), notice)?.status != 202 {
                return Err(UNAVAILABLE);
            }
        }
        self.session = Some(session);
        Ok(())
    }

    fn exchange(&mut self, root: Option<&Path>, request: &Value, body: &[u8]) -> BridgeResult<Vec<Value>> {
        let init = request["method"] == "initialize" && request.get("id").is_some();
        let initialized = request["method"] == "notifications/initialized" && request.get("id").is_none();
        if init {
            self.session = None;
            self.params = request.get("params").cloned();
        }
        let root = root.ok_or(UNAVAILABLE)?;
        if !init && self.session.is_none() && self.params.is_some() {
            self.restore(root, initialized)?;
        }
        let mut reply = post(root, self.session.as_ref(), body)?;
        // Only these complete HTTP refusals precede dispatch on /mcp.
        if matches!(reply.status, 401 | 404) {
            if !init {
                self.restore(root, initialized)?;
            }
            reply = post(root, self.session.as_ref(), body)?;
        }
        let messages = reply.messages()?;
        if init {
            if let Some(result) = messages.first().filter(|v| v.get("result").is_some()) {
                self.session = Some(reply.negotiated(result)?);
            } else {
                self.params = None;
            }
        }
        Ok(messages)
    }

    fn handle(&mut self, root: Option<&Path>, body: &[u8]) -> Vec<Value> {
        let Ok(input) = serde_json::from_slice::<Value>(body) else {
            return vec![error(Value::Null, -32700, "Parse error")];
        };
        if mcp::invalid_request(&input) {
            return vec![error(Value::Null, -32600, "Invalid Request")];
        }
        let result = self.exchange(root, &input, body);
        match (input.get("id"), result) {
            (None, _) => Vec::new(),
            (_, Ok(messages)) => messages,
            (Some(id), Err(message)) => vec![error(id.clone(), -32000, message)],
        }
    }

    fn run(&mut self, root: Option<&Path>, mut input: impl BufRead, mut output: impl Write) -> io::Result<()> {
        let mut line = Vec::new();
        let mut oversized = false;
        loop {
            let bytes = input.fill_buf()?;
            if bytes.is_empty() {
                return Ok(()); // Never dispatch a final fragment without LF.
            }
            let end = bytes.iter().position(|&byte| byte == b'\n');
            let count = end.unwrap_or(bytes.len());
            oversized |= count > MAX_BODY - line.len();
            if !oversized {
                if line.capacity() - line.len() < count {
                    let capacity = (line.capacity() * 2).max(line.len() + count).min(MAX_BODY);
                    line.reserve_exact(capacity - line.len());
                }
                line.extend_from_slice(&bytes[..count]);
            }
            input.consume(count + if end.is_some() { 1 } else { 0 });
            if end.is_none() {
                continue;
            }
            let messages = if oversized {
                vec![error(Value::Null, -32600, "Request exceeds 36 MiB.")]
            } else if line.iter().all(u8::is_ascii_whitespace) {
                Vec::new()
            } else {
                self.handle(root, &line)
            };
            for message in messages {
                writeln!(output, "{message}")?;
                output.flush()?;
            }
            line.clear();
            oversized = false;
        }
    }
}

fn error(id: Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::McpState;
    use std::{fs, io::BufReader, net::TcpListener, thread};

    fn folder() -> tempfile::TempDir {
        tempfile::Builder::new().prefix("Oficina peça ").tempdir().unwrap()
    }

    fn free_port() -> u16 {
        TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap().local_addr().unwrap().port()
    }

    fn initialize() -> Value {
        json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}})
    }

    fn call(name: &str) -> Value {
        json!({"jsonrpc":"2.0","id":"call","method":"tools/call","params":{"name":name,"arguments":{}}})
    }

    fn send(bridge: &mut Bridge, root: &Path, request: Value) -> Vec<Value> {
        let line = format!("{request}\n");
        let mut output = Vec::new();
        bridge.run(Some(root), line.as_bytes(), &mut output).unwrap();
        let text = String::from_utf8(output).unwrap();
        if let Ok(token) = fs::read_to_string(root.join("mcp-token")) {
            assert!(!text.contains(&token));
        }
        if let Some(session) = &bridge.session {
            assert!(!text.contains(&session.id));
        }
        text.lines().map(|line| serde_json::from_str(line).unwrap()).collect()
    }

    fn owner(bridge: &mut Bridge, root: &Path) -> u64 {
        let reply = send(bridge, root, call("get_capabilities"));
        reply[0]["result"]["structuredContent"]["owner"].as_u64().unwrap()
    }

    #[test]
    fn data_directory_matches_tauri() {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["identifier"], IDENTIFIER);
    }

    #[test]
    fn framing_limits_eof_and_broken_output() {
        let dir = folder();
        let mut bridge = Bridge::default();
        let valid = initialize();
        let mut output = Vec::new();
        let input = format!("\n\r\n{{\n{valid}");
        bridge.run(Some(dir.path()), input.as_bytes(), &mut output).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&output).unwrap()["error"]["code"], -32700);
        assert!(bridge.params.is_none());
        output.clear();
        let tail = format!("{valid}\n{valid}\n");
        let input = io::repeat(b' ').take((MAX_BODY + 1) as u64).chain(tail.as_bytes());
        bridge.run(Some(dir.path()), BufReader::new(input), &mut output).unwrap();
        let text = String::from_utf8(output).unwrap();
        let messages: Vec<Value> = text.lines().map(|s| serde_json::from_str(s).unwrap()).collect();
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0]["id"], Value::Null);
        assert_eq!(messages[0]["error"]["code"], -32600);
        assert_eq!(messages[1]["id"], 1);
        assert_eq!(messages[1]["error"]["message"], UNAVAILABLE);
        assert!(bridge.run(None, &b"{\n"[..], &mut [0u8; 0][..]).is_err());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
        bridge.run(None, io::empty(), io::sink()).unwrap();
    }

    #[test]
    fn independent_clients_progress_and_server_permissions() {
        let dir = folder();
        let root = dir.path();
        let state = McpState::new(root.to_owned());
        state.bridge_test_server(free_port(), true, false);
        let mut first = Bridge::default();
        let mut second = Bridge::default();
        let start = |client: &mut Bridge| {
            let init = send(client, root, initialize());
            assert_eq!(init[0]["result"]["protocolVersion"], "2025-06-18");
            let notice = json!({"jsonrpc":"2.0","method":"notifications/initialized"});
            assert!(send(client, root, notice).is_empty());
            owner(client, root)
        };
        let (a, b) = thread::scope(|scope| {
            let other = scope.spawn(|| start(&mut second));
            (start(&mut first), other.join().unwrap())
        });
        assert_ne!(a, b);
        assert!(first.session.as_ref().unwrap().id != second.session.as_ref().unwrap().id);
        assert_eq!(owner(&mut first, root), a);
        let list = send(&mut first, root, json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}));
        assert!(!list[0]["result"]["tools"].as_array().unwrap().is_empty());
        let mut progress = call("get_capabilities");
        progress["params"]["_meta"] = json!({"progressToken":"job-1"});
        let events = send(&mut first, root, progress);
        assert_eq!(events.len(), 2);
        assert_eq!(events[0]["method"], "notifications/progress");
        assert_eq!(events[0]["params"]["progressToken"], "job-1");
        assert_eq!(events[1]["result"]["content"][0]["text"], "Peça");
        let nc = send(&mut first, root, call("export_gcode"));
        assert_eq!(nc[0]["result"]["structuredContent"]["error"]["code"], "NC_ACCESS_DENIED");
        let write = send(&mut second, root, call("create_project"));
        assert_eq!(write[0]["result"]["isError"], true);
        assert!(write[0]["result"]["content"][0]["text"].as_str().unwrap().contains("read-only"));
    }

    #[test]
    fn recovers_after_start_expiry_rotation_and_reconfiguration() {
        let dir = folder();
        let root = dir.path();
        let mut client = Bridge::default();
        let port = free_port();
        let state = McpState::new(root.to_owned());
        state.bridge_test_server(port, false, false);
        let init = send(&mut client, root, initialize());
        assert_eq!(init[0]["error"]["message"], UNAVAILABLE);
        let notice = json!({"jsonrpc":"2.0","method":"notifications/initialized"});
        assert!(send(&mut client, root, notice).is_empty());
        state.bridge_test_server(port, true, false);
        let first = owner(&mut client, root);
        state.expire_bridge_session(&client.session.as_ref().unwrap().id);
        let fresh = owner(&mut client, root);
        assert_ne!(first, fresh);
        // A refusal must reach the client even if most of the body is unread.
        state.expire_bridge_session(&client.session.as_ref().unwrap().id);
        let mut large = call("get_capabilities");
        large["params"]["arguments"]["padding"] = json!("x".repeat(8 * 1024 * 1024));
        let reply = send(&mut client, root, large);
        let fresh = reply[0]["result"]["structuredContent"]["owner"].as_u64().unwrap();
        state.bridge_test_server(port, true, true);
        let rotated = owner(&mut client, root);
        assert_ne!(fresh, rotated);
        let next_port = free_port();
        state.bridge_test_server(next_port, true, false);
        assert_ne!(rotated, owner(&mut client, root));
        drop(state);
        let closed = send(&mut client, root, call("get_capabilities"));
        assert_eq!(closed[0]["error"]["message"], UNAVAILABLE);
        let state = McpState::new(root.to_owned());
        state.bridge_test_server(next_port, true, false);
        owner(&mut client, root);
        fs::write(root.join("mcp-token"), "invalid-token").unwrap();
        assert_eq!(send(&mut client, root, initialize())[0]["error"]["message"], UNAVAILABLE);
        assert_eq!(fs::read_to_string(root.join("mcp-token")).unwrap(), "invalid-token");
        fs::remove_file(root.join("mcp-token")).unwrap();
        assert_eq!(send(&mut client, root, initialize())[0]["error"]["message"], UNAVAILABLE);
        assert!(!root.join("mcp-token").exists());
        fs::write(root.join("mcp-settings.json"), "{}").unwrap();
        assert_eq!(send(&mut client, root, initialize())[0]["error"]["message"], UNAVAILABLE);
    }

    fn read_headers(reader: &mut BufReader<TcpStream>) -> String {
        let mut text = String::new();
        while !text.ends_with("\r\n\r\n") {
            assert!(reader.read_line(&mut text).unwrap() > 0);
        }
        text
    }

    #[test]
    fn impostor_gets_no_bearer_and_ambiguous_failures_never_replay() {
        let dir = folder();
        let root = dir.path();
        let token = mcp::fresh_token().unwrap();
        fs::write(root.join("mcp-token"), &token).unwrap();
        let partial = "HTTP/1.1 404 Not Found\r\nContent-Length: 12\r\n\r\n{}";
        let busy = "HTTP/1.1 503 Busy\r\nContent-Length: 0\r\n\r\n";
        let valid = json!({"jsonrpc":"2.0","id":"call","result":{}}).to_string();
        let truncated = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{valid}", valid.len() + 1);
        let leak = json!({"jsonrpc":"2.0","id":"call","result":{"text":token}}).to_string();
        let reflected = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{leak}", leak.len());
        for (response, expected) in [
            (None, UNVERIFIED),
            (Some(String::new()), UNCERTAIN),
            (Some(partial.to_owned()), UNCERTAIN),
            (Some(truncated), UNCERTAIN),
            (Some(reflected), UNCERTAIN),
            (Some(busy.to_owned()), BUSY),
        ] {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
            let port = listener.local_addr().unwrap().port();
            let config = json!({"enabled":true,"port":port,"allowChanges":false});
            fs::write(root.join("mcp-settings.json"), config.to_string()).unwrap();
            let key = token.clone();
            let server = thread::spawn(move || {
                let (socket, _) = listener.accept().unwrap();
                socket.set_read_timeout(Some(SHORT)).unwrap();
                let mut reader = BufReader::new(socket);
                let probe = read_headers(&mut reader);
                assert!(probe.starts_with("GET /mcp-identity "));
                assert!(!probe.contains(&key));
                assert!(!probe.contains("Authorization:"));
                let prefix = "X-Oficina-Challenge: ";
                let challenge = probe.lines().find_map(|line| line.strip_prefix(prefix)).unwrap();
                let secret = if response.is_some() { key.as_str() } else { "wrong" };
                let (hmac_key, input) = mcp::identity_input(secret, port, challenge);
                let tag = ring::hmac::sign(&hmac_key, input.as_bytes());
                let proof: String = tag.as_ref().iter().map(|byte| format!("{byte:02x}")).collect();
                let json = json!({"proof":proof}).to_string();
                write!(reader.get_mut(), "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{json}", json.len()).unwrap();
                if let Some(reply) = response {
                    let headers = read_headers(&mut reader);
                    assert!(headers.starts_with("POST /mcp "));
                    assert!(headers.contains(&format!("Authorization: Bearer {key}")));
                    let length = headers.lines().find_map(|line| line.strip_prefix("Content-Length: ")).unwrap();
                    let mut bytes = vec![0; length.parse().unwrap()];
                    reader.read_exact(&mut bytes).unwrap();
                    assert_eq!(serde_json::from_slice::<Value>(&bytes).unwrap(), call("create_project"));
                    reader.get_mut().write_all(reply.as_bytes()).unwrap();
                } else {
                    let mut tail = Vec::new();
                    reader.read_to_end(&mut tail).unwrap();
                    assert!(tail.is_empty());
                }
                listener
            });
            let messages = send(&mut Bridge::default(), root, call("create_project"));
            let listener = server.join().unwrap();
            listener.set_nonblocking(true).unwrap();
            assert_eq!(listener.accept().unwrap_err().kind(), io::ErrorKind::WouldBlock);
            assert_eq!(messages.len(), 1);
            assert_eq!(messages[0]["error"]["message"], expected);
        }
    }
}
