/**
 * Runs exclusively inside Runtime VM #2.
 * Owns the singleton `MobileRuntime`, `VoiceRuntime`, `VoiceTaskCoordinator`,
 * `VoiceMemoryObserver`, and `VideoAccount`, wiring all backend domains directly
 * in-thread and streaming coalesced delta events to UI VM #1.
 */

import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HomeSemanticIndex } from "@super-looi/home-devices";
import { RobotFaceController } from "@super-looi/runtime/face";
import { isWithinQuietHours } from "@super-looi/runtime/schedule";
import type { UserActionRef } from "@super-looi/contracts";
import { MobileRuntime } from "../application.js";
import { CASCADED_MODEL_MANIFESTS } from "../voice/cascaded/model-types.js";
import { runNativeModelDownload } from "../voice/cascaded/native-model-downloader.js";
import type { FastPathDomainPack, FastPathEntitySpec } from "../plugins/contracts.js";
import { VideoAccount, type XiaomiVideoAuthState, type XiaomiVideoLoginState } from "../video-account.js";
import { IntentRouter } from "../voice/intent-router.js";
import { VoiceRuntime } from "../voice/runtime.js";
import { NyxieModes } from "../nyxie-modes.js";
import { NyxieWorkout } from "../nyxie-workout.js";
import { NyxiePet, DEFAULT_PET_SETTINGS } from "../nyxie-pet.js";
import { NyxieJournal } from "../nyxie-journal.js";
import { NyxieNews } from "../nyxie-news.js";
import { VoiceTaskCoordinator } from "../voice/task-coordinator.js";
import { VoiceMemoryObserver } from "../voice/memory-observer.js";
import type { VoiceState } from "../voice/types.js";
import type { InstalledPluginUiEntry, RuntimeDeltaEvent, RuntimeHydrationPayload } from "../rpc/protocol.js";
import {
  createWorkerAppUpdateHost,
  createWorkerBleHost,
  createWorkerCalendarHost,
  createWorkerDevelopmentPackages,
  createWorkerDeviceCameraHost,
  createWorkerDeviceMotionHost,
  createWorkerAfmHost, getSharedWorkerAfmHost,
  getSharedWorkerQwenLmHost,
  createWorkerEmbodiedWebRtcHost,
  createWorkerLaunchHost,
  createWorkerLanRoomHost,
  createWorkerLocationHost,
  createWorkerVisionSenseHost,
  createWorkerScheduleHost,
  createWorkerVault,
  createWorkerVoiceAudio,
  createWorkerWellnessHost,
  createWorkerXiaomiCameraHost,
  requestUiModal,
} from "./native-adapters.js";
import { preferredAppsFor, appStorePageUrl, type MediaKind } from "../voice/media-apps.js";
import { connectWorkerWebSocket } from "./web-globals.js";

declare const __looi_emit_event: (
  payloadJson: string,
  urgent?: boolean,
  coalesceKey?: string,
) => void;
declare const __looi_platform_os: string;

export function emitEvent(
  event: RuntimeDeltaEvent,
  options?: { urgent?: boolean; coalesceKey?: string },
): void {
  if (typeof __looi_emit_event !== "function") return;
  __looi_emit_event(
    JSON.stringify(event),
    options?.urgent ?? false,
    options?.coalesceKey ?? "",
  );
}

export interface WorkerUiContextState {
  lifecycle: string;
  activeSpace: string;
  locale: "zh-CN" | "en-US";
  selectedTaskId?: string;
  taskPageOffset: number;
  selectedWorkItemId?: string;
  homeLoggingIn: boolean;
  oauthRunning: boolean;
}

export class WorkerRuntimeServer {
  readonly vault = createWorkerVault();
  readonly audio = createWorkerVoiceAudio();
  readonly ble = createWorkerBleHost();
  readonly scheduleHost = createWorkerScheduleHost();
  readonly calendarHost = createWorkerCalendarHost();
  readonly launchHost = createWorkerLaunchHost();
  readonly afmHost = getSharedWorkerAfmHost();
  readonly qwenLmHost = getSharedWorkerQwenLmHost();
  readonly deviceCameraHost = createWorkerDeviceCameraHost();
  readonly locationHost = createWorkerLocationHost();
  readonly wellnessHost = createWorkerWellnessHost();
  readonly visionSenseHost = createWorkerVisionSenseHost();

  private _workout?: NyxieWorkout;
  private workoutEngine(): NyxieWorkout {
    if (!this._workout) {
      this._workout = new NyxieWorkout(
        this.runtime.body as never,
        (text) => {
          const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          void this.runtime.proactive.submit({
            id: `workout_${stamp}`,
            source: "voice_task",
            category: "task_result",
            contract: "user_delegated",
            urgencyHint: "normal",
            title: "Workout coach",
            rawSummary: text,
            spokenCandidate: text,
            contextReceipt: `[Workout] ${text}`,
            dedupeKey: `workout:${stamp}`,
            verbatim: true,
          } as never);
        },
        {
          vibrate: (pattern) => this.wellnessHost.vibrate(pattern),
          pedometerSince: (startMs) => this.wellnessHost.pedometerSince(startMs),
        },
        {
          append: (line) => {
                        try {
              const dir = process.env.NYXIE_WORKOUT_DIR || join(process.cwd(), "nyxie");
              mkdirSync(dir, { recursive: true });
              appendFileSync(join(dir, "workouts.jsonl"), line + "\n", "utf8");
            } catch {
              /* in-memory fallback inside the engine */
            }
          },
        },
        this.nyxieJournal(),
      );
    }
    return this._workout;
  }

  private _pet?: NyxiePet;
  private _pictureCache: { query: string; caption: string; urls: string[]; index: number } | null = null;
  private _journal?: NyxieJournal;
  private _news?: NyxieNews;

  private petDir(): string {
    return process.env.NYXIE_PET_DIR || join(process.cwd(), "nyxie");
  }

  private nyxieJournal(): NyxieJournal {
    if (!this._journal) {
      const dir = this.petDir();
      this._journal = new NyxieJournal(line => {
        try {
          mkdirSync(dir, { recursive: true });
          appendFileSync(join(dir, "journal.jsonl"), line + "\n", "utf8");
        } catch {
          /* in-memory copy remains */
        }
      });
      try {
        const raw = readFileSync(join(dir, "journal.jsonl"), "utf8");
        this._journal.hydrate(raw.split("\n").filter(l => l.trim()).slice(-200));
      } catch {
        /* first run — no diary yet */
      }
    }
    return this._journal;
  }

  private newsCurator(): NyxieNews {
    if (!this._news) {
      const fetcher = typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : undefined;
      this._news = new NyxieNews(fetcher);
    }
    return this._news;
  }

  private petSpeak(text: string): void {
    const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    void this.runtime.proactive.submit({
      id: `pet_${stamp}`,
      source: "voice_task",
      category: "task_result",
      contract: "user_delegated",
      urgencyHint: "normal",
      title: "Nyxie",
      rawSummary: text,
      spokenCandidate: text,
      contextReceipt: `[Nyxie] ${text}`,
      dedupeKey: `pet:${stamp}`,
      verbatim: true,
    } as never);
  }

  private loadPetSettings(): typeof DEFAULT_PET_SETTINGS {
    const next = { ...DEFAULT_PET_SETTINGS };
    try {
      const raw = readFileSync(join(this.petDir(), "pet-settings.json"), "utf8");
      Object.assign(next, JSON.parse(raw) ?? {});
    } catch {
      /* defaults on first run */
    }
    return next;
  }

  petSettingsState(): typeof DEFAULT_PET_SETTINGS {
    return { ...this.petEngine().settings };
  }

  setPetSettings(patch: Partial<typeof DEFAULT_PET_SETTINGS>): typeof DEFAULT_PET_SETTINGS {
    const settings = this.petEngine().settings;
    if (typeof patch.exploreEnabled === "boolean") settings.exploreEnabled = patch.exploreEnabled;
    if (typeof patch.exploreRatio === "number" && Number.isFinite(patch.exploreRatio)) {
      settings.exploreRatio = Math.max(0, Math.min(0.5, patch.exploreRatio));
    }
    if (typeof patch.techJunkie === "boolean") settings.techJunkie = patch.techJunkie;
    if (typeof patch.visionNarrate === "boolean") settings.visionNarrate = patch.visionNarrate;
    if (typeof patch.journalEnabled === "boolean") settings.journalEnabled = patch.journalEnabled;
    if (typeof patch.soundOn === "boolean") settings.soundOn = patch.soundOn;
    if (typeof patch.moveReminders === "boolean") settings.moveReminders = patch.moveReminders;
    if (typeof patch.moveEveryMin === "number" && Number.isFinite(patch.moveEveryMin)) {
      settings.moveEveryMin = Math.max(15, Math.min(240, Math.round(patch.moveEveryMin)));
    }
    if (typeof patch.eyeTint === "string" && patch.eyeTint.trim()) settings.eyeTint = patch.eyeTint.trim();
    if (typeof patch.eyeStyle === "string" && patch.eyeStyle.trim()) settings.eyeStyle = patch.eyeStyle.trim();
    this.savePetSettings(settings);
    return { ...settings };
  }

  /** Voice-initiated web picture search (Wikipedia first, Openverse fallback), rendered by the UI overlay. */
  private async playMediaImpl(kind: string, query: string, app?: string): Promise<string> {
    const wanted = (kind === "music" || kind === "video" || kind === "movie" ? kind : "video") as MediaKind;
    const catalog = preferredAppsFor(wanted);
    let candidates = catalog;
    if (app) {
      const named = catalog.find((a) => a.id === app || a.name.toLowerCase() === app);
      if (!named) {
        return JSON.stringify({
          opened: false,
          error: `unknown app "${app}" for ${wanted}`,
          candidates: catalog.map((a) => a.id),
        });
      }
      candidates = [named];
    }
    const installed = candidates.find((a) => a.probeUrls.some((u) => this.launchHost.canOpen(u)));
    if (!installed) {
      const fallback = candidates[0];
      let artworkUrl = "";
      try {
        const res = await fetch(`https://itunes.apple.com/lookup?id=${fallback.appId}`);
        const data: any = await res.json();
        artworkUrl = String(data?.results?.[0]?.artworkUrl100 ?? "");
      } catch {
        // artwork is cosmetic; the Get button works without it
      }
      emitEvent({
        type: "install.suggest",
        request: { name: fallback.name, appId: fallback.appId, artworkUrl, kind: wanted, query },
      } as any);
      return JSON.stringify({
        opened: false,
        installNeeded: true,
        app: fallback.name,
        hint: `${fallback.name} is not installed. A one-tap "Get ${fallback.name}" button is on screen so the user can open its App Store page.`,
      });
    }
    const url = installed.openUrl(query ?? "");
    const opened = this.launchHost.openUrl(url);
    return JSON.stringify({
      opened,
      app: installed.name,
      action: query ? `search:${query}` : "open-home",
      ...(opened ? {} : { hint: `${installed.name} is installed but did not open — try again or open it manually.` }),
    });
  }

  async afmTestImpl(): Promise<{ available: boolean; reply?: string; reason?: string }> {
    const availability = await this.afmHost.availability();
    if (!availability.available) {
      return { available: false, reason: availability.reason || "unavailable" };
    }
    try {
      const reply = await this.afmHost.ask(
        "Reply with one short cheerful sentence confirming your local brain is online.",
        "You are Nyxie, the cheerful companion of a small robot named Looi, chatting on the user's iPhone. Keep replies to one or two spoken sentences. Always answer in the same language the user writes in; when no language is evident, answer in English.",
      );
      return { available: true, reply };
    } catch (error) {
      return { available: true, reason: String(error) };
    }
  }


  async qwenStatusImpl(): Promise<{ available: boolean; loaded: boolean }> {
    try {
      const st = await this.qwenLmHost.status();
      return { available: st.available === true, loaded: st.loaded === true };
    } catch (error) {
      return { available: false, loaded: false, error: String(error) } as unknown as { available: boolean; loaded: boolean };
    }
  }

  qwenBaseDirImpl(): { dir: string } {
    return { dir: "/home/voice-models" };
  }

  async qwenDownloadImpl(): Promise<{ ok: boolean; error?: string }> {
    try {
      const manifest = CASCADED_MODEL_MANIFESTS.qwen3vl;
      // audio.filesDir() is the physical node-compat/files root; the guest-visible
      // /home/voice-models tree lives under files/home/voice-models (node-compat mapping).
      const baseDir = `${this.audio.filesDir()}/home/voice-models`;
      const controller = new AbortController();
      const signal = controller.signal;
      await runNativeModelDownload(
        this.audio,
        "qwen3vl",
        manifest,
        baseDir,
        signal,
        undefined,
        (t: string) => t,
      );
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  }

  async qwenEnsureLoadedImpl(): Promise<{ loaded: boolean; error?: string }> {
    try {
      const st = await this.qwenLmHost.status();
      if (st.loaded) {
        return { loaded: true };
      }
      const dir = `${this.audio.filesDir()}/home/voice-models`;
      const path = `${dir}/Qwen3VL-4B-Instruct-Q4_K_M.gguf`;
      await this.qwenLmHost.load(path);
      return { loaded: true };
    } catch (error) {
      return { loaded: false, error: String(error) };
    }
  }

  async qwenTestImpl(params?: { prompt?: string }): Promise<{ ok: boolean; text?: string; tokPerSec?: number; error?: string }> {
    const prompt =
      params && typeof params.prompt === "string" && params.prompt.trim().length > 0
        ? params.prompt
        : "Reply with one short cheerful sentence confirming your local brain is online.";
    try {
      const res = await this.qwenLmHost.chat([{ role: "user", content: prompt }], 120, 0.7);
      return { ok: true, text: res.text, tokPerSec: res.tokPerSec };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  }

  openAppStoreImpl(appId: string): { ok: boolean } {
    return { ok: this.launchHost.openUrl(appStorePageUrl(appId)) };
  }

  private async showPictureImpl(action: string, query?: string): Promise<string> {
    if (action === "close") {
      this._pictureCache = null;
      emitEvent({ type: "picture.clear" } as any);
      return "Put the picture away.";
    }
    if (action === "next") {
      const cache = this._pictureCache;
      if (!cache || cache.urls.length === 0) return "There is no picture up to advance.";
      cache.index = (cache.index + 1) % cache.urls.length;
      emitEvent({ type: "picture.show", request: { url: cache.urls[cache.index], caption: cache.caption, query: cache.query } } as any);
      return `Showing another picture of ${cache.caption}.`;
    }
    const q = (query ?? "").trim();
    if (!q) return "What should I look a picture of?";
    const headers = { "User-Agent": "NyxieApp/1.2 (Nyx Studios; local companion app)" };
    let urls: string[] = [];
    let caption = q;
    try {
      const wiki = new URL("https://en.wikipedia.org/w/api.php");
      wiki.searchParams.set("action", "query");
      wiki.searchParams.set("generator", "search");
      wiki.searchParams.set("gsrsearch", q);
      wiki.searchParams.set("gsrlimit", "6");
      wiki.searchParams.set("prop", "pageimages");
      wiki.searchParams.set("piprop", "original|thumbnail");
      wiki.searchParams.set("pithumbsize", "1200");
      wiki.searchParams.set("format", "json");
      const res = await fetch(wiki.toString(), { headers });
      if (res.ok) {
        const json: any = await res.json();
        const pages = json?.query?.pages;
        if (pages && typeof pages === "object") {
          const list = Object.values(pages) as any[];
          list.sort((a, b) => (a?.index ?? 0) - (b?.index ?? 0));
          for (const page of list) {
            const src = page?.original?.source ?? page?.thumbnail?.source;
            if (typeof src === "string" && /^https:\/\//i.test(src)) {
              urls.push(src);
              if (urls.length === 1 && typeof page?.title === "string") caption = page.title;
            }
            if (urls.length >= 5) break;
          }
        }
      }
    } catch {
      /* fall through to Openverse */
    }
    if (urls.length === 0) {
      try {
        const ov = new URL("https://api.openverse.org/v1/images/");
        ov.searchParams.set("q", q);
        ov.searchParams.set("page_size", "8");
        const res = await fetch(ov.toString(), { headers });
        if (res.ok) {
          const json: any = await res.json();
          for (const item of Array.isArray(json?.results) ? json.results : []) {
            const src = typeof item?.url === "string" ? item.url : "";
            if (/\.(jpe?g|png|webp)(\?|$)/i.test(src)) {
              urls.push(src);
              if (urls.length === 1 && typeof item?.title === "string" && item.title.trim()) caption = item.title.trim();
            }
            if (urls.length >= 5) break;
          }
        }
      } catch {
        /* offline */
      }
    }
    if (urls.length === 0) return `I could not find a picture of ${q} on the web right now.`;
    this._pictureCache = { query: q, caption, urls, index: 0 };
    emitEvent({ type: "picture.show", request: { url: urls[0], caption, query: q } } as any);
    return `Showing ${caption}. Say next for another picture, or close to put it away.`;
  }

  private savePetSettings(settings: typeof DEFAULT_PET_SETTINGS): void {
    try {
      const dir = this.petDir();
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "pet-settings.json"), JSON.stringify(settings, null, 2), "utf8");
    } catch {
      /* best effort */
    }
  }

  private async startWorkoutImpl(action: string, routine?: string): Promise<string> {
    const engine = this.workoutEngine();
    switch (action) {
      case "start":
        return engine.start(routine ?? "random");
      case "skip":
        return engine.skip();
      case "stop":
        return engine.stop();
      case "status":
        return engine.status();
      case "list":
        return NyxieWorkout.listRoutines()
          .map((r) => `${r.id}: ${r.title} (${r.moves} moves, ~${r.minutes} min)`)
          .join("; ");
      case "summary":
        return await engine.weekSummary();
      default:
        return `Unknown workout action "${action}". Use start, skip, stop, status, list or summary.`;
    }
  }

  private petEngine(): NyxiePet {
    if (!this._pet) {
      this._pet = new NyxiePet(
        this.deviceMotionHost as never,
        {
          set: (expression: string, durationMs: number) =>
            emitEvent({ type: "voice.expression", request: { expression, durationMs } }, { urgent: true }),
        },
        this.runtime.body as never,
        (text: string) => this.petSpeak(text),
        this.nyxieJournal(),
        this.visionSenseHost as never,
        this.deviceCameraHost as never,
        this.newsCurator(),
      );
      this._pet.settings = this.loadPetSettings();
      this._pet.start();
    }
    return this._pet;
  }

  private async nyxiePetImpl(action: string, opts?: import("../voice/tools/nyxie-pet.js").NyxiePetToolOpts): Promise<string> {
    const pet = this.petEngine();
    const settings = pet.settings;
    const yn = (value?: string): boolean | undefined => (value === "on" ? true : value === "off" ? false : undefined);
    switch (action) {
      case "settings": {
        const explore = yn(opts?.explore);
        if (explore !== undefined) settings.exploreEnabled = explore;
        if (typeof opts?.explorePercent === "number" && Number.isFinite(opts.explorePercent)) {
          settings.exploreRatio = Math.max(0, Math.min(0.5, opts.explorePercent / 100));
        }
        const junkie = yn(opts?.techJunkie);
        if (junkie !== undefined) settings.techJunkie = junkie;
        const vision = yn(opts?.visionNarrate);
        if (vision !== undefined) settings.visionNarrate = vision;
        const sound = yn(opts?.sound);
        if (sound !== undefined) settings.soundOn = sound;
        const move = yn(opts?.moveReminders);
        if (move !== undefined) settings.moveReminders = move;
        if (typeof opts?.moveEveryMinutes === "number" && Number.isFinite(opts.moveEveryMinutes)) {
          settings.moveEveryMin = Math.max(15, Math.min(240, Math.round(opts.moveEveryMinutes)));
        }
        if (typeof opts?.eyeTint === "string" && opts.eyeTint.trim()) settings.eyeTint = opts.eyeTint.trim();
        if (typeof opts?.eyeStyle === "string" && opts.eyeStyle.trim()) settings.eyeStyle = opts.eyeStyle.trim();
        this.savePetSettings(settings);
        return `Settings saved: explore ${settings.exploreEnabled ? "on" : "off"} at ${Math.round(settings.exploreRatio * 100)}%, tech_junkie ${settings.techJunkie ? "on" : "off"}, vision_narrate ${settings.visionNarrate ? "on" : "off"}, journal ${settings.journalEnabled ? "on" : "off"}, sound ${settings.soundOn ? "on" : "off"}, move_reminders ${settings.moveReminders ? `on every ${settings.moveEveryMin} min` : "off"}, eye_tint ${settings.eyeTint}, eye_style ${settings.eyeStyle}.`;
      }
      case "status":
        return pet.selfReport();
      case "report": {
        const diary = this.nyxieJournal().read(12);
        const week = await this.startWorkoutImpl("summary").catch(() => "");
        return week ? `${diary}\n--- This week's training ---\n${week}` : diary;
      }
      case "journal_write": {
        const text = (opts?.text ?? "").trim();
        if (!text) return "Tell me what to remember.";
        this.nyxieJournal().write("note", text);
        return "Jotted into my journal.";
      }
      case "journal_read":
        return this.nyxieJournal().read(opts?.limit ?? 8);
      case "news": {
        const news = this.newsCurator();
        await news.refresh(true);
        const item = news.pick();
        if (!item) return "Nothing fresh on the wire right now.";
        const line = `Here's something shiny: ${item.title}`;
        this.petSpeak(line);
        this.nyxieJournal().write("news", item.title);
        return line;
      }
      case "wiggle":
        pet.wiggleNow();
        return "Wiggling.";
      default:
        return `Unknown pet action: ${action}`;
    }
  }

  private async nyxieSensesImpl(sense: string, opts?: { days?: number; pattern?: string }): Promise<string> {
    if (sense === "where_am_i") {
      const status = this.locationHost.permissionStatus();
      if (status !== "granted") {
        const after = await this.locationHost.requestPermission();
        if (after !== "granted") return `Location permission is ${after}.`;
      }
      try {
        const raw = await this.locationHost.currentLocation();
        const loc = JSON.parse(raw) as Record<string, number>;
        return `Position ${loc.lat?.toFixed(4)}, ${loc.lon?.toFixed(4)} (+/-${Math.round(loc.accuracyM ?? 0)} m)` +
          (typeof loc.headingDeg === "number" ? `, facing ${Math.round(loc.headingDeg)}°` : "") + ".";
      } catch (err) {
        return `Could not get a GPS fix: ${String((err as Error)?.message ?? err)}`;
      }
    }
    if (sense === "steps") {
      const days = Math.min(Math.max(Math.round(opts?.days ?? 1), 1), 31);
      try {
        const raw = await this.wellnessHost.pedometerDays(days);
        const daysArr = (JSON.parse(raw)?.days ?? []) as { date?: string; steps?: number; distanceM?: number }[];
        const totalSteps = daysArr.reduce((s, d) => s + (d.steps ?? 0), 0);
        const totalKm = daysArr.reduce((s, d) => s + (d.distanceM ?? 0), 0) / 1000;
        const perDay = daysArr.map((d) => `${d.date ?? "?"}: ${d.steps ?? 0}`).join("; ");
        return `${totalSteps.toLocaleString("en-US")} steps over ${days} day(s), about ${totalKm.toFixed(1)} km. ${perDay}`;
      } catch (err) {
        return `Pedometer unavailable: ${String((err as Error)?.message ?? err)}`;
      }
    }
    if (sense === "vibrate") {
      this.wellnessHost.vibrate(opts?.pattern || "impact_medium");
      return "Fired a haptic pulse on the phone.";
    }
    return `Unknown sense "${sense}". Use where_am_i, steps or vibrate.`;
  }

  private _nyxieModes?: NyxieModes;
  private nyxieModesEngine(): NyxieModes {
    if (!this._nyxieModes) {
      this._nyxieModes = new NyxieModes(this.runtime.body as never, this.deviceCameraHost as never);
    }
    return this._nyxieModes;
  }
  readonly embodiedWebRtcHost = createWorkerEmbodiedWebRtcHost();
  readonly deviceMotionHost = createWorkerDeviceMotionHost();
  readonly lanRoomHost = createWorkerLanRoomHost();
  readonly xiaomiCameraHost = createWorkerXiaomiCameraHost();
  readonly updateHost = createWorkerAppUpdateHost();

  readonly runtime: MobileRuntime;
  readonly intentRouter: IntentRouter;
  readonly voice: VoiceRuntime;
  readonly voiceTaskCoordinator: VoiceTaskCoordinator;
  readonly voiceMemoryObserver: VoiceMemoryObserver;
  readonly videoAccount: VideoAccount;
  readonly pluginFaceDriver: RobotFaceController;

  readonly uiContext: WorkerUiContextState = {
    lifecycle: "active",
    activeSpace: "face",
    locale: "zh-CN",
    taskPageOffset: 0,
    homeLoggingIn: false,
    oauthRunning: false,
  };

  videoLogin: XiaomiVideoLoginState = {
    step: "credentials",
    attempt: 0,
    account: "",
    region: "cn",
    error: null,
    busy: false,
    canResume: false,
    captchaImage: "",
    destination: "",
    smsCountdown: 0,
  };
  videoAuth: XiaomiVideoAuthState = { authorized: false, account: "", cameraCount: 0 };
  voiceState: VoiceState;
  private lastDocked?: boolean;
  private bodyWatchTimer?: ReturnType<typeof setInterval>;
  private devCatalogTimer?: ReturnType<typeof setInterval>;
  private readonly unsubs: Array<() => void> = [];
  private closed = false;

  constructor(private readonly bootOptions: { approvalMode?: "ask" | "local_auto" | "yolo" } = {}) {
    const platformOs = typeof __looi_platform_os === "string" ? __looi_platform_os : "macos";

    this.runtime = new MobileRuntime(this.vault, () => {}, {
      platform: platformOs,
      connect: connectWorkerWebSocket,
      developmentPackages: createWorkerDevelopmentPackages(),
      onPluginUiLifecycle: (event) => {
        if (event.kind === "mounted") {
          emitEvent(
            { type: "plugins.ui_mounted", pluginId: event.pluginId, digest: event.digest },
            { urgent: true },
          );
        } else {
          emitEvent(
            { type: "plugins.ui_unmounted", pluginId: event.pluginId },
            { urgent: true },
          );
        }
      },
    });

    if (bootOptions.approvalMode) {
      this.runtime.agent.setDefaultApprovalMode(bootOptions.approvalMode);
    }

    // Plugin face bridge: forwards plugin dynamic recipes & active face expression state to UI VM #1.
    this.pluginFaceDriver = new RobotFaceController({
      onStateChange: () => {
        emitEvent(
          { type: "face.plugin_lease", lease: this.pluginFaceDriver.getState() },
          { urgent: false, coalesceKey: "face.plugin_lease" },
        );
      },
    });
    this.pluginFaceDriver.attachRecipeSyncBridge((id, recipe) => {
      const pluginId = id.split(":")[0] ?? id;
      if (recipe) {
        emitEvent(
          { type: "face.recipe_register", pluginId, recipe: { id, recipe } },
          { urgent: true },
        );
      } else {
        emitEvent(
          { type: "face.recipe_clear", pluginId, expressionId: id },
          { urgent: true },
        );
      }
    });
    this.runtime.plugins.attachFaceController(this.pluginFaceDriver);

    // Attach all direct Rust hardware services inside VM #2 (zero UI round-trip).
    this.runtime.plugins.attachNativeDeviceCamera(this.deviceCameraHost as any);
    this.runtime.plugins.attachNativeEmbodiedWebRtc(this.embodiedWebRtcHost as any);
    this.runtime.plugins.attachNativeDeviceMotion(this.deviceMotionHost as any);
    this.runtime.plugins.attachNativeLanRoom(this.lanRoomHost as any);
    this.runtime.plugins.attachNativeSystemCalendarHost(this.calendarHost as any);
    this.runtime.updates.attachNativeInstaller(this.updateHost as any);
    this.runtime.home.attachCamera(this.xiaomiCameraHost as any);
    this.runtime.body.attachNativeBle(this.ble as any);
    this.runtime.schedule.attachNative(this.scheduleHost as any);

    this.videoAccount = new VideoAccount({
      native: () => this.xiaomiCameraHost as any,
      onChange: () => {
        this.videoLogin = { ...this.videoAccount.login };
        this.videoAuth = { ...this.videoAccount.auth };
        emitEvent(
          { type: "video.changed", login: this.videoLogin, auth: this.videoAuth },
          { urgent: true },
        );
      },
      onAuthorized: () => {
        void this.pushHomeSnapshot(true);
      },
    });

    this.voiceMemoryObserver = new VoiceMemoryObserver({
      stateDirectory: this.runtime.memoryStateDirectory,
      completeSmallLlm: (req) => this.runtime.completeSidecarSmallLlm(req),
    });

    this.voiceTaskCoordinator = new VoiceTaskCoordinator({
      sendRunningTaskMessage: (taskId, message, behavior) =>
        this.runtime.agent.sendMessage(taskId, message, behavior, this.makeAction()),
      runTask: async (prompt, _onProgress, traceContext) => {
        const result = await this.runtime.agent.run(
          prompt,
          this.makeAction(),
          (event) => {
            const tid = event.taskId ?? "";
            emitEvent(
              { type: "tasks.step", taskId: tid, event },
              { urgent: Boolean(event.interaction) },
            );
            if (event.interaction) {
              emitEvent(
                {
                  type: "tasks.interaction",
                  source: "foreground",
                  taskId: tid,
                  interaction: event.interaction,
                },
                { urgent: true },
              );
            }
          },
          {
            mode: "voice",
            approvalMode: this.runtime.agent.defaultApprovalMode(),
            defaultLanguage: this.uiContext.locale,
            traceContext,
          },
        );
        this.pushBodySnapshot();
        return result;
      },
      cancelRunningTask: async (taskId, reason) => {
        if (!taskId) {
          void this.runtime.body.stopNonPluginMotion().catch(() => {});
        }
        const stopped = await this.runtime.cancelForeground(taskId, reason);
        return Boolean(stopped.confirmed || stopped.runtimeExited);
      },
      onNotice: (notice) => {
        const details = notice.taskId ? this.runtime.agent.history.details(notice.taskId) : undefined;
        const traceContext = details?.trace
          ? {
              traceId: details.trace.traceId,
              parentSpanId: details.trace.spanId,
              traceName: "voice.notice",
              sessionId: details.sessionId,
            }
          : undefined;
        this.runtime.tracer
          .start("voice.notice", "span", traceContext, {
            "langfuse.observation.output": notice,
          })
          .end();
        const isFailure = notice.id.includes("failed") || notice.id.includes("error");
        void this.runtime.proactive.submit({
          id: notice.id || `voice_task_${notice.taskId ?? Date.now()}`,
          source: "voice_task",
          category: isFailure ? "alert" : "task_result",
          contract: "user_delegated",
          dedupeKey: `voice_task:${notice.taskId ?? ""}:${notice.id}`,
          title: notice.contextNote ? notice.contextNote.slice(0, 60) : "Voice task",
          rawSummary: notice.contextNote ?? notice.spokenText,
          spokenCandidate: notice.spokenText,
          contextReceipt: notice.contextNote ?? `[VoiceTask ${notice.taskId ?? ""}] ${notice.spokenText}`,
          urgencyHint: isFailure ? "high" : "normal",
          expressionHint: isFailure ? "task_warning" : "task_verified",
          ...(notice.verbatim !== undefined ? { verbatim: notice.verbatim } : {}),
          ...(notice.respectQuietHours !== undefined
            ? { respectQuietHours: notice.respectQuietHours }
            : {}),
          ...(traceContext ? { traceContext } : {}),
        });
      },
      onContextNote: (note) => this.voice.setContextNote(note),
      onTasksChanged: () => this.voice.refreshAmbientContext(true),
    });

    this.intentRouter = new IntentRouter({
      homeSemanticIndex: this.runtime.home.raw.getSemanticIndex(),
    });
    this.unsubs.push(this.intentRouter.registerCorePack(this.createCoreHomeFastPathPack()));
    this.intentRouter.syncPluginPacks(this.runtime.plugins.fastPathDomainPacks());

    const rawHome = this.runtime.home.raw;
    const origDashboard = rawHome.dashboard.bind(rawHome);
    rawHome.dashboard = async (lang) => {
      const result = await origDashboard(lang);
      this.syncFastPathIndex();
      return result;
    };
    const origConnect = rawHome.connect.bind(rawHome);
    rawHome.connect = async () => {
      const result = await origConnect();
      this.syncFastPathIndex();
      return result;
    };
    const origSetSourceEnabled = rawHome.setSourceEnabled.bind(rawHome);
    rawHome.setSourceEnabled = async (source, enabled) => {
      const result = await origSetSourceEnabled(source, enabled);
      this.syncFastPathIndex();
      return result;
    };

    this.voice = new VoiceRuntime({
      vault: this.vault,
      audio: this.audio,
      connect: connectWorkerWebSocket as any,
      tracer: this.runtime.tracer,
      intentRouter: this.intentRouter,
      emergencyStopBody: () => this.runtime.emergencyStop("user_stop"),
      cascadedModelsDir: "/home/voice-models",
      wakeAckCacheDir: "/home/voice-wake-ack",
      conversationId: () => this.runtime.agent.voiceConversationId(),
      defaultLanguage: () => this.uiContext.locale,
      ambientContext: () =>
        this.runtime.voiceAmbientContext(this.voiceTaskCoordinator.recentTasks()) +
        this.nyxieModesEngine().note() +
        this.workoutEngine().note() +
        this.petEngine().note(),
      redactSecrets: (text: string) => this.runtime.redactSecrets(text),
      taskBridge: this.voiceTaskCoordinator,
      home: () => this.runtime.home.voiceHome(),
      schedule: () => this.runtime.schedule.voiceSchedule(),
      isQuietHoursNow: () => this.runtime.schedule.isQuietHoursNow(),
      setNyxieMode: (mode: string, seconds?: number) => this.nyxieModesEngine().set(mode, seconds),
      playNyxieGame: (game: string, action?: string, topic?: string) =>
        Promise.resolve(this.nyxieModesEngine().play(game, action, topic)),
      startWorkout: (action: string, routine?: string) => this.startWorkoutImpl(action, routine),
      nyxieSenses: (sense: string, opts?: { days?: number; pattern?: string }) =>
        this.nyxieSensesImpl(sense, opts),
      nyxiePet: (action: string, opts?: import("../voice/tools/nyxie-pet.js").NyxiePetToolOpts) =>
        this.nyxiePetImpl(action, opts),
      showPicture: (action: string, query?: string) => this.showPictureImpl(action, query),
      playMedia: (kind: string, query: string, app?: string) => this.playMediaImpl(kind, query, app),
      controlBody: async (actionName: string, durationMs?: number, extra?: any) => {
        const receipt = await this.runtime.body.control(
          {
            action: actionName as any,
            ...(durationMs !== undefined ? { durationMs } : {}),
            ...(extra?.headDegrees !== undefined ? { headDegrees: extra.headDegrees } : {}),
            ...(extra?.brightness !== undefined ? { brightness: extra.brightness } : {}),
            ...(extra?.speed !== undefined ? { speed: extra.speed } : {}),
            ...(extra?.turn !== undefined ? { turn: extra.turn } : {}),
          },
          "voice_realtime",
        );
        this.pushBodySnapshot();
        return receipt as any;
      },
      stopVoiceMotion: async () => {
        await this.runtime.body.stopNonPluginMotion();
        this.pushBodySnapshot();
      },
      setExpression: (request: any) => {
        emitEvent({ type: "voice.expression", request }, { urgent: true });
        return { applied: true };
      },
      expressionResolver: {
        resolveWithDecision: (req: any) => this.runtime.decideVoiceExpressionWithJev(req),
        resolveWithSmallLlm: (req: any) => this.runtime.completeSidecarSmallLlm(req),
      },
      onUserSpeechStarted: ({ interruptedSpeaking }: { interruptedSpeaking: boolean }) => {
        emitEvent(
          { type: "voice.user_speech_started", interruptedSpeaking },
          { urgent: true },
        );
      },
      onWakeDetected: (event: any) => {
        this.runtime.wakeOrientation.onWakeDetected(event);
        this.petEngine().touch();
      },
      onConversationUpdated: (conversationId: string, messages: any) => {
        this.voiceMemoryObserver.observe(conversationId, messages);
        this.petEngine().observeMessages(messages);
      },
      onConversationActivity: () => {
        this.runtime.agent.touchVoiceConversation();
        this.petEngine().touch();
      },
      onSessionEnd: () => {
        emitEvent({ type: "voice.session_ended" }, { urgent: true });
        void this.voiceMemoryObserver.flush().catch(() => {});
        void this.runtime.wakeOrientation.preempt("voice_stop").catch(() => {});
        void this.runtime.body.stopNonPluginMotion().catch(() => {});
      },
      initialPluginContext: () => this.runtime.plugins.ambientVoiceContext(),
      pluginVoiceTools: () => this.runtime.plugins.voiceTools(),
      evaluateVoiceToolCall: (ctx: any) => this.runtime.plugins.evaluateVoiceToolCall(ctx),
      evaluateVoiceUserTurn: (text: string) => this.runtime.plugins.evaluateVoiceUserTurn(text),
      assembleVoiceTurn: (text: string) => this.runtime.plugins.assembleVoiceTurn(text),
      onState: (state: VoiceState) => {
        this.voiceState = state;
        emitEvent(
          {
            type: "voice.state",
            state,
            config: this.voice.configuration(),
          },
          { urgent: true, coalesceKey: "voice.state" },
        );
        if (state.phase !== "listening" && state.phase !== "speaking") {
          emitEvent(
            { type: "voice.audio_level", level: 0 },
            { urgent: false, coalesceKey: "voice.audio_level" },
          );
        }
      },
      onAudioLevel: (level: number) => {
        emitEvent(
          { type: "voice.audio_level", level },
          { urgent: false, coalesceKey: "voice.audio_level" },
        );
      },
    } as any);

    this.voiceState = this.voice.snapshot();

    this.wireInternalSubscriptions();
  }

  async initialize(): Promise<void> {
    await this.runtime.plugins.restorePackages();
    await this.runtime.plugins.startStartupPlugins();
    this.syncFastPathPacksAndIndex();
    void this.videoAccount.initialize().catch(() => {});
    this.startBackgroundWatchers();
    emitEvent(
      {
        type: "runtime.ready",
        uiSessionId: this.runtime.uiSessionId,
        installedPluginUis: this.installedPluginUis(),
      },
      { urgent: true },
    );
  }

  private actionSeq = 0;

  makeAction(): UserActionRef {
    const now = Date.now();
    return {
      event_id: `tap_${now}_${++this.actionSeq}`,
      ui_session_id: this.runtime.uiSessionId,
      kind: "tap",
      captured_at: new Date(now).toISOString(),
      expires_at: new Date(now + 10_000).toISOString(),
    };
  }

  installedPluginUis(): InstalledPluginUiEntry[] {
    return [...this.runtime.plugins.installedUiPackages()];
  }

  private wireInternalSubscriptions(): void {
    this.unsubs.push(
      this.runtime.updates.subscribe((snapshot) => {
        emitEvent({ type: "updates.changed", snapshot }, { urgent: true });
      }),
    );

    this.unsubs.push(
      this.runtime.plugins.subscribe((event) => {
        if (event.type === "auth_challenge" && typeof (event as any).url === "string") {
          emitEvent({ type: "ui.open_url", url: (event as any).url }, { urgent: true });
        }
        this.pushPluginsSnapshot();
      }),
    );

    this.unsubs.push(
      this.runtime.agent.history.subscribe((historyChanged) => {
        this.pushTasksActivity(historyChanged);
      }),
    );

    this.unsubs.push(
      this.runtime.agent.subscribeShellOutput((event) => {
        emitEvent({ type: "tasks.shell", event }, { urgent: false });
      }),
    );

    this.unsubs.push(
      this.runtime.workItems.subscribe((event) => {
        const items = this.runtime.workItems
          .list()
          .map((item) => this.runtime.workItems.get(item.id) ?? item);
        const selected = this.uiContext.selectedWorkItemId
          ? this.runtime.workItems.get(this.uiContext.selectedWorkItemId)
          : undefined;
        emitEvent(
          { type: "workItems.changed", items, selected },
          { urgent: true, coalesceKey: "workItems.changed" },
        );
        if (event.kind === "updated") {
          const item = this.runtime.workItems.get(event.workItemId);
          if (item && (item.state === "needs_user" || item.state === "done")) {
            const isNeedsUser = item.state === "needs_user";
            const summary =
              (isNeedsUser ? item.blocker || item.nextAction : item.summary) ||
              item.activities.at(-1)?.summary ||
              item.title;
            void this.runtime.proactive.submit({
              id: `work_item_${item.id}_${item.state}_${item.updatedAt}`,
              source: "work_item",
              category: isNeedsUser ? "approval_needed" : "task_result",
              contract: isNeedsUser ? "user_delegated" : "rule_watch",
              dedupeKey: `work_item:${item.id}:${item.state}`,
              title: item.title,
              rawSummary: summary,
              spokenCandidate: isNeedsUser
                ? `Work item ${item.title}  needs your confirmation: ${summary}`
                : `Work item ${item.title}  has completed: ${summary}`,
              contextReceipt: `[WorkItem ${item.id} (${item.state})] ${item.title}: ${summary}`,
              urgencyHint: isNeedsUser ? "high" : "normal",
              followUpExpected: isNeedsUser,
              expressionHint: isNeedsUser ? "task_warning" : "task_verified",
            });
          }
        }
      }),
    );

    this.unsubs.push(
      this.runtime.schedule.subscribeInteractions((event) => {
        if (event.type === "requested") {
          emitEvent(
            {
              type: "tasks.interaction",
              source: "schedule",
              taskId: event.taskId,
              interaction: event.interaction,
              ruleId: event.ruleId,
              ruleTitle: event.ruleTitle,
              runId: event.runId,
            },
            { urgent: true },
          );
        } else {
          emitEvent(
            {
              type: "tasks.interaction_resolved",
              taskId: event.taskId,
              requestId: event.interactionId,
            },
            { urgent: true },
          );
        }
      }),
    );

    this.unsubs.push(
      this.runtime.schedule.subscribeActivity((event) => {
        emitEvent(
          {
            type: "schedule.changed",
            snapshot: this.runtime.schedule.snapshotSync(),
            exactAlarm: this.runtime.schedule.exactAlarmStatus(),
          },
          { urgent: true, coalesceKey: "schedule.changed" },
        );
        if (event.kind === "run_settled" && (event as any).summary) {
          const safe = this.runtime.redactSecrets(String((event as any).summary));
          if ((event as any).importance === "silent") {
            this.voice.setContextNote(safe);
          } else {
            const title = String((event as any).title ?? "Schedule");
            void this.runtime.proactive.submit({
              id: `schedule_run_${event.runId ?? Date.now()}`,
              source: "schedule",
              category: "reminder",
              contract: "rule_watch",
              dedupeKey: `schedule:${event.ruleId ?? ""}:${event.runId ?? ""}`,
              title,
              rawSummary: safe,
              spokenCandidate: String((event as any).spokenSummary ?? safe),
              contextReceipt: `[Schedule ${title}] ${safe}`,
              urgencyHint: "normal",
              expressionHint: "task_verified",
            });
          }
        }
      }),
    );

    this.unsubs.push(
      this.runtime.agent.models.subscribeCatalog((snapshot) => {
        emitEvent(
          { type: "llm.catalog", snapshot },
          { urgent: true, coalesceKey: "llm.catalog" },
        );
      }),
    );

    this.unsubs.push(
      this.voice.subscribeCascadedModels((snapshot) => {
        emitEvent(
          { type: "voice.cascaded_models", snapshot },
          { urgent: false, coalesceKey: "voice.cascaded_models" },
        );
      }),
    );

    this.unsubs.push(
      this.voice.subscribeCascadedStageState((stage) => {
        emitEvent(
          { type: "voice.cascaded_stage", stage },
          { urgent: false, coalesceKey: "voice.cascaded_stage" },
        );
      }),
    );

    // Attach Proactive Foreground Bridge directly inside VM #2.
    this.runtime.proactive.attachForegroundBridge({
      isForegroundActive: () => this.uiContext.lifecycle === "active",
      voicePhase: () => this.voice.snapshot().phase,
      voicePurpose: () => this.voice.snapshot().purpose,
      exclusiveStagePluginId: () =>
        this.runtime.plugins.activeStagePresentation()?.pluginId ?? null,
      announceProactive: (request: any) => this.voice.announceProactive(request),
      recordContext: (note: string, syncActiveSession?: boolean) =>
        this.voice.setContextNote(note, syncActiveSession),
      showVisual: ({ title, body }: { title: string; body: string }) => {
        emitEvent({ type: "proactive.visual", title, body }, { urgent: true });
      },
    } as any);

    // Attach Plugin AI Voice Bridge directly inside VM #2.
    this.runtime.plugins.setAiBridge({
      prepareBroadcast: (pluginId, opts) => this.voice.prepareBroadcast(pluginId, opts),
      releaseBroadcast: (pluginId) => this.voice.releaseBroadcast(pluginId),
      speak: (opts) => this.voice.speak(opts),
      listenUntil: (deadlineMs, signal, onTranscript, pluginId) =>
        this.voice.listenUntil(deadlineMs, signal, onTranscript, pluginId),
      onVoiceContextUpdated: (summaryPrompt) =>
        this.voice.setPluginContext(summaryPrompt, true),
      onVoiceToolsUpdated: () => this.voice.refreshPluginVoiceTools(),
      onFastPathPacksChanged: () => this.syncFastPathPacksAndIndex(),
    });
  }

  private syncFastPathIndex(): void {
    if (this.closed) return;
    const homeIndex = this.runtime.home.raw.getSemanticIndex();
    this.intentRouter.setHomeSemanticIndex(homeIndex);
  }

  private syncFastPathPacksAndIndex(): void {
    if (this.closed) return;
    this.intentRouter.syncPluginPacks(this.runtime.plugins.fastPathDomainPacks());
    this.syncFastPathIndex();
  }

  private createCoreHomeFastPathPack(): FastPathDomainPack {
    const projectEntities = (homeIndex: HomeSemanticIndex): FastPathEntitySpec[] =>
      homeIndex.entries.map((entry) => ({
        entityId: entry.controls[0]?.entityId ?? entry.applianceId,
        applianceId: entry.applianceId,
        name: entry.name,
        aliases: entry.aliases,
        room: entry.inferredRoom ?? entry.assignedRoom,
        roomAliases: entry.roomAliases,
        domain: entry.controls[0]?.domain ?? entry.semanticCategory,
        semanticCategory: entry.semanticCategory,
        riskTier: entry.riskTier,
        controls: entry.controls.map((c) => {
          const p = c.primitive;
          return {
            id: c.controlId,
            kind: c.kind,
            tier: c.tier,
            label: c.label,
            ...(p.kind === "range"
              ? { min: p.min, max: p.max, step: p.step, ...(p.unit ? { unit: p.unit } : {}) }
              : {}),
            ...(p.kind === "choice"
              ? { options: p.options.map((o) => ({ value: o.value, label: o.label })) }
              : {}),
          };
        }),
      }));

    return {
      packId: "home",
      version: "1.0.0",
      domain: "home",
      entities: () => projectEntities(this.runtime.home.raw.getSemanticIndex()),
      executeFastPath: async (match) => {
        const rawHome = this.runtime.home.raw;
        if (rawHome.configuration().mode === "disabled" || this.runtime.home.isLoginPending) {
          return {
            attemptedWrite: false,
            handled: false,
            stage: "home.fastpath",
            code: "ERR_HOME_UNAVAILABLE",
            reason: "Home runtime is disabled or login is pending",
          };
        }
        let conn = rawHome.connection();
        if (!conn.connectionId) {
          conn = await rawHome.connect();
        }
        if (!conn.connectionId) {
          return {
            attemptedWrite: false,
            handled: false,
            stage: "home.fastpath",
            code: "ERR_HOME_NOT_CONNECTED",
            reason: "Home connection unavailable",
          };
        }
        const canDispatch = () =>
          !match.signal.aborted &&
          !this.closed &&
          this.voice.isFastPathGenerationCurrent(match.generation);
        if (!canDispatch()) {
          return {
            attemptedWrite: false,
            handled: false,
            stage: "home.fastpath",
            code: "ERR_FASTPATH_STALE_GENERATION",
            reason: "Voice audio generation invalidated before dispatch",
          };
        }

        const requestId = `fp_${match.generation}_${Date.now()}_${randomUUID().slice(0, 8)}`;
        if (match.intentId === "room_batch") {
          const idx = rawHome.getSemanticIndex();
          const targetEntry =
            idx.byEntityId.get(match.entityId) ?? idx.byApplianceId.get(match.entityId);
          const room = targetEntry?.inferredRoom ?? targetEntry?.assignedRoom ?? "";
          if (!room) {
            return {
              attemptedWrite: false,
              handled: false,
              stage: "home.fastpath.room_batch",
              code: "ERR_ROOM_UNKNOWN",
              reason: "Cannot determine target room for room_batch",
            };
          }
          const batchVal = typeof match.value === "boolean" ? match.value : false;
          const batchRes = await rawHome.controlRoomBatch(
            room,
            { value: batchVal, category: "all" },
            (entityId, i) => ({
              connectionId: conn.connectionId!,
              requestId: `${requestId}_${i}_${entityId}`.slice(0, 150),
              canDispatch,
            }),
          );
          const anyApplied = batchRes.results.some(
            (r) => r.status === "applied" || r.status === "noop",
          );
          const anyFailed = batchRes.results.some((r) => r.status === "failed");
          return {
            attemptedWrite: batchRes.executedCount > 0,
            handled: !anyFailed && anyApplied,
            spokenReply: anyFailed
              ? `${room} some devices failed to execute`
              : `Done, I ${batchVal ? "turned on " : "turned off "}${room}devices`,
            receipt: batchRes,
          };
        }

        const controlId = match.controlId ?? "power";
        let targetValue = match.value;
        if (
          (match.intentId === "step_up" || match.intentId === "step_down") &&
          targetValue === null
        ) {
          const idx = rawHome.getSemanticIndex();
          const entry =
            idx.byEntityId.get(match.entityId) ?? idx.byApplianceId.get(match.entityId);
          const ctrlEntry = entry?.controls.find((c) => c.controlId === controlId);
          const prim = ctrlEntry?.primitive;
          const dir = match.intentId === "step_up" ? 1 : -1;
          if (prim?.kind === "range" && typeof prim.value === "number" && Number.isFinite(prim.value)) {
            const min = prim.min ?? -Infinity;
            const max = prim.max ?? Infinity;
            const step = prim.step && prim.step > 0 ? prim.step : 1;
            const span = Number.isFinite(min) && Number.isFinite(max) ? max - min : 0;
            const delta =
              span > 20 ? Math.max(step, Math.round((span * 0.15) / step) * step) : step;
            const nextVal = Math.min(max, Math.max(min, prim.value + dir * delta));
            targetValue = Math.round(nextVal * 1_000) / 1_000;
          } else if (
            prim?.kind === "choice" &&
            Array.isArray(prim.options) &&
            prim.options.length >= 2 &&
            prim.currentValue !== null &&
            prim.currentValue !== undefined
          ) {
            const curStr = String(prim.currentValue);
            const curIdx = prim.options.findIndex(
              (o) => String(o.value) === curStr || o.label === curStr,
            );
            if (curIdx >= 0) {
              const nextIdx = Math.min(prim.options.length - 1, Math.max(0, curIdx + dir));
              targetValue = prim.options[nextIdx]!.value;
            }
          }
          if (targetValue === null) {
            return {
              attemptedWrite: false,
              handled: false,
              stage: "home.fastpath.step",
              code: "ERR_CURRENT_VALUE_UNKNOWN",
              reason: `Cannot compute relative ${match.intentId} without current state for ${match.entityId}:${controlId}`,
            };
          }
        }
        try {
          const res = await rawHome.controlPrimitive(
            match.entityId,
            controlId,
            targetValue,
            {
              connectionId: conn.connectionId,
              requestId,
              canDispatch,
            },
          );
          const verified = res.receipt.status === "verified";
          const diagError = (
            res.receipt.diagnostics as
              | { error?: { stage?: string; code?: string; reason?: string } }
              | undefined
          )?.error;
          const idx = rawHome.getSemanticIndex();
          const entry =
            idx.byEntityId.get(match.entityId) ?? idx.byApplianceId.get(match.entityId);
          const label = entry?.name ?? "devices";
          const spokenReply = verified
            ? typeof res.actualTargetValue === "boolean"
              ? `Done, I ${res.actualTargetValue ? "turned on " : "turned off "}${label}`
              : res.actualTargetValue !== null
                ? `Done, set ${label} to ${res.actualTargetValue}`
                : `Done, executed ${label}`
            : `Operation not confirmed: ${diagError?.reason ?? res.receipt.reason_code ?? "please check the device state"}`;
          return {
            attemptedWrite: true,
            handled: verified,
            spokenReply,
            receipt: res.receipt,
            ...(diagError?.stage ? { stage: diagError.stage } : {}),
            ...(diagError?.code ? { code: diagError.code } : {}),
            ...(diagError?.reason ? { reason: diagError.reason } : {}),
          };
        } catch (error) {
          const errObj = error as {
            stage?: string;
            code?: string;
            reason?: string;
            message?: string;
          };
          const stage = errObj?.stage ?? "home.control_primitive";
          const code = errObj?.code ?? errObj?.message ?? "ERR_HOME_CONTROL_FAILED";
          const reason = errObj?.reason ?? errObj?.message ?? String(error);
          const preWrite =
            stage === "home.command_conversion" ||
            stage === "home.risk_guard" ||
            stage === "home.dispatch" ||
            code === "home_target_not_found" ||
            code === "home_target_ambiguous" ||
            code === "home_control_not_found" ||
            code === "home_control_forbidden" ||
            code === "home_control_requires_confirmation" ||
            code === "home_connection_changed" ||
            code === "home_action_cancelled";
          return {
            attemptedWrite: !preWrite,
            handled: false,
            ...(preWrite ? {} : { spokenReply: `Device control failed: ${reason}` }),
            receipt: { stage, code, reason },
            stage,
            code,
            reason,
          };
        }
      },
    };
  }

  private startBackgroundWatchers(): void {
    // Monitor body dock status inside VM #2 and emit only on change (eliminates UI 250ms polling).
    this.bodyWatchTimer = setInterval(() => {
      if (this.closed) return;
      const status = this.runtime.body.status();
      const docked = Boolean((status as any).docked ?? (status as any).isDocked);
      if (this.lastDocked !== undefined && this.lastDocked !== docked) {
        emitEvent({ type: "body.dock_changed", docked }, { urgent: true });
        try {
          this.voice.playDockCue(docked);
        } catch {}
      }
      this.lastDocked = docked;
      if (this.uiContext.activeSpace === "body" || (status as any).connected) {
        emitEvent(
          {
            type: "body.changed",
            configuration: this.runtime.body.configuration(),
            status,
          },
          { urgent: false, coalesceKey: "body.changed" },
        );
      }
    }, 350);

    if (this.runtime.plugins.watchesDevelopmentPackages) {
      this.devCatalogTimer = setInterval(() => {
        if (this.closed) return;
        void this.runtime.plugins.refreshCatalog().catch(() => {});
      }, 2000);
    }
  }

  pushPluginsSnapshot(): void {
    emitEvent(
      {
        type: "plugins.state_changed",
        snapshots: this.runtime.plugins.snapshots(),
        permissions: [],
        activeStage: this.runtime.plugins.activeStagePresentation(),
        resumableStage: this.runtime.plugins.resumableStage(),
      },
      { urgent: true, coalesceKey: "plugins.state_changed" },
    );
  }

  pushTasksActivity(historyChanged: boolean): void {
    const activeTasks = this.runtime.agent.activeTasks();
    const page = historyChanged
      ? this.runtime.agent.history.page(this.uiContext.taskPageOffset)
      : undefined;
    const selectedTask = this.uiContext.selectedTaskId
      ? this.runtime.agent.history.details(this.uiContext.selectedTaskId)
      : undefined;
    emitEvent(
      {
        type: "tasks.activity",
        historyChanged,
        activeTasks,
        ...(page ? { page } : {}),
        ...(selectedTask ? { selectedTask } : {}),
      },
      { urgent: false, coalesceKey: "tasks.activity" },
    );
  }

  pushBodySnapshot(): void {
    emitEvent(
      {
        type: "body.changed",
        configuration: this.runtime.body.configuration(),
        status: this.runtime.body.status(),
      },
      { urgent: true, coalesceKey: "body.changed" },
    );
  }

  async pushHomeSnapshot(refreshDashboard = false): Promise<void> {
    const dashboard = refreshDashboard
      ? await this.runtime.home.dashboard(this.uiContext.locale).catch(() =>
          this.runtime.home.cachedDashboard(this.uiContext.locale),
        )
      : this.runtime.home.cachedDashboard(this.uiContext.locale);
    emitEvent(
      {
        type: "home.changed",
        configuration: this.runtime.home.configuration(),
        connection: this.runtime.home.connection(),
        dashboard,
      },
      { urgent: true, coalesceKey: "home.changed" },
    );
  }

  syncUiContext(patch: Partial<WorkerUiContextState>): void {
    const prevLifecycle = this.uiContext.lifecycle;
    Object.assign(this.uiContext, patch);
    if (patch.lifecycle !== undefined && patch.lifecycle !== prevLifecycle) {
      const active = patch.lifecycle === "active";
      this.runtime.body.setForegroundActive(active);
      this.runtime.plugins.setDeviceCameraForegroundActive(active);
      this.runtime.plugins.setDeviceMotionForegroundActive(active);
      this.runtime.plugins.setLanRoomForegroundActive(active);
      this.runtime.plugins.setForegroundActive(active);
      this.runtime.schedule.setForegroundActive(active);
      if (active) {
        this.pushBodySnapshot();
        void this.runtime.updates.onForegroundResumed().catch(() => {});
        if (!this.runtime.home.isLoginPending && !this.uiContext.homeLoggingIn) {
          void this.runtime.home.raw
            .warmUp()
            .then(() => this.syncFastPathIndex())
            .catch(() => {});
        }
      } else {
        // Layer 1 stops immediately on background; Layer 2/3 tasks keep running under native keep-alive!
        void Promise.resolve(this.voice.stop()).catch(() => {});
        void Promise.resolve(this.runtime.body.stopNonPluginMotion()).catch(() => {});
      }
    }
  }

  buildHydration(): RuntimeHydrationPayload {
    return {
      uiSessionId: this.runtime.uiSessionId,
      watchesDevelopmentPackages: this.runtime.plugins.watchesDevelopmentPackages,
      installedPluginUis: this.installedPluginUis(),
      plugins: this.runtime.plugins.snapshots(),
      activeStage: this.runtime.plugins.activeStagePresentation(),
      resumableStage: this.runtime.plugins.resumableStage(),
      llmCatalog: this.runtime.agent.models.snapshot(),
      decision: this.runtime.decision.snapshot(),
      memoryDream: this.runtime.agent.memoryDreamSettings(),
      petSettings: this.petSettingsState(),
      activeTasks: this.runtime.agent.activeTasks(),
      taskPage: this.runtime.agent.history.page(this.uiContext.taskPageOffset),
      workItems: this.runtime.workItems
        .list()
        .map((item) => this.runtime.workItems.get(item.id) ?? item),
      schedule: this.runtime.schedule.snapshotSync(),
      scheduleExactAlarm: this.runtime.schedule.exactAlarmStatus(),
      pendingInteractions: this.runtime.schedule.pendingInteractions(),
      homeConfiguration: this.runtime.home.configuration(),
      homeConnection: this.runtime.home.connection(),
      homeDashboard: this.runtime.home.cachedDashboard(this.uiContext.locale),
      bodyConfiguration: this.runtime.body.configuration(),
      bodyStatus: this.runtime.body.status(),
      voiceState: this.voice.snapshot(),
      voiceConfig: this.voice.configuration(),
      cascadedConfig: this.voice.cascadedConfigSnapshot(),
      cascadedModels: this.voice.cascadedModelsStatus(),
      appUpdate: this.runtime.updates.snapshot(),
      videoLogin: this.videoLogin,
      videoAuth: this.videoAuth,
      systemPermissions: {
        calendar: this.calendarHost.permissionStatus(),
        notification: this.scheduleHost.permissionStatus(),
        camera: this.deviceCameraHost.permission(),
      },
      toolInventory: {
        voice: this.voice.toolInventory().tools,
        foreground: this.runtime.agent.taskToolInventory(true).tools,
        background: this.runtime.agent.taskToolInventory(false).tools,
      },
    };
  }

  async openUiUrl(url: string): Promise<void> {
    await requestUiModal("ui.openUrl", { url });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.bodyWatchTimer) clearInterval(this.bodyWatchTimer);
    if (this.devCatalogTimer) clearInterval(this.devCatalogTimer);
    for (const unsub of this.unsubs.splice(0)) {
      try {
        unsub();
      } catch {}
    }
    await Promise.resolve(this.voice.stop()).catch(() => {});
    await this.runtime.close().catch(() => {});
  }
}

export { isWithinQuietHours };
