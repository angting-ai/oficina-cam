use super::*;
use crate::agent_chat::models::{normalized, Service};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
};

const KEY: &str = "fixture-token-987";

struct Fake(String);

impl Vault for Fake {
    fn get(&self, origin: &str) -> Checked<Option<String>> {
        assert_eq!(origin, self.0);
        Ok(Some(KEY.into()))
    }

    fn set(&self, _: &str, _: Option<&str>) -> Checked<()> {
        panic!("chat must not write credentials")
    }
}

#[test]
fn split_unicode_and_limit() {
    let mut stream = Stream::default();
    let mut frames = Vec::new();
    for byte in ": hello\r\ndata: ação\r\ndata: test\r\n\r\n".as_bytes() {
        stream.push(&[*byte], |data| {
            frames.push(String::from_utf8(data.to_vec()).unwrap());
            Ok(false)
        }).unwrap();
    }
    assert_eq!(frames, ["ação\ntest"]);
    assert_eq!(stream.push(&vec![0; MAX_EVENT + 1], |_| Ok(false)), Err("outputLimit"));
}

#[test]
fn image_outputs_and_partial_calls() {
    for format in [Format::Chat, Format::Messages, Format::Responses] {
        let mut reply = wire::Reply::default();
        for event in tool(format) {
            reply.event(format, &event).unwrap();
        }
        reply.validate(None).unwrap();
        let call = reply.calls.values_mut().next().unwrap();
        assert_eq!(call.input, json!({"name":"Flange"}));
        call.name = "capture_view".into();
        let mut history = Vec::new();
        let result = json!({"content":[{"type":"image","mimeType":"image/png","data":"YWJj"}]});
        reply.append(format, &mut history, vec![result]);
        assert_eq!(json!(history).to_string().contains("YWJj"), format != Format::Chat);
        let mut partial = wire::Reply::default();
        partial.event(format, &tool(format)[0]).unwrap();
        assert!(partial.validate(None).is_err());
    }
}

#[test]
fn reasoning_blocks_return_unchanged_and_in_order() {
    let mut reply = wire::Reply::default();
    let start = |i: u64, block: Value| json!({"type":"content_block_start","index":i,"content_block":block});
    let part = |i: u64, delta: Value| json!({"type":"content_block_delta","index":i,"delta":delta});
    let hidden = json!({"type":"redacted_thinking","data":"opaque"});
    for event in [
        start(0, json!({"type":"thinking","thinking":"","signature":""})),
        part(0, json!({"type":"thinking_delta","thinking":"first "})),
        part(0, json!({"type":"thinking_delta","thinking":"second"})),
        part(0, json!({"type":"signature_delta","signature":"signed"})),
        start(1, hidden.clone()),
        start(2, json!({"type":"text","text":""})),
        start(3, json!({"type":"tool_use","id":"c1","name":"get_status","input":{}})),
        json!({"type":"message_stop"}),
    ] {
        assert_eq!(reply.event(Format::Messages, &event).unwrap(), "");
    }
    reply.validate(None).unwrap();
    let mut history = Vec::new();
    reply.append(Format::Messages, &mut history, vec![json!({"content":[{"type":"text","text":"OK"}]})]);
    let thought = json!({"type":"thinking","thinking":"first second","signature":"signed"});
    let call = json!({"type":"tool_use","id":"c1","name":"get_status","input":{}});
    assert_eq!(history[0], json!({"role":"assistant","content":[thought, hidden, call]}));
    assert_eq!(history[1]["content"][0]["tool_use_id"], "c1");
}

#[test]
fn calls_without_arguments_and_cut_replies() {
    let mut reply = wire::Reply::default();
    let delta = json!({"tool_calls":[{"index":0,"id":"c1","function":{"name":"get_status"}}]});
    reply.event(Format::Chat, &json!({"choices":[{"delta":delta,"finish_reason":"tool_calls"}]})).unwrap();
    reply.validate(None).unwrap();
    assert_eq!(reply.calls[&0].input, json!({}));
    let cut = json!({"choices":[{"delta":{},"finish_reason":"length"}]});
    assert_eq!(wire::Reply::default().event(Format::Chat, &cut), Err("outputLimit"));
    let cut = json!({"type":"message_delta","delta":{"stop_reason":"max_tokens"}});
    assert_eq!(wire::Reply::default().event(Format::Messages, &cut), Err("outputLimit"));
}

fn tool(format: Format) -> Vec<Value> {
    let name = "create_project";
    let parts = ["{\"name\":", "\"Flange\"}"];
    let mut events = match format {
        Format::Chat => {
            let delta = json!({"tool_calls":[{"index":0,"id":"c1","function":{"name":name}}]});
            vec![json!({"choices":[{"delta":delta}]})]
        }
        Format::Responses => {
            let item = json!({"type":"function_call","call_id":"c1","name":name,"arguments":""});
            vec![json!({"type":"response.output_item.added","output_index":0,"item":item})]
        }
        Format::Messages => {
            let block = json!({"type":"tool_use","id":"c1","name":name,"input":{}});
            vec![json!({"type":"content_block_start","index":0,"content_block":block})]
        }
    };
    for part in parts {
        events.push(match format {
            Format::Chat => json!({"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":part}}]}}]}),
            Format::Responses => json!({"type":"response.function_call_arguments.delta","output_index":0,"delta":part}),
            Format::Messages => json!({"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":part}}),
        });
    }
    events.push(end(format));
    events
}

fn end(format: Format) -> Value {
    match format {
        Format::Chat => json!({"choices":[{"delta":{},"finish_reason":"stop"}]}),
        Format::Responses => json!({"type":"response.completed"}),
        Format::Messages => json!({"type":"message_stop"}),
    }
}

fn delta(format: Format, text: &str) -> Value {
    match format {
        Format::Chat => json!({"choices":[{"delta":{"content":text}}]}),
        Format::Responses => json!({"type":"response.output_text.delta","delta":text}),
        Format::Messages => json!({"type":"content_block_delta","delta":{"type":"text_delta","text":text}}),
    }
}

fn incoming(socket: &TcpStream, format: Format) -> Value {
    socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let mut reader = BufReader::new(socket);
    let mut length = 0;
    let mut authenticated = false;
    let mut version = false;
    let expected = if format == Format::Messages { format!("x-api-key: {KEY}") } else { format!("authorization: Bearer {KEY}") };
    loop {
        let mut line = String::new();
        assert!(reader.read_line(&mut line).unwrap() > 0);
        if line == "\r\n" {
            break;
        }
        authenticated |= line.trim().eq_ignore_ascii_case(&expected);
        version |= line.to_ascii_lowercase().starts_with("anthropic-version:");
        if let Some(size) = line.to_ascii_lowercase().strip_prefix("content-length:") {
            length = size.trim().parse().unwrap();
        }
    }
    assert!(authenticated);
    assert_eq!(version, format == Format::Messages);
    if length == 0 {
        return Value::Null;
    }
    let mut bytes = vec![0; length];
    reader.read_exact(&mut bytes).unwrap();
    let data: Value = serde_json::from_slice(&bytes).unwrap();
    assert!(data["tools"].as_array().unwrap().len() > 10);
    assert!(!data["tools"].to_string().contains("\"name\":\"export_gcode\""));
    assert!(data.to_string().contains("You help inside Oficina CAM."));
    data
}

fn events(socket: &mut TcpStream, frames: Vec<Value>) {
    write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n").unwrap();
    for item in frames {
        let data = format!("data: {item}\r\n\r\n");
        let mid = data.len() / 2;
        socket.write_all(&data.as_bytes()[..mid]).unwrap();
        thread::sleep(Duration::from_millis(2));
        socket.write_all(&data.as_bytes()[mid..]).unwrap();
    }
}

fn serve(listener: TcpListener, format: Format) {
    for step in 0..11 {
        let (mut socket, _) = listener.accept().unwrap();
        let body = incoming(&socket, format);
        match step {
            0 => {
                assert!(body.is_null());
                let data = json!({"data":[{"id":"fixture"},{"id":KEY}]});
                write!(socket, "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{data}").unwrap();
            }
            1 | 3 => events(&mut socket, tool(format)),
            2 | 4 => {
                let result = if format == Format::Responses { &body["input"] } else { &body["messages"] };
                let last = result.as_array().unwrap().last().unwrap().to_string();
                assert!(last.contains("c1"));
                assert!(last.contains(if step == 2 { "accepted" } else { "denied" }));
                events(&mut socket, vec![delta(format, "Hi fixture-"), delta(format, "token-987 "), end(format)]);
            }
            5 => {
                events(&mut socket, vec![delta(format, "fixture-partial ")]);
                socket.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
                match socket.read(&mut [0]) {
                    Ok(0) => {}
                    Err(e) if matches!(e.kind(),std::io::ErrorKind::ConnectionReset | std::io::ErrorKind::ConnectionAborted) => {}
                    _ => panic!("stop did not close stream"),
                }
            }
            6 => {
                assert!(!body.to_string().contains("fixture-partial "));
                events(&mut socket, vec![delta(format, "again "), end(format)]);
            }
            7 => write!(socket, "HTTP/1.1 302 Found\r\nLocation: /redirect\r\nContent-Length: 0\r\n\r\n").unwrap(),
            8 | 9 => write!(socket, "HTTP/1.1 401 Unauthorized\r\nX-Private: {KEY}\r\nConnection: close\r\n\r\n{KEY}").unwrap(),
            _ => write!(socket, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", MAX_RESPONSE + 1).unwrap(),
        }
    }
}

#[test]
#[ignore = "CI runs against a local scripted HTTP server"]
fn fake_model_http() {
    let invalid = Service {
        preset: "other".into(), address: "http://example.invalid/v1".into(), format: Format::Chat, auth: false,
    };
    assert!(invalid.endpoint().is_err());
    for format in [Format::Chat, Format::Responses, Format::Messages] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let service = Service { preset: "other".into(), address: format!("{origin}/v1"), format, auth: true };
        let endpoint = service.endpoint().unwrap();
        let vault = Arc::new(Fake(origin));
        let server = thread::spawn(move || serve(listener, format));
        let listed = tauri::async_runtime::block_on(names(&endpoint, Some(KEY))).unwrap();
        assert_eq!(listed, ["fixture"]);
        let chats = Arc::new(Chats::default());
        let (tx, rx) = mpsc::channel();
        let events = Arc::new(Events {
            id: "fixture".into(),
            sequence: Mutex::new(0),
            emit: Box::new(move |event| {
                assert!(!serde_json::to_string(&event).unwrap().contains(KEY));
                tx.send(event.update).unwrap();
            }),
            revoke: Box::new(|_| {}),
        });
        let calls = Arc::new(Mutex::new(Vec::new()));
        let sent = calls.clone();
        let host = Arc::downgrade(&chats);
        let dispatch: Dispatch = Arc::new(move |request| {
            let host = host.upgrade().unwrap();
            assert!(host.claim(&request.request_id));
            sent.lock().unwrap().push(serde_json::to_value(&request).unwrap()["arguments"].clone());
            assert!(host.complete(&request.request_id, json!({"content":[{"type":"text","text":"accepted"}]})));
            Ok(())
        });
        let model = normalized("model-fake".into(), service, "fixture".into()).unwrap();
        let id = chats.open_model(model, events, dispatch, vault).unwrap();
        let chat = chats.get(&id).unwrap();
        chat.mode(Mode::Ask);
        let receive = || rx.recv_timeout(Duration::from_secs(12)).unwrap();
        for allow in [true, false] {
            chat.prompt("change".into()).unwrap();
            let Update::Approval { approval_id, summary, .. } = receive() else { panic!("missing approval") };
            let shown = serde_json::to_value(summary).unwrap();
            assert_eq!(shown["fields"], json!([{"path":"name","value":"Flange","list":false}]));
            assert!(chat.panel.answer(&approval_id, allow));
            assert!(!chat.panel.answer(&approval_id, true));
            let mut text = String::new();
            loop {
                match receive() {
                    Update::TurnEnd => break,
                    Update::Text { text: part } => text.push_str(&part),
                    Update::Tool { .. } => {}
                    _ => panic!("unexpected event"),
                }
            }
            assert_eq!(text, "Hi [redacted] ");
            assert_eq!(*calls.lock().unwrap(), [json!({"name":shown["fields"][0]["value"]})]);
        }
        chat.prompt("stop".into()).unwrap();
        assert!(matches!(receive(), Update::Text { .. }));
        chat.interrupt();
        assert!(matches!(receive(), Update::TurnEnd));
        chat.prompt("continue".into()).unwrap();
        assert!(matches!(receive(), Update::Text { text } if text == "again "));
        assert!(matches!(receive(), Update::TurnEnd));
        for expected in [BAD, "wrongKey"] {
            assert_eq!(tauri::async_runtime::block_on(names(&endpoint, Some(KEY))).unwrap_err(), expected);
        }
        chat.prompt("wrong".into()).unwrap();
        assert!(matches!(receive(), Update::Error { code: "wrongKey" }));
        chats.close(&id);
        let error = tauri::async_runtime::block_on(names(&endpoint, Some(KEY))).unwrap_err();
        assert_eq!(error, "outputLimit");
        chats.shutdown();
        server.join().unwrap();
    }
}
