import type { VoiceToolContext, VoiceToolSchema } from "./types.js";

const PLAY_NXYIE_GAME_SCHEMA: VoiceToolSchema = {
  type: "function",
  name: "play_nyxie_game",
  description:
    "Start, score or stop a party game with the user. Games: expression_guess (Nyxie silently performs a face; user guesses), simon_flash (Nyxie flashes the dock light N times; user counts), twenty_questions (Nyxie guesses what the user is thinking in up to 20 yes/no questions), would_you_rather (absurd dilemmas both ways), trivia (quiz, optional topic), word_chain (last-letter word chain), hangman (letter guessing with masked pattern), desk_detective (user shows a hidden object to the camera; Nyxie gives 3 hints), charades (Nyxie acts with face, head and driving only). Call with action=start to begin, score_nyxie/score_user after each round, stop to end.",
  parameters: {
    type: "object",
    properties: {
      game: {
        type: "string",
        enum: [
          "expression_guess",
          "simon_flash",
          "twenty_questions",
          "would_you_rather",
          "trivia",
          "word_chain",
          "hangman",
          "desk_detective",
          "charades",
        ],
        description: "The game id (required for start; ignored for score/stop).",
      },
      action: {
        type: "string",
        enum: ["start", "score_nyxie", "score_user", "stop"],
        description: "What to do with the game.",
      },
      topic: {
        type: "string",
        description: "Optional topic (trivia questions, hangman word domain).",
      },
    },
    required: ["action"],
    additionalProperties: false,
  },
};

export function createPlayNyxieGame(context: Pick<VoiceToolContext, "playNyxieGame">) {
  return {
    schema: PLAY_NXYIE_GAME_SCHEMA,
    async execute(args: Record<string, unknown>): Promise<unknown> {
      if (!context.playNyxieGame) throw new Error("Nyxie games are not connected");
      const action = typeof args.action === "string" ? args.action.trim() : "start";
      const game = typeof args.game === "string" ? args.game.trim() : "";
      const topic = typeof args.topic === "string" && args.topic.trim() ? args.topic.trim() : undefined;
      return await context.playNyxieGame(game, action, topic);
    },
  };
}
