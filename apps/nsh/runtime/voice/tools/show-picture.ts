import type { VoiceToolContext, VoiceToolSchema } from "./types.js";

const SHOW_PICTURE_SCHEMA: VoiceToolSchema = {
  type: "function",
  name: "show_picture",
  description:
    'Find a picture from the web and display it full-screen on the phone ("show me Titanic", "a picture of the Thousand Islands", "show a picture of a snow leopard"): action=show with a search query; action=next cycles to another found picture; action=close hides the picture.',
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["show", "next", "close"],
        description: "show (requires query), next (another found picture), or close (hide the overlay).",
      },
      query: {
        type: "string",
        description: 'What to look a picture of, e.g. "Titanic", "Thousand Islands", "snow leopard".',
      },
    },
    required: ["action"],
    additionalProperties: false,
  },
};

export function createShowPicture(context: Pick<VoiceToolContext, "showPicture">) {
  return {
    schema: SHOW_PICTURE_SCHEMA,
    async execute(args: Record<string, unknown>): Promise<unknown> {
      if (!context.showPicture) throw new Error("Picture display is not connected");
      const action = typeof args.action === "string" ? args.action.trim() : "";
      if (action !== "show" && action !== "next" && action !== "close") {
        throw Object.assign(new Error(`Unsupported picture action: ${action}`), {
          code: "INVALID_ARGUMENT",
        });
      }
      const query = typeof args.query === "string" ? args.query.trim() : undefined;
      if (action === "show" && !query) {
        throw Object.assign(new Error("A query is required to show a picture"), {
          code: "INVALID_ARGUMENT",
        });
      }
      return await context.showPicture(action, query);
    },
  };
}
