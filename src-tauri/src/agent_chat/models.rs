//! Public model settings and write-only credential commands.
use super::{direct, vault::{System, Vault}, Checked};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::{fs::File, io::Read, path::{Path, PathBuf}, sync::Mutex};
use tauri::{AppHandle, Manager};

const INVALID: &str = "invalidAddress";
const LIMIT: usize = 64 * 1024;
static WRITE: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Format {
    Chat,
    Responses,
    Messages,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Service {
    pub(super) preset: String,
    pub(super) address: String,
    pub(super) format: Format,
    #[serde(default)]
    pub(super) auth: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Model {
    pub(super) id: String,
    pub(super) service: Service,
    pub(super) model: String,
    pub(super) local: bool,
}

#[derive(Serialize, Deserialize)]
struct Settings {
    version: u8,
    models: Vec<Model>,
}

pub(super) struct Endpoint {
    pub address: String,
    pub format: Format,
    pub local: bool,
    origin: String,
    required: bool,
}

fn checked_key(key: &str) -> Checked<()> {
    if key.is_empty() || key.len() > 2048 || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("wrongKey");
    }
    Ok(())
}

impl Endpoint {
    pub fn key(&self, vault: &dyn Vault) -> Checked<Option<String>> {
        if !self.required {
            return Ok(None);
        }
        let key = vault.get(&self.origin)?;
        if let Some(secret) = &key {
            checked_key(secret)?;
        } else {
            return Err("wrongKey");
        }
        Ok(key)
    }

    fn credential(&self, vault: &dyn Vault, action: &str, key: Option<String>) -> Checked<bool> {
        match action {
            "has" => Ok(vault.get(&self.origin)?.is_some()),
            "save" => {
                let key = key.ok_or("wrongKey")?;
                checked_key(&key)?;
                vault.set(&self.origin, Some(&key))?;
                Ok(true)
            }
            "delete" => {
                vault.set(&self.origin, None)?;
                Ok(false)
            }
            _ => Err(INVALID),
        }
    }
}

impl Service {
    pub(super) fn endpoint(&self) -> Checked<Endpoint> {
        use Format::*;
        let (address, format, required) = match self.preset.as_str() {
            "ollama" => ("http://localhost:11434/v1", Chat, self.auth),
            "studio" => ("http://localhost:1234/v1", Chat, self.auth),
            "openai" => ("https://api.openai.com/v1", Responses, true),
            "anthropic" => ("https://api.anthropic.com/v1", Messages, true),
            "router" => ("https://openrouter.ai/api/v1", Chat, true),
            "gemini" => ("https://generativelanguage.googleapis.com/v1beta/openai", Chat, true),
            "deepseek" => ("https://api.deepseek.com", Chat, true),
            "other" => (self.address.as_str(), self.format, self.auth),
            _ => return Err(INVALID),
        };
        if address.len() > 512 || address.contains(['?', '#', '\\', '@']) || address.chars().any(|c| !c.is_ascii_graphic()) {
            return Err(INVALID);
        }
        let authority = address.split_once("://").ok_or(INVALID)?.1.split('/').next().ok_or(INVALID)?;
        if authority.is_empty() || authority.contains('%') {
            return Err(INVALID);
        }
        let url = Url::parse(address).map_err(|_| INVALID)?;
        let host = url.host_str().ok_or(INVALID)?;
        let local = host == "localhost" || host == "[::1]" || host.parse::<std::net::Ipv4Addr>().is_ok_and(|ip| ip.is_loopback());
        let literal = authority.eq_ignore_ascii_case(host)
            || authority.rsplit_once(':').is_some_and(|(h, _)| h.eq_ignore_ascii_case(host));
        if !literal || !url.username().is_empty() || url.password().is_some()
            || !(url.scheme() == "https" || local && url.scheme() == "http") || url.port() == Some(0) {
            return Err(INVALID);
        }
        Ok(Endpoint {
            address: url.as_str().trim_end_matches('/').to_owned(),
            origin: url.origin().ascii_serialization(),
            format, local, required,
        })
    }
}

pub(super) fn valid_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 256 && !s.starts_with('/') && !s.contains(":/") && !s.contains(['\\', '@'])
        && !s.contains("sk-") && s.bytes().all(|b| b.is_ascii_graphic())
        && !s.as_bytes().windows(64).any(|w| w.iter().all(u8::is_ascii_hexdigit))
}

pub(super) fn normalized(id: String, mut service: Service, model: String) -> Checked<Model> {
    let endpoint = service.endpoint()?;
    if !valid_name(&model) {
        return Err("invalidModel");
    }
    service.address = endpoint.address;
    service.format = endpoint.format;
    Ok(Model { id, service, model, local: endpoint.local })
}

fn path(app: &AppHandle) -> Checked<PathBuf> {
    Ok(app.path().app_data_dir().map_err(|_| "unavailable")?.join("chat-models.json"))
}

fn read(path: &Path) -> Vec<Model> {
    let mut bytes = Vec::new();
    let Ok(mut file) = File::open(path) else { return Vec::new() };
    if (&mut file).take(LIMIT as u64 + 1).read_to_end(&mut bytes).is_err() || bytes.len() > LIMIT {
        return Vec::new();
    }
    let Ok(settings) = serde_json::from_slice::<Settings>(&bytes) else { return Vec::new() };
    if settings.version != 1 || settings.models.len() > 32 {
        return Vec::new();
    }
    let mut models = Vec::<Model>::new();
    for m in settings.models {
        if m.id.strip_prefix("model-").is_some_and(|s| s.len() == 32 && s.bytes().all(|c| c.is_ascii_hexdigit()))
            && !models.iter().any(|other| other.id == m.id) {
            if let Ok(model) = normalized(m.id, m.service, m.model) {
                models.push(model);
            }
        }
    }
    models
}

pub(super) fn find(app: &AppHandle, id: &str) -> Checked<Model> {
    read(&path(app)?).into_iter().find(|m| m.id == id).ok_or("invalidModel")
}

fn update(path: &Path, id: String, replacement: Option<Model>) -> Checked<Vec<Model>> {
    let _guard = WRITE.lock().map_err(|_| "busy")?;
    let mut models = read(path);
    if !id.is_empty() {
        let index = models.iter().position(|m| m.id == id).ok_or("invalidModel")?;
        models.remove(index);
    }
    if let Some(model) = replacement {
        if models.len() >= 32 || models.iter().any(|m| {
            m.model == model.model && m.service.address == model.service.address && m.service.format == model.service.format
        }) {
            return Err("invalidModel");
        }
        models.push(model);
    }
    let settings = Settings { version: 1, models };
    let bytes = serde_json::to_vec(&settings).map_err(|_| "unavailable")?;
    if bytes.len() > LIMIT {
        return Err("invalidModel");
    }
    crate::storage::atomic_write(path, &bytes).map_err(|_| "unavailable")?;
    Ok(settings.models)
}

#[tauri::command]
pub(crate) fn model_list(app: AppHandle) -> Checked<Vec<Model>> {
    Ok(read(&path(&app)?))
}

#[tauri::command]
pub(crate) async fn model_save(app: AppHandle, id: String, service: Service, model: String) -> Checked<Vec<Model>> {
    tauri::async_runtime::spawn_blocking(move || {
        let token = crate::mcp::fresh_token().map_err(|_| "unavailable")?;
        let item = normalized(format!("model-{}", &token[..32]), service, model)?;
        let endpoint = item.service.endpoint()?;
        if endpoint.key(&System)?.is_some_and(|key| item.model.contains(&key) || item.service.address.contains(&key)) {
            return Err("invalidModel");
        }
        update(&path(&app)?, id, Some(item))
    }).await.map_err(|_| "unavailable")?
}

#[tauri::command]
pub(crate) fn model_remove(app: AppHandle, id: String) -> Checked<Vec<Model>> {
    update(&path(&app)?, id, None)
}

#[tauri::command]
pub(crate) async fn model_key(service: Service, action: String, key: Option<String>) -> Checked<bool> {
    tauri::async_runtime::spawn_blocking(move || service.endpoint()?.credential(&System, &action, key))
        .await.map_err(|_| "vaultUnavailable")?
}

#[tauri::command]
pub(crate) async fn model_names(service: Service) -> Checked<Vec<String>> {
    let endpoint = service.endpoint()?;
    let key = tauri::async_runtime::spawn_blocking(move || service.endpoint()?.key(&System))
        .await.map_err(|_| "vaultUnavailable")??;
    direct::names(&endpoint, key.as_deref()).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[derive(Default)]
    struct Memory(Mutex<HashMap<String, String>>);

    impl Vault for Memory {
        fn get(&self, origin: &str) -> Checked<Option<String>> {
            Ok(self.0.lock().unwrap().get(origin).cloned())
        }

        fn set(&self, origin: &str, key: Option<&str>) -> Checked<()> {
            let mut keys = self.0.lock().unwrap();
            if let Some(key) = key {
                keys.insert(origin.to_owned(), key.to_owned());
            } else {
                keys.remove(origin);
            }
            Ok(())
        }
    }

    fn custom(address: &str) -> Service {
        Service { preset: "other".into(), address: address.into(), format: Format::Chat, auth: true }
    }

    #[test]
    fn exact_origins_and_no_ambient_credentials() {
        for address in [
            "http://example.org", "http://localhost.example.org", "http://127.1", "http://2130706433",
            "http://[::2]", "http://0.0.0.0", "file:///etc", "https://me@host", "https://@host",
            "https://host?", "https://host/#", "https://host/path?key=fake", "https://host\\@other",
        ] {
            assert!(custom(address).endpoint().is_err());
        }
        for address in ["http://localhost:11434", "http://[::1]:1234", "http://127.0.0.2/v1"] {
            assert!(custom(address).endpoint().unwrap().local);
        }
        let vault = Memory::default();
        let a = custom("https://example.org:443/v1").endpoint().unwrap();
        assert!(!a.local);
        assert!(a.credential(&vault, "save", Some("private-credential".into())).unwrap());
        assert!(a.credential(&vault, "has", None).unwrap());
        for address in ["https://example.org:444/v1", "https://other.example.org/v1", "http://localhost/v1"] {
            assert_eq!(custom(address).endpoint().unwrap().key(&vault), Err("wrongKey"));
        }
        assert!(custom("https://example.org/v2").endpoint().unwrap().key(&vault).unwrap().is_some());
        assert!(a.credential(&vault, "read", None).is_err());
        assert!(a.credential(&vault, "save", Some("bad\nvalue".into())).is_err());
        assert!(!a.credential(&vault, "delete", None).unwrap());
        assert!(!a.credential(&vault, "has", None).unwrap());
    }

    #[test]
    fn settings_are_public_bounded_and_recoverable() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("chat-models.json");
        assert!(read(&file).is_empty());
        for bytes in [b"broken".to_vec(), vec![0; LIMIT + 1], br#"{"version":2,"models":[]}"#.to_vec()] {
            std::fs::write(&file, bytes).unwrap();
            assert!(read(&file).is_empty());
        }
        let id = format!("model-{}", "a".repeat(32));
        let mut service = custom("https://ignored.example");
        service.preset = "ollama".into();
        service.auth = false;
        let model = normalized(id.clone(), service, "fixture".into()).unwrap();
        update(&file, String::new(), Some(model)).unwrap();
        let models = read(&file);
        assert_eq!(models.len(), 1);
        assert!(models[0].local);
        assert_eq!(models[0].service.address, "http://localhost:11434/v1");
        assert!(!std::fs::read_to_string(&file).unwrap().contains("key"));
        update(&file, id, None).unwrap();
        assert!(read(&file).is_empty());
    }
}
