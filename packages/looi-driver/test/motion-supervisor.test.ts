import test from "node:test";
import assert from "node:assert/strict";
import {
  MotionController,
  policyFromHeadroom,
  policyFromSeverity,
  type MotionIntent,
  type SupervisorDeps,
} from "../src/motion-supervisor.ts";

function makeDeps(over: Partial<SupervisorDeps> = {}) {
  const state = {
    frames: [] as Array<{ left: number; right: number; head: number }>,
    stops: [] as string[],
    now: 1000,
    cliff: false,
    docked: false,
    headroom: 1.0,
  };
  const deps: SupervisorDeps = {
    sendFed0: (left, right, headTiltDeg) =>
      state.frames.push({ left, right, head: headTiltDeg }),
    stopSync: (reason) => {
      state.stops.push(reason);
    },
    isCliffBlocked: () => state.cliff,
    isDockedOrCharging: () => state.docked,
    nowMs: () => state.now,
    ...over,
  };
  return { deps, state };
}

function intent(over: Partial<MotionIntent> = {}): MotionIntent {
  return { linearNorm: 1.0, yawTrimDeg: 0, headTiltDeg: 55, leaseMs: 2000, ...over };
}

// ---- 1. headroom boundary matrix (Android semantics: 1.0 = cool) ----

test("policyFromHeadroom tier boundaries", () => {
  assert.equal(policyFromHeadroom(1.0).tier, "nominal");
  assert.equal(policyFromHeadroom(0.5).tier, "nominal");
  assert.equal(policyFromHeadroom(0.49).tier, "warm");
  assert.equal(policyFromHeadroom(0.3).tier, "warm");
  assert.equal(policyFromHeadroom(0.29).tier, "hot");
  assert.equal(policyFromHeadroom(0.1).tier, "hot");
  assert.equal(policyFromHeadroom(0.09).tier, "critical");
  assert.equal(policyFromHeadroom(0.0).tier, "critical");
  assert.equal(policyFromHeadroom(NaN).tier, "warm"); // unsupported HAL → conservative
  assert.equal(policyFromHeadroom(NaN).allowVlmVision, true);
});

test("policyFromSeverity maps and fails closed on NaN", () => {
  assert.equal(policyFromSeverity(0).tier, "nominal");   // severity 0 → headroom 1
  assert.equal(policyFromSeverity(3).tier, "critical");  // severity 3 → headroom 0
  assert.equal(policyFromSeverity(-5).tier, "nominal");  // clamped
  assert.equal(policyFromSeverity(9).tier, "critical");  // clamped
  assert.equal(policyFromSeverity(NaN).tier, "warm");    // malformed → conservative, never nominal
});

// ---- 2. startup gating (fail-closed) ----

test("startup is fail-closed: intents rejected until telemetry seeds", () => {
  const { deps, state } = makeDeps();
  const sup = new MotionController(deps);
  assert.equal(sup.applyIntent(intent()), false);
  assert.deepEqual(state.stops, ["blocked_on_intent"]);
  assert.equal(state.frames.length, 0);
  // Seed nominal headroom → motion allowed.
  sup.setThermalHeadroom(state.headroom);
  assert.equal(sup.applyIntent(intent()), true);
});

// ---- 3. non-finite intent sanitisation ----

test("non-finite intent fields are rejected with stopSync", () => {
  const { deps, state } = makeDeps();
  const sup = new MotionController(deps);
  sup.setThermalHeadroom(1.0);
  assert.equal(sup.applyIntent(intent({ linearNorm: NaN })), false);
  assert.equal(sup.applyIntent(intent({ leaseMs: Infinity })), false);
  assert.equal(sup.applyIntent(intent({ yawTrimDeg: undefined as unknown as number })), false);
  assert.ok(state.stops.includes("intent_non_finite"));
});

// ---- 4. ramp: slew-limited acceleration, dedup when steady ----

test("tick ramps by maxAccelPerTick and dedups steady frames", () => {
  const { deps, state } = makeDeps();
  const sup = new MotionController(deps);
  sup.setThermalHeadroom(1.0); // nominal: accel 0.12/tick, scale 1.0
  assert.equal(sup.applyIntent(intent({ linearNorm: 1.0 })), true);

  sup.tick(); // 0 → 0.12 → left 15 (round(0.12*127))
  assert.equal(state.frames.length, 1);
  assert.equal(state.frames[0].left, 15);
  assert.equal(state.frames[0].right, 15);

  sup.tick(); // 0.24 → 30
  assert.equal(state.frames.length, 2);
  assert.equal(state.frames[1].left, 30);

  // Drive to steady 127, then keep ticking: deduped.
  for (let i = 0; i < 10; i++) sup.tick();
  const steady = state.frames.at(-1)!.left;
  assert.equal(steady, 127);
  const before = state.frames.length;
  sup.tick();
  sup.tick();
  assert.equal(state.frames.length, before, "steady-state frames must dedup");
});

// ---- 5. lease expiry stops cleanly ----

test("lease expiry triggers stopSync once", () => {
  const { deps, state } = makeDeps();
  const sup = new MotionController(deps);
  sup.setThermalHeadroom(1.0);
  sup.applyIntent(intent({ leaseMs: 100 }));
  sup.tick();
  state.now += 200;
  sup.tick();
  assert.deepEqual(state.stops, ["lease_expired"]);
  sup.tick(); // already stopped — no repeat
  assert.deepEqual(state.stops, ["lease_expired"]);
});

// ---- 6. dock flips true MID-LEASE: hard stop + dedup key cleared ----

test("docked mid-lease stops and re-emits after undocking", () => {
  const { deps, state } = makeDeps();
  const sup = new MotionController(deps);
  sup.setThermalHeadroom(1.0);
  sup.applyIntent(intent({ linearNorm: 0.5, yawTrimDeg: 0, headTiltDeg: 55 }));
  sup.tick(); // ramping
  assert.ok(state.frames.length >= 1);

  state.docked = true; // someone sets LOOI on the pad mid-drive
  sup.tick();
  assert.ok(state.stops.includes("docked_mid_lease"));

  // Undock + same intent + same frame values → must RE-EMIT (dedup key cleared).
  state.docked = false;
  assert.equal(sup.applyIntent(intent({ linearNorm: 0.5, headTiltDeg: 55 })), true);
  const before = state.frames.length;
  sup.tick();
  assert.equal(state.frames.length, before + 1, "first frame after stop must not dedup away");
});

// ---- 7. stopSync (hazard) then fresh intent re-sends FED0 ----

test("hazard stop then fresh intent re-sends frames", () => {
  const { deps, state } = makeDeps();
  const sup = new MotionController(deps);
  sup.setThermalHeadroom(1.0);
  sup.applyIntent(intent({ linearNorm: 0.5 }));
  sup.tick();
  state.cliff = true;
  sup.tick();
  assert.ok(state.stops.includes("cliff_edge"));
  state.cliff = false;
  assert.equal(sup.applyIntent(intent({ linearNorm: 0.5 })), true);
  const before = state.frames.length;
  sup.tick();
  assert.ok(state.frames.length > before, "frames resume after hazard clear");
});

// ---- 8. critical thermal forces motion halt ----

test("critical headroom halts motion and blocks intents", () => {
  const { deps, state } = makeDeps();
  const sup = new MotionController(deps);
  sup.setThermalHeadroom(1.0);
  sup.applyIntent(intent({ linearNorm: 1.0 }));
  sup.tick();
  assert.ok(state.frames.length >= 1);
  sup.setThermalHeadroom(0.05); // critical
  assert.ok(state.stops.includes("thermal_critical"));
  assert.equal(sup.applyIntent(intent()), false);
  assert.equal(sup.visionPolicy().allow, false);
});
