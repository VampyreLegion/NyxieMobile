# Nyxie motion architecture — VLM intents, ramped drives, thermal caps

Design doc, rev 2 (2026-12-22) — Android bring-up (Nothing Phone (3), SD 8s Gen 4).
Contract between the slow local-VLM loop (Qwen3-VL via llama.cpp/Vulkan) and the
fast body loop (`packages/looi-driver/src/body-supervisor.ts`).
Rev 2 adopts Legion's composite intent envelope (motion + expression + speech in
one message) and the slow-timer thermal poll.

## Principle

**VLM proposes, supervisor disposes.** The VLM never emits raw BLE hex or FED0
speeds; it emits intents. The supervisor owns every FED0 frame, every lease,
every clamp. Existing invariants preserved: 30 ms drive heartbeat, bounded
leases (50–5000 ms, `lease_expired` → `stopSync`), cliff pre-check + FED5
hazard guard, head 25–85°, light 0–255.

## 1. Composite intent contract (VLM → supervisor)

```json
{
  "schema_version": 1,
  "intent_id": "turn-042",
  "mode": "companion_follow",
  "motion": {
    "action": "approach_seat",
    "seat_id": "desk_left",
    "linear_norm": 0.45,
    "yaw_trim_deg": -12,
    "head_tilt_deg": 52,
    "lease_ms": 1800
  },
  "expression": { "mood": "attentive", "light_level": 140 },
  "speech": { "text": "I see you by the desk.", "interruptible": true }
}
```

`motion.action ∈ follow_person | turn_to | approach_seat | stop | idle`
`mode ∈ companion_follow | roam | station | sleep` (behavioural context; `stop`
overrides everything regardless of mode).

### Hard supervisor clamps — never trusted from VLM output

| Field | Clamp | Then |
|---|---|---|
| `linear_norm` | [-1.0, 1.0] | × `thermal_speed_cap` → FED0 ±127 |
| `yaw_trim_deg` | [-15, +15] | FED0 turn axis |
| `head_tilt_deg` | [25, 85] | FED1 multi-frame |
| `light_level` | [0, 255] | FED2 |
| `lease_ms` | [50, 5000] | reset on FED5 hazard or `stopSync` |

### Supervisor semantics (law)

- **Dedup:** `intent_id` already seen → drop (BLE retries, model repeats).
- **Staleness:** envelope older than 2000 ms on arrival → drop; the lease model
  guarantees bounded motion without replay.
- **One goal at a time:** a new envelope with `motion.action ≠ idle|stop`
  replaces the active goal (latest wins); `expression` and `speech` channels are
  fire-and-forget side effects — they never block or displace motion.
- Channels may be absent independently: `{speech}` alone = talk only,
  `{motion}` alone = move only.
- `stop` (or FED5 cliff corner) → `stopSync` immediately, bypassing ramps.

## 2. rampTo — slew limiting inside the supervisor

Supervisor state gains a desired-vs-current velocity pair per axis:

```
target: { speed: -127..127, turn: -127..127 }   // from clamped linear_norm/yaw × thermal cap
current: { speed, turn }                         // what FED0 actually carries
```

Per 30 ms tick:
- `ACCEL = 6` units/tick (~180/s → 0→127 in ≈ 700 ms)
- decel at `2 × ACCEL` (braking harder than accelerating; ~218 g phone on top)
- cliff / hazard / `stop` / lease expiry: bypass ramp, `stopSync` immediately.

While ramping, the heartbeat writes interpolated `current`; when
`current == target` the existing dedup path keeps streaming the steady frame.

## 3. Thermal-headroom cap (slow timer, not the motor tick)

Poll `PowerManager.getThermalHeadroom(0)` (API 29+; via JNI through the existing
`ndk-context` Rust host pattern) on a **10–15 s slow timer, single thread** —
never inside the 30 ms tick. `NaN` / unsupported HAL → treat as *unknown →
conservative default (warm tier)*. Two consecutive readings required to change
tier (hysteresis).

| Tier (headroom) | speed cap | VLM cadence | Notes |
|---|---|---|---|
| nominal ≥ 0.5 | 127 | 2 s keyframes | full |
| warm (or unknown) 0.3–0.5 | 96 | 4 s keyframes | UI chip: "running warm" |
| hot 0.1–0.3 | 64 | VLM paused, CV reflex only | face+voice unaffected |
| critical < 0.1 | 48 | VLM paused | straight-line bias |

Caps apply to `target` before the ramp reads it — the ramp smooths cap changes
for free. Docked/charging: step one tier more aggressive.

### Sketch

```ts
// packages/looi-driver/src/motion-controller.ts
type Caps = { speedCap: number; turnCap: number; vlmPaused: boolean };
const TIERS: Array<{ min: number; caps: Caps }> = [
  { min: 0.50, caps: { speedCap: 127, turnCap: 127, vlmPaused: false } },
  { min: 0.30, caps: { speedCap: 96,  turnCap: 96,  vlmPaused: false } },
  { min: 0.10, caps: { speedCap: 64,  turnCap: 64,  vlmPaused: true  } },
  { min: -1,   caps: { speedCap: 48,  turnCap: 48,  vlmPaused: true  } },
];

class MotionController {
  private target = { speed: 0, turn: 0 };
  private current = { speed: 0, turn: 0 };
  private caps: Caps = TIERS[1].caps;              // unknown → conservative (warm)
  private seenTier: Caps | null = null;

  onThermalHeadroom(h: number | null) {            // 10–15 s slow poll
    const next = h == null ? TIERS[1].caps
      : TIERS.find(t => h >= t.min)!.caps;
    if (this.seenTier === next) this.caps = next;   // 2-read hysteresis
    this.seenTier = next;
  }

  applyIntent(m: IntentMotion) {                   // called per new envelope
    const s = clamp(m.linear_norm, -1, 1) * this.caps.speedCap;
    const t = clamp(m.yaw_trim_deg, -15, 15) * (this.caps.turnCap / 127 * 8.4);
    this.target = { speed: Math.round(s), turn: Math.round(t) };
  }

  tick30ms() {                                     // heartbeat writer
    const A = 6, D = 12;
    for (const ax of ["speed", "turn"] as const) {
      const d = this.target[ax] - this.current[ax];
      const step = Math.abs(d) <= (d > 0 ? A : D) ? d : Math.sign(d) * (d > 0 ? A : D);
      this.current[ax] += step;
    }
    this.writeFED0(this.current);                  // existing dedup applies
  }

  emergencyStop() { this.target = this.current = { speed: 0, turn: 0 }; this.stopSync(); }
}
```

## 4. BLE backpressure & Android 15 retention (bring-up gotchas)

- Extend `inFlightDriveHeartbeats`: if `inFlight > 2`, skip this tick (frames
  coalesce — the base holds the last frame); never queue blindly.
- **Jitter monitor**: moving std-dev of write completion intervals; > 10 ms
  sustained 1 s → widen heartbeat 30→60 ms, cut caps 25 %, log `BLE_DEGRADED`.
- Android 15 foreground service: `FOREGROUND_SERVICE` +
  `FOREGROUND_SERVICE_CONNECTED_DEVICE` (type `connectedDevice`) in the
  packager manifest; verify survival with screen off 10 min on the first dock
  drive test; battery-optimisation exemption prompt on first dock connect
  (Nothing OS is aggressive).
- Device test order: (1) BLE write-rate bench, heartbeat only → tick jitter;
  (2) rampTo with synthetic intents; (3) VLM keyframe loop on top;
  (4) thermal soak (VLM + drive 10 min).

## 5. Model plan (Nothing Phone (3), 16 GB)

- Qwen3-VL-4B Q4_K_M + mmproj — daily brain + eyes (Vulkan, full offload).
- Qwen3-8B Q4_K_M — tech-chat brain stretch goal (bandwidth-bound ≈ 7–9 tok/s
  on this SoC; measure before promoting to default).
- KV budget: `n_ctx` 8192 nominal; VLM keyframe path at 4096.
