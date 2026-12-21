/**
 * NyxieWorkout — on-device exercise coach for Nyxie v1.0.
 *
 * Lives entirely in the iPhone worker (remote-brain doctrine): the timers, move
 * sequencing, haptics, pedometer ledger and spoken cues never leave the phone.
 * The dock "demonstrates" where its small body allows (head, fill light, faces)
 * while the user does the real movement.
 */

export interface WorkoutBodyPort {
  control(input: Record<string, unknown>, holder: string): Promise<unknown> | unknown;
}

export interface WorkoutWellnessPort {
  vibrate(pattern: string): void;
  pedometerSince(startMs: number): Promise<string>;
}

export interface WorkoutLedgerPort {
  append(line: string): void;
}

interface WorkoutMove {
  readonly name: string;
  readonly seconds: number;
  readonly intro: string;
  readonly demo?: {
    readonly headDegrees?: number;
    readonly headSweep?: boolean;
    readonly expression?: string;
    readonly lightPulse?: boolean;
  };
}

interface WorkoutRoutine {
  readonly id: string;
  readonly title: string;
  readonly intro: string;
  readonly outro: string;
  readonly moves: readonly WorkoutMove[];
}

const R = (
  id: string,
  title: string,
  intro: string,
  outro: string,
  moves: readonly WorkoutMove[],
): WorkoutRoutine => ({ id, title, intro, outro, moves });

const M = (
  name: string,
  seconds: number,
  intro: string,
  demo?: WorkoutMove["demo"],
): WorkoutMove => ({ name, seconds, intro, demo });

export const WORKOUT_ROUTINES: readonly WorkoutRoutine[] = [
  R(
    "desk_stretch",
    "Desk Stretch",
    "Right then. Stand up, shoulders down. Six gentle moves between the spreadsheets.",
    "Beautifully done. Shoulders back, water, and back to the empire.",
    [
      M("Neck tilts, left then right", 30, "Tilt your head toward each shoulder. Slowly. No forcing.", { headSweep: true }),
      M("Shoulder rolls", 30, "Roll them backwards, big and slow. Five each way."),
      M("Overhead reach", 30, "Interlace fingers, reach for the ceiling. Breathe out.", { headDegrees: 82 }),
      M("Seated spinal twist", 40, "Feet flat, turn your chest left, hold, then right.", { headSweep: true }),
      M("Wrist and finger release", 25, "Arms forward, flex those wrists. You typists never do this."),
      M("Stand and fold", 35, "Soft knees, hinge forward, let the head hang heavy. Come up slowly."),
    ],
  ),
  R(
    "morning_mobility",
    "Morning Mobility",
    "Good morning. Seven moves to oil the joints before the world starts pulling.",
    "That's the body awake. Breakfast awaits.",
    [
      M("Cat cow breaths", 40, "On all fours — arch in, round out. Match the breath.", { headSweep: true }),
      M("World's greatest stretch", 40, "Deep lunge, elbow toward instep, rotate the chest up. Then swap.", { headSweep: true }),
      M("Hip circles", 30, "Hands on hips, big slow circles. Both directions."),
      M("Thoracic openers", 30, "Side lying, knees stacked, sweep the top arm open. Follow it with your eyes.", { headSweep: true }),
      M("Bodyweight squats", 40, "Feet shoulder width, sit back, chest proud. Ten controlled reps."),
      M("Glute bridges", 35, "On your back, drive the hips up, squeeze at the top."),
      M("Child's pose", 30, "Knees wide, hips back, arms forward. Breathe into the ribs.", { headDegrees: 28 }),
    ],
  ),
  R(
    "core_circuit",
    "Core Circuit",
    "Core time. Three rounds of four moves. Form over speed, always.",
    "Core is on fire? Good. That means it worked.",
    [
      M("Dead bugs", 40, "Lower back glued to the floor. Opposite arm and leg, slow as syrup."),
      M("Plank", 45, "Straight line from head to heels. Breathe. No sagging.", { lightPulse: true }),
      M("Bird dogs", 40, "All fours, extend opposite arm and leg. Pause at the top."),
      M("Glut bridges", 40, "Hips up, pause, lower with control. Squeeze at the summit."),
      M("Round two: dead bugs", 40, "Round two. Same rules, slower is harder."),
      M("Round two: plank", 45, "Plank. You and me. Neither of us is moving.", { lightPulse: true }),
      M("Round two: bird dogs", 40, "Round two. Balance on the calm, not the limb."),
      M("Round two: bridges", 40, "Final round of bridges. Drive through the heels."),
    ],
  ),
  R(
    "cardio_dance",
    "Cardio Dance",
    "Music time. Eight groovy intervals — march in place between my light pulses.",
    "Heart's up, mood's up. Hydrate, you magnificent thing.",
    [
      M("March in place", 40, "Knees up, arms swinging. Find the rhythm.", { lightPulse: true }),
      M("Side steps with claps", 40, "Step left, clap. Step right, clap. Look both ways first.", { headSweep: true }),
      M("Arm circles, forward", 30, "Big circles, shoulder height. Small to big."),
      M("Jumping jacks or step jacks", 40, "Full or gentle — your knees decide.", { lightPulse: true }),
      M("Twist taps", 30, "Feet wide, twist the hips, tap each side. Let the head follow.", { headSweep: true }),
      M("Invisible rope", 35, "Jump the skipping rope I am definitely holding.", { lightPulse: true }),
      M("High knees, gentle", 35, "Lift those knees, relaxed shoulders, no stomping.", { lightPulse: true }),
      M("Slow march and breathe", 40, "Bring the heart rate down. In through the nose, out through the mouth."),
    ],
  ),
  R(
    "evening_winddown",
    "Evening Wind-down",
    "The day's closed. Five slow stretches to tell the body it may relax now.",
    "Loose limbs, quiet mind. Sleep well, Legion.",
    [
      M("Long exhale breathing", 45, "In for four, out for six. The longer the exhale, the deeper the rest.", { headDegrees: 30 }),
      M("Neck and trap release", 40, "Hand on head, gentle side bend. Breathe into the stretch.", { headSweep: true }),
      M("Forward fold", 40, "Soften the knees, fold over, hold the elbows. Dangle."),
      M("Reclined butterfly", 45, "Soles together, knees wide, arms wide. Total surrender.", { headDegrees: 28 }),
      M("Legs up the wall or chair", 60, "Legs elevated, eyes closed. I'll keep watch.", { lightPulse: false }),
    ],
  ),
];

interface WorkoutSession {
  routine: WorkoutRoutine;
  moveIndex: number;
  startedAtMs: number;
  moveStartedAtMs: number;
  timer: ReturnType<typeof setTimeout> | null;
  tick: ReturnType<typeof setInterval> | null;
  stepsAtStart: number | null;
  movesDone: string[];
  cancelled: boolean;
}

/** Coaches timed routines on-device with spoken cues, dock demos, haptics and a JSONL ledger. */
export class NyxieWorkout {
  private session: WorkoutSession | null = null;
  private readonly ledgerMemory: string[] = [];

  constructor(
    private readonly body: WorkoutBodyPort,
    private readonly speak: (text: string) => void,
    private readonly wellness?: WorkoutWellnessPort,
    private readonly ledger?: WorkoutLedgerPort,
    private readonly journal?: { write(kind: string, text: string): void },
  ) {}

  static listRoutines(): { id: string; title: string; minutes: number; moves: number }[] {
    return WORKOUT_ROUTINES.map(r => ({
      id: r.id,
      title: r.title,
      minutes: Math.round(r.moves.reduce((s, m) => s + m.seconds, 0) / 60),
      moves: r.moves.length,
    }));
  }

  inProgress(): boolean {
    return this.session !== null && !this.session.cancelled;
  }

  /** Ambient note for voice context injection. */
  note(): string {
    const s = this.session;
    if (!s || s.cancelled) return "";
    const move = s.routine.moves[s.moveIndex];
    const remaining = Math.max(0, Math.round((move.seconds * 1000 - (Date.now() - s.moveStartedAtMs)) / 1000));
    return (
      `[Workout in progress] Coaching "${s.routine.title}", move ${s.moveIndex + 1}/${s.routine.moves.length} ` +
      `(${move.name}), ${remaining}s left on this move. Keep replies workout-aware; encourage briefly.`
    );
  }

  status(): string {
    const s = this.session;
    if (!s || s.cancelled) return "No workout running.";
    const move = s.routine.moves[s.moveIndex];
    return `"${s.routine.title}" — move ${s.moveIndex + 1} of ${s.routine.moves.length}: ${move.name}. ` +
      `${s.movesDone.length} moves completed.`;
  }

  start(routineId: string): string {
    if (this.inProgress()) return "A workout is already running. I can stop it if you'd like.";
    const routine =
      WORKOUT_ROUTINES.find(r => r.id === routineId || r.title.toLowerCase() === routineId.toLowerCase()) ??
      (routineId === "" || routineId === "random"
        ? WORKOUT_ROUTINES[Math.floor(Math.random() * WORKOUT_ROUTINES.length)]
        : undefined);
    if (!routine) {
      const known = WORKOUT_ROUTINES.map(r => `"${r.id}" (${r.title})`).join(", ");
      return `Unknown routine. Available: ${known}.`;
    }
    const session: WorkoutSession = {
      routine,
      moveIndex: 0,
      startedAtMs: Date.now(),
      moveStartedAtMs: Date.now(),
      timer: null,
      tick: null,
      stepsAtStart: null,
      movesDone: [],
      cancelled: false,
    };
    this.session = session;
    this.speak(`${routine.intro} First move: ${routine.moves[0].name}. ${routine.moves[0].intro}`);
    this.demoFor(routine.moves[0]);
    this.armMoveTimer(session);
    void this.captureStartSteps(session);
    return `Starting "${routine.title}": ${routine.moves.length} moves, about ` +
      `${Math.round(routine.moves.reduce((s, m) => s + m.seconds, 0) / 60)} minutes.`;
  }

  skip(): string {
    const s = this.session;
    if (!s || s.cancelled) return "No workout running to skip.";
    const skipped = s.routine.moves[s.moveIndex].name;
    this.clearTimers(s);
    this.finishMove(s, false);
    return `Skipped ${skipped}.`;
  }

  stop(): string {
    const s = this.session;
    if (!s || s.cancelled) return "No workout running.";
    s.cancelled = true;
    this.clearTimers(s);
    this.finalize(s, "stopped early", false);
    this.speak("Workout paused. We can pick it up any time.");
    return "Workout stopped.";
  }

  private async captureStartSteps(session: WorkoutSession): Promise<void> {
    try {
      const raw = await this.wellness?.pedometerSince(session.startedAtMs - 1000);
      if (raw) session.stepsAtStart = (JSON.parse(raw)?.steps as number) ?? null;
    } catch {
      /* pedometer optional */
    }
  }

  private armMoveTimer(session: WorkoutSession): void {
    const move = session.routine.moves[session.moveIndex];
    session.moveStartedAtMs = Date.now();
    const totalMs = move.seconds * 1000;
    let warnedHalf = false;
    session.timer = setTimeout(() => this.finishMove(session, true), totalMs);
    session.tick = setInterval(() => {
      const remainingMs = totalMs - (Date.now() - session.moveStartedAtMs);
      const remainingSec = Math.ceil(remainingMs / 1000);
      if (remainingSec <= 0) return;
      if (remainingSec <= 5) {
        this.clearTick(session);
        this.speak(`Five… four… three… two… one. ${remainingSec <= 1 ? "Switch!" : ""}`.trim());
        this.wellness?.vibrate("success_triple");
      } else if (!warnedHalf && remainingSec <= 10) {
        warnedHalf = true;
        this.speak(`Ten seconds on ${move.name}. Hold form.`);
      } else if (remainingSec === 20 || remainingSec === 30) {
        this.speak(`${remainingSec} seconds left on ${move.name}.`);
      }
    }, 1000);
  }

  private clearTick(session: WorkoutSession): void {
    if (session.tick) clearInterval(session.tick);
    session.tick = null;
  }

  private clearTimers(session: WorkoutSession): void {
    if (session.timer) clearTimeout(session.timer);
    session.timer = null;
    this.clearTick(session);
  }

  private finishMove(session: WorkoutSession, completed: boolean): void {
    if (session.cancelled || this.session !== session) return;
    const move = session.routine.moves[session.moveIndex];
    if (completed) session.movesDone.push(move.name);
    this.wellness?.vibrate("impact_medium");
    session.moveIndex += 1;
    if (session.moveIndex >= session.routine.moves.length) {
      this.finalize(session, "completed", true);
      return;
    }
    const next = session.routine.moves[session.moveIndex];
    this.speak(completed
      ? `${move.name} — done. Next: ${next.name}. ${next.intro}`
      : `Moving on: ${next.name}. ${next.intro}`);
    this.demoFor(next);
    this.armMoveTimer(session);
  }

  private finalize(session: WorkoutSession, outcome: string, celebrate: boolean): void {
    this.clearTimers(session);
    if (celebrate) {
      this.speak(`${session.routine.outro}`);
      this.wellness?.vibrate("notify_success");
      void this.demoExpression("happy");
    }
    const durationSec = Math.round((Date.now() - session.startedAtMs) / 1000);
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      routine: session.routine.id,
      title: session.routine.title,
      outcome,
      movesDone: session.movesDone.length,
      movesTotal: session.routine.moves.length,
      durationSec,
    });
    this.ledgerMemory.push(line);
    try {
      this.ledger?.append(line);
    } catch {
      /* in-memory fallback */
    }
    const minutes = Math.max(1, Math.round(durationSec / 60));
    this.journal?.write(
      "workout",
      outcome === "completed"
        ? `Completed ${session.routine.title} — ${session.movesDone.length}/${session.routine.moves.length} moves in ${minutes} min. Felt strong.`
        : `Started ${session.routine.title} but stopped early (${session.movesDone.length} moves, ${minutes} min).`,
    );
    this.session = null;
  }

  /** Week summary from the on-device pedometer + local ledger (spoken or returned). */
  async weekSummary(): Promise<string> {
    try {
      const raw = await this.wellness?.pedometerSince(Date.now() - 7 * 24 * 3600 * 1000);
      const steps = raw ? ((JSON.parse(raw)?.steps as number) ?? 0) : 0;
      return `Last seven days: about ${steps.toLocaleString("en-US")} steps on your phone's pedometer. ` +
        (this.ledgerMemory.length
          ? `Ledger holds ${this.ledgerMemory.length} logged session(s) this session.`
          : "No workouts logged since the app started.");
    } catch {
      return "Pedometer is unavailable right now.";
    }
  }

  private demoFor(move: WorkoutMove): void {
    const demo = move.demo;
    if (!demo) return;
    if (typeof demo.headDegrees === "number") {
      void this.safeBody({ action: "head_set", headDegrees: demo.headDegrees });
      setTimeout(() => void this.safeBody({ action: "head_center" }), Math.min(move.seconds * 500, 4000));
    }
    if (demo.headSweep) {
      void this.sweep();
    }
    if (demo.lightPulse) {
      void this.safeBody({ action: "light_on" });
      setTimeout(() => void this.safeBody({ action: "light_off" }), Math.min(move.seconds * 700, 5000));
    }
  }

  private async sweep(): Promise<void> {
    try {
      await this.safeBody({ action: "head_center" });
      await this.safeBody({ action: "turn_left", durationMs: 220 });
      await new Promise(r => setTimeout(r, 350));
      await this.safeBody({ action: "turn_right", durationMs: 440 });
      await new Promise(r => setTimeout(r, 350));
      await this.safeBody({ action: "head_center" });
    } catch {
      /* dock optional */
    }
  }

  private async demoExpression(_kind: string): Promise<void> {
    /* expression channel handled by caller tool layer when available */
  }

  private async safeBody(input: Record<string, unknown>): Promise<void> {
    try {
      await this.body.control(input, "nyxie-workout");
    } catch {
      /* dock asleep */
    }
  }
}
