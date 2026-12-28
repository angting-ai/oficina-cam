//! Native secret stores only. Never spawn a helper or include native diagnostics.
use super::Checked;

pub(super) trait Vault: Send + Sync {
    fn get(&self, origin: &str) -> Checked<Option<String>>;
    fn set(&self, origin: &str, key: Option<&str>) -> Checked<()>;
}

pub(super) struct System;
const ERROR: &str = "vaultUnavailable";

#[cfg(windows)]
mod windows {
    use super::*;
    use std::ptr::null_mut;
    use windows_sys::Win32::{
        Foundation::{GetLastError, ERROR_NOT_FOUND},
        Security::Credentials::*,
    };

    fn target(origin: &str) -> Vec<u16> {
        format!("Oficina CAM/model/{origin}").encode_utf16().chain([0]).collect()
    }

    impl Vault for System {
        fn get(&self, origin: &str) -> Checked<Option<String>> {
            let mut entry: *mut CREDENTIALW = null_mut();
            let name = target(origin);
            // CredReadW allocates a single block. Copy before freeing it, including on invalid UTF-8.
            unsafe {
                if CredReadW(name.as_ptr(), CRED_TYPE_GENERIC, 0, &mut entry) == 0 {
                    return if GetLastError() == ERROR_NOT_FOUND { Ok(None) } else { Err(ERROR) };
                }
                let blob = (*entry).CredentialBlob;
                let size = (*entry).CredentialBlobSize as usize;
                let result = if blob.is_null() || size == 0 || size > 2048 {
                    Err(ERROR)
                } else {
                    String::from_utf8(std::slice::from_raw_parts(blob, size).to_vec()).map(Some).map_err(|_| ERROR)
                };
                CredFree(entry.cast());
                result
            }
        }

        fn set(&self, origin: &str, key: Option<&str>) -> Checked<()> {
            let mut name = target(origin);
            // All pointers remain valid until the synchronous operation returns.
            unsafe {
                let Some(key) = key else {
                    return if CredDeleteW(name.as_ptr(), CRED_TYPE_GENERIC, 0) != 0 || GetLastError() == ERROR_NOT_FOUND {
                        Ok(())
                    } else {
                        Err(ERROR)
                    };
                };
                let mut entry: CREDENTIALW = std::mem::zeroed();
                entry.Type = CRED_TYPE_GENERIC;
                entry.TargetName = name.as_mut_ptr();
                entry.Persist = CRED_PERSIST_LOCAL_MACHINE;
                entry.CredentialBlob = key.as_ptr().cast_mut();
                entry.CredentialBlobSize = key.len() as u32;
                (CredWriteW(&entry, 0) != 0).then_some(()).ok_or(ERROR)
            }
        }
    }
}

#[cfg(target_os = "macos")]
impl Vault for System {
    fn get(&self, origin: &str) -> Checked<Option<String>> {
        match security_framework::passwords::get_generic_password("Oficina CAM/model", origin) {
            Ok(bytes) => String::from_utf8(bytes).map(Some).map_err(|_| ERROR),
            Err(e) if e.code() == -25300 => Ok(None), // errSecItemNotFound
            Err(_) => Err(ERROR),
        }
    }

    fn set(&self, origin: &str, key: Option<&str>) -> Checked<()> {
        use security_framework::passwords::{delete_generic_password, set_generic_password};
        let service = "Oficina CAM/model";
        match key {
            Some(value) => set_generic_password(service, origin, value.as_bytes()).map_err(|_| ERROR),
            None => match delete_generic_password(service, origin) {
                Err(e) if e.code() == -25300 => Ok(()),
                result => result.map_err(|_| ERROR),
            },
        }
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use super::*;
    use std::{
        ffi::{c_char, c_int, c_void, CStr, CString},
        ptr::{null, null_mut},
        sync::OnceLock,
    };

    type Ptr = *mut c_void;
    type Str = *const c_char;

    #[link(name = "dl")]
    unsafe extern "C" {
        fn dlopen(name: Str, flags: c_int) -> Ptr;
        fn dlsym(handle: Ptr, name: Str) -> Ptr;
    }

    // Load libsecret only on demand. Missing Secret Service must not prevent app startup.
    // libsecret registers process-wide GTypes, so keep the handle for the process lifetime.
    struct Api {
        schema: unsafe extern "C" fn(Str, c_int, ...) -> Ptr,
        unref: unsafe extern "C" fn(Ptr),
        lookup: unsafe extern "C" fn(Ptr, Ptr, *mut Ptr, ...) -> *mut c_char,
        store: unsafe extern "C" fn(Ptr, Str, Str, Str, Ptr, *mut Ptr, ...) -> c_int,
        clear: unsafe extern "C" fn(Ptr, Ptr, *mut Ptr, ...) -> c_int,
        free: unsafe extern "C" fn(*mut c_char),
        error_free: unsafe extern "C" fn(Ptr),
    }

    fn load() -> Option<Api> {
        // Signatures above follow libsecret-1's synchronous password API and GLib.
        unsafe {
            let handle = dlopen(c"libsecret-1.so.0".as_ptr(), 2); // RTLD_NOW
            if handle.is_null() {
                return None;
            }
            macro_rules! symbol {
                ($name:expr) => {{
                    let address = dlsym(handle, $name.as_ptr());
                    if address.is_null() {
                        return None;
                    }
                    std::mem::transmute::<Ptr, _>(address)
                }};
            }
            Some(Api {
                schema: symbol!(c"secret_schema_new"),
                unref: symbol!(c"secret_schema_unref"),
                lookup: symbol!(c"secret_password_lookup_sync"),
                store: symbol!(c"secret_password_store_sync"),
                clear: symbol!(c"secret_password_clear_sync"),
                free: symbol!(c"secret_password_free"),
                error_free: symbol!(c"g_error_free"),
            })
        }
    }

    enum Action<'a> {
        Read,
        Write(&'a str),
        Delete,
    }

    fn access(origin: &str, action: Action<'_>) -> Checked<Option<String>> {
        static API: OnceLock<Option<Api>> = OnceLock::new();
        let api = API.get_or_init(load).as_ref().ok_or(ERROR)?;
        let origin = CString::new(origin).map_err(|_| ERROR)?;
        let value = match action {
            Action::Write(key) => Some(CString::new(key).map_err(|_| ERROR)?),
            _ => None,
        };
        let attr = c"origin".as_ptr();
        let end = null::<c_char>();
        let mut error: Ptr = null_mut();
        // Variadics are terminated by a typed null. Attribute type 0 is STRING.
        unsafe {
            let schema = (api.schema)(c"org.oficinacam.ModelKey".as_ptr(), 0, attr, 0i32, end);
            if schema.is_null() {
                return Err(ERROR);
            }
            let id = origin.as_ptr();
            let result = match action {
                Action::Read => {
                    let data = (api.lookup)(schema, null_mut(), &mut error, attr, id, end);
                    if data.is_null() {
                        Ok(None)
                    } else {
                        let text = CStr::from_ptr(data).to_str().map(|s| Some(s.to_owned())).map_err(|_| ERROR);
                        (api.free)(data);
                        text
                    }
                }
                Action::Write(_) => {
                    let password = value.as_ref().unwrap().as_ptr();
                    let ok = (api.store)(schema, end, c"Oficina CAM".as_ptr(), password, null_mut(), &mut error, attr, id, end);
                    (ok != 0).then_some(None).ok_or(ERROR)
                }
                Action::Delete => {
                    let ok = (api.clear)(schema, null_mut(), &mut error, attr, id, end);
                    (ok != 0).then_some(None).ok_or(ERROR)
                }
            };
            (api.unref)(schema);
            if !error.is_null() {
                (api.error_free)(error);
                return Err(ERROR);
            }
            result
        }
    }

    impl Vault for System {
        fn get(&self, origin: &str) -> Checked<Option<String>> {
            access(origin, Action::Read)
        }

        fn set(&self, origin: &str, key: Option<&str>) -> Checked<()> {
            access(origin, match key {
                Some(value) => Action::Write(value),
                None => Action::Delete,
            }).map(|_| ())
        }
    }
}
