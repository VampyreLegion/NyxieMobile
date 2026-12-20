import {
  AUTONOMOUS_VOICE_EXPRESSIONS,
  FACE_EXPRESSION_IDS,
  isAutonomousVoiceExpression,
  isFaceExpression,
  type CanonicalFaceExpression,
} from "@super-looi/runtime/face";

export type VoiceExpressionIntent = "explicit" | "autonomous";

export interface VoiceExpressionRequest {
  readonly expression: CanonicalFaceExpression;
  readonly intent: VoiceExpressionIntent;
  readonly durationMs: number;
}

export interface VoiceExpressionResult {
  readonly applied: boolean;
  readonly expression: CanonicalFaceExpression;
  readonly intent: VoiceExpressionIntent;
  readonly durationMs: number;
  readonly reason?: string;
}

export type VoiceExpressionHandler = (
  request: VoiceExpressionRequest,
) => VoiceExpressionResult | Promise<VoiceExpressionResult>;

export interface VoiceExpressionResolver {
  /** Optional fast structured classifier (e.g. JEV DecisionModels `choice`). */
  resolveWithDecision?: (input: {
    readonly mood: string;
    readonly criteria: Record<string, string>;
    readonly signal?: AbortSignal;
  }) => Promise<string | undefined>;
  /** Mandatory small/main LLM fallback for natural-language expression resolution. */
  resolveWithSmallLlm?: (input: {
    readonly systemPrompt: string;
    readonly prompt: string;
    readonly maxTokens?: number;
    readonly signal?: AbortSignal;
  }) => Promise<string>;
}

export interface VoiceExpressionToolHost {
  readonly apply: VoiceExpressionHandler;
  readonly resolver?: VoiceExpressionResolver;
}

const EXPLICIT_DEFAULT_MS = 4_000;
const EXPLICIT_MIN_MS = 1_000;
const EXPLICIT_MAX_MS = 15_000;
const AUTONOMOUS_DEFAULT_MS = 2_500;
const AUTONOMOUS_MIN_MS = 1_000;
const AUTONOMOUS_MAX_MS = 6_000;
const MAX_MOOD_CHARS = 120;

const NULLISH_PLACEHOLDER_RE = /^(?:none|null|undefined)$/i;

/** Compact semantic catalog for all 72 canonical Super-LOOI expressions used by internal JEV/LLM resolution. */
export const FACE_EXPRESSION_DESCRIPTIONS: Record<CanonicalFaceExpression, string> = {
  neutral: "Calm default",
  listening: "Attentive listening",
  thinking: "Thinking",
  speaking: "Speaking",
  curious: "Curious head tilt",
  sleeping: "Asleep",
  alarmed: "Startled and alert",
  wake_spark: "Wake-up sparkle",
  aha_eureka: "Eureka flash",
  confused: "Confused",
  interrupted: "Blinked interruption",
  wave_bye: "Waving goodnight",
  happy_squint: "Happy squint",
  laughing: "Belly laugh",
  wink: "Playful wink",
  love_eyes: "Adoring heart eyes",
  shy_blush: "Shy blush",
  starry_eyed: "Star-struck anticipation",
  smug_proud: "Smug little pride",
  kitty_playful: "Playful kitty",
  touched_warm: "Warmly moved",
  kissy: "Blown kiss",
  excited_bounce: "Excited bouncing",
  zen_content: "Zen contentment",
  pouty: "Pouty and wronged",
  sad_droop: "Sad and droopy",
  teary_cry: "Teary pouty cry",
  grumpy_puff: "Puffed-up grumble",
  angry_glare: "Angry glare",
  speechless: "Speechless statue",
  side_eye: "Side-eye sass",
  shocked: "Stunned shock",
  dizzy_spiral: "Dizzy spiral",
  nervous_sweat: "Nervous sweat",
  mischievous: "Mischievous funny face",
  relieved_sigh: "Relieved sigh",
  sleepy_drowsy: "Drowsy haze",
  yawning: "Yawning",
  deep_snore: "Loud snoring",
  coffee_sip: "Leisurely coffee",
  munching: "Happy munching",
  sipping_straw: "Sipping boba",
  music_vibe: "Vibing to music",
  focus_glasses: "Focus glasses mode",
  reading_scan: "Reading closely",
  pomodoro_timer: "Pomodoro focus timer",
  celebrate_party: "Confetti party",
  bored_sigh: "Bored sigh",
  coding_terminal: "Coding at terminal",
  searching_radar: "Radar searching",
  approval_ask: "Asking for confirmation",
  task_verified: "Task verified",
  task_warning: "Task warning",
  memory_recall: "Recalling memories",
  memory_saved: "Noted",
  sync_pulse: "Syncing",
  privacy_shield: "Privacy shield",
  rate_limited: "Rate-limited waiting",
  offline_lost: "Offline",
  night_watch: "Night watch",
  dock_snap: "Docked",
  undock_float: "Undocked",
  drive_forward: "Driving forward",
  turn_peek: "Turning to peek",
  head_up_sky: "Looking up at the sky",
  head_down_floor: "Looking down at the floor",
  charging_pulse: "Charging",
  low_battery: "Low battery",
  fill_light_glow: "Fill light on",
  home_command: "Controlling smart home",
  weather_sunny: "Sunny day",
  weather_rain_chill: "Chilly rain",
};

function isNullishPlaceholder(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" || NULLISH_PLACEHOLDER_RE.test(trimmed);
  }
  return false;
}

function parseExplicitFlag(raw: unknown): boolean {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "string") {
    const normalized = raw.trim().toLowerCase();
    if (normalized === "true" || normalized === "explicit") return true;
    if (normalized === "false" || normalized === "autonomous" || isNullishPlaceholder(raw)) return false;
  }
  return false;
}

function parseDurationMs(raw: unknown, intent: VoiceExpressionIntent): number {
  const fallback = intent === "explicit" ? EXPLICIT_DEFAULT_MS : AUTONOMOUS_DEFAULT_MS;
  const min = intent === "explicit" ? EXPLICIT_MIN_MS : AUTONOMOUS_MIN_MS;
  const max = intent === "explicit" ? EXPLICIT_MAX_MS : AUTONOMOUS_MAX_MS;
  if (isNullishPlaceholder(raw)) return fallback;
  const num =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && /^\d+$/.test(raw.trim())
        ? Number(raw.trim())
        : Number.NaN;
  if (!Number.isFinite(num)) {
    throw Object.assign(new Error("duration_ms must be a positive integer"), {
      code: "INVALID_ARGUMENT",
      stage: "tool.set_looi_expression.arguments",
    });
  }
  return Math.max(min, Math.min(max, Math.round(num)));
}

function buildCriteriaMap(candidates: readonly CanonicalFaceExpression[]): Record<string, string> {
  const criteria: Record<string, string> = {};
  for (const id of candidates) {
    criteria[id] = FACE_EXPRESSION_DESCRIPTIONS[id];
  }
  return criteria;
}

const EXPLICIT_ALLOWED_SET = new Set<string>(FACE_EXPRESSION_IDS);
const AUTONOMOUS_ALLOWED_SET = new Set<string>(AUTONOMOUS_VOICE_EXPRESSIONS);
const EXPLICIT_CRITERIA = buildCriteriaMap(FACE_EXPRESSION_IDS);
const AUTONOMOUS_CRITERIA = buildCriteriaMap(AUTONOMOUS_VOICE_EXPRESSIONS);
const EXPLICIT_CATALOG_TEXT = FACE_EXPRESSION_IDS.map(
  (id) => `${id}: ${FACE_EXPRESSION_DESCRIPTIONS[id]}`,
).join("\n");
const AUTONOMOUS_CATALOG_TEXT = AUTONOMOUS_VOICE_EXPRESSIONS.map(
  (id) => `${id}: ${FACE_EXPRESSION_DESCRIPTIONS[id]}`,
).join("\n");

const SET_LOOI_EXPRESSION_SCHEMA = {
  type: "function" as const,
  name: "set_looi_expression",
  description:
    "Ask Nyxie's screen to show an emotion or look in short natural language (e.g. 'eureka flash', 'a smug wink', 'a sleepy yawn'). Omit explicit in ordinary conversation; pass explicit=true only when the user clearly names an expression or asks for a performance. Never read the expression description aloud.",
  parameters: {
    type: "object" as const,
    properties: {
      mood: {
        type: "string",
        description: "Short natural-language mood/expression description (<=120 chars).",
      },
      explicit: {
        type: "boolean",
        description: "Pass true only when the user explicitly asks for a specific expression or performance; omit or pass false for everyday autonomous expression.",
      },
      duration_ms: {
        type: "integer",
        minimum: 1000,
        maximum: 15000,
        description: "Optional duration in ms: 1000-6000 for autonomous expression, 1000-15000 for an explicit performance; omit when unspecified.",
      },
    },
    required: ["mood"],
    additionalProperties: false as const,
  },
};

function extractCanonicalIdFromText(
  raw: string,
  allowed: ReadonlySet<string>,
): CanonicalFaceExpression | undefined {
  const trimmed = raw.trim();
  if (allowed.has(trimmed)) return trimmed as CanonicalFaceExpression;
  const tokens = trimmed.match(/[a-z][a-z0-9_]{1,40}/g) ?? [];
  for (const token of tokens) {
    if (allowed.has(token)) return token as CanonicalFaceExpression;
  }
  return undefined;
}

/**
 * Resolves a natural-language mood/expression description into one canonical Super-LOOI
 * expression ID, preferring JEV decision classification when available and falling back
 * to the mandatory small/main LLM layer.
 */
export async function resolveVoiceExpressionMood(input: {
  readonly mood: string;
  readonly intent: VoiceExpressionIntent;
  readonly resolver?: VoiceExpressionResolver;
  readonly signal?: AbortSignal;
}): Promise<{
  readonly expression?: CanonicalFaceExpression;
  readonly rejectedReason?: string;
}> {
  const mood = input.mood.replace(/\s+/g, " ").trim();
  const isExplicit = input.intent === "explicit";
  const allowedSet = isExplicit ? EXPLICIT_ALLOWED_SET : AUTONOMOUS_ALLOWED_SET;

  // Fast path: caller passed an exact canonical expression ID directly.
  if (isFaceExpression(mood) && EXPLICIT_ALLOWED_SET.has(mood)) {
    const canonical = mood as CanonicalFaceExpression;
    if (!isExplicit && !isAutonomousVoiceExpression(canonical)) {
      return { rejectedReason: "expression_requires_explicit_intent" };
    }
    return { expression: canonical };
  }

  const criteria = isExplicit ? EXPLICIT_CRITERIA : AUTONOMOUS_CRITERIA;

  // 1. Try fast JEV / decision classifier if configured.
  if (input.resolver?.resolveWithDecision) {
    const choice = await input.resolver.resolveWithDecision({
      mood,
      criteria,
      signal: input.signal,
    });
    if (choice) {
      const matched = extractCanonicalIdFromText(choice, allowedSet);
      if (matched) return { expression: matched };
    }
  }

  // 2. Resolve via mandatory small/main LLM tier.
  if (input.resolver?.resolveWithSmallLlm) {
    const catalogLines = isExplicit ? EXPLICIT_CATALOG_TEXT : AUTONOMOUS_CATALOG_TEXT;
    const raw = await input.resolver.resolveWithSmallLlm({
      systemPrompt:
        "You are the desktop robot's expression selector. From the natural-language description, pick the single most fitting expression ID from the candidate list. Output only that ID verbatim, with no explanation or punctuation.",
      prompt: `Description: ${mood}\n\nCandidate expressions:\n${catalogLines}`,
      maxTokens: 24,
      signal: input.signal,
    });
    const matched = extractCanonicalIdFromText(raw, allowedSet);
    if (matched) return { expression: matched };
    throw Object.assign(new Error(`Unable to map expression description "${mood}" to a valid expression ID`), {
      stage: "tool.set_looi_expression.resolve",
      code: "ERR_EXPRESSION_UNMAPPED",
    });
  }

  throw Object.assign(
    new Error("Expression resolver (JEV decision model or LLM) is not configured"),
    {
      stage: "tool.set_looi_expression.resolve",
      code: "ERR_EXPRESSION_RESOLVER_UNAVAILABLE",
    },
  );
}

/**
 * Natural-language voice expression tool: keeps the realtime voice tool schema tiny
 * (no 72-item enum bloat) and resolves descriptions internally via JEV or small/main LLM.
 */
export function createSetLooiExpression(host: VoiceExpressionToolHost) {
  return {
    schema: SET_LOOI_EXPRESSION_SCHEMA,
    async execute(
      args: Record<string, unknown>,
      _callId = "",
      signal?: AbortSignal,
    ): Promise<VoiceExpressionResult> {
      const mood = typeof args.mood === "string" ? args.mood.replace(/\s+/g, " ").trim() : "";
      if (!mood || mood.length > MAX_MOOD_CHARS || NULLISH_PLACEHOLDER_RE.test(mood)) {
        throw Object.assign(new Error(`mood must not be empty and must not exceed ${MAX_MOOD_CHARS} characters`), {
          code: "INVALID_ARGUMENT",
          stage: "tool.set_looi_expression.arguments",
        });
      }
      const intent: VoiceExpressionIntent = parseExplicitFlag(args.explicit)
        ? "explicit"
        : "autonomous";
      const durationMs = parseDurationMs(args.duration_ms, intent);

      const resolved = await resolveVoiceExpressionMood({
        mood,
        intent,
        resolver: host.resolver,
        signal,
      });
      if (!resolved.expression) {
        return {
          applied: false,
          expression: (isFaceExpression(mood) ? mood : "neutral") as CanonicalFaceExpression,
          intent,
          durationMs,
          reason: resolved.rejectedReason ?? "expression_rejected",
        };
      }
      return await host.apply({
        expression: resolved.expression,
        intent,
        durationMs,
      });
    },
  };
}
