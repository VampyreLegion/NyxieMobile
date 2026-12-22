//! Android thermal headroom telemetry via PowerManager JNI.
//!
//! `getThermalHeadroom(forecastSeconds)` → 1.0 = full headroom, 0.0 = throttling
//! imminent. Contract on the TS side: `packages/looi-driver/src/motion-supervisor.ts`
//! (policyFromHeadroom). Poll on a >=10 s slow timer from one thread — never in
//! the 30 ms motor tick. Unsupported HAL / API < 29 → Err, and the TS supervisor
//! maps unavailable to NaN → conservative warm default.
//!
//! Design doc: docs/nyxie-motion-intent-architecture.md

#![cfg_attr(not(target_os = "android"), allow(dead_code, unused_variables))]

/// Thermal headroom for the next `forecast_seconds` of load.
/// Ok(0.0..=1.0) on success; Err on unsupported device (API < 29 or HAL silent).
pub fn headroom(forecast_seconds: f32) -> Result<f32, String> {
    #[cfg(not(target_os = "android"))]
    {
        Err("ERR_THERMAL_UNSUPPORTED: not android".into())
    }
    #[cfg(target_os = "android")]
    {
        use crate::android_jni::java_vm;
        use jni::objects::{JClass, JObject};
        use jni::sys::jfloat;

        let mut vm = java_vm()?;
        let mut env = vm.get_env().map_err(|e| format!("ERR_THERMAL_ENV: {e}"))?;

        // Context.POWER_SERVICE
        let power_service = env
            .new_string("power")
            .map_err(|e| format!("ERR_THERMAL_STR: {e}"))?;
        let raw_context = ndk_context::android_context().context();
        if raw_context.is_null() {
            return Err("ERR_THERMAL_CTX: application context unavailable".into());
        }
        // SAFETY: NSH stores a leaked global reference to the Application Context
        // for the process lifetime (same invariant android_jni.rs relies on).
        let context = unsafe { JObject::from_raw(raw_context.cast()) };
        let pm = env
            .call_method(
                &context,
                "getSystemService",
                "(Ljava/lang/String;)Ljava/lang/Object;",
                &[(&power_service).into()],
            )
            .map_err(|e| format!("ERR_THERMAL_SERVICE: {e}"))?
            .l()
            .map_err(|e| format!("ERR_THERMAL_PM: {e}"))?;

        let value = env
            .call_method(
                &pm,
                "getThermalHeadroom",
                "(F)F",
                &[jni::sys::jvalue {
                    f: forecast_seconds as jfloat,
                }],
            )
            .map_err(|e| format!("ERR_THERMAL_HEADROOM: {e}"))?
            .f()
            .map_err(|e| format!("ERR_THERMAL_VAL: {e}"))?;

        let _ = JClass::from(pm);
        let h = value as f32;
        if h.is_nan() {
            Err("ERR_THERMAL_NAN: HAL returned NaN".into())
        } else {
            // Sign convention preserved end-to-end in the Android direction
            // (1.0 = cool/full headroom), matching policyFromHeadroom() in
            // packages/looi-driver/src/motion-supervisor.ts. Inf-safe: clamping
            // lands Infinity on 1.0, so JSON never sees a non-finite number.
            Ok(h.clamp(0.0, 1.0))
        }
    }
}

/// Availability probe for status surfaces (no exception path on unsupported).
pub fn available() -> bool {
    cfg!(target_os = "android")
}
