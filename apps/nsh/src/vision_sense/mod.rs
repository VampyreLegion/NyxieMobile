//! On-device Vision-framework scene classification bridge (`VisionSenseHost`).
//! iOS only for now — every other platform gets the desktop fallback.
use nsh_core::prelude::*;

#[cfg(target_os = "ios")]
mod ios;

#[cfg(target_os = "ios")]
use ios as platform;
#[cfg(not(target_os = "ios"))]
mod fallback {
    pub fn available() -> i32 {
        0
    }
    pub fn classify(_bytes: Vec<u8>) -> Result<String, String> {
        Err("[stage=visionSense.native.classifyFrame code=ERR_UNSUPPORTED] desktop".into())
    }
}
#[cfg(not(target_os = "ios"))]
use fallback as platform;

fn run_blocking_op<T: Send + 'static, F: FnOnce() -> Result<T, String> + Send + 'static>(
    stage: &str,
    op: F,
) -> impl std::future::Future<Output = Result<T, String>> + Send {
    async move {
        tokio::task::spawn_blocking(op)
            .await
            .map_err(|e| format!("[stage={stage} code=ERR_JOIN] {e}"))?
    }
}

/// Vision classification bridge (`VisionSenseHost`) exposed to the worker VM as service `"vision_sense"`.
#[class]
pub struct VisionSenseHost {}

#[class]
impl VisionSenseHost {
    /// Creates a new vision-sense bridge handle.
    pub fn new() -> Self {
        Self {}
    }

    /// Returns whether on-device image classification is available (`1` or `0`).
    pub fn available(&self) -> i32 {
        platform::available()
    }

    /// Classifies a JPEG frame on-device, returning JSON `{ ok, labels: [{ id, c }] }`.
    pub async fn classify_frame(this: Instance<Self>, bytes: Vec<u8>) -> Result<String, String> {
        let _ = this;
        run_blocking_op("visionSense.native.classifyFrame", move || {
            platform::classify(bytes)
        })
        .await
    }
}
