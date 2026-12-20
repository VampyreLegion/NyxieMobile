//! iOS CoreLocation FFI bindings for `LocationHost`.
use std::ffi::{CStr, c_char};

unsafe extern "C" {
    fn looi_location_permission_status() -> i32;
    fn looi_location_request_permission(error_out: *mut *mut c_char) -> i32;
    fn looi_location_current(error_out: *mut *mut c_char) -> *mut c_char;
    fn looi_location_start_updates();
    fn looi_location_stop_updates();
    fn looi_location_last(error_out: *mut *mut c_char) -> *mut c_char;
    fn looi_location_free_string(ptr: *mut c_char);
}

unsafe fn take_c_string(ptr: *mut c_char) -> Option<String> {
    if ptr.is_null() {
        return None;
    }
    let text = unsafe { CStr::from_ptr(ptr).to_string_lossy().into_owned() };
    unsafe { looi_location_free_string(ptr) };
    Some(text)
}

fn take_error(ptr: *mut c_char, default: &str) -> String {
    unsafe { take_c_string(ptr) }.unwrap_or_else(|| default.to_owned())
}

fn map_permission(code: i32) -> &'static str {
    match code {
        1 => "granted",
        2 => "denied",
        3 => "restricted",
        4 => "services_off",
        _ => "undetermined",
    }
}

pub fn permission_status() -> String {
    map_permission(unsafe { looi_location_permission_status() }).into()
}

pub fn request_permission_blocking() -> Result<String, String> {
    let mut err_ptr: *mut c_char = std::ptr::null_mut();
    let code = unsafe { looi_location_request_permission(&mut err_ptr) };
    if code < 0 {
        let detail = take_error(err_ptr, "ERR_LOCATION: authorization failed");
        return Err(format!("[stage=location.native.requestPermission code=ERR_LOCATION] {detail}"));
    }
    let _ = unsafe { take_c_string(err_ptr) };
    Ok(map_permission(code).into())
}

pub fn current_location() -> Result<String, String> {
    let mut err_ptr: *mut c_char = std::ptr::null_mut();
    let ptr = unsafe { looi_location_current(&mut err_ptr) };
    if let Some(json) = unsafe { take_c_string(ptr) } {
        let _ = unsafe { take_c_string(err_ptr) };
        return Ok(json);
    }
    let detail = take_error(err_ptr, "ERR_LOCATION: no fix");
    Err(format!("[stage=location.native.currentLocation code=ERR_LOCATION] {detail}"))
}

pub fn start_updates() {
    unsafe { looi_location_start_updates() }
}

pub fn stop_updates() {
    unsafe { looi_location_stop_updates() }
}

pub fn last_location() -> Result<String, String> {
    let mut err_ptr: *mut c_char = std::ptr::null_mut();
    let ptr = unsafe { looi_location_last(&mut err_ptr) };
    if let Some(json) = unsafe { take_c_string(ptr) } {
        let _ = unsafe { take_c_string(err_ptr) };
        return Ok(json);
    }
    let detail = take_error(err_ptr, "ERR_LOCATION_NO_FIX");
    Err(format!("[stage=location.native.lastLocation code=ERR_LOCATION_NO_FIX] {detail}"))
}
