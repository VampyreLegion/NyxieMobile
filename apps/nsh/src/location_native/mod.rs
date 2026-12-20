//! On-device CoreLocation bridge (`LocationHost`) exposing GPS fixes to the voice runtime.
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
    pub fn permission_status() -> String {
        "unavailable".into()
    }
    pub fn request_permission_blocking() -> Result<String, String> {
        Err("[stage=location.native.requestPermission code=ERR_UNSUPPORTED] desktop".into())
    }
    pub fn current_location() -> Result<String, String> {
        Err("[stage=location.native.currentLocation code=ERR_UNSUPPORTED] desktop".into())
    }
    pub fn start_updates() {}
    pub fn stop_updates() {}
    pub fn last_location() -> Result<String, String> {
        Err("[stage=location.native.lastLocation code=ERR_UNSUPPORTED] desktop".into())
    }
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

/// iPhone GPS bridge (`LocationHost`) exposed to the worker VM as service `"location"`.
#[class]
pub struct LocationHost {}

#[class]
impl LocationHost {
    /// Creates a new location bridge handle.
    pub fn new() -> Self {
        Self {}
    }

    /// Returns the OS location permission status (`granted`, `denied`, `restricted`, `services_off`, or `undetermined`).
    pub fn permission_status(&self) -> String {
        platform::permission_status()
    }

    /// Requests When-In-Use location permission from the user.
    pub async fn request_permission(this: Instance<Self>) -> Result<String, String> {
        let _ = this;
        run_blocking_op("location.native.requestPermission", || {
            platform::request_permission_blocking()
        })
        .await
    }

    /// Returns the best available location as JSON (`lat`, `lon`, `accuracyM`, `speedMs`, `headingDeg`, `ts`).
    pub async fn current_location(this: Instance<Self>) -> Result<String, String> {
        let _ = this;
        run_blocking_op("location.native.currentLocation", || {
            platform::current_location()
        })
        .await
    }

    /// Starts continuous location and heading updates (cache warm for geofence prompts).
    pub fn start_updates(&self) {
        platform::start_updates();
    }

    /// Stops continuous location updates.
    pub fn stop_updates(&self) {
        platform::stop_updates();
    }

    /// Returns the most recent cached fix as JSON without triggering a new GPS read.
    pub fn last_location(&self) -> Result<String, String> {
        platform::last_location()
    }
}
