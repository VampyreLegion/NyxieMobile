//! Non-iOS: no GGUF engine wired yet.
#![allow(dead_code, unused_variables)]
use serde_json::{json, Value};

pub fn available() -> bool { false }
pub fn status_json() -> Result<Value, String> { Ok(json!({ "available": false, "loaded": false })) }
pub fn load(path: String, n_ctx: Option<i32>, gpu_layers: Option<i32>) -> Result<Value, String> {
    Err("ERR_QWEN_UNSUPPORTED: GGUF engine is iOS-only today".into())
}
pub fn chat(
    messages: Vec<(String, String)>,
    max_tokens: Option<i32>,
    temperature: Option<f32>,
) -> Result<Value, String> {
    Err("ERR_QWEN_UNSUPPORTED: GGUF engine is iOS-only today".into())
}
pub fn unload() {}
