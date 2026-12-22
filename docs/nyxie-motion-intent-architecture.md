# Nyxie motion architecture — VLM intents, ramped drives, thermal caps

Design doc, rev 1 (2026-12-22) — Android bring-up (Nothing Phone (3), SD 8s Gen 4).
Contract between the slow local-VLM loop (Qwen3-VL via llama.cpp/Vulkan) and the
fast body loop (`packages/looi-driver/src/body-supervisor.ts`).

## Principle

**VLM proposes, supervisor disposes.** The VLM never emits raw BLE hex or speeds;
it emits intents. The supervisor owns every FED0 frame, every lease, every clamp.
Existing invariants this preserves: 30 ms drive heartbeat, bounded leases
(50–5000 ms, `lease_expired` → `stopSync`), cliff pre-check + FED5 hazard guard,
head 25–85°, light 0–255.

## 1. BodyIntent schema (VLM/CV → supervisor)

```ts
// packages/looi-driver/src/intents.ts
export type BodyIntent = {
  v: 1;
  id: string;                 // uuid — supervisor dedups replays
  ts: number;                 // Date.now(); intents older than 2000 ms are dropped
  source: "cv" | "vlm" | "voice" | "agent";
  confidence: number;         // 0..1 — supervisor drops < 0.35
  action:
    | { k: "follow_person"; personId: string; mode: "maintain" | "approach" | "yield"; distanceCm?: number }
    | { k: "turn_to"; yawDeg: number }        // relative heading; clamped ±90 per intent
    | { k: "approach_seat"; seatId: string }
    | { k: "stop"; reason?: string }
    | { k: "expression"; face: string }       // face only — no motion
    | { k: "say"; text: string };             // TTS only — no motion
  budgetMs: number;           // lease requested; clamped 50..5000
};
```

Rules:
- **One `goal` at a time**: latest movement intent (`follow/turn/approach`) replaces
  the previous goal; `cv`-sourced reflexes (cliff, hazard, person-walked-into-frame)
  may interleave without displacing the goal.
- `stop` always wins, from any source.
- Supervisor translates intent → leases (one or more FED0 drive frames with
  `durationMs` slices ≤ 1500 ms) at the 30 ms tick. A dropped/expired intent is
  not replayed — the lease mechanism already guarantees bounded motion.
- VLM runs **asynchronously on keyframes** (every ~2 s nominal); geometric CV stays
  the 30 ms reflex signal. Neither loop blocks the other.

## 2. rampTo — slew limiting inside the supervisor

Supervisor state gains a desired-vs-current velocity pair per axis:

```
target: { speed: -127..127, turn: -127..127 }   // set by intent translation
current: { speed, turn }                         // what FED0 actually carries
```

Per 30 ms tick:
- `ACCEL = 6` units/tick (~180/s → 0→127 in ≈ 700 ms)
- decel at `2 × ACCEL` (braking is always allowed harder than acceleration —
  a ~218 g phone riding on top adds momentum)
- cliff / hazard / `stop` / lease expiry: bypass ramp, `stopSync` immediately
  (safety path is never slew-limited).

`setDrive(target)` semantics stay compatible with current heartbeat: the
dedup logic keeps streaming `current` while `current == target`; while ramping,
the tick writes the interpolated `current`.

## 3. Thermal-headroom speed cap

Android `PowerManager.getThermalHeadroom(0)` (API 29+), read via the existing
Rust native host (JNI through `ndk-context`, same pattern as `device_motion`),
polled every 5 s, with 2-consecutive-reading hysteresis on tier changes:

| Tier (headroom) | speed cap | turn cap | VLM cadence | Notes |
|---|---|---|---|---|
| nominal ≥ 0.5 | 127 | ±127 | 2 s keyframes | full |
| warm 0.3–0.5 | 96 | ±96 | 4 s keyframes | UI chip: "running warm" |
| hot 0.1–0.3 | 64 | ±64 | VLM paused, CV only | face+voice unaffected |
| critical < 0.1 | 48 | ±48 | VLM paused | straight-line bias; full-speed requests acknowledged "slowly" |

Caps apply to `target` before the ramp reads it — so the ramp automatically
smooths cap transitions too. Charging/docked: cap tier steps one more aggressive.

## 4. BLE backpressure & Android 15 retention (bring-up gotchas)

- Supervisor already tracks `inFlightDriveHeartbeats`. Extend: if `inFlight > 2`,
  skip this tick's write (frames coalesce — the base holds the last frame);
  never queue blindly.
- **Jitter monitor**: moving std-dev of write completion intervals. If > 10 ms
  sustained 1 s → widen heartbeat 30→60 ms, cut caps 25 %, log `BLE_DEGRADED`.
- Foreground service on Android 15: needs `FOREGROUND_SERVICE` +
  `FOREGROUND_SERVICE_CONNECTED_DEVICE` (type `connectedDevice`) in the
  packager manifest; verify the service survives screen-off for 10 min during
  first dock drive test. Battery-optimisation exemption prompt on first dock
  connect (Nothing OS is aggressive).
- Test order on device: (1) BLE write-rate bench with heartbeat only (no VLM,
  no UI animation) → measure tick jitter; (2) rampTo with synthetic intents;
  (3) VLM keyframe loop on top; (4) thermal soak (VLM + drive 10 min).

## 5. Model plan (Nothing Phone (3), 16 GB)

- Qwen3-VL-4B Q4_K_M + mmproj — daily brain + eyes (Vulkan, full offload).
- Qwen3-8B Q4_K_M — tech-chat brain stretch goal (~6 GB weights; decode
  bandwidth-bound ≈ 7–9 tok/s on this SoC; measure before committing as default).
- KV budget: `n_ctx` 8192 nominal; VLM path runs at 4096.
