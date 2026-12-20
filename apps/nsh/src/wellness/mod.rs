//! On-device CoreMotion pedometer + haptic feedback bridge (`WellnessHost`).
use nsh_core::prelude::*;

#[cfg(target_os = "android")]
mod android;
#[cfg(target_os = "ios")]
mod ios;

#[cfg(target_os = "android")]
use android as platform;
#[cfg(target_os = "ios")]
use ios as platform;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod fallback {
    pub fn available() -> i32 {
        0
    }
    pub fn pedometer_since(_start_ms: i64) -> Result<String, String> {
        Err("[stage=wellness.native.pedometerSince code=ERR_UNSUPPORTED] desktop".into())
    }
    pub fn pedometer_days(_days: i32) -> Result<String, String> {
        Err("[stage=wellness.native.pedometerDays code=ERR_UNSUPPORTED] desktop".into())
    }
    pub fn vibrate(_pattern: String) {}
}
#[cfg(not(any(target_os = "ios", target_os = "android")))]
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

/// Pedometer + haptics bridge (`WellnessHost`) exposed to the worker VM as service `"wellness"`.
#[class]
pub struct WellnessHost {}

#[class]
impl WellnessHost {
    /// Creates a new wellness bridge handle.
    pub fn new() -> Self {
        Self {}
    }

    /// Returns whether step counting is available on this device (`1` or `0`).
    pub fn available(&self) -> i32 {
        platform::available()
    }

    /// Returns pedometer totals since the given epoch-ms as JSON (`steps`, `distanceM`, …).
    pub async fn pedometer_since(this: Instance<Self>, start_ms: f64) -> Result<String, String> {
        let _ = this;
        let start = start_ms.max(0.0) as i64;
        run_blocking_op("wellness.native.pedometerSince", move || {
            platform::pedometer_since(start)
        })
        .await
    }

    /// Returns the last N days of per-day step data as JSON (`{ "days": [...] }`).
    pub async fn pedometer_days(this: Instance<Self>, days: f64) -> Result<String, String> {
        let _ = this;
        let n = days.max(1.0) as i32;
        run_blocking_op("wellness.native.pedometerDays", move || {
            platform::pedometer_days(n)
        })
        .await
    }

    /// Fires a haptic pattern (`impact_light`, `impact_medium`, `impact_heavy`, `impact_soft`,
    /// `notify_success`, `notify_warning`, `notify_error`, `success_triple`).
    pub fn vibrate(&self, pattern: String) {
        platform::vibrate(pattern);
    }
}
