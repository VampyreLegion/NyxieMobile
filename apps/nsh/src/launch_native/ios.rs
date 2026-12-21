//! iOS UIApplication FFI for the launch service.
use std::ffi::{CString, c_char};

unsafe extern "C" {
    fn looi_launch_can_open(url: *const c_char) -> i32;
    fn looi_launch_open_url(url: *const c_char) -> i32;
}

pub fn can_open(url: &str) -> bool {
    let Ok(c_url) = CString::new(url) else {
        return false;
    };
    unsafe { looi_launch_can_open(c_url.as_ptr()) == 1 }
}

pub fn open_url(url: &str) -> bool {
    let Ok(c_url) = CString::new(url) else {
        return false;
    };
    unsafe { looi_launch_open_url(c_url.as_ptr()) == 1 }
}
