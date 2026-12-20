import type { VoiceToolSchema } from "./types.js";

const START_WORKOUT_SCHEMA: VoiceToolSchema = {
  type: "function",
  name: "start_workout",
  description:
    "Run Nyxie's on-device exercise coach: timed move-by-move sessions with spoken countdowns, dock demos (head, fill light), haptic pulses and a local workout ledger. " +
    "Routines: desk_stretch, morning_mobility, core_circuit, cardio_dance, evening_winddown (or random). " +
    "start begins a routine, skip moves to the next exercise, stop ends the session, status reports progress, list shows routines, summary recites the week's step and session totals.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["start", "skip", "stop", "status", "list", "summary"],
        description: "Coach action.",
      },
      routine: {
        type: "string",
        description: "Routine id for action=start (desk_stretch, morning_mobility, core_circuit, cardio_dance, evening_winddown, random). Omit to be surprised.",
      },
    },
    required: ["action"],
    additionalProperties: false,
  },
};

export function createStartWorkout(context: Pick<import("./types.js").VoiceToolContext, "startWorkout">) {
  return {
    schema: START_WORKOUT_SCHEMA,
    async execute(args: Record<string, unknown>): Promise<unknown> {
      if (!context.startWorkout) throw new Error("The workout coach is not connected");
      const action = typeof args.action === "string" ? args.action.trim() : "";
      if (!action) throw Object.assign(new Error("action is required"), { code: "INVALID_ARGUMENT" });
      const routine = typeof args.routine === "string" ? args.routine.trim() : undefined;
      return await context.startWorkout(action, routine);
    },
  };
}
