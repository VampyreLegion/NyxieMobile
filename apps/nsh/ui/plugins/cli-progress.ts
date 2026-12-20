import type { CliDownloadProgress } from "../../runtime/plugins/shared-types";

export function formatCliDownloadProgress(
  progress: CliDownloadProgress | undefined,
  locale: "zh-CN" | "en-US",
  fallbackLabel?: string,
): string {
  if (!progress) {
    return fallbackLabel ?? (locale === "en-US" ? "Installing..." : "Installing...");
  }
  const retryTag =
    progress.attempt > 1
      ? locale === "en-US"
        ? ` (attempt ${progress.attempt}/${progress.maxAttempts})`
        : ` (attempt ${progress.attempt}/${progress.maxAttempts}  retries)`
      : "";
  if (progress.phase === "verifying") {
    return locale === "en-US" ? `Verifying package...${retryTag}` : `Verifying package...${retryTag}`;
  }
  if (progress.phase === "extracting") {
    return locale === "en-US" ? "Extracting and configuring..." : "Extracting and configuring...";
  }
  const mb = (n: number) => (n / (1024 * 1024)).toFixed(1);
  if (progress.totalBytes && progress.totalBytes > 0) {
    const sizeText = `${mb(progress.downloadedBytes)} / ${mb(progress.totalBytes)} MB`;
    return locale === "en-US"
      ? `Downloading (${sizeText})${retryTag}`
      : `Downloading (${sizeText})${retryTag}`;
  }
  if (progress.downloadedBytes > 0) {
    const sizeText = `${mb(progress.downloadedBytes)} MB`;
    return locale === "en-US"
      ? `Downloading (${sizeText})${retryTag}`
      : `Downloading (${sizeText})${retryTag}`;
  }
  return locale === "en-US" ? `Connecting...${retryTag}` : `Connecting to download source...${retryTag}`;
}
