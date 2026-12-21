//! Android stub: media-app launching is iOS-first today; resolves as "not installed",
//! which keeps the voice flow honest (the Get-in-App-Store card path still explains it).

#[allow(dead_code)]
pub fn can_open(_url: &str) -> bool {
    false
}

#[allow(dead_code)]
pub fn open_url(_url: &str) -> bool {
    false
}
