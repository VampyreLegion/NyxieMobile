import type { VoiceToolSchema } from "./types.js";

const NYXIE_SENSES_SCHEMA: VoiceToolSchema = {
  type: "function",
  name: "nyxie_senses",
  description:
    "Tap Nyxie's iPhone senses. where_am_i returns the current GPS fix (requests permission on first use) so you can ground answers in the user's place. " +
    "steps reports phone pedometer totals (pass days, default today; 1-31). vibrate fires a haptic pattern on the phone (impact_light, impact_medium, impact_heavy, impact_soft, " +
    "notify_success, notify_warning, notify_error, success_triple) to get the user's attention.",
  parameters: {
    type: "object",
    properties: {
      sense: {
        type: "string",
        enum: ["where_am_i", "steps", "vibrate"],
        description: "Which sense to use.",
      },
      days: {
        type: "string",
        description: "For steps: number of days to total (1-31, default today).",
      },
      pattern: {
        type: "string",
        description: "For vibrate: haptic pattern name (default impact_medium).",
      },
    },
    required: ["sense"],
    additionalProperties: false,
  },
};

export function createNyxieSenses(context: Pick<import("./types.js").VoiceToolContext, "nyxieSenses">) {
  return {
    schema: NYXIE_SENSES_SCHEMA,
    async execute(args: Record<string, unknown>): Promise<unknown> {
      if (!context.nyxieSenses) throw new Error("Nyxie's senses are not connected");
      const sense = typeof args.sense === "string" ? args.sense.trim() : "";
      if (!sense) throw Object.assign(new Error("sense is required"), { code: "INVALID_ARGUMENT" });
      const days = typeof args.days === "string" || typeof args.days === "number" ? Number(args.days) : undefined;
      const pattern = typeof args.pattern === "string" ? args.pattern.trim() : undefined;
      return await context.nyxieSenses(sense, {
        ...(Number.isFinite(days as number) ? { days: days as number } : {}),
        ...(pattern ? { pattern } : {}),
      });
    },
  };
}
