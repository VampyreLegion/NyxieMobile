//! Local reflex brain on Apple Foundation Models (iOS 26+), bridged through
//! libafm_bridge.a (native/swift/LocalBrain.swift, compiled by build.rs).
//! Decisions doc: ~/.nyx-studios/memory/project_nyxie_ondevice_brain.md.

#[cfg(target_os = "android")]
mod android;
#[cfg(target_os = "ios")]
mod ios;

#[cfg(target_os = "android")]
use android as platform;
#[cfg(target_os = "ios")]
use ios as platform;

#[cfg(any(target_os = "ios", target_os = "android"))]
pub fn is_available_sync() -> bool {
    platform::is_available()
}

#[cfg(not(any(target_os = "ios", target_os = "android")))]
pub fn is_available_sync() -> bool {
    false
}

/// `(available, reason)` for Settings/dev surfaces.
pub async fn availability() -> (bool, String) {
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        tokio::task::spawn_blocking(|| (platform::is_available(), platform::availability_reason()))
            .await
            .unwrap_or_else(|err| (false, format!("ERR_AFM_TASK: {err}")))
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        (
            false,
            "ERR_AFM_UNSUPPORTED: local brain is iOS-only today".into(),
        )
    }
}

/// One turn against the shared Foundation Models session (transcript persists
/// across calls until `reset`). Blocking model call runs on a blocking thread.
pub async fn ask(prompt: String, instructions: String) -> Result<String, String> {
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        tokio::task::spawn_blocking(move || platform::ask_blocking(&prompt, &instructions))
            .await
            .map_err(|err| format!("ERR_AFM_TASK: {err}"))?
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = (prompt, instructions);
        Err("ERR_AFM_UNSUPPORTED: local brain is iOS-only today".into())
    }
}

/// Drop the model transcript (new conversation).
pub async fn reset() {
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        let _ = tokio::task::spawn_blocking(platform::reset).await;
    }
}
