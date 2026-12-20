/**
 * NyxieModes — personal-cognitive and embodied behaviour modes for Nyxie (Nyx Studios build).
 * Modes: idle | track | explore | joke | history | research | dance
 * Plus a lightweight party-game runner (expression_guess, simon_flash, ...).
 * Motion loops respect cliff sensors; explore raises the dock fill light as headlights.
 */
import { VisionBroker } from "./device-camera.js";

export type NyxieMode =
  | "idle"
  | "track"
  | "explore"
  | "joke"
  | "history"
  | "research"
  | "dance";

export const NYXIE_MODE_IDS: readonly string[] = [
  "idle",
  "track",
  "explore",
  "joke",
  "history",
  "research",
  "dance",
];

const PERSONA: Record<NyxieMode, string> = {
  idle: "",
  track:
    "[Nyxie mode: TRACK] Face-following is on; steering is automatic. Keep replies short so you can keep watching.",
  explore:
    "[Nyxie mode: EXPLORE] Wandering the desk with cliff protection and fill-light headlights; motion is automatic. Describe what you notice only when asked.",
  joke:
    "[Nyxie mode: JOKE] Comedic mode: witty one-liners, playful timing, occasional ridiculous faces. Facts stay correct; humour rides on top.",
  history:
    "[Nyxie mode: HISTORY] History-buff mode: weave vivid mini-lessons and stories of past eras into conversation; delegate to research before asserting contested facts.",
  research:
    "[Nyxie mode: RESEARCH] Tech-research mode: dig deep, prefer delegate_task for web/analysis, and report as tight briefings — conclusion, evidence, recommendation.",
  dance:
    "[Nyxie mode: DANCE] Grooving: dance moves and light pulses are automatic. React musically and cheerfully.",
};

export const NYXIE_GAME_IDS: readonly string[] = [
  "expression_guess",
  "simon_flash",
  "twenty_questions",
  "would_you_rather",
  "trivia",
  "word_chain",
  "hangman",
  "desk_detective",
  "charades",
];

const GAMES: Record<string, string> = {
  expression_guess:
    "Expression Guess: silently perform one emotion on your face (call set_looi_expression, say nothing about it); the user guesses; give one playful hint per turn; score whoever wins the round; 5 rounds.",
  simon_flash:
    "Simon Flash: flash the dock fill light N times (2-6) using timed light_on/light_off pulses; then ask the user how many; verify; raise N on success; 5 rounds.",
  twenty_questions:
    "20 Questions: the user thinks of something; you ask up to 20 yes/no questions to guess it; number each question out loud; you score on a correct guess, otherwise the user scores.",
  would_you_rather:
    "Would You Rather: trade absurd this-or-that dilemmas with the user and defend your picks; no score; keep it moving at ~6 rounds.",
  trivia:
    "Trivia Quiz: ask short trivia questions (topic from the topic parameter if given); judge answers fairly; alternate who answers; keep the running score.",
  word_chain:
    "Word Chain: alternate words where each starts with the previous word's last letter; 3+ letters, no repeats; the player who cannot continue loses the round.",
  hangman:
    "Hangman: pick a secret English word (5-9 letters, matching the topic parameter if given); the user guesses letters; show the masked pattern each turn (e.g. _ O _ _ ); 6 wrong guesses allowed.",
  desk_detective:
    "Desk Detective: the user secretly places a small object in front of your camera; look at it, then give three progressively clearer hints; the user wins by guessing before the third hint.",
  charades:
    "Charades: act out a person, animal or action using only expressions, head motion and driving (never words); the user guesses; then swap roles and guess from the camera.",
};

interface GameState {
  id: string;
  topic?: string;
  scores: { nyxie: number; user: number };
  startedAt: number;
}

type BodyLike = {
  control(input: Record<string, unknown>, holder?: string): Promise<unknown>;
  latestCliffState(): { anyTriggered?: boolean; rawHex?: string } | null;
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class NyxieModes {
  private mode: NyxieMode = "idle";
  private trackTimer?: ReturnType<typeof setInterval>;
  private trackScanTimer?: ReturnType<typeof setInterval>;
  private exploreTimer?: ReturnType<typeof setTimeout>;
  private danceTimer?: ReturnType<typeof setInterval>;
  private exploreDeadline = 0;
  private headlightsOn = false;
  private trackBusy = false;
  private lastFaceAt = 0;
  private beat = 0;
  private game?: GameState;
  private vision?: VisionBroker;
  private readonly trackHolder = "nyxie_track";

  constructor(
    private readonly body: BodyLike,
    private readonly cameraPort: unknown,
  ) {}

  private ensureVision(): VisionBroker {
    if (!this.vision) {
      this.vision = new VisionBroker();
      this.vision.attachNativePort(this.cameraPort as never);
    }
    return this.vision;
  }

  currentMode(): NyxieMode {
    return this.mode;
  }

  async set(mode: string, seconds?: number): Promise<string> {
    if (!NYXIE_MODE_IDS.includes(mode)) {
      return `Unknown Nyxie mode '${mode}'. Valid modes: ${NYXIE_MODE_IDS.join(", ")}`;
    }
    const next = mode as NyxieMode;
    await this.stopMotion();
    this.mode = next;
    switch (next) {
      case "track":
        this.startTrack();
        return "Track mode on — I'll keep my eyes on you.";
      case "explore": {
        const secs = clamp(Math.round(Number(seconds) || 45), 10, 600);
        this.exploreDeadline = Date.now() + secs * 1000;
        void this.headlights(true);
        void this.exploreStep();
        return `Explore mode on — roaming the desk for ${secs}s with cliff watch and headlights.`;
      }
      case "dance":
        this.danceTimer = setInterval(() => void this.danceBeat(), 600);
        return "Dance mode on — watch this.";
      default:
        return `Mode set to ${next}.`;
    }
  }

  private async stopMotion(): Promise<void> {
    if (this.trackTimer) clearInterval(this.trackTimer);
    this.trackTimer = undefined;
    if (this.trackScanTimer) clearInterval(this.trackScanTimer);
    this.trackScanTimer = undefined;
    if (this.exploreTimer) clearTimeout(this.exploreTimer);
    this.exploreTimer = undefined;
    if (this.danceTimer) clearInterval(this.danceTimer);
    this.danceTimer = undefined;
    if (this.headlightsOn) await this.headlights(false);
    this.mode = "idle";
    try {
      await this.body.control({ action: "stop" }, this.trackHolder);
    } catch {
      /* dock may be offline */
    }
  }

  private async headlights(on: boolean): Promise<void> {
    try {
      if (on) {
        await this.body.control(
          { action: "light_on", brightness: 170 },
          this.trackHolder,
        );
        this.headlightsOn = true;
      } else {
        await this.body.control({ action: "light_off" }, this.trackHolder);
        this.headlightsOn = false;
      }
    } catch {
      /* dock may be offline */
    }
  }

  // ---- track -------------------------------------------------------------
  private startTrack(): void {
    this.lastFaceAt = Date.now();
    this.trackScanTimer = setInterval(() => {
      if (this.mode !== "track") return;
      // No faces for a while: scan gently side to side.
      if (Date.now() - this.lastFaceAt > 4000 && !this.trackBusy) {
        void this.body
          .control(
            {
              action: "move",
              durationMs: 260,
              speed: 6,
              turn: (this.beat++ % 2 === 0 ? 1 : -1) * 26,
            },
            this.trackHolder,
          )
          .catch(() => {});
      }
    }, 2400);
    this.trackTimer = setInterval(() => void this.trackTick(), 260);
  }

  private async trackTick(): Promise<void> {
    if (this.mode !== "track" || this.trackBusy) return;
    this.trackBusy = true;
    try {
      const frame = await this.ensureVision().captureFaces({ facing: "front" });
      const faces = frame?.faces ?? [];
      if (faces.length === 0) return;
      let best = faces[0];
      for (const f of faces) {
        if (f.width * f.height > best.width * best.height) best = f;
      }
      this.lastFaceAt = Date.now();
      const hfov = typeof frame?.hfovDeg === "number" && frame.hfovDeg > 0 ? frame.hfovDeg : 64;
      const errDeg = best.offsetX * (hfov / 2);
      const turn = clamp(Math.round(errDeg * 2.6), -80, 80);
      if (Math.abs(turn) >= 8) {
        await this.body.control(
          { action: "move", durationMs: 180, speed: 10, turn },
          this.trackHolder,
        );
      }
      // Vertical: map face height offset to head pitch 25..85 (55 = level).
      const head = clamp(Math.round(55 - best.offsetY * 25), 25, 85);
      if (this.beat++ % 6 === 0 && Math.abs(best.offsetY) > 0.12) {
        await this.body.control({ action: "head_set", headDegrees: head }, this.trackHolder);
      }
    } catch {
      /* camera may be busy/permission; retry next tick */
    } finally {
      this.trackBusy = false;
    }
  }

  // ---- explore -----------------------------------------------------------
  private async exploreStep(): Promise<void> {
    if (this.mode !== "explore") return;
    if (Date.now() >= this.exploreDeadline) {
      void this.set("idle");
      return;
    }
    try {
      const cliff = this.body.latestCliffState();
      if (cliff?.anyTriggered) {
        await this.body
          .control({ action: "backward", durationMs: 320, speed: -55 }, this.trackHolder)
          .catch(() => {});
        await sleep(330);
        await this.body
          .control(
            {
              action: Math.random() < 0.5 ? "turn_left" : "turn_right",
              durationMs: 430,
            },
            this.trackHolder,
          )
          .catch(() => {});
      } else {
        const r = Math.random();
        if (r < 0.55) {
          await this.body
            .control(
              {
                action: "move",
                durationMs: 480 + Math.floor(Math.random() * 700),
                speed: 55 + Math.floor(Math.random() * 30),
                turn: Math.floor(Math.random() * 21) - 10,
              },
              this.trackHolder,
            )
            .catch(() => {});
        } else if (r < 0.85) {
          await this.body
            .control(
              {
                action: Math.random() < 0.5 ? "turn_left" : "turn_right",
                durationMs: 280 + Math.floor(Math.random() * 260),
              },
              this.trackHolder,
            )
            .catch(() => {});
        }
      }
    } catch {
      /* dock offline; retry */
    }
    this.exploreTimer = setTimeout(() => void this.exploreStep(), 360);
  }

  // ---- dance -------------------------------------------------------------
  private async danceBeat(): Promise<void> {
    if (this.mode !== "dance") return;
    const moves: Array<() => Promise<unknown>> = [
      () => this.body.control({ action: "turn_left", durationMs: 220 }, this.trackHolder),
      () => this.body.control({ action: "turn_right", durationMs: 220 }, this.trackHolder),
      () => this.body.control({ action: "head_up" }, this.trackHolder),
      () => this.body.control({ action: "head_down" }, this.trackHolder),
      () =>
        this.body.control(
          { action: "move", durationMs: 200, speed: 0, turn: this.beat % 2 === 0 ? 55 : -55 },
          this.trackHolder,
        ),
      () =>
        this.body.control(
          { action: "light_set", brightness: this.beat % 2 === 0 ? 255 : 70 },
          this.trackHolder,
        ),
    ];
    this.beat++;
    const pick = moves[this.beat % moves.length];
    try {
      await pick();
    } catch {
      /* dock offline */
    }
  }

  // ---- games -------------------------------------------------------------
  play(game: string, action = "start", topic?: string): string {
    if (action === "stop") {
      if (!this.game) return "No game running.";
      const done = this.game;
      this.game = undefined;
      return `Game '${done.id}' ended. Score — Nyxie ${done.scores.nyxie} : ${done.scores.user} user.`;
    }
    if (action === "start") {
      if (!NYXIE_GAME_IDS.includes(game)) {
        return `Unknown game '${game}'. Valid games: ${NYXIE_GAME_IDS.join(", ")}`;
      }
      this.game = {
        id: game,
        ...(topic ? { topic } : {}),
        scores: { nyxie: 0, user: 0 },
        startedAt: Date.now(),
      };
      return `Game '${game}' started. ${GAMES[game]}`;
    }
    if (!this.game) return "No game running — start one first.";
    if (action === "score_nyxie") {
      this.game.scores.nyxie++;
      return `Nyxie scores. Score ${this.game.scores.nyxie} : ${this.game.scores.user}.`;
    }
    if (action === "score_user") {
      this.game.scores.user++;
      return `User scores. Score ${this.game.scores.nyxie} : ${this.game.scores.user}.`;
    }
    return `Unknown game action '${action}'. Valid actions: start, score_nyxie, score_user, stop.`;
  }

  /** Ambient-context fragment appended to every voice turn. */
  note(): string {
    const parts: string[] = [];
    const persona = PERSONA[this.mode];
    if (persona) parts.push(persona);
    if (this.game) {
      parts.push(
        `[Nyxie game: ${this.game.id}] ${GAMES[this.game.id]} ` +
          `Current score — Nyxie ${this.game.scores.nyxie} : ${this.game.scores.user} user.` +
          (this.game.topic ? ` Topic: ${this.game.topic}.` : ""),
      );
    }
    return parts.length > 0 ? "\n" + parts.join("\n") : "";
  }

  dispose(): void {
    void this.stopMotion();
    try {
      this.vision?.close();
    } catch {
      /* best effort */
    }
  }
}
