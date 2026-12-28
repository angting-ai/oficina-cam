//! One worker per direct chat. The worker owns only complete, in-memory turns.
mod wire;
#[cfg(test)]
mod tests;

use super::{
    models::{valid_name, Endpoint, Format, Model},
    protocol::Text,
    vault::Vault,
    *,
};
use reqwest::{header::HeaderValue, Client, RequestBuilder, Response};
use serde_json::{json, Value};
use std::{collections::VecDeque, time::Instant};

const BAD: &str = "modelFailed";
const MAX_RESPONSE: usize = 8 * 1024 * 1024;
const MAX_EVENT: usize = 1024 * 1024;
const MAX_HISTORY: usize = 12 * 1024 * 1024;
const TURN: Duration = Duration::from_secs(900);

fn request(endpoint: &Endpoint, key: Option<&str>, body: Option<Value>) -> Checked<RequestBuilder> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let listing = body.is_none();
    let connect = if endpoint.local { 2 } else { 10 };
    let mut builder = Client::builder().redirect(reqwest::redirect::Policy::none()).retry(reqwest::retry::never())
        .no_proxy().connect_timeout(Duration::from_secs(connect))
        .read_timeout(Duration::from_secs(if listing { connect } else { 90 }))
        .timeout(Duration::from_secs(if listing { connect + 1 } else { 600 }));
    // Never ask DNS or the hosts file to resolve the local presets.
    if endpoint.local {
        builder = builder.resolve_to_addrs("localhost", &[
            std::net::SocketAddr::from(([127, 0, 0, 1], 0)),
            std::net::SocketAddr::from((std::net::Ipv6Addr::LOCALHOST, 0)),
        ]);
    }
    let client = builder.build().map_err(|_| BAD)?;
    let mut req = match body {
        None => client.get(format!("{}/models", endpoint.address)),
        Some(data) => {
            let path = match endpoint.format {
                Format::Chat => "chat/completions",
                Format::Responses => "responses",
                Format::Messages => "messages",
            };
            client.post(format!("{}/{path}", endpoint.address))
                .header("content-type", "application/json").header("accept", "text/event-stream")
                .body(serde_json::to_vec(&data).map_err(|_| BAD)?)
        }
    };
    let messages = endpoint.format == Format::Messages;
    if messages {
        req = req.header("anthropic-version", "2023-06-01");
    }
    if let Some(secret) = key {
        let value = if messages { secret.to_owned() } else { format!("Bearer {secret}") };
        let mut header = HeaderValue::from_bytes(value.as_bytes()).map_err(|_| "wrongKey")?;
        header.set_sensitive(true);
        req = req.header(if messages { "x-api-key" } else { "authorization" }, header);
    }
    Ok(req)
}

async fn send(req: RequestBuilder) -> Checked<Response> {
    let response = req.send().await.map_err(|e| if e.is_timeout() { "timeout" } else { BAD })?;
    match response.status().as_u16() {
        200 => {}
        401 | 403 => return Err("wrongKey"),
        _ => return Err(BAD),
    }
    if response.content_length().is_some_and(|n| n > MAX_RESPONSE as u64) {
        return Err("outputLimit");
    }
    Ok(response)
}

pub(super) async fn names(endpoint: &Endpoint, key: Option<&str>) -> Checked<Vec<String>> {
    let mut response = send(request(endpoint, key, None)?).await?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| BAD)? {
        if chunk.len() > MAX_RESPONSE - bytes.len() {
            return Err("outputLimit");
        }
        bytes.extend_from_slice(&chunk);
    }
    let data: Value = serde_json::from_slice(&bytes).map_err(|_| BAD)?;
    let models = data["data"].as_array().ok_or(BAD)?;
    Ok(models.iter().filter_map(|m| m["id"].as_str())
        .filter(|s| valid_name(s) && !key.is_some_and(|secret| s.contains(secret)))
        .take(2048).map(str::to_owned).collect())
}

#[derive(Default)]
struct Stream {
    line: Vec<u8>,
    data: Vec<u8>,
    size: usize,
    count: usize,
    total: usize,
    cr: bool,
}

impl Stream {
    // Parse bytes before UTF-8 so even split code points and CRLF work.
    fn push(&mut self, chunk: &[u8], mut event: impl FnMut(&[u8]) -> Checked<bool>) -> Checked<bool> {
        self.total += chunk.len();
        if self.total > MAX_RESPONSE {
            return Err("outputLimit");
        }
        for &byte in chunk {
            let skip = self.cr && byte == b'\n';
            self.cr = byte == b'\r';
            if skip {
                continue;
            }
            self.size += 1;
            if self.size > MAX_EVENT || self.count > 16384 {
                return Err("outputLimit");
            }
            if !matches!(byte, b'\n' | b'\r') {
                self.line.push(byte);
                continue;
            }
            if self.line.is_empty() {
                self.size = 0;
                if !self.data.is_empty() {
                    self.count += 1;
                    self.data.pop();
                    if event(&self.data)? {
                        return Ok(true);
                    }
                    self.data.clear();
                }
            } else if let Some(line) = self.line.strip_prefix(b"data:") {
                self.data.extend_from_slice(line.strip_prefix(b" ").unwrap_or(line));
                self.data.push(b'\n');
            }
            self.line.clear();
        }
        Ok(false)
    }
}

async fn stream(chat: &Chat, endpoint: &Endpoint, key: Option<&str>, body: Value, text: &mut Text) -> Checked<wire::Reply> {
    let mut response = send(request(endpoint, key, Some(body))?).await?;
    let mut frames = Stream::default();
    let mut reply = wire::Reply::default();
    while let Some(chunk) = response.chunk().await.map_err(|_| BAD)? {
        if frames.push(&chunk, |bytes| {
            if chat.cancelled() {
                return Err("closed");
            }
            if bytes == b"[DONE]" && endpoint.format == Format::Chat {
                reply.done = true;
                return Ok(true);
            }
            let data: Value = serde_json::from_slice(bytes).map_err(|_| BAD)?;
            let delta = reply.event(endpoint.format, &data)?;
            text.filtered(chat, delta, reply.done, key)?;
            Ok(reply.done)
        })? {
            break;
        }
    }
    reply.validate(key)?;
    text.filtered(chat, "", true, key)?;
    if let Some(secret) = key {
        reply.text = reply.text.replace(secret, "[redacted]");
    }
    Ok(reply)
}

#[derive(Default)]
struct History {
    turns: VecDeque<(usize, Vec<Value>)>,
    bytes: usize,
}

impl History {
    fn fit(&mut self, current: &[Value]) -> Checked<usize> {
        let size = serde_json::to_vec(current).map_err(|_| BAD)?.len();
        if size > MAX_HISTORY {
            return Err("outputLimit");
        }
        while self.bytes + size > MAX_HISTORY || self.turns.len() >= 24 {
            let (length, _) = self.turns.pop_front().ok_or(BAD)?;
            self.bytes -= length;
        }
        Ok(size)
    }
}

impl Chat {
    fn cancelled(&self) -> bool {
        self.stopped.load(SeqCst) || self.cancel.load(SeqCst)
    }

    fn run_model(
        &self, model: &Model, endpoint: &Endpoint, key: Option<&str>, prompt: String,
        history: &mut History, call: &impl Fn(&str, Value) -> Value,
    ) -> Checked<()> {
        let deadline = Instant::now() + TURN;
        let tools = wire::catalog(endpoint.format, self.panel.tools());
        let mut current = vec![json!({"role":"user","content":prompt})];
        let mut text = Text::default();
        for round in 0..=8 {
            history.fit(&current)?;
            let mut messages: Vec<_> = history.turns.iter().flat_map(|(_, turn)| turn.iter().cloned()).collect();
            messages.extend_from_slice(&current);
            let body = wire::request(endpoint.format, &model.model, &tools, &messages);
            // Time out a borrow, never restart a request. Dropping the pinned future cancels its HTTP body.
            let reply = tauri::async_runtime::block_on(async {
                let mut pending = std::pin::pin!(stream(self, endpoint, key, body, &mut text));
                loop {
                    if self.cancelled() {
                        return Err("closed");
                    }
                    if Instant::now() >= deadline {
                        return Err("timeout");
                    }
                    if let Ok(result) = tokio::time::timeout(Duration::from_millis(40), pending.as_mut()).await {
                        return result;
                    }
                }
            })?;
            let complete = reply.calls.is_empty();
            if !complete && round == 8 {
                return Err("outputLimit");
            }
            let mut results = Vec::new();
            let mut size = 0;
            for tool in reply.calls.values() {
                if self.cancelled() {
                    return Err("closed");
                }
                // Reserve the full approval wait and renderer lease before starting another call.
                if deadline.saturating_duration_since(Instant::now()) < Duration::from_secs(256) {
                    return Err("timeout");
                }
                let result = call(&tool.name, tool.input.clone());
                size += result.to_string().len();
                if size > MAX_HISTORY {
                    return Err("outputLimit");
                }
                results.push(result);
            }
            reply.append(endpoint.format, &mut current, results);
            if complete {
                let bytes = history.fit(&current)?;
                history.bytes += bytes;
                history.turns.push_back((bytes, current));
                return Ok(());
            }
        }
        Err("outputLimit")
    }
}

impl Chats {
    pub(super) fn open_model(
        &self, model: Model, events: Arc<Events>, dispatch: Dispatch, vault: Arc<dyn Vault>,
    ) -> Checked<String> {
        let _lane = self.opening.try_lock().map_err(|_| "busy")?;
        let endpoint = model.service.endpoint()?;
        let mut sessions = self.sessions.lock().unwrap();
        sessions.retain(|_, chat| !chat.stopped.load(SeqCst));
        if sessions.len() >= MAX_CHATS || self.exiting.load(SeqCst) {
            return Err("busy");
        }
        let id = events.id.clone();
        let sink = events.clone();
        let panel = Panel::direct(id.clone(), Arc::new(move |notice| sink.notice(notice)))?;
        let (prompts, receive) = mpsc::sync_channel(1);
        let chat = Arc::new(Chat {
            server: String::new(), panel, events, prompts,
            busy: AtomicBool::new(false),
            cancel: AtomicBool::new(false),
            stopped: Arc::new(AtomicBool::new(false)),
            process: Mutex::new(None),
        });
        let worker = chat.clone();
        thread::Builder::new().name("oficina-model".into()).spawn(move || {
            let chat = worker;
            let mut history = History::default();
            let call = chat.panel.caller(dispatch);
            while !chat.stopped.load(SeqCst) {
                let Ok(prompt) = receive.recv_timeout(Duration::from_millis(100)) else { continue };
                chat.panel.turn(true);
                let outcome = endpoint.key(vault.as_ref()).and_then(|key| {
                    chat.run_model(&model, &endpoint, key.as_deref(), prompt, &mut history, &call)
                });
                chat.panel.turn(false);
                if let Err(code) = outcome {
                    if !chat.cancelled() {
                        chat.stop();
                        chat.events.send(Update::Error { code });
                        break;
                    }
                }
                chat.busy.store(false, SeqCst);
                chat.events.send(Update::TurnEnd);
            }
        }).map_err(|_| "unavailable")?;
        sessions.insert(id.clone(), chat);
        Ok(id)
    }
}
