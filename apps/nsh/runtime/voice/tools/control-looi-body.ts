import type {
  VoiceBodyControlOptions,
  VoiceToolContext,
  VoiceToolSchema,
} from "./types.js";

const VALID_BODY_ACTIONS = new Set([
  "head_up",
  "head_center",
  "head_down",
  "head_set",
  "forward",
  "backward",
  "turn_left",
  "turn_right",
  "move",
  "light_on",
  "light_off",
  "light_set",
  "read_power",
  "stop",
]);

function parseOptionalNumber(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

const CONTROL_LOOI_BODY_SCHEMA: VoiceToolSchema = {
  type: "function",
  name: "control_looi_body",
  description:
    "Control only the LOOI robot Bluetooth dock itself: head pitch (head_up/head_center/head_down/head_set), driving or stopping (forward/backward/turn_left/turn_right/move/stop; stop halts only dock motion — use manage_agent_task to cancel background tasks), the built-in fill light (light_on/light_off/light_set; does not control home lamps), and battery reads (read_power).",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: [...VALID_BODY_ACTIONS],
        description: "Dock action enum, e.g. head_up, head_set, move, light_set, read_power or stop.",
      },
      duration_ms: {
        type: "string",
        description: "Movement pulse duration (integer string, 50..1200 ms)",
      },
      head_degrees: {
        type: "string",
        description: "Head pitch angle (25=down..55=level..85=up, with head_set)",
      },
      brightness: {
        type: "string",
        description: "Dock fill-light brightness (0..255, with light_set or light_on)",
      },
      speed: {
        type: "string",
        description: "Straight-line speed (-127..127, positive forward, negative backward, with move)",
      },
      turn: {
        type: "string",
        description: "Turn rate (-127..127, positive left, negative right, with move)",
      },
    },
    required: ["action"],
    additionalProperties: false,
  },
};

export function createControlLooiBody(
  context: Pick<VoiceToolContext, "controlBody">,
) {
  return {
    schema: CONTROL_LOOI_BODY_SCHEMA,
    async execute(args: Record<string, unknown>): Promise<unknown> {
      if (!context.controlBody)
        throw new Error("Body control is not connected");
      let output: unknown;
      const action = typeof args.action === "string" ? args.action.trim() : "";
      if (!VALID_BODY_ACTIONS.has(action)) {
        throw Object.assign(new Error(`Unsupported body action: ${action}`), {
          code: "INVALID_ARGUMENT",
        });
      }
      const durationMs = parseOptionalNumber(args.duration_ms);
      const headDegrees = parseOptionalNumber(args.head_degrees);
      const brightness = parseOptionalNumber(args.brightness);
      const speed = parseOptionalNumber(args.speed);
      const turn = parseOptionalNumber(args.turn);
      const extra: VoiceBodyControlOptions = {
        ...(headDegrees !== undefined ? { headDegrees } : {}),
        ...(brightness !== undefined ? { brightness } : {}),
        ...(speed !== undefined ? { speed } : {}),
        ...(turn !== undefined ? { turn } : {}),
      };
      output =
        Object.keys(extra).length > 0
          ? await context.controlBody(action, durationMs, extra)
          : await context.controlBody(action, durationMs);
      return output;
    },
  };
}
