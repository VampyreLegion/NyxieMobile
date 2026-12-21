import { t } from "../i18n";
import { Text, View } from "nsh";
import { Button } from "nsh/base";
import type { createAppStore } from "../store";

/**
 * One-tap install card (Legion's rule: a missing app must be a button click
 * away). Raised by play_media when no app for the request is installed; the
 * Get button opens that app's App Store page via the launch native service.
 */
export function InstallSuggestOverlay(props: { store: ReturnType<typeof createAppStore> }) {
  const suggestion = props.store.installSuggestion();
  if (!suggestion) return null;
  return (
    <View testID="install-suggest-overlay" class="absolute inset-0 z-50 items-center justify-center bg-black/70 px-8">
      <View class="w-96 rounded-3xl bg-muted p-6">
        <Text class="text-foreground text-center text-lg font-bold">
          {t("installNeedsApp").replace("{app}", suggestion.name)}
        </Text>
        <Text class="text-foreground mt-2 text-center text-sm opacity-70">
          {t("installNeedsAppHint")}
        </Text>
        <Button
          testID="install-get-btn"
          onPress={() => props.store.requestInstall()}
          class="mt-5 rounded-2xl bg-accent px-6 py-3 active:opacity-80"
        >
          <Text class="text-background text-center text-base font-bold">
            {t("installGetBtn").replace("{app}", suggestion.name)}
          </Text>
        </Button>
        <Button
          testID="install-later-btn"
          onPress={() => props.store.dismissInstallSuggestion()}
          class="mt-2 rounded-2xl bg-card px-6 py-3 active:opacity-80"
        >
          <Text class="text-foreground text-center text-base">{t("installLaterBtn")}</Text>
        </Button>
      </View>
    </View>
  );
}
