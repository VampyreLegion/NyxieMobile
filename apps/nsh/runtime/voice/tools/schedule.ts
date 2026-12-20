import {
  executeManageQuietHours,
  executeManageSchedule,
  type ScheduleToolEngine,
} from "../../tools/schedule-tools.js";
import type { VoiceToolSchema } from "./types.js";

export type VoiceSchedule = ScheduleToolEngine;

const MANAGE_SCHEDULE_SCHEMA: VoiceToolSchema = {
  type: "function",
  name: "manage_schedule",
  description:
    "Manage timed tasks, one-shot reminders and periodic checks (NOT quiet hours — use manage_quiet_hours). create requires title, prompt, trigger_kind with its time (once: delay_seconds or run_at; interval: every_seconds>=60; cron: 5-field cron_expr) and execution_policy (check_only for read-only checks / authorized_action for user-authorized actions); update/cancel/run_now require rule_id; list can filter by state.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["create", "list", "update", "cancel", "run_now"],
        description: "Action: create, list, update, cancel or run_now.",
      },
      rule_id: {
        type: "string",
        description: "Rule id (required for update, cancel, run_now).",
      },
      title: {
        type: "string",
        description: "Short rule title (required for create).",
      },
      prompt: {
        type: "string",
        description: "Full self-contained instruction executed in an isolated session when triggered (required for create).",
      },
      trigger_kind: {
        type: "string",
        enum: ["once", "interval", "cron"],
        description: "Trigger kind: once, interval or cron (required for create).",
      },
      delay_seconds: {
        type: "string",
        description: "Relative delay in seconds for once, e.g. '300' means five minutes.",
      },
      run_at: {
        type: "string",
        description: "Absolute trigger time for once (ISO-8601 string).",
      },
      every_seconds: {
        type: "string",
        description: "Fixed interval seconds for interval (integer string, at least '60').",
      },
      cron_expr: {
        type: "string",
        description: "Standard 5-field cron expression (minute hour day month weekday), e.g. '0 9 * * *'.",
      },
      execution_policy: {
        type: "string",
        enum: ["check_only", "authorized_action"],
        description: "Permission policy: check_only for read-only checks, authorized_action for writes or device control.",
      },
      dedupe_key: {
        type: "string",
        description: "Optional dedup key.",
      },
      enabled: {
        type: "string",
        enum: ["true", "false"],
        description: "Enabled flag ('true' or 'false').",
      },
      state: {
        type: "string",
        enum: [
          "active",
          "running",
          "paused",
          "completed",
          "expired",
          "cancelled",
          "unconfirmed",
        ],
        description: "State filter for action=list.",
      },
    },
    required: ["action"],
    additionalProperties: false,
  },
};

const MANAGE_QUIET_HOURS_SCHEMA: VoiceToolSchema = {
  type: "function",
  name: "manage_quiet_hours",
  description:
    "Query, add, modify, delete or toggle quiet-hours windows (e.g. no sound from eleven at night to eight in the morning). Supports crossing midnight (start_time='23:00', end_time='08:00'). add requires start_time/end_time; update/remove require window_id; set_enabled requires enabled.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["list", "add", "update", "remove", "set_enabled"],
        description: "Action: list, add, update, remove or set_enabled.",
      },
      window_id: {
        type: "string",
        description: "Quiet-hours window id (required for update and remove).",
      },
      label: {
        type: "string",
        description: "Window name, e.g. 'Night do-not-disturb'.",
      },
      start_time: {
        type: "string",
        description: "Local start time in 24-hour HH:MM, e.g. '23:00'.",
      },
      end_time: {
        type: "string",
        description: "Local end time in 24-hour HH:MM, e.g. '08:00' (earlier than start means it crosses midnight).",
      },
      days_of_week: {
        type: "string",
        description: "Optional applicable weekdays, comma-separated 0(Sun)..6(Sat), e.g. '1,2,3,4,5'; omit for every day.",
      },
      enabled: {
        type: "string",
        enum: ["true", "false"],
        description: "Master switch for set_enabled; this window switch for add/update ('true' or 'false').",
      },
    },
    required: ["action"],
    additionalProperties: false,
  },
};

export function createVoiceScheduleTools(schedule: VoiceSchedule, sessionId: string) {
  return [
    {
      schema: MANAGE_SCHEDULE_SCHEMA,
      execute(args: Record<string, unknown>) {
        return executeManageSchedule(schedule, args, {
          sourceSessionId: sessionId || undefined,
        });
      },
    },
    {
      schema: MANAGE_QUIET_HOURS_SCHEMA,
      execute(args: Record<string, unknown>) {
        return executeManageQuietHours(schedule, args);
      },
    },
  ] as const;
}
