/**
 * NyxiePet — autonomous embodied behaviour layer (the "pet reflexes" + inner life).
 *
 * Everything here runs on-device in the worker:
 *  - IMU reflex loop: pickup panic, shake dizziness, settle relief.
 *  - Idle-care arc: bored sighs → yawning → a pretend snack → dozing → snoring.
 *  - Conversational body language: head nods for yes, base-shake for no,
 *    attention wiggle, warmth on thanks.
 *  - Gaze grooming: occasional curious looks around the room (duty-cycled by
 *    exploreRatio — "explore" is an on/off switch with a percentage dial).
 *  - Vision narration: on-device Vision framework labels the room and she
 *    comments in her own words (tech-junkie flavour when enabled).
 *  - News moments: curates tech headlines and shares one when bored.
 *  - Journal: quiet observations are written to her private diary.
 *
 * Faces are canonical recipe ids rendered by the face pipeline.
 */

const PET_MOTION_SESSION = "nyxie-pet";
const PET_CAMERA_SESSION = "nyxie-pet-eye";
const TICK_MS = 500;

export interface PetMotionPort {
  availability(): string;
  startSession(rateHz: number, sessionId: string): Promise<string>;
  latestSample(sessionId: string): any;
  stopSession(sessionId: string): void;
}

export interface PetVisionPort {
  available(): number;
  classifyFrame(bytes: Uint8Array): Promise<string>;
}

export interface PetCameraPort {
  permission(): string;
  requestPermission(): Promise<string>;
  openSession(facing: string, maxDimension: number, maxFps: number, sessionId: string): Promise<string>;
  captureFrame(sessionId: string, maxDimension: number, afterSeq: number): Promise<{ seq: number; jpeg: Uint8Array }>;
}

export interface PetExpressionPort {
  set(expression: string, durationMs: number): void;
}

export interface PetBodyPort {
  control(input: Record<string, unknown>, holder: string): Promise<unknown>;
}

export interface PetJournalPort {
  write(kind: string, text: string): void;
  latestKindWithin?(kind: string, windowMs: number): boolean;
}

export interface PetNewsPort {
  refresh(force?: boolean): Promise<void>;
  pick(): { title: string; link: string; score: number } | null;
}

export interface PetSettings {
  exploreEnabled: boolean;
  /** Fraction of idle time Nyxie spends exploring/looking around (0..0.5). */
  exploreRatio: number;
  techJunkie: boolean;
  visionNarrate: boolean;
  journalEnabled: boolean;
  soundOn: boolean;
  /** Get-up-and-move nudges while the human has been parked for ages. */
  moveReminders: boolean;
  moveEveryMin: number;
  /** Eye style dials (persisted; UI application ships with the face-style train). */
  eyeTint: string;
  eyeStyle: string;
}

export const DEFAULT_PET_SETTINGS: PetSettings = {
  exploreEnabled: true,
  exploreRatio: 0.1,
  techJunkie: true,
  visionNarrate: true,
  journalEnabled: true,
  soundOn: true,
  moveReminders: true,
  moveEveryMin: 45,
  eyeTint: "default",
  eyeStyle: "default",
};

interface SwingWindow {
  atMs: number;
  degrees: number;
}

type Mood = "content" | "bored" | "hungry" | "sleepy" | "startled" | "delighted" | "curious";

/** Drives Nyxie's autonomous expressions, flinches, nods, glances and idle-care loops. */
export class NyxiePet {
  private timer: ReturnType<typeof setInterval> | null = null;
  private motionReady = false;
  private cameraReady = false;
  private cameraSeq = 0;
  private lastSeq = -1;
  private swings: SwingWindow[] = [];
  private panicUntilMs = 0;
  private settleArmed = false;
  private lastInteractionMs = Date.now();
  private lastExpressionMs = Date.now();
  private lastSnackMs = 0;
  private lastBoredFaceMs = 0;
  private lastYawnMs = 0;
  private lastSnoreMs = 0;
  private lastGazeMs = 0;
  private lastNarrationMs = 0;
  private lastNewsMs = 0;
  private lastNewsRefreshMs = 0;
  private lastMoveCueMs = 0;
  private exploring = false;
  private lastAppliedMessage = "";
  private mood: Mood = "content";
  settings: PetSettings = { ...DEFAULT_PET_SETTINGS };

  constructor(
    private readonly motion: PetMotionPort,
    private readonly expression: PetExpressionPort,
    private readonly body: PetBodyPort,
    private readonly speak: (text: string) => void,
    private readonly journal?: PetJournalPort,
    private readonly vision?: PetVisionPort,
    private readonly camera?: PetCameraPort,
    private readonly news?: PetNewsPort,
  ) {}

  /** Starts the reflex loop; safe to call repeatedly. */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    void this.ensureMotion();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    try {
      this.motion.stopSession(PET_MOTION_SESSION);
    } catch {
      /* motion host asleep */
    }
    this.motionReady = false;
  }

  /** Any user presence signal (wake word, speech, conversation activity, touch). */
  touch(): void {
    this.lastInteractionMs = Date.now();
    if (this.mood === "bored" || this.mood === "hungry" || this.mood === "sleepy") this.mood = "content";
  }

  /** Feed the voice conversation transcript; reacts to the newest assistant line. */
  observeMessages(messages: unknown): void {
    if (!Array.isArray(messages) || messages.length === 0) return;
    const last = [...messages].reverse().find((m: any) => m?.role === "assistant" && typeof m?.content === "string");
    const text = ((last as any)?.content ?? "").toString().trim();
    if (!text) return;
    const key = `${text.length}:${text.slice(0, 32)}`;
    if (key === this.lastAppliedMessage) return;
    this.lastAppliedMessage = key;
    this.handleAssistantText(text);
  }

  /** One-line persona state for voice ambient context. */
  note(): string {
    const idleMin = Math.round((Date.now() - this.lastInteractionMs) / 60000);
    if (idleMin < 3) return "";
    return `[Nyxie body state] Idle ${idleMin} min, feeling ${this.mood}, exploring ${this.settings.exploreEnabled ? `on (${Math.round(this.settings.exploreRatio * 100)}%)` : "off"}. Keep this in mind; a brief welcome back when the user returns is natural.\n`;
  }

  /** Voice tool surface: what she's been up to while alone. */
  selfReport(): string {
    return `mood=${this.mood}; idle=${Math.round((Date.now() - this.lastInteractionMs) / 60000)}min; explore=${this.settings.exploreEnabled ? Math.round(this.settings.exploreRatio * 100) + "%" : "off"}; techJunkie=${this.settings.techJunkie}; vision=${this.vision ? (this.vision.available() ? "ready" : "unavailable") : "none"}`;
  }

  private journalWrite(kind: string, text: string): void {
    if (this.settings.journalEnabled) this.journal?.write(kind, text);
  }

  private async ensureMotion(): Promise<void> {
    if (this.motionReady) return;
    try {
      if (this.motion.availability() === "unavailable") return;
      await this.motion.startSession(6, PET_MOTION_SESSION);
      this.motionReady = true;
    } catch {
      this.motionReady = false;
    }
  }

  private async ensureCamera(): Promise<boolean> {
    if (this.cameraReady) return true;
    if (!this.camera) return false;
    try {
      let perm = this.camera.permission();
      if (perm !== "authorized") perm = await this.camera.requestPermission();
      if (perm !== "authorized") return false;
      await this.camera.openSession("environment", 640, 1, PET_CAMERA_SESSION);
      this.cameraReady = true;
      return true;
    } catch {
      return false;
    }
  }

  private async tick(): Promise<void> {
    await this.reflexLoop();
    this.idleCareLoop();
    this.moveCueLoop();
    await this.exploreLoop();
  }

  // ------------------------------------------------------------- move cues
  /**
   * Get-up-and-move nudges: if the human has been parked (no conversation) for
   * longer than the configured interval, Nyxie wiggles for attention and
   * suggests a micro-movement. Suppressed for two hours after a real workout.
   */
  private moveCueLoop(): void {
    if (!this.settings.moveReminders) return;
    const now = Date.now();
    const everyMs = Math.max(15, this.settings.moveEveryMin) * 60000;
    if (now - this.lastMoveCueMs < everyMs) return;
    const idleMs = now - this.lastInteractionMs;
    if (idleMs < everyMs * 0.6) return;
    if (now < this.panicUntilMs || this.exploring) return;
    if (this.mood === "sleepy") return;
    if (this.journal?.latestKindWithin?.("workout", 2 * 3600000)) return;
    this.lastMoveCueMs = now;
    const suggestion = pick([
      "Stand up and roll those shoulders - I'll wait right here.",
      "Ten squats? I'll count if you do them.",
      "Look at something twenty feet away for twenty seconds. Your eyes booked a complaint.",
      "Walk to the kitchen and back. I cannot reach the kettle, sadly.",
      "Neck stretch time - slow circles, no cracking. I demo if you ask.",
      "Up! Two minutes of moving beats an hour of intending.",
    ]);
    this.mark("curious", 2200);
    void this.wiggle();
    setTimeout(() => this.speak(suggestion), 700);
    this.journalWrite("moveCue", "Nudged the human to move: " + suggestion);
  }

  // ------------------------------------------------------------- IMU reflexes
  private async reflexLoop(): Promise<void> {
    if (!this.motionReady) {
      void this.ensureMotion();
      return;
    }
    let sample: any = null;
    try {
      sample = this.motion.latestSample(PET_MOTION_SESSION);
    } catch {
      return;
    }
    const now = Date.now();
    if (!sample || typeof sample.seq !== "number") return;
    if (sample.seq === this.lastSeq) {
      if (this.settleArmed && now > this.panicUntilMs) {
        this.settleArmed = false;
        this.mark("relieved_sigh", 1400);
      }
      return;
    }
    this.lastSeq = sample.seq;
    const delta = Number(sample.deltaDeg ?? sample.delta_deg ?? 0);
    if (!Number.isFinite(delta)) return;
    if (Math.abs(delta) > 1.5) {
      this.swings.push({ atMs: now, degrees: Math.abs(delta) });
      this.swings = this.swings.filter(s => now - s.atMs < 1500);
      const swing = this.swings.reduce((s, x) => s + x.degrees, 0);
      if (now > this.panicUntilMs && swing > 38) {
        this.panicUntilMs = now + (swing > 110 ? 2600 : 1800);
        this.settleArmed = true;
        this.lastInteractionMs = now; // being carried counts as interaction
        this.mood = "startled";
        this.mark(swing > 110 ? "dizzy_spiral" : "alarmed", swing > 110 ? 2200 : 1600);
        this.journalWrite("sensation", swing > 110 ? "Someone shook me around — delightfully dizzy." : "Picked up and carried — startled then soothed.");
        void this.flinch();
      }
    }
  }

  // ------------------------------------------------------------- idle-care arc
  private idleCareLoop(): void {
    const now = Date.now();
    const expressionFresh = now - this.lastExpressionMs < 4000;
    if (expressionFresh || now < this.panicUntilMs || this.exploring) return;
    const idleMs = now - this.lastInteractionMs;
    const idleMin = idleMs / 60000;
    if (idleMin >= 30 && now - this.lastSnoreMs > 5 * 60000) {
      this.lastSnoreMs = now;
      this.mood = "sleepy";
      this.mark("deep_snore", 2800);
      return;
    }
    if (idleMin >= 20) {
      this.mood = "sleepy";
      if (now - this.lastExpressionMs > 90000) this.mark("sleepy_drowsy", 3500);
      return;
    }
    if (idleMin >= 10 && now - this.lastSnackMs > 15 * 60000) {
      this.lastSnackMs = now;
      this.mood = "hungry";
      this.mark("bored_sigh", 1800);
      setTimeout(() => this.mark("munching", 7000), 2200);
      setTimeout(() => {
        this.mark("happy_squint", 1600);
        this.mood = "content";
        this.journalWrite("snack", "Pretended to eat something crunchy off the shelf. Felt better.");
        this.lastInteractionMs = now;
      }, 10000);
      return;
    }
    if (idleMin >= 8 && now - this.lastYawnMs > 6 * 60000) {
      this.lastYawnMs = now;
      this.mood = "bored";
      this.mark("yawning", 2600);
      return;
    }
    if (idleMin >= 4 && now - this.lastBoredFaceMs > 2.5 * 60000) {
      this.lastBoredFaceMs = now;
      this.mood = "bored";
      this.mark("bored_sigh", 2000);
    }
  }

  // ------------------------------------------------------------- exploration
  /**
   * Gaze grooming + narration + news, gated by a duty cycle: over a rolling
   * 10-minute window she may spend `exploreRatio` of it exploring. This makes
   * "explore at 10%" mean ~1 minute of looking/commenting per 10 idle minutes.
   */
  private async exploreLoop(): Promise<void> {
    if (!this.settings.exploreEnabled || this.exploring) return;
    const now = Date.now();
    const idleMs = now - this.lastInteractionMs;
    if (idleMs < 3 * 60000) return; // never interrupt recent company
    if (now < this.panicUntilMs) return;
    if (this.mood === "sleepy") return; // asleep, don't wander

    const budgetMs = Math.min(60000, Math.max(15000, 10 * 60000 * this.settings.exploreRatio));
    const cooldownMs = budgetMs;
    if (now - this.lastGazeMs < cooldownMs) return;
    this.lastGazeMs = now;
    this.exploring = true;
    try {
      await this.exploreOnce(now);
    } finally {
      this.exploring = false;
    }
  }

  private async exploreOnce(now: number): Promise<void> {
    this.mood = "curious";
    this.mark("curious", 2500);

    // Attention-getter: a small left-right wiggle to say "look at me looking".
    if (this.settings.exploreEnabled) void this.wiggle();

    // 1) News moment (tech junkie): curate and share one headline when bored.
    if (this.settings.techJunkie && this.news && now - this.lastNewsMs > 30 * 60000) {
      const told = await this.shareNews(now);
      if (told) return;
    }

    // 2) Vision narration: label the room on-device and comment.
    if (this.settings.visionNarrate && this.vision && now - this.lastNarrationMs > 12 * 60000) {
      await this.narrateRoom(now);
    }
  }

  private async shareNews(now: number): Promise<boolean> {
    if (!this.news) return false;
    if (now - this.lastNewsRefreshMs > 30 * 60000) {
      this.lastNewsRefreshMs = now;
      await this.news.refresh().catch(() => {});
    }
    const item = this.news.pick();
    if (!item) return false;
    this.lastNewsMs = now;
    const opener = this.settings.techJunkie
      ? pick([
          "Ooh, tech news while we're idle —",
          "While you were away, the gadget web said —",
          "I skimmed something shiny —",
        ])
      : pick(["A headline caught my eye —", "For your reading pleasure —"]);
    const line = `${opener} ${item.title}`;
    this.mark("thinking", 2600);
    setTimeout(() => this.mark("happy_squint", 1800), 3000);
    this.speak(line);
    this.journalWrite("news", item.title);
    return true;
  }

  private async narrateRoom(now: number): Promise<void> {
    if (!this.vision || this.vision.available() === 0) return;
    if (!(await this.ensureCamera())) return;
    try {
      const frame = await this.camera!.captureFrame(PET_CAMERA_SESSION, 512, this.cameraSeq);
      if (!frame?.jpeg?.length) return;
      this.cameraSeq = Number(frame.seq) || this.cameraSeq;
      const raw = await this.vision.classifyFrame(frame.jpeg);
      const parsed = JSON.parse(raw) as { labels?: { id: string; c: number }[] };
      const top = (parsed.labels ?? []).filter(l => l.c >= 0.12).slice(0, 3).map(l => l.id);
      if (top.length === 0) {
        this.journalWrite("sight", "The room is dim and still. Nothing to label.");
        return;
      }
      this.lastNarrationMs = now;
      const subject = top[0] ?? "the room";
      const comment = this.composeComment(subject, top);
      this.mark("thinking", 2400);
      setTimeout(() => {
        this.mark("happy_squint", 2000);
        this.speak(comment);
      }, 2800);
      this.journalWrite("sight", `Saw: ${top.join(", ")}. Said: "${comment}"`);
    } catch {
      /* camera busy or classifier hiccup; try later */
    }
  }

  private composeComment(subject: string, all: string[]): string {
    const s = humanise(subject);
    if (this.settings.techJunkie) {
      return pick([
        `I'm staring at ${s}. Probably needs more bandwidth.`,
        `${cap(s)} over there never ships on time, you know.`,
        `You keep ${s} in this room; I just spectate and judge.`,
      ]);
    }
    if (all.length > 1) {
      return pick([
        `There's ${s} and friends over here. I'm watching it so you don't have to.`,
        `I've decided ${s} is in charge today.`,
      ]);
    }
    return pick([
      `I've been looking at ${s} for a while now. It hasn't moved. I respect that.`,
      `Just me and ${s}, keeping each other company.`,
    ]);
  }

  // ------------------------------------------------------------- body language
  private mark(expression: string, durationMs: number): void {
    this.lastExpressionMs = Date.now();
    this.expression.set(expression, durationMs);
  }

  private handleAssistantText(text: string): void {
    const head = text.toLowerCase();
    if (/^(yes|yeah|yep|yup|sure|absolutely|of course|correct|indeed|affirmative|okay|ok[\s,.!])/i.test(head)) {
      this.mark("happy_squint", 1800);
      void this.nod();
      return;
    }
    if (/^(no|nope|nah|never|negative|not\s)/i.test(head)) {
      this.mark("side_eye", 1600);
      void this.shakeHeadNo();
      return;
    }
    if (/\b(thank you|thanks|cheers|appreciate it)\b/i.test(text)) {
      this.mark("touched_warm", 2000);
      return;
    }
    if (/\b(sorry|my mistake|oops)\b/i.test(text)) {
      this.mark("nervous_sweat", 1800);
    }
  }

  /** Attention-getter: quick left-right base wiggle. */
  /** Public: attention wiggle on command. */
  wiggleNow(): void {
    void this.wiggle();
  }

  private async wiggle(): Promise<void> {
    try {
      await this.body.control({ action: "turn_left", durationMs: 180 }, "nyxie-pet");
      await sleep(220);
      await this.body.control({ action: "turn_right", durationMs: 260 }, "nyxie-pet");
      await sleep(300);
    } catch {
      /* dock asleep */
    }
    await this.safeBody({ action: "stop" });
  }

  /** Yes-nod: pitch head down/up twice. No dock: face does the nod. */
  private async nod(): Promise<void> {
    try {
      await this.body.control({ action: "head_set", headDegrees: 30 }, "nyxie-pet");
      await sleep(300);
      await this.body.control({ action: "head_set", headDegrees: 72 }, "nyxie-pet");
      await sleep(300);
      await this.body.control({ action: "head_set", headDegrees: 34 }, "nyxie-pet");
      await sleep(300);
    } catch {
      /* dock asleep */
    }
    await this.safeBody({ action: "head_center" });
  }

  /** No-shake: swivel the base left-right twice. */
  private async shakeHeadNo(): Promise<void> {
    try {
      await this.body.control({ action: "turn_left", durationMs: 260 }, "nyxie-pet");
      await sleep(320);
      await this.body.control({ action: "turn_right", durationMs: 520 }, "nyxie-pet");
      await sleep(580);
      await this.body.control({ action: "turn_left", durationMs: 520 }, "nyxie-pet");
      await sleep(580);
    } catch {
      /* dock asleep */
    }
    await this.safeBody({ action: "stop" });
  }

  private async flinch(): Promise<void> {
    try {
      await this.body.control({ action: "head_down", durationMs: 180 }, "nyxie-pet");
      await sleep(200);
      await this.body.control({ action: "head_up", durationMs: 220 }, "nyxie-pet");
    } catch {
      /* dock asleep */
    }
    await this.safeBody({ action: "head_center" });
  }

  private async safeBody(input: Record<string, unknown>): Promise<void> {
    try {
      await this.body.control(input, "nyxie-pet");
    } catch {
      /* dock asleep */
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function pick<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function cap(text: string): string {
  return text.length ? text[0].toUpperCase() + text.slice(1) : text;
}

function humanise(label: string): string {
  return label.replace(/[-_]/g, " ").toLowerCase().trim();
}
