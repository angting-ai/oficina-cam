//! In-memory authority for one chat. No path to the external server's credentials.
use super::*;
mod summary;
pub(crate) use summary::Summary;

const APPROVAL_WAIT: Duration = Duration::from_secs(240);
static NEXT_ID: AtomicU64 = AtomicU64::new(1 << 52);

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Mode {
    Read,
    Ask,
    Edits,
    Full,
}

// The classification is independent of all catalog annotations.
pub(crate) fn changes(name: &str) -> Option<bool> {
    match name {
        "get_status" | "list_machining_features" | "check_machining" | "list_cad_bodies" | "list_projects" | "get_project" | "get_libraries" | "get_operation_schema" |
        "get_job" | "capture_view" | "get_capabilities" | "list_features" | "validate_plan" |
        "get_report" | "list_posts" => Some(false),
        "update_workholding" | "save_project_as" |
        "create_project" | "link_cad_body" | "activate_project" | "import_stl" | "receive_model" | "update_setup" | "add_operation" |
        "update_operation" | "remove_operation" | "reorder_operations" | "select_operations" |
        "calculate_operations" | "cancel_job" | "set_view" | "show_simulation" | "close_simulation" |
        "begin_draft" | "import_model" | "set_resources" | "set_fixtures" | "analyze_geometry" |
        "propose_plan" | "apply_plan" | "simulate_plan" | "commit_draft" | "discard_draft" => Some(true),
        _ => None,
    }
}

// Only synchronous project edits and the guarded calculation publication
// have a checkpoint. Private drafts share two names with the live API.
pub(super) fn reversible(name: &str, arguments: &Value) -> bool {
    arguments.get("contractVersion").is_none() && arguments.get("draftId").is_none()
        && arguments.get("replaceExisting") != Some(&Value::Bool(true))
        && matches!(name, "create_project" | "set_view" | "show_simulation" | "close_simulation" |
            "import_stl" | "receive_model" | "update_setup" | "add_operation" | "update_operation" |
            "reorder_operations" | "select_operations" | "calculate_operations")
}

pub(crate) enum Notice {
    Approval { id: String, tool: String, expires_at: u64, summary: Summary },
    Activity { tool: String, state: String },
}

type Notify = Arc<dyn Fn(Notice) + Send + Sync>;

struct Approval {
    reply: mpsc::Sender<bool>,
    until: Instant,
}

struct Access {
    mode: Mode,
    active: bool,
    epoch: u64,
    approvals: HashMap<String, Approval>,
}

pub(super) struct Gate {
    pub(super) id: String,
    pub(super) notify: Notify,
    access: Mutex<Access>,
}

impl Gate {
    fn new(id: String, notify: Notify) -> Self {
        Self {
            id,
            notify,
            access: Mutex::new(Access { mode: Mode::Read, active: false, epoch: 1, approvals: HashMap::new() }),
        }
    }

    fn answer(&self, id: &str, allow: bool) -> bool {
        let mut access = self.access.lock().unwrap();
        let Some(approval) = access.approvals.remove(id) else { return false };
        Instant::now() < approval.until && approval.reply.send(allow).is_ok()
    }

    pub(super) fn authorize(&self, name: &str, arguments: &Value, client: Option<Client>, wait: Duration) -> Option<(bool, u64)> {
        let changing = changes(name)?;
        let client = client?;
        let mut access = self.access.lock().unwrap();
        let epoch = access.epoch;
        if !access.active || client.expires_at <= now() || changing && access.mode == Mode::Read {
            return None;
        }
        if !changing || access.mode == Mode::Full || access.mode == Mode::Edits && reversible(name, arguments) {
            return Some((access.mode != Mode::Read, epoch));
        }
        // Reserve enough of the authenticated session for both phases before prompting.
        let expires_at = now() + wait.as_millis() as u64;
        if client.expires_at <= expires_at + CALL_TIMEOUT.as_millis() as u64 || access.approvals.len() >= MAX_CONNECTIONS {
            return None;
        }
        let id = fresh_token().ok()?[..24].to_owned();
        let (reply, receive) = mpsc::channel();
        let until = Instant::now() + wait;
        access.approvals.insert(id.clone(), Approval { reply, until });
        drop(access);
        let summary = Summary::new(arguments);
        (self.notify)(Notice::Approval { id: id.clone(), tool: name.to_owned(), expires_at, summary });
        let approved = receive.recv_timeout(until.saturating_duration_since(Instant::now())) == Ok(true);
        let mut access = self.access.lock().unwrap();
        access.approvals.remove(&id);
        (approved && access.epoch == epoch && Instant::now() < until).then_some((true, epoch))
    }

    pub(super) fn current(&self, epoch: u64) -> bool {
        let access = self.access.lock().unwrap();
        access.active && access.epoch == epoch
    }
}

// A shorter adapter timeout may close the request during review. Fail closed before dispatch.
// MCP HTTP clients keep the response side open. Pipelined requests are unsupported.
pub(super) fn connected_dispatch(stream: &TcpStream, dispatch: Dispatch) -> Dispatch {
    let peer = stream.try_clone().ok();
    Arc::new(move |request| {
        let stream = peer.as_ref().ok_or("disconnected")?;
        stream.set_nonblocking(true).map_err(|_| "disconnected")?;
        let result = stream.peek(&mut [0u8; 1]);
        stream.set_nonblocking(false).map_err(|_| "disconnected")?;
        if !matches!(result, Err(e) if e.kind() == std::io::ErrorKind::WouldBlock) {
            return Err("disconnected".into());
        }
        dispatch(request)
    })
}

pub(crate) struct Panel {
    core: Arc<Core>,
    listener: Mutex<Option<JoinHandle<()>>>,
    port: u16,
}

impl Panel {
    pub(crate) fn start(id: String, notify: Notify, dispatch: Dispatch) -> Result<Self, &'static str> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|_| "unavailable")?;
        let port = listener.local_addr().map_err(|_| "unavailable")?.port();
        let token = fresh_token().map_err(|_| "unavailable")?;
        let policy = Policy::Panel(Gate::new(id, notify));
        let config = Configuration { enabled: true, port, allow_changes: false, ..Default::default() };
        let core = Core::new(config, token, None, policy, next_id());
        let handle = listen(listener, port, core.clone(), dispatch).map_err(|_| "unavailable")?;
        Ok(Self { core, port, listener: Mutex::new(Some(handle)) })
    }

    // Same catalog, owner lifetime, authorization, leases and renderer as HTTP, without a listening socket.
    pub(crate) fn direct(id: String, notify: Notify) -> Result<Self, &'static str> {
        let token = fresh_token().map_err(|_| "unavailable")?;
        let policy = Policy::Panel(Gate::new(id, notify));
        let config = Configuration { enabled: true, port: 0, allow_changes: false, ..Default::default() };
        let core = Core::new(config, token, None, policy, next_id());
        core.running.store(true, Ordering::SeqCst);
        Ok(Self { core, port: 0, listener: Mutex::new(None) })
    }

    pub(crate) fn tools(&self) -> Vec<Value> {
        self.core.tools()
    }

    pub(crate) fn caller(&self, dispatch: Dispatch) -> impl Fn(&str, Value) -> Value + '_ {
        let client = Client { owner: next_id(), expires_at: now() + 86_400_000 };
        let generation = self.core.generation.load(Ordering::SeqCst);
        move |name, args| self.core.call(generation, Some(client), &dispatch, name, args, CALL_TIMEOUT)
    }

    fn gate(&self) -> &Gate {
        let Policy::Panel(gate) = &self.core.policy else { unreachable!() };
        gate
    }

    pub(crate) fn url(&self) -> String {
        format!("http://127.0.0.1:{}/mcp", self.port)
    }

    pub(crate) fn bearer(&self) -> String {
        self.core.token.lock().unwrap().clone()
    }

    pub(crate) fn answer(&self, id: &str, allow: bool) -> bool {
        self.gate().answer(id, allow)
    }

    fn invalidate(&self, mode: Option<Mode>, active: Option<bool>) -> bool {
        // Same lock order as Core::call. Fence even an answered but not yet dispatched request.
        let mut pending = self.core.pending.lock().unwrap();
        let mut access = self.gate().access.lock().unwrap();
        if mode == Some(access.mode) {
            return false;
        }
        access.epoch += 1;
        access.mode = mode.unwrap_or(access.mode);
        access.active = active.unwrap_or(access.active);
        access.approvals.clear();
        pending.clear();
        true
    }

    pub(crate) fn mode(&self, mode: Mode) -> bool {
        self.invalidate(Some(mode), None)
    }

    pub(crate) fn turn(&self, active: bool) {
        self.invalidate(None, Some(active));
    }

    pub(crate) fn claim(&self, id: &str) -> bool {
        self.core.claim(id)
    }

    pub(crate) fn complete(&self, id: &str, result: Value) -> bool {
        self.core.complete(id, result).unwrap_or(false)
    }

    pub(crate) fn revoke(&self) {
        self.turn(false);
        self.core.token.lock().unwrap().clear();
        self.core.stop();
    }
}

impl Drop for Panel {
    fn drop(&mut self) {
        self.revoke();
        if let Some(listener) = self.listener.lock().unwrap().take() {
            let _ = listener.join();
        }
    }
}

pub(super) fn next_id() -> u64 {
    NEXT_ID.fetch_add(1, Ordering::Relaxed)
}

pub(super) enum Policy {
    External,
    Panel(Gate),
}

impl Policy {
    pub(super) fn visible(&self, name: &str) -> bool {
        matches!(self, Self::External) || changes(name).is_some()
    }

    pub(super) fn authorize(&self, core: &Core, tool: &Value, arguments: &Value,
        client: Option<Client>,
    ) -> Result<(bool, u64), Value> {
        let name = tool["name"].as_str().unwrap_or_default();
        match self {
            Self::External => {
                if name == "export_gcode" {
                    return Err(nc_denied());
                }
                let edits = core.configuration.lock().unwrap().allow_changes;
                if !edits && tool["annotations"]["readOnlyHint"] != true {
                    return Err(tool_error("MCP is read-only. Enable project changes in Oficina CAM settings to use this tool."));
                }
                Ok((edits, 0))
            }
            Self::Panel(gate) => {
                if !summary::valid(arguments, &tool["inputSchema"]) {
                    return Err(tool_error("Invalid CAM arguments."));
                }
                gate.authorize(name, arguments, client, APPROVAL_WAIT)
                    .ok_or_else(|| tool_error("Panel access denied."))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn client() -> Option<Client> {
        Some(Client { owner: next_id(), expires_at: now() + 600_000 })
    }

    fn fixture() -> (Panel, mpsc::Receiver<String>) {
        let (tx, rx) = mpsc::channel();
        let notify = Arc::new(move |notice| {
            if let Notice::Approval { id, .. } = notice {
                tx.send(id).unwrap();
            }
        });
        let panel = Panel::start("fixture".into(), notify, Arc::new(|_| panic!("unexpected dispatch"))).unwrap();
        panel.turn(true);
        (panel, rx)
    }

    #[test]
    fn independent_policies_and_closed_catalog() {
        let dir = tempfile::tempdir().unwrap();
        let external = McpState::new(dir.path().to_owned());
        let (panel, _) = fixture();
        let (other, _) = fixture();
        assert_ne!(panel.bearer(), other.bearer());
        assert_ne!(panel.bearer(), external.core.status().token);
        assert_ne!(panel.core.generation.load(Ordering::SeqCst), other.core.generation.load(Ordering::SeqCst));
        let mut write = json!({"name":"add_operation","annotations":{"readOnlyHint":false}});
        let allowed = |core: &Core, tool: &Value| core.policy.authorize(core, tool, &json!({}), client()).is_ok();
        panel.mode(Mode::Edits);
        assert!(allowed(&panel.core, &write));
        assert!(!allowed(&external.core, &write));
        assert!(!allowed(&other.core, &write));
        external.core.configuration.lock().unwrap().allow_changes = true;
        panel.mode(Mode::Read);
        assert!(allowed(&external.core, &write));
        write["annotations"]["readOnlyHint"] = json!(true);
        assert!(!allowed(&panel.core, &write));
        assert!(allowed(&panel.core, &json!({"name":"get_project"})));
        panel.mode(Mode::Edits);
        let listed = panel.core.tools();
        assert!(listed.iter().any(|tool| tool["name"] == "get_status"));
        for name in ["export_gcode", "export_project", "read_artifact", "prepare_release", "future_tool"] {
            assert!(!listed.iter().any(|tool| tool["name"] == name));
            write["name"] = json!(name);
            assert!(!allowed(&panel.core, &write));
        }
        assert!(!external.core.running.load(Ordering::SeqCst));
        let old = panel.bearer();
        panel.revoke();
        assert!(panel.bearer().is_empty());
        assert!(!panel.core.running.load(Ordering::SeqCst));
        assert!(token_valid(&old));
        assert!(token_valid(&other.bearer()));
    }

    #[test]
    fn edits_only_skips_review_for_checkpointed_live_changes() {
        let (panel, requests) = fixture();
        panel.mode(Mode::Edits);
        let gate = panel.gate();
        for tool in panel.tools() {
            let name = tool["name"].as_str().unwrap();
            if changes(name) != Some(true) {
                continue;
            }
            for args in [json!({}), json!({"contractVersion":2,"draftId":"d"})] {
                let automatic = args.get("draftId").is_none() && matches!(name,
                    "create_project" | "set_view" | "show_simulation" | "close_simulation" |
                    "import_stl" | "receive_model" | "update_setup" | "add_operation" | "update_operation" |
                    "reorder_operations" | "select_operations" | "calculate_operations");
                let result = gate.authorize(name, &args, client(), Duration::from_millis(1));
                assert_eq!(result.is_some(), automatic, "{name}");
                assert_eq!(requests.try_recv().is_ok(), !automatic, "{name}");
            }
        }
        assert!(gate.authorize("undo", &json!({}), client(), APPROVAL_WAIT).is_none());
    }

    #[test]
    fn concurrent_approval_ids_cannot_swap_or_replace_arguments() {
        let (send, receive) = mpsc::channel();
        let (sent, calls) = mpsc::channel();
        let notify = Arc::new(move |notice| {
            if let Notice::Approval { id, summary, .. } = notice {
                send.send((id, serde_json::to_value(summary).unwrap())).unwrap();
            }
        });
        let panel = Panel::direct("binding".into(), notify).unwrap();
        panel.mode(Mode::Ask);
        panel.turn(true);
        let dispatch: Dispatch = Arc::new(move |request| {
            sent.send(request.arguments).unwrap();
            Err("fixture".into())
        });
        let args = |feed| json!({"projectId":"A","expectedRevision":4,"operationId":7,"parameters":{"feed":feed}});
        thread::scope(|scope| {
            for feed in [300, 900] {
                let call = panel.caller(dispatch.clone());
                let input = args(feed);
                scope.spawn(move || call("update_operation", input));
            }
            let mut approvals = Vec::new();
            for _ in 0..2 {
                let (id, summary) = receive.recv_timeout(Duration::from_secs(2)).unwrap();
                assert_eq!(summary["omitted"], false);
                let fields = summary["fields"].as_array().unwrap();
                let feed = fields.iter().find(|f| f["path"] == "parameters.feed").unwrap()["value"].as_i64().unwrap();
                approvals.push((id, feed));
            }
            for (id, feed) in approvals.into_iter().rev() {
                assert!(panel.answer(&id, feed == 300));
                assert!(!panel.answer(&id, true));
            }
        });
        assert_eq!(calls.try_iter().collect::<Vec<_>>(), [args(300)]);
    }

    #[test]
    fn approval_expiry_and_cancellation_are_final() {
        let (panel, requests) = fixture();
        panel.mode(Mode::Ask);
        let ask = |wait| panel.gate().authorize("create_project", &json!({}), client(), wait);
        assert_eq!(APPROVAL_WAIT.as_secs(), 240);
        assert!(ask(Duration::from_millis(5)).is_none());
        assert!(!panel.answer(&requests.recv().unwrap(), true));
        for action in ["allow", "deny", "mode", "turn", "stop"] {
            panel.mode(Mode::Ask);
            panel.turn(true);
            thread::scope(|scope| {
                let pending = scope.spawn(|| ask(APPROVAL_WAIT));
                let id = requests.recv_timeout(Duration::from_secs(2)).unwrap();
                match action {
                    "mode" => assert!(panel.mode(Mode::Edits)),
                    "turn" => panel.turn(false),
                    "stop" => panel.revoke(),
                    _ => assert!(panel.answer(&id, action == "allow")),
                }
                assert!(!panel.answer(&id, true));
                assert_eq!(pending.join().unwrap().is_some(), action == "allow");
            });
        }
    }
}
