//! Normalize complete streamed calls. Never dispatch a delta or a truncated turn.
use super::{Checked, Format, Value, json, BAD};
use crate::agent_chat::protocol::INSTRUCTIONS;
use std::collections::{BTreeMap, HashSet};

pub(super) fn catalog(format: Format, tools: Vec<Value>) -> Vec<Value> {
    tools.into_iter().map(|tool| {
        let name = &tool["name"];
        let description = &tool["description"];
        let mut schema = tool["inputSchema"].clone();
        // Providers disallow root unions. The catalog already has the merged properties.
        if let Some(root) = schema.as_object_mut() {
            root.remove("oneOf");
            root.remove("anyOf");
        }
        match format {
            Format::Messages => json!({"name":name,"description":description,"input_schema":schema}),
            Format::Chat => json!({"type":"function","function":{"name":name,"description":description,"parameters":schema}}),
            Format::Responses => json!({"type":"function","name":name,"description":description,"parameters":schema,"strict":false}),
        }
    }).collect()
}

pub(super) fn request(format: Format, model: &str, tools: &[Value], history: &[Value]) -> Value {
    let mut body = json!({"model":model,"stream":true,"tools":tools});
    match format {
        Format::Chat => {
            let mut messages = vec![json!({"role":"system","content":INSTRUCTIONS})];
            messages.extend_from_slice(history);
            body["messages"] = Value::Array(messages);
        }
        Format::Responses => {
            body["instructions"] = json!(INSTRUCTIONS);
            body["store"] = json!(false);
            body["include"] = json!(["reasoning.encrypted_content"]);
            body["input"] = json!(history);
        }
        Format::Messages => {
            body["system"] = json!(INSTRUCTIONS);
            // Covers reasoning and text together.
            body["max_tokens"] = json!(16000);
            body["messages"] = json!(history);
        }
    }
    body
}

#[derive(Default)]
pub(super) struct Call {
    id: String,
    pub name: String,
    args: String,
    pub input: Value,
}

#[derive(Default)]
pub(super) struct Reply {
    pub text: String,
    pub calls: BTreeMap<u64, Call>,
    reasoning: Vec<Value>,
    // Messages content in its original order, including signed reasoning blocks.
    blocks: BTreeMap<u64, Value>,
    pub done: bool,
}

fn string(v: &Value) -> Checked<&str> {
    v.as_str().ok_or(BAD)
}

impl Reply {
    fn call(&mut self, index: &Value) -> Checked<&mut Call> {
        let i = index.as_u64().ok_or(BAD)?;
        if i >= 128 || self.calls.len() >= 8 && !self.calls.contains_key(&i) {
            return Err("outputLimit");
        }
        Ok(self.calls.entry(i).or_default())
    }

    fn grow(&mut self, index: &Value, kind: &str, field: &str, part: &str) -> Checked<()> {
        let i = index.as_u64().unwrap_or(0);
        if i >= 128 {
            return Err("outputLimit");
        }
        let slot = &mut self.blocks.entry(i).or_insert_with(|| json!({"type":kind}))[field];
        if let Value::String(text) = slot {
            text.push_str(part);
        } else {
            *slot = json!(part);
        }
        Ok(())
    }

    pub fn event<'a>(&mut self, format: Format, v: &'a Value) -> Checked<&'a str> {
        if v.get("error").is_some_and(|e| !e.is_null()) || v["type"] == "error" {
            return Err(BAD);
        }
        let kind = v["type"].as_str().unwrap_or_default();
        let mut text = "";
        match format {
            Format::Chat => {
                let choice = &v["choices"][0];
                let delta = &choice["delta"];
                text = delta["content"].as_str().unwrap_or_default();
                if let Some(calls) = delta["tool_calls"].as_array() {
                    for part in calls {
                        let call = self.call(&part["index"])?;
                        call.id.push_str(part["id"].as_str().unwrap_or_default());
                        let f = &part["function"];
                        call.name.push_str(f["name"].as_str().unwrap_or_default());
                        call.args.push_str(f["arguments"].as_str().unwrap_or_default());
                    }
                }
                match choice["finish_reason"].as_str() {
                    Some("tool_calls" | "stop") => self.done = true,
                    Some("length") => return Err("outputLimit"),
                    Some(_) => return Err(BAD),
                    None => {}
                }
            }
            Format::Responses => {
                let index = &v["output_index"];
                let item = &v["item"];
                match kind {
                    "response.output_text.delta" | "response.refusal.delta" => text = string(&v["delta"])?,
                    "response.output_item.added" if item["type"] == "function_call" => {
                        let call = self.call(index)?;
                        call.id = string(&item["call_id"])?.into();
                        call.name = string(&item["name"])?.into();
                        call.args = item["arguments"].as_str().unwrap_or_default().into();
                    }
                    "response.function_call_arguments.delta" => self.call(index)?.args.push_str(string(&v["delta"])?),
                    "response.function_call_arguments.done" => self.call(index)?.args = string(&v["arguments"])?.into(),
                    "response.output_item.done" if item["type"] == "function_call" => {
                        let call = self.call(index)?;
                        call.id = string(&item["call_id"])?.into();
                        call.name = string(&item["name"])?.into();
                        call.args = string(&item["arguments"])?.into();
                    }
                    "response.output_item.done" if item["type"] == "reasoning" => {
                        self.reasoning.push(json!({
                            "type":"reasoning","summary":item["summary"],"encrypted_content":item["encrypted_content"]
                        }));
                    }
                    "response.completed" => self.done = true,
                    "response.incomplete" | "response.failed" => return Err(BAD),
                    _ => {}
                }
            }
            Format::Messages => {
                let block = &v["content_block"];
                let delta = &v["delta"];
                if kind == "content_block_start" {
                    let i = v["index"].as_u64().ok_or(BAD)?;
                    if i >= 128 || !block.is_object() {
                        return Err(BAD);
                    }
                    self.blocks.insert(i, block.clone());
                }
                match kind {
                    "content_block_start" if block["type"] == "tool_use" => {
                        let call = self.call(&v["index"])?;
                        call.id = string(&block["id"])?.into();
                        call.name = string(&block["name"])?.into();
                        call.input = block["input"].clone();
                    }
                    "content_block_start" => text = block["text"].as_str().unwrap_or_default(),
                    "content_block_delta" if delta["type"] == "text_delta" => {
                        text = string(&delta["text"])?;
                        self.grow(&v["index"], "text", "text", text)?;
                    }
                    "content_block_delta" if delta["type"] == "thinking_delta" => {
                        self.grow(&v["index"], "thinking", "thinking", string(&delta["thinking"])?)?;
                    }
                    "content_block_delta" if delta["type"] == "signature_delta" => {
                        self.grow(&v["index"], "thinking", "signature", string(&delta["signature"])?)?;
                    }
                    "content_block_delta" if delta["type"] == "input_json_delta" => {
                        self.call(&v["index"])?.args.push_str(string(&delta["partial_json"])?);
                    }
                    "message_delta" => match delta["stop_reason"].as_str() {
                        Some("max_tokens" | "model_context_window_exceeded") => return Err("outputLimit"),
                        Some("refusal") => return Err(BAD),
                        _ => {}
                    },
                    "message_stop" => self.done = true,
                    _ => {}
                }
            }
        }
        self.text.push_str(text);
        Ok(text)
    }

    pub fn validate(&mut self, key: Option<&str>) -> Checked<()> {
        if !self.done || self.calls.is_empty() && self.text.is_empty() {
            return Err(BAD);
        }
        let mut ids = HashSet::new();
        for call in self.calls.values_mut() {
            if call.id.is_empty() || call.id.len() > 256 || !ids.insert(call.id.clone()) || call.name.len() > 80 {
                return Err(BAD);
            }
            if !call.args.trim().is_empty() {
                call.input = serde_json::from_str(&call.args).map_err(|_| BAD)?;
            } else if call.input.is_null() {
                // Some services send nothing for a tool without arguments.
                call.input = json!({});
                call.args = "{}".into();
            }
            if !call.input.is_object() || key.is_some_and(|secret| contains(&call.input, secret)) {
                return Err(BAD);
            }
        }
        Ok(())
    }

    pub fn append(mut self, format: Format, history: &mut Vec<Value>, results: Vec<Value>) {
        let mut blocks = Vec::new();
        let mut outputs = Vec::new();
        if format == Format::Responses {
            history.extend(std::mem::take(&mut self.reasoning));
        }
        if format == Format::Messages {
            for (index, mut block) in std::mem::take(&mut self.blocks) {
                if let Some(call) = self.calls.get(&index) {
                    block["input"] = call.input.clone();
                }
                if block["type"] != "text" || block["text"] != "" {
                    blocks.push(block);
                }
            }
        }
        if format == Format::Responses && !self.text.is_empty() {
            history.push(json!({"role":"assistant","content":self.text}));
        }
        for (call, result) in self.calls.into_values().zip(results) {
            let id = call.id;
            let name = call.name;
            let (text, image) = output(&name, &result);
            match format {
                Format::Chat => {
                    blocks.push(json!({"id":id,"type":"function","function":{"name":name,"arguments":call.args}}));
                    outputs.push(json!({"role":"tool","tool_call_id":id,"content":text}));
                }
                Format::Responses => {
                    history.push(json!({"type":"function_call","call_id":id,"name":name,"arguments":call.args}));
                    let data = match image {
                        Some((mime, bytes)) => {
                            let url = format!("data:{mime};base64,{bytes}");
                            json!([{"type":"input_image","image_url":url,"detail":"auto"}])
                        }
                        None => json!(text),
                    };
                    outputs.push(json!({"type":"function_call_output","call_id":id,"output":data}));
                }
                Format::Messages => {
                    let data = match image {
                        Some((mime, bytes)) => json!([{"type":"image","source":{"type":"base64","media_type":mime,"data":bytes}}]),
                        None => json!(text),
                    };
                    let failed = result["isError"] == true;
                    outputs.push(json!({"type":"tool_result","tool_use_id":id,"content":data,"is_error":failed}));
                }
            }
        }
        match format {
            Format::Chat => {
                let mut message = json!({"role":"assistant","content":self.text});
                if !blocks.is_empty() {
                    message["tool_calls"] = Value::Array(blocks);
                }
                history.push(message);
                history.extend(outputs);
            }
            Format::Responses => history.extend(outputs),
            Format::Messages => {
                history.push(json!({"role":"assistant","content":blocks}));
                if !outputs.is_empty() {
                    history.push(json!({"role":"user","content":outputs}));
                }
            }
        }
    }
}

fn contains(v: &Value, key: &str) -> bool {
    match v {
        Value::Object(map) => map.iter().any(|(k, v)| k.contains(key) || contains(v, key)),
        Value::Array(items) => items.iter().any(|item| contains(item, key)),
        Value::String(s) => s.contains(key),
        _ => false,
    }
}

fn output<'a>(name: &str, result: &'a Value) -> (String, Option<(&'a str, &'a str)>) {
    let mut text = Vec::new();
    let mut image = None;
    if let Some(parts) = result["content"].as_array() {
        for block in parts {
            if block["type"] == "text" {
                if let Some(s) = block["text"].as_str() {
                    text.push(s);
                }
            } else if name == "capture_view" && block["type"] == "image" && result["isError"] != true {
                if let (Some(mime @ ("image/png" | "image/jpeg")), Some(data)) = (block["mimeType"].as_str(), block["data"].as_str()) {
                    image = Some((mime, data));
                }
            }
        }
    }
    let message = if image.is_some() { "View captured. Image unavailable in text mode.".into() } else { text.join("\n") };
    (message, image)
}
