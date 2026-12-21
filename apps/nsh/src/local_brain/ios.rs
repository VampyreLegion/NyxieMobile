//! iOS FFI into libafm_bridge.a (see native/swift/LocalBrain.swift).
use std::ffi::{CStr, CString, c_char};

unsafe extern "C" {
    fn looi_afm_is_available() -> i32;
    fn looi_afm_availability_reason() -> *mut c_char;
    fn looi_afm_ask(
        prompt: *const c_char,
        instructions: *const c_char,
        error_out: *mut *mut c_char,
    ) -> *mut c_char;
    fn looi_afm_reset();
    fn looi_afm_free_string(ptr: *mut c_char);
}

unsafe fn take_c_string(ptr: *mut c_char) -> Option<String> {
    if ptr.is_null() {
        return None;
    }
    let text = unsafe { CStr::from_ptr(ptr).to_string_lossy().into_owned() };
    unsafe { looi_afm_free_string(ptr) };
    Some(text)
}

pub fn is_available() -> bool {
    unsafe { looi_afm_is_available() == 1 }
}

pub fn availability_reason() -> String {
    unsafe { take_c_string(looi_afm_availability_reason()).unwrap_or_else(|| "unknown".into()) }
}

pub fn ask_blocking(prompt: &str, instructions: &str) -> Result<String, String> {
    let c_prompt = CString::new(prompt)
        .map_err(|err| format!("[stage=local_brain.ios.ask code=ERR_INVALID_PROMPT] {err}"))?;
    let c_instructions = CString::new(instructions).map_err(|err| {
        format!("[stage=local_brain.ios.ask code=ERR_INVALID_INSTRUCTIONS] {err}")
    })?;
    let mut error_ptr: *mut c_char = std::ptr::null_mut();
    let out = unsafe { looi_afm_ask(c_prompt.as_ptr(), c_instructions.as_ptr(), &mut error_ptr) };
    if let Some(reply) = unsafe { take_c_string(out) } {
        let _ = unsafe { take_c_string(error_ptr) };
        return Ok(reply);
    }
    let detail = unsafe { take_c_string(error_ptr) }
        .unwrap_or_else(|| "ERR_AFM_ASK: Foundation Models did not answer".into());
    Err(format!("[stage=local_brain.ios.ask] {detail}"))
}

pub fn reset() {
    unsafe { looi_afm_reset() };
}
