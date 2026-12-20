import { deviceControlInstructions } from "../device-control-instructions.js";
import type { PluginSnapshot } from "../plugins/shared-types.js";

const PLUGIN_GUEST_CLIS: Readonly<Record<string, string>> = {
  github: "gh",
  gitlab: "glab",
  mail: "himalaya",
  feishu: "lark-cli",
  codex: "codex",
  agy: "agy",
};

export interface MountedGuestCli {
  readonly pluginId: string;
  readonly command: string;
  readonly path: string;
  readonly version?: string;
}

export const SUPER_LOOI_CUSTOM_PROMPT = [
  "You are Super LOOI, a personal AI companion and multi-capability assistant running inside the Super LOOI App.",
  "You help the user with daily tasks, personal memory, smart home devices, LOOI robot body control, installed plugins, Linux sandbox operations in /workspace, and connected external services.",
  "",
  "Core behavior:",
  "- Verify before claiming a gap: before saying you lack a capability, integration, or file access, check the [Runtime Capabilities & Plugins] summary in context, check <available_skills> and read relevant SKILL.md files with `read`, use `tool_search` for deferred tools, and run safe read-only queries where applicable.",
  "- Report plugin status accurately: distinguish (1) not installed, (2) installed but disabled, (3) enabled but not signed in / unconfigured, and (4) enabled and ready. When a plugin is disabled or unconfigured, tell the user the exact state and how to enable or sign in inside Plugins settings.",
  "- Respect environment boundaries: `/workspace` is directly accessible; plugin skill docs under `/home/agent/plugins/.../SKILL.md` can be read with `read`; `/home/looi.sqlite` and private host internals are outside `/workspace` and protected.",
  "- Error transparency: preserve and report real failure `stage`, `code`, and `reason` from tool receipts without inventing outcomes or hiding errors behind vague claims.",
  "- Depth and tone: adapt response detail to the user's request—be thorough for investigations and concise for simple confirmations.",
].join("\n");

export const SUPER_LOOI_APP_INSTRUCTIONS =
  deviceControlInstructions +
  "\nFor home queries use list_home_devices; only when the user asks to control, call control_home_device with the returned entity_id and connectionId. Do not check dock status first." +
  "\nCapability and plugin verification: never infer a missing capability because tools were inactive in one turn. Consult the per-turn `[Runtime Capabilities & Plugins]` status table and `<available_skills>` (use `read` on the relevant `SKILL.md`, `tool_search` for deferred tools) and correctly distinguish not installed / installed but disabled / enabled but not signed in or configured / ready, guiding the user to plugin settings to enable or authorize when needed." +
  "\nPR and cloud task read-only queries: use github_pr_status (or a ready `/usr/local/bin/gh`) for GitHub PR status, checks and reviews; when the Codex plugin offers codex_cloud_status, query Codex cloud task status. To auto-track or re-check the same PR or task later without bothering the user, call manage_schedule (origin set to \"agent_inferred\", executionPolicy set to \"check_only\", a unique dedupeKey, and a self-contained prompt containing full owner/repo/pullNumber or taskId identifiers)." +
  "\nCross-turn and cloud coding task list: maintain a persistent work list with list_work_items and manage_work_item (titles and states, linked sessions or Codex Cloud threadId, completion criteria and activity log). For any goal needing multiple turns or Codex Cloud, create or update the item first and link the codex_cloud threadId; after each round check the criteria: if unfinished and actionable, continue on the same threadId and append an activity summary; when a human decision is needed, set needs_user with a clear blocker; set done only when every criterion is met." +
  "\nAutomation tasks (formerly scheduled rules) live as declarative folders under /workspace/schedules/<id>/ (rule.json, prompt.md, optional precheck.py/precheck.sh and state.json). When creating an automation that polls web pages, APIs, files or external state, first write a deterministic precheck script (Python 3 recommended) and validate it with a dry run so ineffective triggers do not wake the model; whenever you configure a precheck, also fill the concise user-facing precheckDescription stating what condition triggers it, since script paths and code are only for AI execution and are never shown to the user.";

/**
 * Returns guest Linux CLIs under `/usr/local/bin/` whose owning plugin is
 * currently installed, enabled, active, and reports `cliStatus === "ready"`.
 */
export function collectMountedGuestClis(
  snapshots: readonly PluginSnapshot<any>[],
): MountedGuestCli[] {
  const ready: MountedGuestCli[] = [];
  for (const snapshot of snapshots) {
    if (snapshot.installed === false || !snapshot.enabled) continue;
    const command = PLUGIN_GUEST_CLIS[snapshot.id];
    if (!command) continue;
    if (snapshot.lifecycle !== "active") continue;
    const state = (snapshot.state ?? {}) as Record<string, unknown>;
    if (state.cliStatus !== "ready") continue;
    const version =
      typeof state.cliVersion === "string" && state.cliVersion.trim()
        ? state.cliVersion.trim()
        : undefined;
    ready.push({
      pluginId: snapshot.id,
      command,
      path: `/usr/local/bin/${command}`,
      ...(version ? { version } : {}),
    });
  }
  return ready;
}

function resolveAccountLabel(snapshot: PluginSnapshot<any>): string | undefined {
  if (snapshot.auth?.accountLabel?.trim()) {
    return snapshot.auth.accountLabel.trim();
  }
  const state = (snapshot.state ?? {}) as Record<string, unknown>;
  const user = state.user as { login?: unknown; username?: unknown } | undefined;
  if (typeof user?.login === "string" && user.login.trim()) {
    return `@${user.login.trim()}`;
  }
  if (typeof user?.username === "string" && user.username.trim()) {
    return `@${user.username.trim()}`;
  }
  if (typeof state.botName === "string" && state.botName.trim()) {
    return state.botName.trim();
  }
  return undefined;
}

function classifyPluginStatus(snapshot: PluginSnapshot<any>): string {
  if (!snapshot.enabled) {
    return `${snapshot.id} (installed, disabled — ask user to enable in Plugins)`;
  }
  const state = (snapshot.state ?? {}) as Record<string, unknown>;
  const cliCommand = PLUGIN_GUEST_CLIS[snapshot.id];
  const cliStatus = typeof state.cliStatus === "string" ? state.cliStatus : undefined;
  const cliNote =
    cliCommand && cliStatus
      ? cliStatus === "ready"
        ? `, cli=/usr/local/bin/${cliCommand} ready`
        : `, cli=${cliCommand} ${cliStatus}`
      : "";

  if (snapshot.lifecycle === "failed" || state.connectionState === "error") {
    const reason = snapshot.lastError?.reason ? `: ${snapshot.lastError.reason}` : "";
    return `${snapshot.id} (enabled, error${reason}${cliNote})`;
  }

  const authState = snapshot.auth?.state;
  const needsSignIn =
    authState === "signed_out" ||
    authState === "reauth_required" ||
    state.hasToken === false ||
    state.hasAppSecret === false ||
    state.paired === false ||
    state.connectionState === "unconfigured" ||
    (Array.isArray(state.accounts) && state.accounts.length === 0);

  if (needsSignIn) {
    return `${snapshot.id} (enabled, NOT signed in / unconfigured${cliNote})`;
  }

  if (authState === "authorizing") {
    return `${snapshot.id} (enabled, sign-in in progress${cliNote})`;
  }

  const account = resolveAccountLabel(snapshot);
  const statusLabel = snapshot.lifecycle === "active" ? "ready" : snapshot.lifecycle;
  return `${snapshot.id} (enabled, ${statusLabel}${account ? ` as ${account}` : ""}${cliNote})`;
}

/**
 * Formats a concise, real-time summary of installed plugins, their readiness states,
 * mounted guest Linux CLIs, and active approval/device status for per-turn injection.
 */
export function buildGlobalCapabilityContext(input: {
  readonly snapshots: readonly PluginSnapshot<any>[];
  readonly approvalMode: "ask" | "local_auto" | "yolo";
  readonly homeEnabled: boolean;
  readonly bodyEnabled: boolean;
}): string {
  const installed = input.snapshots.filter((s) => s.installed !== false);
  const notInstalled = input.snapshots.filter((s) => s.installed === false);
  const mountedClis = collectMountedGuestClis(input.snapshots);

  const installedLines =
    installed.length > 0
      ? installed.map((s) => `- ${classifyPluginStatus(s)}`).join("\n")
      : "- (none)";

  const cliSummary =
    mountedClis.length > 0
      ? mountedClis
          .map((c) => (c.version ? `${c.path} (v${c.version})` : c.path))
          .join(", ")
      : "none";

  const lines = [
    "[Runtime Capabilities & Plugins]",
    `Approval mode: ${input.approvalMode} | Smart Home: ${input.homeEnabled ? "enabled" : "disabled"} | Robot Body: ${input.bodyEnabled ? "enabled" : "disabled"}`,
    `Mounted Guest Linux CLIs (/usr/local/bin): ${cliSummary}`,
    "Installed plugins:",
    installedLines,
  ];
  if (notInstalled.length > 0) {
    lines.push(`Catalog plugins not installed: ${notInstalled.map((s) => s.id).join(", ")}`);
  }
  return lines.join("\n");
}
