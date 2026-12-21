import type { VoiceToolSchema } from "./types.js";

const NYXIE_PET_SCHEMA: VoiceToolSchema = {
  type: "function",
  name: "nyxie_pet",
  description:
    "Nyxie's own personality and behaviour layer. status: recite her current mood/idle/persona config; report: tell what she did while alone (from her journal); " +
    "settings: change her persona dials (pass explore=on/off, explore_percent=0-50, tech_junkie=on/off, vision_narrate=on/off, sound=on/off, eye_tint, eye_style); " +
    "journal_write: write a line into Nyxie's private journal (pass text); journal_read: read her recent journal entries aloud; news: fetch and share one fresh tech headline; " +
    "wiggle: do an attention wiggle on command.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["status", "report", "settings", "journal_write", "journal_read", "news", "wiggle"],
        description: "Pet/personality action.",
      },
      text: {
        type: "string",
        description: "For journal_write: the line to remember.",
      },
      explore: {
        type: "string",
        enum: ["on", "off"],
        description: "Turn Nyxie's room-exploration wandering on or off.",
      },
      explore_percent: {
        type: "number",
        description: "Percentage of idle time spent exploring (0-50, e.g. 10).",
      },
      tech_junkie: {
        type: "string",
        enum: ["on", "off"],
        description: "Tech-news commentary persona on/off.",
      },
      move_reminders: {
        type: "string",
        enum: ["on", "off"],
        description: "Get-up-and-move nudges on/off.",
      },
      move_every_minutes: {
        type: "number",
        description: "Minutes between move nudges (15-240, default 45).",
      },
      vision_narrate: {
        type: "string",
        enum: ["on", "off"],
        description: "On-device vision room narration on/off.",
      },
      sound: {
        type: "string",
        enum: ["on", "off"],
        description: "Spoken attention-getters on/off.",
      },
      eye_tint: {
        type: "string",
        description: "Eye tint style: warm, ivory, coral, amber, sage, rose, mist, or default.",
      },
      eye_style: {
        type: "string",
        description: "Eye shape style: orb, line, or default.",
      },
      limit: {
        type: "number",
        description: "For journal_read: how many entries (default 8).",
      },
    },
    required: ["action"],
    additionalProperties: false,
  },
};

export interface NyxiePetToolOpts {
  text?: string;
  explore?: string;
  explorePercent?: number;
  techJunkie?: string;
  moveReminders?: string;
  moveEveryMinutes?: number;
  visionNarrate?: string;
  sound?: string;
  eyeTint?: string;
  eyeStyle?: string;
  limit?: number;
}

export function createNyxiePet(context: Pick<import("./types.js").VoiceToolContext, "nyxiePet">) {
  return {
    schema: NYXIE_PET_SCHEMA,
    async execute(args: Record<string, unknown>): Promise<unknown> {
      if (!context.nyxiePet) throw new Error("Nyxie's personality layer is not connected");
      const action = typeof args.action === "string" ? args.action.trim() : "";
      if (!action) throw Object.assign(new Error("action is required"), { code: "INVALID_ARGUMENT" });
      const opts: NyxiePetToolOpts = {};
      if (typeof args.text === "string") opts.text = args.text;
      if (typeof args.explore === "string") opts.explore = args.explore;
      if (typeof args.explore_percent === "number") opts.explorePercent = args.explore_percent;
      if (typeof args.tech_junkie === "string") opts.techJunkie = args.tech_junkie;
      if (typeof args.move_reminders === "string") opts.moveReminders = args.move_reminders;
      if (typeof args.move_every_minutes === "number") opts.moveEveryMinutes = args.move_every_minutes;
      if (typeof args.vision_narrate === "string") opts.visionNarrate = args.vision_narrate;
      if (typeof args.sound === "string") opts.sound = args.sound;
      if (typeof args.eye_tint === "string") opts.eyeTint = args.eye_tint;
      if (typeof args.eye_style === "string") opts.eyeStyle = args.eye_style;
      if (typeof args.limit === "number") opts.limit = args.limit;
      return await context.nyxiePet(action, opts);
    },
  };
}
