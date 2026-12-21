import { t } from "../i18n";
import { Text, View } from "nsh";
import { Button } from "nsh/base";
import type { createAppStore } from "../store";
import { WebImageView } from "./WebImageView";

/** Full-screen picture fetched from the web by the show_picture voice tool. */
export function PictureOverlay(props: { store: ReturnType<typeof createAppStore> }) {
  const picture = props.store.pictureOverlay();
  if (!picture) return null;
  return (
    <View testID="picture-overlay" class="absolute inset-0 z-50 bg-black">
      <View class="absolute top-0 right-0 left-0 bottom-14">
        <WebImageView url={picture.url} />
      </View>
      <View class="absolute right-0 bottom-0 left-0 flex-row items-center justify-between gap-3 bg-black px-4 py-3">
        <Text class="text-foreground text-sm font-semibold flex-1" style={{ numberOfLines: 1 }}>
          {picture.caption}
        </Text>
        <Button
          testID="picture-close-btn"
          onPress={() => props.store.dismissPicture()}
          class="rounded-xl bg-muted px-4 py-2 active:opacity-80"
        >
          <Text class="text-foreground text-sm font-semibold">{t("pictureCloseBtn")}</Text>
        </Button>
      </View>
    </View>
  );
}
