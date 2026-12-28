use serde::Serialize;
use serde_json::Value;

#[derive(Clone, Default, Serialize)]
pub(crate) struct Summary {
    fields: Vec<Field>,
    omitted: bool,
}

#[derive(Clone, Serialize)]
struct Field {
    path: String,
    value: Value,
    list: bool,
}

// A full operation has dozens of values. The operator must see them before allowing it.
const MAX_FIELDS: usize = 80;

// Check the catalog shape before asking. The renderer remains authoritative for
// strategy-specific constraints, references, revisions and project state.
pub(super) fn valid(value: &Value, schema: &Value) -> bool {
    for key in ["anyOf", "oneOf"] {
        if let Some(options) = schema[key].as_array() {
            if !options.iter().any(|option| valid(value, option)) {
                return false;
            }
        }
    }
    if schema["enum"].as_array().is_some_and(|choices| !choices.contains(value)) {
        return false;
    }
    let kind = &schema["type"];
    let accepts = |s: &str| kind.is_null() || kind == s || kind.as_array().is_some_and(|a| a.iter().any(|v| v == s));
    let bounds = |size: usize, min: &str, max: &str| {
        size as u64 >= schema[min].as_u64().unwrap_or(0) && size as u64 <= schema[max].as_u64().unwrap_or(u64::MAX)
    };
    match value {
        Value::Object(map) => {
            accepts("object") && !schema["required"].as_array().is_some_and(|keys| {
                keys.iter().any(|k| !map.contains_key(k.as_str().unwrap_or_default()))
            }) && map.iter().all(|(key, v)| match schema["properties"].get(key) {
                Some(rule) => valid(v, rule),
                None => schema["additionalProperties"] != false,
            })
        }
        Value::Array(items) => accepts("array") && bounds(items.len(), "minItems", "maxItems")
            && items.iter().all(|v| valid(v, &schema["items"])),
        Value::String(s) => accepts("string") && bounds(s.chars().count(), "minLength", "maxLength"),
        Value::Number(n) => n.as_f64().is_some_and(|x| {
            (accepts("number") || accepts("integer") && x.fract() == 0.0)
                && x >= schema["minimum"].as_f64().unwrap_or(f64::NEG_INFINITY)
                && x <= schema["maximum"].as_f64().unwrap_or(f64::INFINITY)
        }),
        Value::Bool(_) => accepts("boolean"),
        Value::Null => accepts("null"),
    }
}

fn safe(s: &str) -> bool {
    let unsafe_char = |c: char| c.is_control() || matches!(c, '/' | '\\' | '@' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}');
    s.len() <= 100 && !s.contains(unsafe_char) && !s.contains("sk-") && !s.contains("data:")
        && !s.split_whitespace().any(|part| part.ends_with('=')
            || part.len() >= 32 && part.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'+'))
}

impl Summary {
    pub(super) fn new(arguments: &Value) -> Self {
        let mut summary = Self::default();
        summary.visit("", arguments, 0);
        summary
    }

    fn visit(&mut self, path: &str, value: &Value, depth: usize) {
        if self.fields.len() >= MAX_FIELDS || depth > 5 || path.len() > 96 {
            self.omitted = true;
            return;
        }
        match value {
            Value::Object(map) => {
                for (key, child) in map {
                    let lower = key.to_ascii_lowercase();
                    if !safe(key) || ["base64", "content", "password", "secret", "token", "apikey", "bytes", "payload"]
                        .iter().any(|part| lower.contains(*part)) || matches!(lower.as_str(), "data" | "file" | "key" | "path") {
                        self.omitted = true;
                        continue;
                    }
                    let next = if path.is_empty() { key.clone() } else { format!("{path}.{key}") };
                    self.visit(&next, child, depth + 1);
                }
            }
            Value::Array(items) => {
                self.fields.push(Field { path: path.into(), value: Value::from(items.len()), list: true });
                self.omitted |= items.len() > 6;
                for (i, child) in items.iter().take(6).enumerate() {
                    self.visit(&format!("{path}[{}]", i + 1), child, depth + 1);
                }
            }
            Value::String(s) if !safe(s) => self.omitted = true,
            _ => self.fields.push(Field { path: path.into(), value: value.clone(), list: false }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn bounded_safe_projection() {
        let value = json!({
            "operationId":7,"parameters":{"feed":250,"smoothPath":true},"name":"/tmp/part","dataBase64":"QUJD",
            "fileContents":"never","items":[1,2,3,4,5,6,7],"secret":"never","unknown":true
        });
        let summary = Summary::new(&value);
        assert!(summary.omitted);
        let text = serde_json::to_string(&summary).unwrap();
        for hidden in ["tmp", "QUJD", "never"] {
            assert!(!text.contains(hidden));
        }
        assert!(text.contains("parameters.feed") && text.contains("parameters.smoothPath") && text.contains("unknown"));
        assert!(summary.fields.iter().any(|f| f.list && f.value == 7));
        assert!(Summary::new(&json!([vec![vec![1; 9]; 9]])).fields.len() <= MAX_FIELDS);
    }
}
