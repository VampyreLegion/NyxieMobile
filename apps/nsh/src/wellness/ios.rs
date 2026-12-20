//! iOS CoreMotion/haptics FFI bindings for `WellnessHost`.
use std::ffi::{CStr, CString, c_char};

unsafe extern "C" {
    fn looi_wellness_available() -> i32;
    fn looi_wellness_pedometer_since(start_ms: i64, error_out: *mut *mut c_char) -> *mut c_char;
    fn looi_wellness_pedometer_days(days: i32, error_out: *mut *mut c_char) -> *mut c_char;
    fn looi_wellness_vibrate(pattern: *const c_char);
    fn looi_wellness_free_string(ptr: *mut c_char);
}

unsafe fn take_c_string(ptr: *mut c_char) -> Option<String> {
    if ptr.is_null() {
        return None;
    }
    let text = unsafe { CStr::from_ptr(ptr).to_string_lossy().into_owned() };
    unsafe { looi_wellness_free_string(ptr) };
    Some(text)
}

fn take_error(ptr: *mut c_char, default: &str) -> String {
    unsafe { take_c_string(ptr) }.unwrap_or_else(|| default.to_owned())
}

pub fn available() -> i32 {
    unsafe { looi_wellness_available() }
}

pub fn pedometer_since(start_ms: i64) -> Result<String, String> {
    let mut err_ptr: *mut c_char = std::ptr::null_mut();
    let ptr = unsafe { looi_wellness_pedometer_since(start_ms, &mut err_ptr) };
    if let Some(json) = unsafe { take_c_string(ptr) } {
        let _ = unsafe { take_c_string(err_ptr) };
        return Ok(json);
    }
    let detail = take_error(err_ptr, "ERR_PEDOMETER: unavailable");
    Err(format!("[stage=wellness.native.pedometerSince code=ERR_PEDOMETER] {detail}"))
}

pub fn pedometer_days(days: i32) -> Result<String, String> {
    let mut err_ptr: *mut c_char = std::ptr::null_mut();
    let ptr = unsafe { looi_wellness_pedometer_days(days, &mut err_ptr) };
    if let Some(json) = unsafe { take_c_string(ptr) } {
        let _ = unsafe { take_c_string(err_ptr) };
        return Ok(json);
    }
    let detail = take_error(err_ptr, "ERR_PEDOMETER: unavailable");
    Err(format!("[stage=wellness.native.pedometerDays code=ERR_PEDOMETER] {detail}"))
}

pub fn vibrate(pattern: String) {
    let name = CString::new(pattern).unwrap_or_else(|_| CString::new("impact_medium").unwrap());
    unsafe { looi_wellness_vibrate(name.as_ptr()) }
}
