import type { VoiceToolContext, VoiceToolSchema } from "./types.js";

const VALID_ACTIONS = new Set(["status", "cancel", "steer", "follow_up"]);

const MANAGE_AGENT_TASK_SCHEMA: VoiceToolSchema = {
  type: "function",
  name: "manage_agent_task",
  description:
    "Manage background agent tasks: query progress (status), abort (cancel — background task only, not dock stop or schedule cancel), mid-flight correction (steer) or queued follow-up (follow_up). steer/follow_up require a non-empty message; omit task_id to target the newest active task.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["status", "cancel", "steer", "follow_up"],
        description: "Task action type: status, cancel, steer or follow_up.",
      },
      task_id: {
        type: "string",
        description: "Optional task id; omit for the current or newest task; never pass None/null.",
      },
      message: {
        type: "string",
        description: "Instruction to add or correct (required for steer and follow_up).",
      },
    },
    required: ["action"],
    additionalProperties: false,
  },
};

export function createManageAgentTask(
  context: Pick<VoiceToolContext, "taskBridge">,
) {
  return {
    schema: MANAGE_AGENT_TASK_SCHEMA,
    async execute(args: Record<string, unknown>): Promise<unknown> {
      if (!context.taskBridge)
        throw new Error("Task management is not connected");
      let output: unknown;
      const action = typeof args.action === "string" ? args.action.trim() : "";
      if (!VALID_ACTIONS.has(action)) {
        throw new Error(`Unsupported task action: ${action}`);
      }
      const rawTaskId =
        typeof args.task_id === "string" ? args.task_id.trim() : "";
      const taskId =
        rawTaskId && !/^(?:none|null|undefined)$/i.test(rawTaskId)
          ? rawTaskId
          : undefined;
      if (action === "status") {
        const snapshot = context.taskBridge.inspect(taskId);
        const recent = !taskId ? context.taskBridge.recentTasks?.() : undefined;
        output = snapshot
          ? {
              ...snapshot,
              ...(recent && recent.length > 1
                ? {
                    queuedCount: recent.filter((item) => item.state === "queued").length,
                    recentTasks: recent.slice(0, 5).map((item) => ({
                      taskId: item.taskId,
                      state: item.state,
                      prompt: item.prompt.slice(0, 80),
                      latestSummary: item.latestSummary.slice(0, 120),
                    })),
                  }
                : {}),
            }
          : {
              state: "none",
              message: "No running or recently recorded background task.",
            };
      } else if (action === "cancel") {
        output = await context.taskBridge.cancel(taskId, "Cancelled by voice assistant tool");
      } else {
        if (typeof args.message !== "string" || !args.message.trim())
          throw new Error("Steering a task requires a non-empty message.");
        if (!context.taskBridge.sendMessage)
          throw new Error("This task has no active Pi session on the host.");
        output = await context.taskBridge.sendMessage(
          args.message.trim(),
          action === "steer" ? "steer" : "followUp",
          taskId,
        );
      }
      return output;
    },
  };
}
