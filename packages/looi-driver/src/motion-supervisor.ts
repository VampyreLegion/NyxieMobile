// packages/looi-driver/src/motion-supervisor.ts
//
// rampTo + thermal-headroom supervisor for the LOOI body (Nothing Phone (3),
// Android 15). Design contract: docs/nyxie-motion-intent-architecture.md (rev 3).
//
// LEGION's design, two corrections folded in:
//  1. Android's PowerManager.getThermalHeadroom() semantics: 1.0 = plenty of
//     headroom, 0.0 = throttling imminent. An earlier severity-style reading
//     (>=1.0 => critical) inverted this; policyFromHeadroom below uses the
//     Android direction. policyFromSeverity() kept for callers holding a
//     ThermalManager status value instead.
//  2. Docked/charging hold gate: intents are refused while the dock reports
//     charging, so a stray intent never yanks the USB-C cable.

export type ThermalTier = "nominal" | "warm" | "hot" | "critical";

export interface ThermalPolicy {
  tier: ThermalTier;
  maxSpeedScale: number;      // multiplies FED0 ±127 cap
  maxAccelPerTick: number;    // slew rate in normalized units per 30 ms tick
  allowVlmVision: boolean;
  visionIntervalMs: number;
}

export interface MotionIntent {
  linearNorm: number;         // -1..1
  yawTrimDeg: number;         // -15..15
  headTiltDeg: number;        // 25..85
  leaseMs: number;            // 50..5000
}

export interface SupervisorDeps {
  sendFed0: (left: number, right: number, headTiltDeg: number) => void;
  stopSync: (reason: string) => void;
  isCliffBlocked: () => boolean;
  isDockedOrCharging: () => boolean;
  nowMs: () => number;
}

const TICK_MS = 30;
const MAX_DRIVE_BYTE = 127;

/** Android getThermalHeadroom direction: 1.0 = cool/full headroom, 0 = throttle. */
export function policyFromHeadroom(headroom: number): ThermalPolicy {
  if (Number.isNaN(headroom)) {
    // Unsupported/unreported HAL fallback: conservative, like warm tier.
    return { tier: "warm", maxSpeedScale: 0.75, maxAccelPerTick: 0.08, allowVlmVision: true, visionIntervalMs: 4000 };
  }
  if (headroom >= 0.50) {
    return { tier: "nominal", maxSpeedScale: 1.0, maxAccelPerTick: 0.12, allowVlmVision: true, visionIntervalMs: 1200 };
  }
  if (headroom >= 0.30) {
    return { tier: "warm", maxSpeedScale: 0.75, maxAccelPerTick: 0.08, allowVlmVision: true, visionIntervalMs: 4000 };
  }
  if (headroom >= 0.10) {
    return { tier: "hot", maxSpeedScale: 0.45, maxAccelPerTick: 0.06, allowVlmVision: false, visionIntervalMs: 6000 };
  }
  return { tier: "critical", maxSpeedScale: 0.0, maxAccelPerTick: 0.25, allowVlmVision: false, visionIntervalMs: 10000 };
}

/** ThermalManager.getStatus()-style severity (0=nominal .. 3=critical). */
export function policyFromSeverity(severity: number): ThermalPolicy {
  // Invalid telemetry fails closed to the conservative warm fallback, never a
  // silent nominal (NaN would otherwise slip through the comparisons).
  if (Number.isNaN(severity)) return policyFromHeadroom(NaN);
  return policyFromHeadroom(1 - Math.max(0, Math.min(1, severity / 3)));
}

export class MotionController {
  private currentLinear = 0;
  private targetLinear = 0;
  private targetYawTrim = 0;
  private headTiltDeg = 55;
  private leaseExpiresAt = 0;
  // Fail-closed at startup: critical tier (speed 0) until the first
  // setThermalHeadroom() lands. Bring-up must seed telemetry or stay stopped.
  private policy: ThermalPolicy = policyFromHeadroom(0);
  private lastFrameKey = "";

  constructor(private readonly deps: SupervisorDeps) {}

  /** Wire from a Kotlin foreground service on a >=10 s interval, one thread. */
  setThermalHeadroom(headroom: number): ThermalPolicy {
    this.policy = policyFromHeadroom(headroom);
    if (this.policy.tier === "critical") {
      this.targetLinear = 0;
      this.leaseExpiresAt = 0;
      this.deps.stopSync("thermal_critical");
    }
    return this.policy;
  }

  applyIntent(intent: MotionIntent): boolean {
    // Non-finite telemetry from a hallucinating model is rejected, not clamped.
    const finite = [intent.linearNorm, intent.yawTrimDeg, intent.headTiltDeg, intent.leaseMs]
      .every((n) => Number.isFinite(n));
    if (!finite) {
      this.deps.stopSync("intent_non_finite");
      return false;
    }
    // Hold position on the dock — a stray intent must never yank the cable.
    if (this.deps.isDockedOrCharging()) {
      this.targetLinear = 0;
      return false;
    }
    if (this.policy.tier === "critical" || this.deps.isCliffBlocked()) {
      this.deps.stopSync("blocked_on_intent");
      return false;
    }
    const now = this.deps.nowMs();
    const leaseMs = Math.max(50, Math.min(5000, intent.leaseMs));
    this.targetLinear = Math.max(-1, Math.min(1, intent.linearNorm)) * this.policy.maxSpeedScale;
    this.targetYawTrim = Math.max(-15, Math.min(15, intent.yawTrimDeg)) / 15; // normalize -1..1
    this.headTiltDeg = Math.max(25, Math.min(85, intent.headTiltDeg));
    this.leaseExpiresAt = now + leaseMs;
    return true;
  }

  onHazardStop(reason: string): void {
    this.targetLinear = 0;
    this.currentLinear = 0;
    this.leaseExpiresAt = 0;
    this.lastFrameKey = "";
    this.deps.stopSync(reason);
  }

  tick(): void {
    const now = this.deps.nowMs();

    if (this.deps.isCliffBlocked()) {
      this.onHazardStop("cliff_edge");
      return;
    }

    // Docked/charging may flip true MID-LEASE (someone sets LOOI back on the
    // pad while driving): full stop + dedup-key clear, never coast on.
    if (this.deps.isDockedOrCharging()) {
      if (this.currentLinear !== 0 || this.leaseExpiresAt > now) {
        this.onHazardStop("docked_mid_lease");
      }
      return;
    }

    if (now >= this.leaseExpiresAt) {
      if (this.currentLinear !== 0 || this.leaseExpiresAt !== 0) {
        this.targetLinear = 0;
        this.currentLinear = 0;
        this.leaseExpiresAt = 0;
        this.lastFrameKey = "";
        this.deps.stopSync("lease_expired");
      }
      return;
    }

    // rampTo(targetLinear, maxAccelPerTick)
    const delta = this.targetLinear - this.currentLinear;
    const step = this.policy.maxAccelPerTick;
    if (Math.abs(delta) <= step) {
      this.currentLinear = this.targetLinear;
    } else {
      this.currentLinear += Math.sign(delta) * step;
    }

    // Differential track mix: left = linear + yaw, right = linear - yaw.
    const turnMix = this.targetYawTrim * 0.35;
    const scale = MAX_DRIVE_BYTE * this.policy.maxSpeedScale;
    const left = Math.round(Math.max(-scale, Math.min(scale, (this.currentLinear + turnMix) * MAX_DRIVE_BYTE)));
    const right = Math.round(Math.max(-scale, Math.min(scale, (this.currentLinear - turnMix) * MAX_DRIVE_BYTE)));

    const frameKey = `${left}:${right}:${this.headTiltDeg}`;
    if (frameKey !== this.lastFrameKey) {
      this.lastFrameKey = frameKey;
      this.deps.sendFed0(left, right, this.headTiltDeg);
    }
  }

  getHeartbeatMs(): number {
    return TICK_MS;
  }

  /** Caller schedules keyframe VLM passes on this cadence; pause when false. */
  visionPolicy(): { allow: boolean; intervalMs: number } {
    return { allow: this.policy.allowVlmVision, intervalMs: this.policy.visionIntervalMs };
  }
}
