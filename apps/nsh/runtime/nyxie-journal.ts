/**
 * NyxieJournal — a private diary on the device.
 *
 * Observations, moods, milestones and curated headlines are appended as JSONL
 * next to the workout ledger. The voice stack can read it back ("what's on your
 * mind?") and future UI surfaces can render it as a real journal page.
 */

export interface JournalEntry {
  ts: number;
  kind: string;
  text: string;
}

export class NyxieJournal {
  private entries: JournalEntry[] = [];

  constructor(private readonly appendLine: (line: string) => void) {}

  write(kind: string, text: string): void {
    const entry: JournalEntry = { ts: Date.now(), kind, text: text.trim() };
    if (!entry.text) return;
    this.entries.push(entry);
    if (this.entries.length > 200) this.entries.splice(0, this.entries.length - 200);
    try {
      this.appendLine(JSON.stringify(entry));
    } catch {
      /* keep in-memory copy even if disk refuses */
    }
  }

  /** True when an entry of this kind exists within the given window. */
  latestKindWithin(kind: string, windowMs: number): boolean {
    const cutoff = Date.now() - windowMs;
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      const e = this.entries[i];
      if (e.ts < cutoff) break;
      if (e.kind === kind) return true;
    }
    return false;
  }

  /** Load persisted journal on boot (best-effort, newest `max` entries). */
  hydrate(lines: string[]): void {
    for (const line of lines) {
      try {
        const e = JSON.parse(line) as JournalEntry;
        if (e && typeof e.ts === "number" && typeof e.kind === "string") this.entries.push(e);
      } catch {
        /* skip malformed line */
      }
    }
    if (this.entries.length > 200) this.entries.splice(0, this.entries.length - 200);
  }

  recent(limit = 8): JournalEntry[] {
    return this.entries.slice(-Math.max(1, Math.min(limit, 50)));
  }

  /** Journal digest for voice tools: newest-first readable lines. */
  read(limit = 8): string {
    const rows = this.recent(limit);
    if (rows.length === 0) return "The journal is still empty.";
    return rows
      .reverse()
      .map(e => `${new Date(e.ts).toLocaleString("en-GB", { hour12: false })} [${e.kind}] ${e.text}`)
      .join("\n");
  }
}
