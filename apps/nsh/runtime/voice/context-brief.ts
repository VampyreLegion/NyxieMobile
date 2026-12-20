import fs from "node:fs";
import path from "node:path";
import { parseMemoryIndex } from "../agent/memory.js";
import type { VoiceTaskStatusSnapshot } from "./types.js";

const DEFAULT_LEDGER_MAX_ENTRIES = 6;
const DEFAULT_LEDGER_MAX_CHARS = 2_400;
const MEMORY_EXCERPT_MAX_LINES = 30;
const MEMORY_EXCERPT_MAX_CHARS = 1_000;
const MAX_SCHEDULE_ITEMS = 5;
const MAX_TASK_ITEMS = 5;
const MAX_AMBIENT_CHARS = 4_000;

const TASK_RECEIPT_KEY_RE = /^\[Background Task Receipt \(([^,\)]+),/;
const SCHEDULE_RECEIPT_KEY_RE = /^\[Scheduled Task:\s*([^\]]+)\]/;

function extractNoteKey(note: string): string {
  const taskMatch = TASK_RECEIPT_KEY_RE.exec(note);
  if (taskMatch?.[1]) return `task:${taskMatch[1].trim()}`;
  const scheduleMatch = SCHEDULE_RECEIPT_KEY_RE.exec(note);
  if (scheduleMatch?.[1]) return `schedule:${scheduleMatch[1].trim()}`;
  return `raw:${note.slice(0, 120)}`;
}

/**
 * Bounded multi-fact receipt ledger for foreground voice sessions.
 * Replaces single-string overwrite semantics so completing task B does not
 * erase the voice assistant's awareness of task A or recent scheduled events.
 */
export class VoiceContextLedger {
  private readonly entries: Array<{ key: string; text: string }> = [];

  constructor(
    private readonly maxEntries = DEFAULT_LEDGER_MAX_ENTRIES,
    private readonly maxChars = DEFAULT_LEDGER_MAX_CHARS,
  ) {}

  record(note: string): string {
    const trimmed = note.trim();
    if (!trimmed) return this.render();
    const key = extractNoteKey(trimmed);
    const existingIndex = this.entries.findIndex((entry) => entry.key === key);
    if (existingIndex >= 0) {
      this.entries.splice(existingIndex, 1);
    }
    this.entries.push({ key, text: trimmed });
    while (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }
    this.trimToBudget();
    return this.render();
  }

  clear(): void {
    this.entries.length = 0;
  }

  size(): number {
    return this.entries.length;
  }

  render(): string {
    if (this.entries.length === 0) return "";
    return this.entries.map((entry) => entry.text).join("\n\n");
  }

  private trimToBudget(): void {
    let total = this.entries.reduce((sum, entry) => sum + entry.text.length, 0);
    while (total > this.maxChars && this.entries.length > 1) {
      const removed = this.entries.shift()!;
      total -= removed.text.length;
    }
  }
}

export interface AmbientScheduleItem {
  readonly title: string;
  readonly when?: string;
}

export interface AmbientHomeDeviceItem {
  readonly name: string;
  readonly room?: string;
  readonly simulation?: boolean;
}

export interface VoiceAmbientContextSnapshot {
  readonly now?: Date;
  readonly isQuietHours?: boolean;
  readonly bodyConnected?: boolean;
  readonly memoryBody?: string;
  readonly tasks?: readonly VoiceTaskStatusSnapshot[];
  readonly schedules?: readonly AmbientScheduleItem[];
  readonly homeDevices?: readonly AmbientHomeDeviceItem[];
}

const WEEKDAYS_ZH = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function dayPeriodZh(hour: number): string {
  if (hour < 6) return "early morning";
  if (hour < 11) return "morning";
  if (hour < 14) return "midday";
  if (hour < 18) return "afternoon";
  if (hour < 23) return "evening";
  return "late night";
}

function formatLocalTimestamp(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  const weekday = WEEKDAYS_ZH[date.getDay()] ?? "";
  return `${year}-${month}-${day} ${weekday} ${hour}:${minute}（${dayPeriodZh(date.getHours())}）`;
}

/**
 * Reads a compact excerpt of `memory.md` (without YAML frontmatter) synchronously
 * for low-latency voice session startup. Returns empty string if no memory exists yet.
 */
export function readPersonalMemoryExcerpt(
  stateDirectory: string,
  maxLines = MEMORY_EXCERPT_MAX_LINES,
  maxChars = MEMORY_EXCERPT_MAX_CHARS,
): string {
  const indexPath = path.join(stateDirectory, "memory", "memory.md");
  let raw: string;
  try {
    raw = fs.readFileSync(indexPath, "utf8");
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code !== "ENOENT") {
      console.warn("Personal memory read failed", {
        stage: "agent.memory.readIndex",
        code: err.code,
        reason: err.message,
      });
    }
    return "";
  }
  const { body } = parseMemoryIndex(raw);
  if (!body.trim()) return "";
  const lines = body
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
    .slice(0, maxLines);
  const kept: string[] = [];
  let chars = 0;
  for (const line of lines) {
    if (kept.length > 0 && chars + line.length + 1 > maxChars) break;
    kept.push(line);
    chars += line.length + 1;
  }
  return kept.join("\n").trim();
}

function formatTaskLine(task: VoiceTaskStatusSnapshot): string {
  const stateLabel: Record<VoiceTaskStatusSnapshot["state"], string> = {
    running: "running",
    queued: "queued",
    waiting_user: "waiting for screen confirmation",
    completed: "completed",
    failed: "failed",
    cancelled: "cancelled",
  };
  const prompt = task.prompt.replace(/\s+/g, " ").trim().slice(0, 60);
  const detail = (task.answer ?? task.error ?? task.latestSummary)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);
  return `- [${stateLabel[task.state]}] ${prompt}${detail ? ` -> ${detail}` : ""}`;
}

function compactDeviceLabel(name: string): string {
  return name.replace(/\s+/g, " ").trim();
}

function formatHomeOverview(devices: readonly AmbientHomeDeviceItem[]): string {
  const realDevices = devices.filter((d) => !d.simulation);
  const activeDevices = realDevices.length > 0 ? realDevices : devices;
  if (activeDevices.length === 0) return "";
  const byRoom = new Map<string, string[]>();
  for (const device of activeDevices) {
    const room = device.room?.trim() || "Unzoned";
    const label = compactDeviceLabel(device.name);
    if (!label) continue;
    const list = byRoom.get(room) ?? [];
    if (!list.includes(label)) list.push(label);
    byRoom.set(room, list);
  }
  const summary = Array.from(byRoom.entries())
    .map(([room, names]) => `${room}：${names.join("、")}`)
    .join("；");
  return `${summary} (${activeDevices.length} devices; still confirm via tool receipts before control)`;
}

/**
 * Formats a compact, token-budgeted situational brief injected into both Live
 * and Cascaded voice sessions so LOOI wakes up aware of time, personal memory,
 * active/recent tasks, upcoming schedules, and known home layout.
 */
export function buildVoiceAmbientContext(snapshot: VoiceAmbientContextSnapshot): string {
  const now = snapshot.now ?? new Date();
  const sections: string[] = [];

  const statusTags = [
    `Current time: ${formatLocalTimestamp(now)}`,
    snapshot.isQuietHours ? "Quiet hours are active" : "",
    snapshot.bodyConnected ? "LOOI dock is connected" : "",
  ].filter(Boolean);
  sections.push(statusTags.join("；"));

  const memory = snapshot.memoryBody?.trim();
  if (memory) {
    sections.push(`User long-term memory (known directly; don't re-ask):\n${memory}`);
  }

  const tasks = (snapshot.tasks ?? []).slice(0, MAX_TASK_ITEMS);
  if (tasks.length > 0) {
    sections.push(`Background task status:\n${tasks.map(formatTaskLine).join("\n")}`);
  }

  const schedules = (snapshot.schedules ?? []).slice(0, MAX_SCHEDULE_ITEMS);
  if (schedules.length > 0) {
    const lines = schedules.map((item) =>
      item.when ? `- ${item.title}（${item.when}）` : `- ${item.title}`,
    );
    sections.push(`Active upcoming reminders/schedules:\n${lines.join("\n")}`);
  }

  const homeSummary = snapshot.homeDevices?.length
    ? formatHomeOverview(snapshot.homeDevices)
    : "";
  if (homeSummary) {
    sections.push(`Known home-device overview (reference only; call home tools for control):\n${homeSummary}`);
  }

  const rendered = `[Current Situational Context]\n${sections.join("\n\n")}`;
  return rendered.length > MAX_AMBIENT_CHARS
    ? `${rendered.slice(0, MAX_AMBIENT_CHARS - 1)}…`
    : rendered;
}
