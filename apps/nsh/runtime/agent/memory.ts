import fs from "node:fs";
import path from "node:path";

const maxBytes = 150 * 1024;
const maxLines = 200;
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?\r?\n)?---(?:\r?\n|$)/;
const INDEX_DATE_PREFIX_RE = /^(?:-\s+)?\d{4}-\d{2}-\d{2}(?:\s+|$)/;
const INDEX_GUIDE_PREFIX = "One fact or index per line, newest first.";

export function formatLocalDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isMemoryIndexPath(relative: string): boolean {
  return relative.trim().toLowerCase() === "memory.md";
}

export function memoryIndexHeader(directory: string, updated: string): string {
  return [
    "---",
    `updated: ${updated}`,
    "---",
    `${INDEX_GUIDE_PREFIX}Detailed notes live in ${directory}/<category>/<topic>.md (pass relative paths via the memory tool).`,
  ].join("\n");
}

function parseYamlFields(block: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const line of block.split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key && value) fields[key] = value;
  }
  return fields;
}

export function stripLeadingFrontmatter(raw: string): string {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = FRONTMATTER_RE.exec(normalized);
  return match ? normalized.slice(match[0].length) : normalized;
}

export function parseMemoryIndex(raw: string): { updated?: string; body: string } {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = FRONTMATTER_RE.exec(normalized);
  if (!match) {
    return { body: normalized.trim() };
  }
  const fields = parseYamlFields(match[1] ?? "");
  let rest = normalized.slice(match[0].length);
  const firstNewline = rest.indexOf("\n");
  const firstLine = firstNewline >= 0 ? rest.slice(0, firstNewline) : rest;
  if (firstLine.startsWith(INDEX_GUIDE_PREFIX)) {
    rest = firstNewline >= 0 ? rest.slice(firstNewline + 1) : "";
  }
  return {
    ...(fields.updated ? { updated: fields.updated } : {}),
    body: rest.replace(/^\n+/, "").replace(/\n+$/, ""),
  };
}

export function formatMemoryIndex(directory: string, updated: string, body: string): string {
  const header = memoryIndexHeader(directory, updated);
  const trimmedBody = body.replace(/^\n+/, "").replace(/\n+$/, "");
  return trimmedBody ? `${header}\n\n${trimmedBody}\n` : `${header}\n`;
}

export function stampIndexLine(line: string, today: string): string {
  const trimmed = line.trim();
  if (!trimmed) return "";
  const cleaned = trimmed.replace(INDEX_DATE_PREFIX_RE, "").trim();
  return cleaned ? `${today} ${cleaned}` : "";
}

export function stripMemoryDatePrefix(line: string): string {
  return line.replace(INDEX_DATE_PREFIX_RE, "").trim();
}

export interface PersonalMemoryReplacement {
  /** 1-based line index from the numbered memory snapshot shown to the extractor. */
  readonly index: number;
  readonly fact: string;
}

export interface PersonalMemoryMutationInput {
  readonly add?: readonly string[];
  readonly replace?: readonly PersonalMemoryReplacement[];
  /** 1-based line indices to delete precisely without fuzzy substring collisions. */
  readonly remove?: readonly number[];
}

export interface PersonalMemoryMutationResult {
  readonly added: string[];
  readonly replaced: Array<{ readonly index: number; readonly previous: string; readonly next: string }>;
  readonly removed: string[];
  readonly totalEntries: number;
  readonly changed: boolean;
}

const MAX_MEMORY_FACT_CHARS = 240;

/**
 * Reads numbered personal memory lines (1-based index) from `memory/memory.md`
 * so the sidecar extractor can target exact lines for `replace` / `remove`.
 */
export function readNumberedMemoryLines(
  stateDirectory: string,
  maxLines = 40,
): Array<{ readonly index: number; readonly line: string }> {
  const indexPath = path.join(stateDirectory, "memory", "memory.md");
  let raw: string;
  try {
    raw = fs.readFileSync(indexPath, "utf8");
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code !== "ENOENT") {
      throw Object.assign(err, { stage: "agent.memory.readIndex" });
    }
    return [];
  }
  const parsed = parseMemoryIndex(raw);
  if (!parsed.body.trim()) return [];
  return parsed.body
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, maxLines)
    .map((line, idx) => ({ index: idx + 1, line }));
}

/**
 * Atomically applies exact line-indexed `replace` / `remove` and deduplicated `add`
 * mutations to `memory/memory.md`. Eliminates fuzzy substring deletion collisions
 * and merges refined preferences in place instead of accumulating duplicate fragments.
 */
export function applyPersonalMemoryMutations(
  stateDirectory: string,
  mutations: PersonalMemoryMutationInput,
  options?: { now?: () => Date },
): PersonalMemoryMutationResult {
  const now = options?.now ?? (() => new Date());
  const today = formatLocalDate(now());
  const directory = path.join(stateDirectory, "memory");
  let raw: string;
  let indexPath: string;
  try {
    indexPath = ensureMemoryIndexFile(directory, now);
    raw = fs.readFileSync(indexPath, "utf8");
  } catch (error) {
    throw Object.assign(error as Error, { stage: "agent.memory.readIndex" });
  }
  const parsed = parseMemoryIndex(raw);
  const originalLines = parsed.body
    ? parsed.body
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
    : [];

  const removeSet = new Set<number>();
  for (const idx of mutations.remove ?? []) {
    if (Number.isInteger(idx) && idx >= 1 && idx <= originalLines.length) {
      removeSet.add(idx);
    }
  }

  const replaceMap = new Map<number, string>();
  for (const entry of mutations.replace ?? []) {
    if (
      !Number.isInteger(entry.index) ||
      entry.index < 1 ||
      entry.index > originalLines.length ||
      removeSet.has(entry.index)
    ) {
      continue;
    }
    const cleaned = entry.fact.replace(/\s+/g, " ").trim();
    if (!cleaned || cleaned.length > MAX_MEMORY_FACT_CHARS) continue;
    const stamped = stampIndexLine(cleaned, today);
    if (!stamped || !stripMemoryDatePrefix(stamped)) continue;
    replaceMap.set(entry.index, stamped);
  }

  const removed: string[] = [];
  const replaced: Array<{ readonly index: number; readonly previous: string; readonly next: string }> = [];
  const lines: string[] = [];
  for (let i = 0; i < originalLines.length; i += 1) {
    const oneBased = i + 1;
    const prev = originalLines[i]!;
    if (removeSet.has(oneBased)) {
      removed.push(prev);
      continue;
    }
    const next = replaceMap.get(oneBased);
    if (next) {
      if (stripMemoryDatePrefix(next).toLowerCase() !== stripMemoryDatePrefix(prev).toLowerCase()) {
        replaced.push({ index: oneBased, previous: prev, next });
        lines.push(next);
      } else {
        lines.push(prev);
      }
      continue;
    }
    lines.push(prev);
  }

  const added: string[] = [];
  const addFacts = (mutations.add ?? [])
    .map((item) => item.replace(/\s+/g, " ").trim())
    .filter((item) => item.length > 0 && item.length <= MAX_MEMORY_FACT_CHARS);
  for (let i = addFacts.length - 1; i >= 0; i -= 1) {
    const stamped = stampIndexLine(addFacts[i]!, today);
    const bodyKey = stripMemoryDatePrefix(stamped).toLowerCase();
    if (!stamped || !bodyKey) continue;
    const existingIdx = lines.findIndex(
      (line) => stripMemoryDatePrefix(line).toLowerCase() === bodyKey,
    );
    if (existingIdx >= 0) continue;
    lines.unshift(stamped);
    added.unshift(stamped);
  }

  const changed = removed.length > 0 || replaced.length > 0 || added.length > 0;
  if (changed) {
    try {
      fs.writeFileSync(indexPath, formatMemoryIndex(directory, today, lines.join("\n")), "utf8");
    } catch (error) {
      throw Object.assign(error as Error, { stage: "agent.memory.writeIndex" });
    }
  }
  return {
    added,
    replaced,
    removed,
    totalEntries: lines.length,
    changed,
  };
}

export function parseTopicDocument(raw: string): {
  created?: string;
  updated?: string;
  body: string;
} {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = FRONTMATTER_RE.exec(normalized);
  if (!match) {
    return { body: normalized };
  }
  const fields = parseYamlFields(match[1] ?? "");
  return {
    ...(fields.created ? { created: fields.created } : {}),
    ...(fields.updated ? { updated: fields.updated } : {}),
    body: normalized.slice(match[0].length),
  };
}

export function formatTopicDocument(
  dates: { created: string; updated: string },
  body: string,
): string {
  const normalizedBody = body.replace(/\r\n/g, "\n").replace(/^\n+/, "");
  const header = [
    "---",
    `created: ${dates.created}`,
    `updated: ${dates.updated}`,
    "---",
  ].join("\n");
  if (!normalizedBody) return `${header}\n`;
  return normalizedBody.endsWith("\n") ? `${header}\n${normalizedBody}` : `${header}\n${normalizedBody}\n`;
}

export function memoryPath(root: string, relative: string) {
  if (relative !== relative.trim()) {
    throw Object.assign(new Error(`Memory path must not contain surrounding whitespace: ${relative}`), { code: "EINVAL" });
  }
  const normalized = isMemoryIndexPath(relative) ? "memory.md" : relative;
  const parts = normalized === "." ? [] : normalized.split("/");
  if (parts.some(part => !part || part === ".." || part === "." || part.includes("\\"))) {
    throw Object.assign(new Error(`A path relative to the memory directory is required: ${relative}`), { code: "EINVAL" });
  }
  let current = root;
  for (const part of ["", ...parts]) {
    current = path.join(current, part);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) {
        throw Object.assign(new Error(`Memory path contains a symlink: ${current}`), { code: "ELOOP" });
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return current;
}

export function ensureMemoryIndexFile(
  directory: string,
  now: () => Date = () => new Date(),
): string {
  const index = memoryPath(directory, "memory.md");
  fs.mkdirSync(directory, { recursive: true });
  let needsInit = false;
  try {
    needsInit = fs.statSync(index).size === 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    needsInit = true;
  }
  if (needsInit) {
    fs.writeFileSync(index, formatMemoryIndex(directory, formatLocalDate(now()), ""), "utf8");
  }
  return index;
}

// Adapted from Claude Code's auto-memory workflow (2.1.299).
// https://code.claude.com/docs/en/memory#how-it-works
export function personalMemoryContext(
  stateDirectory: string,
  options?: { now?: () => Date },
): string {
  const directory = path.join(stateDirectory, "memory");
  let index: string;
  let content: string;
  try {
    index = ensureMemoryIndexFile(directory, options?.now);
    const fd = fs.openSync(index, "r");
    try {
      const size = fs.fstatSync(fd).size;
      const bytes = new Uint8Array(Math.min(size, maxBytes));
      let offset = 0;
      while (offset < bytes.length) {
        const count = fs.readSync(fd, bytes, offset, bytes.length - offset, null);
        if (!count) break;
        offset += count;
      }
      const prefix = new TextDecoder().decode(bytes.subarray(0, offset), { stream: offset < size });
      content = prefix.split("\n", maxLines).join("\n").trimEnd();
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    throw Object.assign(error as Error, { stage: "agent.memory.readIndex" });
  }

  return [
    `Personal long-term memory directory is ${directory}, main index is ${index}. Operate via the memory tool; path is relative to the memory directory.`,
    "Save things the user asks to remember, stable preferences, and corrections or decisions affecting future actions. Skip transient progress and anything directly re-derivable from current material.",
    "Timestamp headers and leading dates are written and maintained by the memory tool; never hand-write YAML frontmatter or duplicate date prefixes.",
    "Short facts go straight to the top of memory.md via insert(insert_line: 0); topics needing background, applicability and rationale get a single-topic note at <category>/<topic>.md first, then a one-line relative link index entry at the top of memory.md: [topic](category/file.md) - when to consult it.",
    "At most the first 200 lines or 150 KiB of memory.md loads per turn. When maintaining, read the on-disk original via view and merge duplicates; clear content and its index line when the user asks to forget.",
    "When the user asks about the past or the index has a relevant entry, pass the relative link to memory view to read the body. Corrections from the current conversation win.",
    "Current memory index (memory.md verbatim):",
    content || "(empty)",
  ].join("\n");
}
