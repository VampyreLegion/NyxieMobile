import type { VoiceToolContext, VoiceToolSchema } from "./types.js";

const SET_NXYIE_MODE_SCHEMA: VoiceToolSchema = {
  type: "function",
  name: "set_nyxie_mode",
  description:
    "Switch Nyxie's active mode. Cognitive modes change her personality for the conversation: joke (comedic), history (storytelling history buff), research (deep tech briefings). Embodied modes drive the dock: track (pan and head tilt follow the user's face), explore (roam the desk with cliff-sensor watch and fill-light headlights), dance (groove with moves and light pulses). idle stops all motion and personality overrides.",
  parameters: {
    type: "object",
    properties: {
      mode: {
        type: "string",
        enum: ["idle", "track", "explore", "joke", "history", "research", "dance"],
        description: "The mode to activate.",
      },
      seconds: {
        type: "string",
        description: "Optional duration for explore mode (10-600 seconds, default 45).",
      },
    },
    required: ["mode"],
    additionalProperties: false,
  },
};

export function createSetNyxieMode(context: Pick<VoiceToolContext, "setNyxieMode">) {
  return {
    schema: SET_NXYIE_MODE_SCHEMA,
    async execute(args: Record<string, unknown>): Promise<unknown> {
      if (!context.setNyxieMode) throw new Error("Nyxie modes are not connected");
      const mode = typeof args.mode === "string" ? args.mode.trim() : "";
      if (!mode) throw Object.assign(new Error("mode is required"), { code: "INVALID_ARGUMENT" });
      const seconds =
        typeof args.seconds === "string" || typeof args.seconds === "number"
          ? Number(args.seconds)
          : undefined;
      return await context.setNyxieMode(mode, Number.isFinite(seconds as number) ? seconds : undefined);
    },
  };
}
