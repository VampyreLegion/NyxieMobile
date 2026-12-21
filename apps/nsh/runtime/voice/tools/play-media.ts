import type { VoiceToolContext, VoiceToolSchema } from "./types.js";

const PLAY_MEDIA_SCHEMA: VoiceToolSchema = {
  type: "function",
  name: "play_media",
  description:
    'Open a media app to play content ("play the radio", "play some jazz", "watch a tech video about rockets", "watch a movie", "open YouTube"): kind=music|video|movie, query is what to search for (empty to just open the app), app is an optional specific app id (spotify, soundcloud, apple-music, youtube, twitch, netflix, disney, prime-video). If no suitable app is installed the user sees a one-tap Get button for the best app.',
  parameters: {
    type: "object",
    properties: {
      kind: {
        type: "string",
        enum: ["music", "video", "movie"],
        description: "music (radio/songs/podcasts), video (YouTube/Twitch clips), or movie (long-form film/TV).",
      },
      query: {
        type: "string",
        description: 'What to search for, e.g. "lofi beats", "rocket launch", or "" to open the app home.',
      },
      app: {
        type: "string",
        description: "Optional specific app: spotify, soundcloud, apple-music, youtube, twitch, netflix, disney, prime-video.",
      },
    },
    required: ["kind"],
    additionalProperties: false,
  },
};

export function createPlayMedia(context: Pick<VoiceToolContext, "playMedia">) {
  return {
    schema: PLAY_MEDIA_SCHEMA,
    async execute(args: Record<string, unknown>): Promise<unknown> {
      if (!context.playMedia) throw new Error("Media launching is not connected");
      const kind = typeof args.kind === "string" ? args.kind.trim().toLowerCase() : "";
      if (kind !== "music" && kind !== "video" && kind !== "movie") {
        throw Object.assign(new Error(`Unsupported media kind: ${kind}`), {
          code: "INVALID_ARGUMENT",
        });
      }
      const query = typeof args.query === "string" ? args.query.trim() : "";
      const app = typeof args.app === "string" && args.app.trim() ? args.app.trim().toLowerCase() : undefined;
      return await context.playMedia(kind, query, app);
    },
  };
}
