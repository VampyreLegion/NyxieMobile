//! Android wellness stub — pedometer/haptics wired for iOS; Android no-ops for now.

pub fn available() -> i32 {
    0
}

pub fn pedometer_since(_start_ms: i64) -> Result<String, String> {
    Err("[stage=wellness.native.pedometerSince code=ERR_UNSUPPORTED] wellness bridge is iOS-only".into())
}

pub fn pedometer_days(_days: i32) -> Result<String, String> {
    Err("[stage=wellness.native.pedometerDays code=ERR_UNSUPPORTED] wellness bridge is iOS-only".into())
}

pub fn vibrate(_pattern: String) {}
