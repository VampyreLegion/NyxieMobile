//! FFI onto LlamaBridge.c (native/ios). One process-wide model, serialized.
#![allow(dead_code)]
use serde_json::{json, Value};
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_float, c_int, c_void};
use std::sync::Mutex;
use std::time::Instant;

unsafe extern "C" {
    fn looi_qwen_available() -> c_int;
    fn looi_qwen_load(path: *const c_char, n_ctx: c_int, n_gpu_layers: c_int) -> c_int;
    fn looi_qwen_unload();
    fn looi_qwen_loaded() -> c_int;
    fn looi_qwen_last_error() -> *const c_char;
    fn looi_qwen_chat(
        roles: *const *const c_char,
        contents: *const *const c_char,
        n_msg: c_int,
        max_tokens: c_int,
        temperature: c_float,
        cb: extern "C" fn(*const c_char, *mut c_void),
        user: *mut c_void,
    ) -> c_int;
}

static ENGINE: Mutex<()> = Mutex::new(());

fn last_error() -> String {
    unsafe { CStr::from_ptr(looi_qwen_last_error()).to_string_lossy().into_owned() }
}

extern "C" fn collect_piece(piece: *const c_char, user: *mut c_void) {
    unsafe {
        if piece.is_null() || user.is_null() {
            return;
        }
        let buf = &mut *(user as *mut Vec<u8>);
        buf.extend_from_slice(CStr::from_ptr(piece).to_bytes());
    }
}

pub fn available() -> bool {
    unsafe { looi_qwen_available() != 0 }
}

pub fn status_json() -> Result<Value, String> {
    let _g = ENGINE.lock().unwrap_or_else(|p| p.into_inner());
    Ok(json!({ "available": available(), "loaded": unsafe { looi_qwen_loaded() != 0 } }))
}

pub fn load(path: String, n_ctx: Option<i32>, gpu_layers: Option<i32>) -> Result<Value, String> {
    let _g = ENGINE.lock().unwrap_or_else(|p| p.into_inner());
    if unsafe { looi_qwen_loaded() != 0 } {
        return Ok(json!({ "loaded": true, "path": path, "alreadyLoaded": true }));
    }
    let cpath = CString::new(path.clone()).map_err(|_| "ERR_QWEN_PATH: NUL in path".to_string())?;
    let rc = unsafe { looi_qwen_load(cpath.as_ptr(), n_ctx.unwrap_or(8192), gpu_layers.unwrap_or(-1)) };
    if rc != 0 {
        return Err(format!("ERR_QWEN_LOAD({rc}): {}", last_error()));
    }
    Ok(json!({ "loaded": true, "path": path }))
}

pub fn chat(
    messages: Vec<(String, String)>,
    max_tokens: Option<i32>,
    temperature: Option<f32>,
) -> Result<Value, String> {
    let _g = ENGINE.lock().unwrap_or_else(|p| p.into_inner());
    if messages.is_empty() {
        return Err("ERR_QWEN_EMPTY: no messages".into());
    }
    if unsafe { looi_qwen_loaded() } == 0 {
        return Err("ERR_QWEN_NOT_LOADED: load the model first".into());
    }
    let roles: Vec<CString> = messages
        .iter()
        .map(|(r, _)| CString::new(r.as_str()).unwrap_or_else(|_| CString::new("user").unwrap()))
        .collect();
    let conts: Vec<CString> = messages
        .iter()
        .map(|(_, c)| CString::new(c.as_str()).unwrap_or_else(|_| CString::new("").unwrap()))
        .collect();
    let rp: Vec<*const c_char> = roles.iter().map(|s| s.as_ptr()).collect();
    let cp: Vec<*const c_char> = conts.iter().map(|s| s.as_ptr()).collect();
    let mut out: Vec<u8> = Vec::new();
    let started = Instant::now();
    let rc = unsafe {
        looi_qwen_chat(
            rp.as_ptr(),
            cp.as_ptr(),
            messages.len() as c_int,
            max_tokens.unwrap_or(220).clamp(1, 2048),
            temperature.unwrap_or(0.7),
            collect_piece,
            &mut out as *mut Vec<u8> as *mut c_void,
        )
    };
    if rc != 0 {
        return Err(format!("ERR_QWEN_CHAT({rc}): {}", last_error()));
    }
    let text = String::from_utf8_lossy(&out).into_owned();
    let ms = started.elapsed().as_millis() as u64;
    let approx_tokens = (text.chars().count() as f64 / 4.0).max(1.0);
    let tps = if ms > 0 { (approx_tokens / (ms as f64 / 1000.0)) * 10.0 } else { 0.0 };
    Ok(json!({ "text": text, "ms": ms, "tokPerSec": (tps / 10.0).round() }))
}

pub fn unload() {
    let _g = ENGINE.lock().unwrap_or_else(|p| p.into_inner());
    unsafe { looi_qwen_unload() };
}
