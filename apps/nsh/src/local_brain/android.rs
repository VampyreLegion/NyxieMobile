//! Android stub: the reflex brain is iOS-first (Apple Foundation Models).

#[allow(dead_code)]
pub fn is_available() -> bool {
    false
}

#[allow(dead_code)]
pub fn availability_reason() -> String {
    "ERR_AFM_UNSUPPORTED: local brain is iOS-only today".into()
}

#[allow(dead_code)]
pub fn ask_blocking(_prompt: &str, _instructions: &str) -> Result<String, String> {
    Err("ERR_AFM_UNSUPPORTED: local brain is iOS-only today".into())
}

#[allow(dead_code)]
pub fn reset() {}
