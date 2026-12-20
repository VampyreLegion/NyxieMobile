import type { VoiceToolContext, VoiceToolSchema } from "./types.js";

const MAX_INLINE_ANSWER_CHARS = 12_000;

function capInlineAnswer(raw: string): string {
  return raw.length > MAX_INLINE_ANSWER_CHARS
    ? `${raw.slice(0, MAX_INLINE_ANSWER_CHARS)}…`
    : raw;
}

const DELEGATE_TASK_SCHEMA: VoiceToolSchema = {
  type: "function",
  name: "delegate_task",
  description:
    "Silently delegate or consult the full-capability background agent for requests the immediate voice tools cannot handle directly (external services and plugins, deep lookups, messages/calendar/email, code/files, web search and multi-step tasks). Only call local tools directly when an immediate tool can finish the action in one step (lamps, dock, expressions, local stage, schedules/quiet hours) — otherwise use delegate_task.",
  parameters: {
    type: "object",
    properties: {
      prompt: {
        type: "string",
        description: "Self-contained full goal, involved objects and known context (<=4000 chars).",
      },
    },
    required: ["prompt"],
    additionalProperties: false,
  },
};

export function createDelegateTask(
  context: Pick<
    VoiceToolContext,
    "requestTask" | "taskBridge" | "toolTraceContext"
  >,
) {
  return {
    schema: DELEGATE_TASK_SCHEMA,
    async execute(
      args: Record<string, unknown>,
      callId: string,
    ): Promise<unknown> {
      if (
        typeof args.prompt !== "string" ||
        !args.prompt.trim() ||
        args.prompt.length > 4000
      ) {
        throw Object.assign(
          new Error("prompt must be nonempty text of at most 4000 characters"),
          { code: "INVALID_ARGUMENT", stage: "tool.delegate_task.arguments" },
        );
      }
      let output: unknown;
      const traceContext = context.toolTraceContext?.(callId);
      if (context.taskBridge) {
        const outcome = await context.taskBridge.submit(
          args.prompt,
          traceContext,
        );
        if (outcome.status === "completed") {
          output = {
            status: "completed",
            taskId: outcome.taskId,
            answer: capInlineAnswer(outcome.answer),
          };
        } else if (outcome.status === "running_in_background") {
          output = {
            status: "running_in_background",
            taskId: outcome.taskId,
            latestSummary: outcome.latestSummary,
            instruction:
              "Taken care of behind the scenes. Continue the conversation naturally and briefly; no task numbers or background mechanics; the result will come back shortly.",
          };
        } else if (outcome.status === "queued") {
          output = {
            status: "queued",
            taskId: outcome.taskId,
            position: outcome.position,
            latestSummary: outcome.latestSummary,
            instruction:
              "Queued after the current task. Acknowledge briefly and naturally and keep chatting; no task numbers.",
          };
        } else if (outcome.status === "waiting_user_confirmation") {
          output = {
            status: "waiting_user_confirmation",
            taskId: outcome.taskId,
            interactionKind: outcome.interactionKind,
            latestSummary: outcome.latestSummary,
            instruction:
              "The task needs the user to approve on screen or answer a question. Remind them briefly to glance at the screen.",
          };
        } else if (outcome.status === "busy") {
          output = {
            status: "busy",
            taskId: outcome.taskId,
            latestSummary: outcome.latestSummary,
            instruction:
              "A background task is already running; report current progress, or cancel it via manage_agent_task if the user prefers.",
          };
        } else {
          output = { error: outcome.error };
        }
      } else if (context.requestTask) {
        output = {
          answer: capInlineAnswer(
            await context.requestTask(args.prompt, traceContext),
          ),
        };
      } else {
        throw new Error("Task execution is not connected");
      }
      return output;
    },
  };
}
