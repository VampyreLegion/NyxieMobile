//! iOS Vision-framework FFI bindings for `VisionSenseHost`.
use std::ffi::{CStr, c_char};

unsafe extern "C" {
    fn looi_vision_available() -> i32;
    fn looi_vision_classify(
        bytes: *const u8,
        length: i64,
        error_out: *mut *mut c_char,
    ) -> *mut c_char;
    fn looi_vision_free_string(ptr: *mut c_char);
}

unsafe fn take_c_string(ptr: *mut c_char) -> Option<String> {
    if ptr.is_null() {
        return None;
    }
    let text = unsafe { CStr::from_ptr(ptr).to_string_lossy().into_owned() };
    unsafe { looi_vision_free_string(ptr) };
    Some(text)
}

fn take_error(ptr: *mut c_char, default: &str) -> String {
    unsafe { take_c_string(ptr) }.unwrap_or_else(|| default.to_owned())
}

pub fn available() -> i32 {
    unsafe { looi_vision_available() }
}

pub fn classify(bytes: Vec<u8>) -> Result<String, String> {
    let mut err_ptr: *mut c_char = std::ptr::null_mut();
    let ptr = unsafe { looi_vision_classify(bytes.as_ptr(), bytes.len() as i64, &mut err_ptr) };
    if let Some(json) = unsafe { take_c_string(ptr) } {
        let _ = unsafe { take_c_string(err_ptr) };
        return Ok(json);
    }
    let detail = take_error(err_ptr, "ERR_VISION: unavailable");
    Err(format!(
        "[stage=visionSense.native.classifyFrame code=ERR_VISION] {detail}"
    ))
}
