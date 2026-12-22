import { t, type LanguagePreference } from "../i18n";
import { Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type {
  AppearancePreference,
  HostSystemPermissionKind,
  HostSystemPermissionState,
  TaskApprovalMode,
  createAppStore,
} from "../store";
import { ActionButton, DeckSection, SelectField, SwitchRow, UiIcon } from "./Controls";
import { ModelSegmentedTabs } from "./ModelPrimitives";

/** Minimalist two-column preferences deck with zero sandwich descriptions or redundant state restatements. */
export function SettingsSpaceView(props: {
  store: ReturnType<typeof createAppStore>;
}) {
  const requestingPermission = signal<HostSystemPermissionKind | null>(null);

  const appearanceItems = () => [
    {
      value: "system" as AppearancePreference,
      testID: "appearance-system",
      label: t("systemDefault"),
    },
    {
      value: "light" as AppearancePreference,
      testID: "appearance-light",
      label: t("appearanceOptionLight"),
    },
    {
      value: "dark" as AppearancePreference,
      testID: "appearance-dark",
      label: t("appearanceOptionDark"),
    },
  ];

  const languageItems = (): Array<{
    value: LanguagePreference;
    title: string;
  }> => [
    { value: "system", title: t("systemDefault") },
    { value: "en-US", title: "English" },
  ];

  const approvalOptions: Array<{
    id: TaskApprovalMode;
    title: "taskApprovalAsk" | "taskApprovalLocalAuto" | "taskApprovalFullAuto";
    description:
      | "taskApprovalAskDescription"
      | "taskApprovalLocalAutoDescription"
      | "taskApprovalYoloDescription";
  }> = [
    { id: "ask", title: "taskApprovalAsk", description: "taskApprovalAskDescription" },
    {
      id: "local_auto",
      title: "taskApprovalLocalAuto",
      description: "taskApprovalLocalAutoDescription",
    },
    { id: "yolo", title: "taskApprovalFullAuto", description: "taskApprovalYoloDescription" },
  ];

  const permissionRows: Array<{
    kind: HostSystemPermissionKind;
    title: "systemPermissionCalendar" | "systemPermissionNotification" | "systemPermissionCamera";
  }> = [
    { kind: "calendar", title: "systemPermissionCalendar" },
    { kind: "notification", title: "systemPermissionNotification" },
    { kind: "camera", title: "systemPermissionCamera" },
  ];

  const permissionDotClass = (state: HostSystemPermissionState) => {
    if (state === "granted") return "w-2 h-2 rounded-full bg-verified shrink-0";
    if (state === "write_only" || state === "read_only" || state === "undetermined") {
      return "w-2 h-2 rounded-full bg-warning shrink-0";
    }
    if (state === "denied") return "w-2 h-2 rounded-full bg-destructive shrink-0";
    return "w-2 h-2 rounded-full bg-subtle-text shrink-0";
  };

  const permissionStatusLabel = (state: HostSystemPermissionState) => {
    switch (state) {
      case "granted":
        return t("systemPermissionGranted");
      case "write_only":
      case "read_only":
        return t("systemPermissionLimited");
      case "denied":
        return t("systemPermissionDenied");
      case "undetermined":
        return t("systemPermissionUndetermined");
      case "unavailable":
      default:
        return t("systemPermissionUnavailable");
    }
  };

  const renderDisplayCard = () => (
    <DeckSection>
      <View class="gap-2">
        <View class="flex-row items-center gap-2">
          <UiIcon name="moon" size={14} tone="muted" strokeWidth={1.8} />
          <Text class="text-foreground text-sm font-semibold" role="header">
            {t("appearance")}
          </Text>
        </View>
        <ModelSegmentedTabs<AppearancePreference>
          accessibilityLabel={t("appearance")}
          fullWidth={true}
          value={props.store.appearanceMode()}
          items={appearanceItems()}
          onChange={(next) => props.store.setAppearance(next)}
        />
      </View>

      <View class="border-t border-border pt-3 gap-2">
        <View class="flex-row items-center gap-2">
          <UiIcon name="globe" size={14} tone="muted" strokeWidth={1.8} />
          <Text class="text-foreground text-sm font-semibold" role="header">
            {t("language")}
          </Text>
        </View>
        <SelectField
          compact={true}
          testID="language-select"
          accessibilityLabel={t("language")}
          items={languageItems()}
          value={props.store.languagePreference()}
          onChange={(next) => {
            void props.store.setLanguagePreference(next);
          }}
        />
      </View>
    </DeckSection>
  );

  const percentItems = ["0", "5", "10", "20", "30", "50"].map((value) => ({
    value,
    title: `${value}%`,
  }));
  const moveItems = ["15", "30", "45", "60", "120", "240"].map((value) => ({
    value,
    title: `${value} min`,
  }));
  const tintItems = ["default", "warm", "ivory", "coral", "amber", "sage", "rose", "mist"].map(
    (value) => ({
      value,
      title: value === "default" ? t("systemDefault") : value.charAt(0).toUpperCase() + value.slice(1),
    }),
  );
  const shapeItems = ["default", "orb", "line"].map((value) => ({
    value,
    title: value === "default" ? t("systemDefault") : value.charAt(0).toUpperCase() + value.slice(1),
  }));

  const renderNyxiePersonalityCard = () => {
    const ps = () => props.store.petSettings();
    const busy = !props.store.ready();
    return (
      <DeckSection testID="settings-nyxie-personality" title={t("nyxiePersonalityCard")}>
        <SwitchRow variant="flat" showDivider={true} testID="nyxie-explore-toggle" label={t("nyxieExploreToggle")} checked={ps().exploreEnabled} disabled={busy} onChange={(checked) => props.store.setPetSetting("exploreEnabled", checked)} />
        <SelectField compact={true} testID="nyxie-explore-ratio" accessibilityLabel={t("nyxieExploreRatio")} items={percentItems} value={String(Math.round(ps().exploreRatio * 100))} onChange={(next) => props.store.setPetSetting("exploreRatio", Number(next) / 100)} />
        <SwitchRow variant="flat" showDivider={true} testID="nyxie-techjunkie-toggle" label={t("nyxieTechJunkie")} checked={ps().techJunkie} disabled={busy} onChange={(checked) => props.store.setPetSetting("techJunkie", checked)} />
        <SwitchRow variant="flat" showDivider={true} testID="nyxie-vision-toggle" label={t("nyxieVisionNarrate")} checked={ps().visionNarrate} disabled={busy} onChange={(checked) => props.store.setPetSetting("visionNarrate", checked)} />
        <SwitchRow variant="flat" showDivider={true} testID="nyxie-journal-toggle" label={t("nyxieJournal")} checked={ps().journalEnabled} disabled={busy} onChange={(checked) => props.store.setPetSetting("journalEnabled", checked)} />
        <SwitchRow variant="flat" showDivider={true} testID="nyxie-sound-toggle" label={t("nyxieSound")} checked={ps().soundOn} disabled={busy} onChange={(checked) => props.store.setPetSetting("soundOn", checked)} />
        <SwitchRow variant="flat" showDivider={true} testID="nyxie-move-toggle" label={t("nyxieMoveReminders")} checked={ps().moveReminders} disabled={busy} onChange={(checked) => props.store.setPetSetting("moveReminders", checked)} />
        <SelectField compact={true} testID="nyxie-move-every" accessibilityLabel={t("nyxieMoveEvery")} items={moveItems} value={String(ps().moveEveryMin)} onChange={(next) => props.store.setPetSetting("moveEveryMin", Number(next))} />
        <SelectField compact={true} testID="nyxie-eye-tint" accessibilityLabel={t("nyxieEyeTint")} items={tintItems} value={ps().eyeTint} onChange={(next) => props.store.setPetSetting("eyeTint", next)} />
        <SelectField compact={true} testID="nyxie-eye-shape" accessibilityLabel={t("nyxieEyeShape")} items={shapeItems} value={ps().eyeStyle} onChange={(next) => props.store.setPetSetting("eyeStyle", next)} />
      </DeckSection>
    );
  };

  const renderSystemPermissionsCard = () => (
    <DeckSection
      testID="settings-system-permissions"
      title={t("systemPermissions")}
      trailing={<UiIcon name="shield" size={14} tone="muted" strokeWidth={1.8} />}
    >
      <View class="gap-1.5">
        <Each of={permissionRows} key={(row) => row.kind}>
          {(row) => {
            const state = () => props.store.systemPermissions()[row().kind];
            const canTrigger = () => state() !== "granted" && state() !== "unavailable";
            return (
              <View
                testID={`system-permission-${row().kind}`}
                class="min-h-11 rounded-xl bg-background px-3 py-1.5 flex-row items-center justify-between gap-2"
              >
                <View class="flex-row items-center gap-2 flex-1 min-w-0">
                  <View class={permissionDotClass(state())} />
                  <Text class="text-foreground text-xs font-medium" style={{ numberOfLines: 1 }}>
                    {t(row().title)}
                  </Text>
                  <Text class="text-muted-foreground text-xs shrink-0">
                    {permissionStatusLabel(state())}
                  </Text>
                </View>
                <If when={canTrigger()}>
                  <ActionButton
                    testID={`system-permission-action-${row().kind}`}
                    compact
                    kind="quiet"
                    busy={requestingPermission() === row().kind}
                    disabled={requestingPermission() !== null}
                    label={
                      state() === "denied" || state() === "read_only" || state() === "write_only"
                        ? t("systemPermissionSettingsBtn")
                        : t("systemPermissionGrantBtn")
                    }
                    onPress={() => {
                      const kind = row().kind;
                      const currentState = state();
                      if (
                        currentState === "denied" ||
                        currentState === "read_only" ||
                        currentState === "write_only"
                      ) {
                        void props.store.openSystemSettingsFor(kind);
                        return;
                      }
                      requestingPermission.set(kind);
                      void props.store.requestSystemPermission(kind).finally(() => {
                        requestingPermission.set(null);
                      });
                    }}
                  />
                </If>
              </View>
            );
          }}
        </Each>
      </View>
    </DeckSection>
  );

  const renderTaskApprovalCard = () => (
    <DeckSection title={t("taskApprovalMode")}>
      <View class="gap-1.5">
        <Each of={approvalOptions} key={(option) => option.id}>
          {(option) => {
            const selected = () => props.store.taskApprovalMode() === option().id;
            return (
              <Button
                testID={`task-approval-${option().id}`}
                selected={selected()}
                accessibilityLabel={`${t(option().title)} · ${t(option().description)}`}
                onPress={() => props.store.setTaskApprovalMode(option().id)}
                class={
                  selected()
                    ? "min-h-12 rounded-xl border border-ring bg-accent px-3 py-2 gap-0.5 transition-colors duration-150 motion-reduce:transition-none active:opacity-80 focus-visible:ring-2 focus-visible:ring-ring"
                    : "min-h-12 rounded-xl border border-transparent bg-muted px-3 py-2 gap-0.5 hover:bg-accent/60 transition-colors duration-150 motion-reduce:transition-none active:opacity-80 focus-visible:ring-2 focus-visible:ring-ring"
                }
              >
                <Text class="text-foreground text-sm font-semibold">{t(option().title)}</Text>
                <Text class="text-muted-foreground text-xs" style={{ numberOfLines: 1 }}>
                  {t(option().description)}
                </Text>
              </Button>
            );
          }}
        </Each>
      </View>
      <If when={props.store.activeTasks().length > 0}>
        <Text class="text-muted-foreground text-xs">{t("taskApprovalRunningHint")}</Text>
      </If>
    </DeckSection>
  );

  const renderIntelligenceCard = () => (
    <DeckSection
      testID="settings-memory-card"
      title={t("memorySettings")}
      trailing={
        <ActionButton
          testID="memory-view-activity-btn"
          compact
          kind="quiet"
          label={t("memoryViewActivityBtn")}
          onPress={() => {
            props.store.setTasksSubView("sessions");
            props.store.openSpace("tasks");
          }}
        />
      }
    >
      <SwitchRow
        variant="flat"
        showDivider={true}
        testID="memory-dream-toggle"
        label={t("memoryDreamToggleLabel")}
        checked={props.store.memoryDreamEnabled()}
        disabled={!props.store.ready()}
        onChange={(checked) => props.store.setMemoryDreamEnabled(checked)}
      />
      <View testID="settings-wake-turn-card">
        <SwitchRow
          variant="flat"
          showDivider={false}
          testID="settings-wake-auto-turn-toggle"
          label={t("voiceWakeAutoTurn")}
          checked={props.store.voiceState().wakeAutoTurnEnabled !== false}
          disabled={!props.store.ready()}
          onChange={(checked) => props.store.setWakeAutoTurnEnabled(checked)}
        />
      </View>
    </DeckSection>
  );

  const renderLocalBrainCard = () => (
    <DeckSection testID="settings-local-brain-card" title={t("afmTest")}>
      <View class="gap-1.5">
        <Button
          testID="settings-run-afm-test"
          accessibilityLabel={t("afmTestSummary")}
          onPress={() => props.store.runAfmTest()}
          class="min-h-12 rounded-xl border border-border bg-muted px-3 py-2 gap-0.5 active:opacity-80"
        >
          <Text class="text-foreground text-sm font-semibold">{t("afmTest")}</Text>
          <Text class="text-muted-foreground text-xs">{t("afmTestSummary")}</Text>
        </Button>
        <If when={props.store.afmTestResult() != null}>
          <Text testID="settings-afm-result" class="text-muted-foreground text-xs">
            {props.store.afmTestResult()}
          </Text>
        </If>
      </View>
    </DeckSection>
  );

  const renderQwenBrainCard = () => (
    <DeckSection testID="settings-qwen-brain-card" title="Qwen3 local brain (on-device)">
      <View class="gap-1.5">
        <Text testID="settings-brain-mode-value" class="text-foreground text-sm font-semibold">
          {props.store.brainMode() === "local"
            ? "Nyxie's brain: Local AI — Qwen3 on this iPhone (offline)"
            : "Nyxie's brain: Nyx server — Prime on the GB10"}
        </Text>
        <View testID="settings-brain-mode-picker" class="flex-row gap-1.5">
          <Button
            testID="settings-brain-mode-local"
            accessibilityLabel="Use local AI brain on this iPhone"
            onPress={() => props.store.setBrainMode("local")}
            class={
              props.store.brainMode() === "local"
                ? "flex-1 min-h-12 rounded-xl border border-accent bg-accent/15 px-3 py-2 gap-0.5 active:opacity-80"
                : "flex-1 min-h-12 rounded-xl border border-border bg-muted px-3 py-2 gap-0.5 active:opacity-80"
            }
          >
            <Text class="text-foreground text-sm font-semibold">Local AI</Text>
            <Text class="text-muted-foreground text-xs">Qwen3 on iPhone — offline</Text>
          </Button>
          <Button
            testID="settings-brain-mode-server"
            accessibilityLabel="Use Nyx server brain"
            onPress={() => props.store.setBrainMode("server")}
            class={
              props.store.brainMode() === "server"
                ? "flex-1 min-h-12 rounded-xl border border-accent bg-accent/15 px-3 py-2 gap-0.5 active:opacity-80"
                : "flex-1 min-h-12 rounded-xl border border-border bg-muted px-3 py-2 gap-0.5 active:opacity-80"
            }
          >
            <Text class="text-foreground text-sm font-semibold">Nyx server</Text>
            <Text class="text-muted-foreground text-xs">Stage 3 — Prime on GB10</Text>
          </Button>
        </View>
        <Button testID="settings-qwen-download" accessibilityLabel="Download Qwen3-VL-4B" onPress={() => props.store.runQwenDownload()} class="min-h-12 rounded-xl border border-border bg-muted px-3 py-2 gap-0.5 active:opacity-80">
          <Text class="text-foreground text-sm font-semibold">Download Qwen3-VL-4B</Text>
          <Text class="text-muted-foreground text-xs">2.9 GB once — the brain then lives here, offline</Text>
        </Button>
        <Button testID="settings-qwen-load" accessibilityLabel="Load Qwen3" onPress={() => props.store.runQwenLoad()} class="min-h-12 rounded-xl border border-border bg-muted px-3 py-2 gap-0.5 active:opacity-80">
          <Text class="text-foreground text-sm font-semibold">Load Qwen3</Text>
          <Text class="text-muted-foreground text-xs">Into memory, Metal GPU layers maxed</Text>
        </Button>
        <Button testID="settings-qwen-test" accessibilityLabel="Test Qwen3" onPress={() => props.store.runQwenTest()} class="min-h-12 rounded-xl border border-border bg-muted px-3 py-2 gap-0.5 active:opacity-80">
          <Text class="text-foreground text-sm font-semibold">Test Qwen3</Text>
          <Text class="text-muted-foreground text-xs">One sentence, local tokens, zero network</Text>
        </Button>
        <Button testID="settings-qwen-status" accessibilityLabel="Qwen3 status" onPress={() => props.store.runQwenStatus()} class="min-h-12 rounded-xl border border-border bg-muted px-3 py-2 gap-0.5 active:opacity-80">
          <Text class="text-foreground text-sm font-semibold">Engine status</Text>
          <Text class="text-muted-foreground text-xs">Ask the on-device engine how it is</Text>
        </Button>
        <If when={props.store.qwenStatusResult() != null}>
          <Text testID="settings-qwen-status-result" class="text-muted-foreground text-xs">
            {props.store.qwenStatusResult()}
          </Text>
        </If>
        <If when={props.store.qwenTestResult() != null}>
          <Text testID="settings-qwen-result" class="text-muted-foreground text-xs">
            {props.store.qwenTestResult()}
          </Text>
        </If>
      </View>
    </DeckSection>
  );

  return (
    <View class="flex-1 flex-row gap-3.5 min-h-0">
      <View class="flex-1 min-w-0 min-h-0">
        <Scroll class="flex-1 min-h-0" contentClass="gap-3 pb-3">
          {renderDisplayCard()}
          {renderNyxiePersonalityCard()}
          {renderSystemPermissionsCard()}
          <View class="rounded-2xl border border-border bg-card p-4">
            <Text class="text-foreground text-sm font-bold">Nyxie</Text>
            <Text testID="nyxie-about-version" class="text-muted-foreground text-xs tabular-nums">
              {/* keep in sync with nsh.json version+build */}
              v1.3.9 · build 2026122203 · Nyx Studios local build — automatic updates are disabled
            </Text>
          </View>
        </Scroll>
      </View>
      <View class="flex-1 min-w-0 min-h-0">
        <Scroll class="flex-1 min-h-0" contentClass="gap-3 pb-3">
          {renderTaskApprovalCard()}
          {renderIntelligenceCard()}
          {renderLocalBrainCard()}
          {renderQwenBrainCard()}
        </Scroll>
      </View>
    </View>
  );
}
