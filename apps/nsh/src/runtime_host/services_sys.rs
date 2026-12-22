//! System, credential, BLE, scheduling, calendar, update, and LAN room native services
//! directly attached to Runtime VM #2.

use serde_json::{Value, json};
use std::{
    path::Path,
    sync::{Arc, Mutex},
};

use crate::{
    app_update::AppUpdateHost, ble::LooiBle, calendar_native::CalendarHost,
    credentials::CredentialVault, lan_room::LanRoomHost, schedule_native::ScheduleHost,
};

pub(crate) struct SysServices {
    pub(crate) vault: Arc<CredentialVault>,
    pub(crate) ble: Arc<Mutex<LooiBle>>,
    pub(crate) schedule: Arc<ScheduleHost>,
    pub(crate) calendar: Arc<CalendarHost>,
    pub(crate) update: Arc<AppUpdateHost>,
    pub(crate) lan_room: Arc<LanRoomHost>,
    data_dir: std::path::PathBuf,
}

impl SysServices {
    /// Pre-provisioned Qwen3-VL GGUF locations, in probe order. The Android
    /// entry is the no-root adb staging dir (`adb push` target):
    /// `/sdcard/Android/data/com.superlooi.app/files/models/`.
    fn qwen_model_candidates(data_dir: &std::path::Path) -> Vec<std::path::PathBuf> {
        const NAME: &str = "Qwen3VL-4B-Instruct-Q4_K_M.gguf";
        let mut v = vec![
            data_dir
                .join("com.superlooi.app/node-compat/files/home/voice-models")
                .join(NAME),
        ];
        if cfg!(target_os = "android") {
            v.push(std::path::PathBuf::from(format!(
                "/storage/emulated/0/Android/data/com.superlooi.app/files/models/{NAME}"
            )));
        }
        v
    }
    pub(crate) fn new(data_dir: &Path, platform_os: &str) -> Result<Self, String> {
        let vault = Arc::new(CredentialVault::from_data_dir(data_dir, platform_os)?);
        let ble = Arc::new(Mutex::new(LooiBle::new()));
        let schedule = Arc::new(ScheduleHost::from_os_name(platform_os));
        let calendar = Arc::new(CalendarHost::new());
        let update = Arc::new(AppUpdateHost::from_data_dir(Some(data_dir)));
        let lan_room = Arc::new(LanRoomHost::new());
        let data_dir = data_dir.to_path_buf();
        Ok(Self {
            vault,
            ble,
            schedule,
            calendar,
            update,
            lan_room,
            data_dir,
        })
    }

    pub(crate) fn close(&self) {
        if let Ok(mut ble) = self.ble.lock() {
            ble.disconnect();
        }
        self.lan_room.stop_all();
    }

    pub(crate) fn call_sync(
        &self,
        service: &str,
        method: &str,
        args: &Value,
    ) -> Result<Value, String> {
        match service {
            "vault" => self.call_vault_sync(method, args),
            "ble" => self.call_ble_sync(method, args),
            "schedule" => self.call_schedule_sync(method, args),
            "calendar" => self.call_calendar_sync(method, args),
            "afm" => Ok(json!(crate::local_brain::is_available_sync())),
            "localLm" => match method {
                "isAvailable" => Ok(json!(crate::qwen_lm::is_available_sync())),
                _ => Err(format!("ERR_UNKNOWN_METHOD: localLm.{method}")),
            },
            "thermal" => match method {
                "available" => Ok(json!(crate::thermal::headroom(0.0).is_ok())),
                "headroom" => {
                    // Android getThermalHeadroom(forecast) rejects negatives;
                    // sanitise at the border (finite, 0..=5 s).
                    let forecast = args
                        .get("forecastSeconds")
                        .and_then(Value::as_f64)
                        .filter(|v| v.is_finite())
                        .unwrap_or(0.0)
                        .clamp(0.0, 5.0) as f32;
                    match crate::thermal::headroom(forecast) {
                        Ok(h) => Ok(json!({ "available": true, "headroom": h })),
                        Err(err) => {
                            Ok(json!({ "available": false, "headroom": null, "error": err }))
                        }
                    }
                }
                _ => Err(format!("ERR_UNKNOWN_METHOD: thermal.{method}")),
            },
            "launch" => self.call_launch_sync(method, args),
            "update" => self.call_update_sync(method, args),
            "lan_room" => self.call_lan_room_sync(method, args),
            _ => Err(format!("ERR_UNKNOWN_SERVICE: {service}")),
        }
    }

    pub(crate) async fn call_async(
        self: Arc<Self>,
        service: String,
        method: String,
        args: Value,
    ) -> Result<Value, String> {
        match service.as_str() {
            "schedule" => match method.as_str() {
                "requestPermission" => Ok(json!(self.schedule.request_permission_direct().await?)),
                _ => Err(format!("ERR_UNKNOWN_METHOD: schedule.{method}")),
            },
            "calendar" => match method.as_str() {
                "requestPermission" => Ok(json!(self.calendar.request_permission_direct().await?)),
                "openSettings" => Ok(json!(self.calendar.open_settings_direct().await?)),
                "listCalendars" => Ok(json!(self.calendar.list_calendars_direct().await?)),
                "listEvents" => {
                    let q = str_arg(&args, "queryJson")?;
                    Ok(json!(self.calendar.list_events_direct(q).await?))
                }
                "createEvent" => {
                    let input = str_arg(&args, "inputJson")?;
                    Ok(json!(self.calendar.create_event_direct(input).await?))
                }
                "updateEvent" => {
                    let id = str_arg(&args, "eventId")?;
                    let patch = str_arg(&args, "patchJson")?;
                    Ok(json!(self.calendar.update_event_direct(id, patch).await?))
                }
                "deleteEvent" => {
                    let id = str_arg(&args, "eventId")?;
                    let cal_id = args["calendarId"].as_str().unwrap_or("").to_owned();
                    self.calendar.delete_event_direct(id, cal_id).await?;
                    Ok(Value::Null)
                }
                _ => Err(format!("ERR_UNKNOWN_METHOD: calendar.{method}")),
            },
            "afm" => match method.as_str() {
                "availability" => {
                    let (available, reason) = crate::local_brain::availability().await;
                    Ok(json!({ "available": available, "reason": reason }))
                }
                "ask" => {
                    let prompt = str_arg(&args, "prompt")?;
                    let instructions = str_arg(&args, "instructions")?;
                    Ok(json!(crate::local_brain::ask(prompt, instructions).await?))
                }
                "reset" => {
                    crate::local_brain::reset().await;
                    Ok(Value::Null)
                }
                _ => Err(format!("ERR_UNKNOWN_METHOD: afm.{method}")),
            },
            "localLm" => match method.as_str() {
                "status" => {
                    let mut st = crate::qwen_lm::status().await?;
                    // Provisioning-first: the brain is pre-pushed (adb), never
                    // downloaded on device. Search the internal node-compat tree
                    // AND the no-root adb staging dir.
                    let staged = Self::qwen_model_candidates(&self.data_dir)
                        .into_iter()
                        .find(|p| p.is_file())
                        .unwrap_or_else(|| Self::qwen_model_candidates(&self.data_dir)[0].clone());
                    if let Some(obj) = st.as_object_mut() {
                        obj.insert(
                            "stagedModel".to_string(),
                            serde_json::json!({
                                "present": staged.is_file(),
                                "bytes": staged.metadata().map(|m| m.len()).unwrap_or(0),
                                "path": staged.to_string_lossy(),
                            }),
                        );
                    }
                    Ok(st)
                }
                "load" => {
                    let path = str_arg(&args, "path")?;
                    // Stage 1 Nyxie: guest-style /home paths map to the node-compat
                    // files/home tree under the app data dir so the native engine can open them.
                    let path = if let Some(rest) = path.strip_prefix("/home/") {
                        self.data_dir
                            .join("com.superlooi.app")
                            .join("node-compat")
                            .join("files")
                            .join("home")
                            .join(rest)
                            .to_string_lossy()
                            .into_owned()
                    } else {
                        path
                    };
                    // If the requested path doesn't exist (empty cascadedModelsDir on
                    // mobile yields "/Qwen3VL…gguf"), fall back to any pre-provisioned
                    // copy. Local-AI-only: the engine must come up without any network.
                    let path = if std::path::Path::new(&path).is_file() {
                        path
                    } else if let Some(found) = Self::qwen_model_candidates(&self.data_dir)
                        .into_iter()
                        .find(|p| p.is_file())
                    {
                        found.to_string_lossy().into_owned()
                    } else {
                        path
                    };
                    let n_ctx = args.get("nCtx").and_then(|v| v.as_i64()).map(|v| v as i32);
                    let gpu_layers = args
                        .get("gpuLayers")
                        .and_then(|v| v.as_i64())
                        .map(|v| v as i32);
                    Ok(crate::qwen_lm::load(path, n_ctx, gpu_layers).await?)
                }
                "chat" => {
                    let raw = args
                        .get("messages")
                        .and_then(|v| v.as_array())
                        .cloned()
                        .unwrap_or_default();
                    let messages: Vec<(String, String)> = raw
                        .iter()
                        .map(|m| {
                            (
                                m.get("role")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("user")
                                    .to_owned(),
                                m.get("content")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .to_owned(),
                            )
                        })
                        .collect();
                    let max_tokens = args
                        .get("maxTokens")
                        .and_then(|v| v.as_i64())
                        .map(|v| v as i32);
                    let temperature = args
                        .get("temperature")
                        .and_then(|v| v.as_f64())
                        .map(|v| v as f32);
                    Ok(crate::qwen_lm::chat(messages, max_tokens, temperature).await?)
                }
                "unload" => {
                    crate::qwen_lm::unload().await?;
                    Ok(Value::Null)
                }
                _ => Err(format!("ERR_UNKNOWN_METHOD: localLm.{method}")),
            },
            "update" => match method.as_str() {
                "openInstallPermissionSettings" => Ok(json!(
                    self.update
                        .open_install_permission_settings_direct()
                        .await?
                )),
                "installApk" => {
                    let path = str_arg(&args, "virtualPath")?;
                    Ok(json!(self.update.install_apk_direct(path).await?))
                }
                _ => Err(format!("ERR_UNKNOWN_METHOD: update.{method}")),
            },
            "lan_room" => match method.as_str() {
                "openRoom" => {
                    let id = args["requestedId"].as_str().unwrap_or("").to_owned();
                    let port = args["preferredPort"].as_u64().map(|p| p as u32);
                    let info = self.lan_room.open_room_direct(id, port).await?;
                    serde_json::to_value(info).map_err(|e| e.to_string())
                }
                "openLoopbackRoom" => {
                    let id = args["requestedId"].as_str().unwrap_or("").to_owned();
                    let info = self.lan_room.open_loopback_room_direct(id).await?;
                    serde_json::to_value(info).map_err(|e| e.to_string())
                }
                "nextRequest" => {
                    let room_id = str_arg(&args, "roomId")?;
                    let req = self.lan_room.next_request_direct(room_id).await?;
                    serde_json::to_value(req).map_err(|e| e.to_string())
                }
                _ => Err(format!("ERR_UNKNOWN_METHOD: lan_room.{method}")),
            },
            _ => Err(format!("ERR_UNKNOWN_ASYNC_SERVICE: {service}.{method}")),
        }
    }

    fn call_vault_sync(&self, method: &str, args: &Value) -> Result<Value, String> {
        match method {
            "backend" => Ok(json!(self.vault.backend())),
            "get" => Ok(json!(self.vault.get(str_arg(args, "key")?)?)),
            "set" => {
                self.vault
                    .set(str_arg(args, "key")?, str_arg(args, "value")?)?;
                Ok(Value::Null)
            }
            "remove" => {
                self.vault.remove(str_arg(args, "key")?)?;
                Ok(Value::Null)
            }
            _ => Err(format!("ERR_UNKNOWN_METHOD: vault.{method}")),
        }
    }

    fn call_ble_sync(&self, method: &str, args: &Value) -> Result<Value, String> {
        let mut ble = self
            .ble
            .lock()
            .map_err(|_| "BLE lock poisoned".to_owned())?;
        match method {
            "permission" => Ok(json!(ble.permission())),
            "requestPermission" => Ok(json!(ble.request_permission())),
            "startScan" => {
                ble.start_scan()?;
                Ok(Value::Null)
            }
            "stopScan" => {
                ble.stop_scan();
                Ok(Value::Null)
            }
            "scannedDevices" => {
                serde_json::to_value(ble.scanned_devices()).map_err(|e| e.to_string())
            }
            "connect" => {
                ble.connect(str_arg(args, "deviceId")?)?;
                Ok(Value::Null)
            }
            "disconnect" => {
                ble.disconnect();
                Ok(Value::Null)
            }
            "subscribe" => {
                ble.subscribe(str_arg(args, "characteristic")?)?;
                Ok(Value::Null)
            }
            "write" => {
                ble.write(
                    str_arg(args, "characteristic")?,
                    str_arg(args, "hexPayload")?,
                    args["withResponse"].as_bool().unwrap_or(false),
                )?;
                Ok(Value::Null)
            }
            "read" => {
                ble.read(str_arg(args, "characteristic")?)?;
                Ok(Value::Null)
            }
            "drainEvents" => serde_json::to_value(ble.drain_events()).map_err(|e| e.to_string()),
            "status" => serde_json::to_value(ble.status()).map_err(|e| e.to_string()),
            _ => Err(format!("ERR_UNKNOWN_METHOD: ble.{method}")),
        }
    }

    fn call_schedule_sync(&self, method: &str, args: &Value) -> Result<Value, String> {
        match method {
            "permissionStatus" => Ok(json!(self.schedule.permission_status())),
            "exactAlarmStatus" => {
                serde_json::to_value(self.schedule.exact_alarm_status()).map_err(|e| e.to_string())
            }
            "openExactAlarmSettings" => Ok(json!(self.schedule.open_exact_alarm_settings()?)),
            "syncUpcomingAlarms" => {
                let res = self
                    .schedule
                    .sync_upcoming_alarms(str_arg(args, "alarmsJson")?)?;
                serde_json::to_value(res).map_err(|e| e.to_string())
            }
            "cancelAlarm" => Ok(json!(self.schedule.cancel_alarm(str_arg(args, "ruleId")?)?)),
            "syncQuietHours" => {
                self.schedule
                    .sync_quiet_hours(str_arg(args, "quietSnapshotJson")?)?;
                Ok(Value::Null)
            }
            "postNotification" => Ok(json!(
                self.schedule
                    .post_notification(str_arg(args, "payloadJson")?)?
            )),
            "setAndroidKeepAlive" => {
                let active = args["active"].as_bool().unwrap_or(false);
                let has_running = args["hasRunningCheck"].as_bool().unwrap_or(false);
                let next_ms = args["nextTriggerAtMs"].as_f64();
                let res = self
                    .schedule
                    .set_android_keep_alive(active, has_running, next_ms)?;
                serde_json::to_value(res).map_err(|e| e.to_string())
            }
            "beginIosBackgroundGrace" => Ok(json!(
                self.schedule
                    .begin_ios_background_grace(str_arg(args, "label")?)?
            )),
            "endIosBackgroundGrace" => {
                self.schedule
                    .end_ios_background_grace(str_arg(args, "handle")?);
                Ok(Value::Null)
            }
            "drainEvents" => {
                serde_json::to_value(self.schedule.drain_events()).map_err(|e| e.to_string())
            }
            "setForeground" => {
                self.schedule
                    .set_foreground(args["active"].as_bool().unwrap_or(false));
                Ok(Value::Null)
            }
            _ => Err(format!("ERR_UNKNOWN_METHOD: schedule.{method}")),
        }
    }

    fn call_calendar_sync(&self, method: &str, _args: &Value) -> Result<Value, String> {
        match method {
            "permissionStatus" => Ok(json!(self.calendar.permission_status())),
            _ => Err(format!("ERR_UNKNOWN_METHOD: calendar.{method}")),
        }
    }

    fn call_launch_sync(&self, method: &str, args: &Value) -> Result<Value, String> {
        let url = str_arg(args, "url")?;
        match method {
            "canOpen" => Ok(json!(crate::launch_native::can_open(&url))),
            "openUrl" => Ok(json!(crate::launch_native::open_url(&url))),
            _ => Err(format!("ERR_UNKNOWN_METHOD: launch.{method}")),
        }
    }

    fn call_update_sync(&self, method: &str, _args: &Value) -> Result<Value, String> {
        match method {
            "appInfo" => Ok(json!(self.update.app_info())),
            "canRequestPackageInstalls" => Ok(json!(self.update.can_request_package_installs())),
            _ => Err(format!("ERR_UNKNOWN_METHOD: update.{method}")),
        }
    }

    fn call_lan_room_sync(&self, method: &str, args: &Value) -> Result<Value, String> {
        match method {
            "respondRequest" => {
                self.lan_room.respond_request(
                    str_arg(args, "roomId")?,
                    str_arg(args, "requestId")?,
                    args["status"].as_i64().unwrap_or(200) as i32,
                    args["contentType"]
                        .as_str()
                        .unwrap_or("text/plain")
                        .to_owned(),
                    args["cacheControl"]
                        .as_str()
                        .unwrap_or("no-store")
                        .to_owned(),
                    args["body"].as_str().unwrap_or("").to_owned(),
                );
                Ok(Value::Null)
            }
            "notifyRevision" => {
                self.lan_room.notify_revision(
                    str_arg(args, "roomId")?,
                    args["revision"].as_f64().unwrap_or(0.0),
                );
                Ok(Value::Null)
            }
            "refreshAddresses" => {
                let info = self.lan_room.refresh_addresses(str_arg(args, "roomId")?)?;
                serde_json::to_value(info).map_err(|e| e.to_string())
            }
            "closeRoom" => {
                self.lan_room.close_room(str_arg(args, "roomId")?);
                Ok(Value::Null)
            }
            "setForeground" => {
                self.lan_room
                    .set_foreground(args["active"].as_bool().unwrap_or(false));
                Ok(Value::Null)
            }
            "stopAll" => {
                self.lan_room.stop_all();
                Ok(Value::Null)
            }
            _ => Err(format!("ERR_UNKNOWN_METHOD: lan_room.{method}")),
        }
    }
}

pub(crate) fn str_arg(args: &Value, key: &str) -> Result<String, String> {
    args[key]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| format!("ERR_MISSING_ARG: {key}"))
}
