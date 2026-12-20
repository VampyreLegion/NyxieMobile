//! Android location stub — the phone-side brain runs on iOS; Android reports unavailable.

pub fn permission_status() -> String {
    "unavailable".into()
}

pub fn request_permission_blocking() -> Result<String, String> {
    Err("[stage=location.native.requestPermission code=ERR_UNSUPPORTED] location bridge is iOS-only".into())
}

pub fn current_location() -> Result<String, String> {
    Err("[stage=location.native.currentLocation code=ERR_UNSUPPORTED] location bridge is iOS-only".into())
}

pub fn start_updates() {}

pub fn stop_updates() {}

pub fn last_location() -> Result<String, String> {
    Err("[stage=location.native.lastLocation code=ERR_UNSUPPORTED] location bridge is iOS-only".into())
}
