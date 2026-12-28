//! Desktop chat host for ACP assistants and direct models. No assistant, credentials or discovery work at startup.
mod agents;
mod antigravity;
pub(crate) mod custom;
mod protocol;
mod direct;
pub(crate) mod models;
mod vault;

use crate::{
    mcp::{self, panel::{Mode, Notice, Panel, Summary}, Dispatch},
    mcp_clients::{Checked, Process},
};
use agents::{Agent, Report, AGENTS};
use serde::Serialize;
use std::{
    collections::HashMap,
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        mpsc::{self, SyncSender},
        Arc, Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{Emitter, Manager, State};

const MAX_CHATS: usize = 2;
const MAX_PROMPT: usize = 64 * 1024;

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Update {
    Text { text: String },
    Tool { tool: String, state: String },
    Approval { approval_id: String, tool: String, expires_at: u64, summary: Summary },
    TurnEnd,
    Error { code: &'static str },
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    chat_id: String,
    sequence: u64,
    #[serde(flatten)]
    update: Update,
}

struct Events {
    id: String,
    sequence: Mutex<u64>,
    emit: Box<dyn Fn(Event) + Send + Sync>,
    revoke: Box<dyn Fn(&str) + Send + Sync>,
}

impl Events {
    fn send(&self, update: Update) {
        let mut sequence = self.sequence.lock().unwrap();
        *sequence += 1;
        (self.emit)(Event { chat_id: self.id.clone(), sequence: *sequence, update });
    }

    fn notice(&self, notice: Notice) {
        self.send(match notice {
            Notice::Approval { id, tool, expires_at, summary } => Update::Approval { approval_id: id, tool, expires_at, summary },
            Notice::Activity { tool, state } => Update::Tool { tool, state },
        });
    }
}

struct Chat {
    server: String,
    panel: Panel,
    events: Arc<Events>,
    stopped: Arc<AtomicBool>,
    busy: AtomicBool,
    cancel: AtomicBool,
    prompts: SyncSender<String>,
    process: Mutex<Option<Process>>,
}

impl Chat {
    fn alive(&self) -> bool {
        let mut process = self.process.lock().unwrap();
        process.as_mut().is_some_and(|p| matches!(p.child.try_wait(), Ok(None)))
    }

    fn prompt(&self, text: String) -> Checked<()> {
        if text.trim().is_empty() || text.len() > MAX_PROMPT {
            return Err("invalidPrompt");
        }
        if self.busy.swap(true, SeqCst) {
            return Err("busy");
        }
        self.cancel.store(false, SeqCst);
        if self.stopped.load(SeqCst) || self.prompts.try_send(text).is_err() {
            self.busy.store(false, SeqCst);
            return Err("closed");
        }
        Ok(())
    }

    fn mode(&self, mode: Mode) {
        if self.panel.mode(mode) {
            (self.events.revoke)(&self.events.id);
        }
    }

    // Ends the current turn only. Access closes now, and the worker then cancels the ACP prompt.
    fn interrupt(&self) {
        if self.busy.load(SeqCst) {
            self.cancel.store(true, SeqCst);
            self.panel.turn(false);
            (self.events.revoke)(&self.events.id);
        }
    }

    fn stop(&self) {
        if !self.stopped.swap(true, SeqCst) {
            self.panel.revoke();
            (self.events.revoke)(&self.events.id);
        }
    }

    fn close(&self) {
        self.stop();
        if let Some(mut process) = self.process.lock().unwrap().take() {
            process.terminate();
        }
    }
}

impl Drop for Chat {
    fn drop(&mut self) {
        self.close();
    }
}

#[derive(Default)]
pub(crate) struct Chats {
    sessions: Mutex<HashMap<String, Arc<Chat>>>,
    opening: Mutex<()>,
    exiting: AtomicBool,
}

impl Chats {
    fn get(&self, id: &str) -> Checked<Arc<Chat>> {
        let sessions = self.sessions.lock().unwrap();
        sessions.get(id).filter(|c| !c.stopped.load(SeqCst)).cloned().ok_or("closed")
    }

    fn request(&self, request: &str) -> Option<Arc<Chat>> {
        let (id, _) = request.strip_prefix("panel-")?.split_once('-')?;
        self.get(id).ok()
    }

    pub(crate) fn claim(&self, request: &str) -> bool {
        self.request(request).is_some_and(|chat| chat.panel.claim(request))
    }

    pub(crate) fn complete(&self, request: &str, result: serde_json::Value) -> bool {
        self.request(request).is_some_and(|chat| chat.panel.complete(request, result))
    }

    fn close(&self, id: &str) {
        let chat = self.sessions.lock().unwrap().remove(id);
        if let Some(chat) = chat {
            chat.close();
        }
    }

    pub(crate) fn shutdown(&self) {
        self.exiting.store(true, SeqCst);
        let sessions = std::mem::take(&mut *self.sessions.lock().unwrap());
        for chat in sessions.into_values() {
            chat.close();
        }
    }

    fn open(
        &self, agent: &'static Agent, events: Arc<Events>, dispatch: Dispatch,
        launch: impl FnOnce(&std::path::Path, &Panel, &str) -> Checked<Command>,
    ) -> Checked<String> {
        let _lane = self.opening.try_lock().map_err(|_| "busy")?;
        {
            let mut sessions = self.sessions.lock().unwrap();
            sessions.retain(|_, chat| !chat.stopped.load(SeqCst));
            if sessions.len() >= MAX_CHATS || self.exiting.load(SeqCst) {
                return Err("busy");
            }
        }
        let id = events.id.clone();
        let sink = events.clone();
        let panel = Panel::start(id.clone(), Arc::new(move |notice| sink.notice(notice)), dispatch)?;
        let server = format!("oficina_{}", &id[..16]);
        let dir = agents::private_dir()?;
        let command = launch(dir.path(), &panel, &server)?;
        let (prompts, receive) = mpsc::sync_channel(1);
        let (ready, result) = mpsc::sync_channel(1);
        let chat = {
            let mut sessions = self.sessions.lock().unwrap();
            if self.exiting.load(SeqCst) {
                return Err("closed");
            }
            let process = Process::spawn(command, true).map_err(|_| "launchFailed")?;
            let chat = Arc::new(Chat {
                server, panel, events, prompts,
                busy: AtomicBool::new(false),
                cancel: AtomicBool::new(false),
                stopped: Arc::new(AtomicBool::new(false)),
                process: Mutex::new(Some(process)),
            });
            sessions.insert(id.clone(), chat.clone());
            chat
        };
        let worker = thread::Builder::new().name("oficina-acp".into()).spawn(move || {
            let pipes = {
                let mut process = chat.process.lock().unwrap();
                process.as_mut().ok_or("closed").and_then(|p| protocol::Pipes::start(p, chat.stopped.clone()))
            };
            let outcome = pipes.and_then(|io| io.run(&chat, agent, dir.path(), receive, &ready));
            let stopped = chat.stopped.load(SeqCst);
            chat.close();
            if stopped {
                if chat.busy.swap(false, SeqCst) {
                    chat.events.send(Update::TurnEnd);
                }
            } else if let Err(code) = outcome {
                chat.events.send(Update::Error { code });
            }
            let _ = ready.try_send(Err(outcome.err().unwrap_or("closed")));
        });
        let opened = if worker.is_err() {
            Err("unavailable")
        } else {
            result.recv_timeout(Duration::from_secs(185)).unwrap_or(Err("timeout"))
        };
        if let Err(code) = opened {
            self.close(&id);
            return Err(code);
        }
        self.get(&id)?;
        Ok(id)
    }
}

#[tauri::command]
pub(crate) async fn agent_list(app: tauri::AppHandle) -> Checked<Vec<Report>> {
    tauri::async_runtime::spawn_blocking(move || {
        let chats = app.state::<Chats>();
        let _lane = chats.opening.try_lock().map_err(|_| "busy")?;
        let dir = agents::private_dir()?;
        Ok(AGENTS.iter().map(|agent| agent.report(dir.path())).collect())
    }).await.map_err(|_| "unavailable")?
}

#[tauri::command]
pub(crate) async fn agent_open(app: tauri::AppHandle, agent_id: String) -> Checked<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let emitter = app.clone();
        let broker = app.clone();
        let events = Arc::new(Events {
            id: mcp::fresh_token().map_err(|_| "unavailable")?[..32].to_owned(),
            sequence: Mutex::new(0),
            emit: Box::new(move |event| {
                let _ = emitter.emit_to("main", "agent-chat", event);
            }),
            revoke: Box::new(move |id| {
                let _ = broker.emit_to("main", "mcp-tool-call", serde_json::json!({"revokeChat":id}));
            }),
        });
        let chats = app.state::<Chats>();
        if agent_id.starts_with("model-") {
            let model = models::find(&app, &agent_id)?;
            return chats.open_model(model, events, mcp::app_dispatch(app.clone()), Arc::new(vault::System));
        }
        if agent_id.starts_with("custom-") {
            let profile = custom::find(&app, &agent_id)?;
            return chats.open(&agents::CUSTOM, events, mcp::app_dispatch(app.clone()), |cwd, _, _| profile.prepare(cwd));
        }
        let agent = AGENTS.iter().find(|agent| agent.id == agent_id).ok_or("notFound")?;
        chats.open(agent, events, mcp::app_dispatch(app.clone()), |cwd, panel, server| agent.launch(cwd, panel, server))
    }).await.map_err(|_| "unavailable")?
}

#[tauri::command]
pub(crate) fn agent_send(chats: State<'_, Chats>, chat_id: String, text: String) -> Checked<()> {
    chats.get(&chat_id)?.prompt(text)
}

#[tauri::command]
pub(crate) fn agent_stop(chats: State<'_, Chats>, chat_id: String) {
    if let Ok(chat) = chats.get(&chat_id) {
        chat.interrupt();
    }
}

#[tauri::command]
pub(crate) fn agent_set_mode(chats: State<'_, Chats>, chat_id: String, mode: Mode) -> Checked<()> {
    chats.get(&chat_id)?.mode(mode);
    Ok(())
}

#[tauri::command]
pub(crate) fn agent_approve(chats: State<'_, Chats>, chat_id: String, approval_id: String, allow: bool) -> bool {
    chats.get(&chat_id).is_ok_and(|chat| chat.panel.answer(&approval_id, allow))
}

#[tauri::command]
pub(crate) async fn agent_close(app: tauri::AppHandle, chat_id: String) -> Checked<()> {
    tauri::async_runtime::spawn_blocking(move || app.state::<Chats>().close(&chat_id)).await.map_err(|_| "unavailable")
}

impl Drop for Chats {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{fs, net::TcpStream, path::Path, time::Instant};

    #[test]
    fn stale_ids_cannot_route_claims_replies_or_approvals() {
        let chats = Chats::default();
        assert!(chats.get("closed").is_err());
        assert!(!chats.claim("panel-closed-1-1"));
        assert!(!chats.complete("panel-closed-1-1", json!({"content":[]})));
        chats.close("closed");
    }

    #[test]
    fn terminate_reaps_an_interactive_process() {
        let mut command = Command::new(std::env::current_exe().unwrap());
        command.args(["--exact", "mcp_clients::tests::process_fixture"]);
        command.env("OFICINA_MCP_PROCESS_FIXTURE", "slow");
        let mut process = Process::spawn(command, true).unwrap();
        assert!(process.child.try_wait().unwrap().is_none());
        process.terminate();
        assert!(!process.child.wait().unwrap().success());
    }

    #[test]
    #[ignore = "CI runs the compiled ACP host with a Node fixture"]
    fn fake_agent_binary() {
        let files = agents::private_dir().unwrap();
        let path = files.path();
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/desktop/fake-acp.mjs");
        let chats = Arc::new(Chats::default());
        let (tx, rx) = mpsc::channel();
        let events = Arc::new(Events {
            id: "0123456789abcdef0123456789abcdef".into(),
            sequence: Mutex::new(0),
            emit: Box::new(move |event| tx.send(event).unwrap()),
            revoke: Box::new(|_| {}),
        });
        let sent = Arc::new(Mutex::new(Vec::new()));
        let log = sent.clone();
        let host = Arc::downgrade(&chats);
        let dispatch: Dispatch = Arc::new(move |request| {
            let host = host.upgrade().unwrap();
            let id = &request.request_id;
            assert!(host.claim(id));
            let data = serde_json::to_value(&request).unwrap();
            log.lock().unwrap().push(data["name"].as_str().unwrap().to_owned());
            assert!(host.complete(id, json!({"content":[{"type":"text","text":"OK"}]})));
            Ok(())
        });
        let node = crate::mcp_clients::locate("node", &crate::mcp_clients::search_dirs()).unwrap();
        let id = chats.open(&AGENTS[3], events, dispatch, |cwd, _, _| {
            let mut command = crate::mcp_clients::checked_command(&node, cwd, &[])?;
            command.arg(fixture).arg(path);
            Ok(command)
        }).unwrap();
        let chat = chats.get(&id).unwrap();
        chat.mode(Mode::Ask);
        assert_eq!(chat.prompt("x".repeat(MAX_PROMPT + 1)), Err("invalidPrompt"));
        chat.prompt(" ".repeat(MAX_PROMPT - "exercise".len()) + "exercise").unwrap();
        assert_eq!(chat.prompt("duplicate".into()), Err("busy"));
        let mut answer = String::new();
        let mut last = 0;
        let mut receive = || {
            let event = rx.recv_timeout(Duration::from_secs(15)).unwrap();
            assert_eq!(event.chat_id, id);
            assert_eq!(event.sequence, last + 1);
            last = event.sequence;
            event.update
        };
        loop {
            match receive() {
                Update::Approval { approval_id, .. } => assert!(chat.panel.answer(&approval_id, true)),
                Update::Text { text } => answer.push_str(&text),
                Update::TurnEnd => break,
                Update::Error { code } => panic!("{code}"),
                _ => {}
            }
        }
        assert_eq!(answer, "checked [redacted]");
        assert!(!path.join("marker").exists());
        let port: u16 = fs::read_to_string(path.join("port")).unwrap().parse().unwrap();
        let address = std::net::SocketAddr::from(([127, 0, 0, 1], port));
        let live = || TcpStream::connect_timeout(&address, Duration::from_millis(250)).is_ok();
        assert!(live());
        chat.prompt("stop".into()).unwrap();
        let Update::Approval { approval_id, .. } = receive() else { panic!("missing approval") };
        chat.interrupt();
        assert!(!chat.panel.answer(&approval_id, true));
        while !matches!(receive(), Update::TurnEnd) {}
        assert!(path.join("cancelled").is_file());
        assert!(chat.alive() && live());
        chat.prompt("again".into()).unwrap();
        while !matches!(receive(), Update::TurnEnd) {}
        chats.close(&id);
        assert!(chats.get(&id).is_err());
        assert!(chat.panel.bearer().is_empty());
        let deadline = Instant::now() + Duration::from_secs(5);
        while chat.alive() || live() {
            assert!(Instant::now() < deadline, "process tree survived close");
            thread::sleep(Duration::from_millis(50));
        }
        assert_eq!(*sent.lock().unwrap(), ["get_status", "create_project", "get_status"]);
    }
}
