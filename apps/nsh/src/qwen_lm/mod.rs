//! Qwen3 GGUF local brain (Stage 1) on llama.cpp via native/ios/LlamaBridge.c.
//! iOS-only engine; access serialized behind one lock. Decisions:
//! ~/.nyx-studios/memory/project_nyxie_ondevice_brain.md

#[cfg(target_os = "ios")]
mod ios;
#[cfg(not(target_os = "ios"))]
mod stub;

#[cfg(target_os = "ios")]
use ios as platform;
#[cfg(not(target_os = "ios"))]
use stub as platform;

pub fn is_available_sync() -> bool {
    platform::available()
}

pub async fn status() -> Result<serde_json::Value, String> {
    tokio::task::spawn_blocking(platform::status_json)
        .await
        .map_err(|err| format!("ERR_QWEN_TASK: {err}"))?
}

pub async fn load(path: String, n_ctx: Option<i32>, gpu_layers: Option<i32>) -> Result<serde_json::Value, String> {
    tokio::task::spawn_blocking(move || platform::load(path, n_ctx, gpu_layers))?
        .await
        .map_err(|err| format!("ERR_QWEN_TASK: {err}"))?
}

pub async fn chat(
    messages: Vec<(String, String)>,
    max_tokens: Option<i32>,
    temperature: Option<f32>,
) -> Result<serde_json::Value, String> {
    tokio::task::spawn_blocking(move || platform::chat(messages, max_tokens, temperature))?
        .await
        .map_err(|err| format!("ERR_QWEN_TASK: {err}"))?
}

pub async fn unload() -> Result<(), String> {
    tokio::task::spawn_blocking(platform::unload)
        .await
        .map_err(|err| format!("ERR_QWEN_TASK: {err}"))?;
    Ok(())?
}
