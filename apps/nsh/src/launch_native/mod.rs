//! Cross-platform "detect installed app / open external URL" bridge
//! (iOS UIApplication; Android stub for now — the phone is iOS-first).

#[cfg(target_os = "android")]
mod android;
#[cfg(target_os = "ios")]
mod ios;

#[cfg(target_os = "android")]
use android as platform;
#[cfg(target_os = "ios")]
use ios as platform;

/// True when some installed app claims the URL's scheme (per LSApplicationQueriesSchemes).
#[cfg(any(target_os = "ios", target_os = "android"))]
pub fn can_open(url: &str) -> bool {
    platform::can_open(url)
}

/// Ask iOS/Android to open the URL (custom scheme, universal link or App Store page).
/// Returns whether the system launched something.
#[cfg(any(target_os = "ios", target_os = "android"))]
pub fn open_url(url: &str) -> bool {
    platform::open_url(url)
}

#[cfg(not(any(target_os = "ios", target_os = "android")))]
pub fn can_open(_url: &str) -> bool {
    false
}

#[cfg(not(any(target_os = "ios", target_os = "android")))]
pub fn open_url(_url: &str) -> bool {
    false
}
