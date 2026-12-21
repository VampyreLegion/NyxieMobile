/**
 * Media app catalog for the play_media voice tool: which apps serve each kind
 * of request, how to probe them (canOpenURL), how to launch a search in them,
 * and their App Store ids for the one-tap Get button when nothing is installed.
 * App Store ids verified against the iTunes Search API 2026-12-20.
 */

export type MediaKind = "music" | "video" | "movie";

export interface MediaApp {
  readonly id: string;
  readonly name: string;
  /** US App Store numeric id (itms-apps://itunes.apple.com/app/id<appId>). */
  readonly appId: string;
  readonly kind: MediaKind;
  /** Probe URLs for canOpenURL (scheme:// forms declared in Info.plist). */
  readonly probeUrls: readonly string[];
  /** URL that opens the app, searching for `query` when non-empty. */
  openUrl(query: string): string;
}

const enc = encodeURIComponent;

export const MEDIA_APPS: readonly MediaApp[] = [
  {
    id: "spotify",
    name: "Spotify",
    appId: "324684580",
    kind: "music",
    probeUrls: ["spotify://", "spotifyx://"],
    openUrl: (q) => (q ? `spotify:search:${enc(q)}` : "spotify:"),
  },
  {
    id: "soundcloud",
    name: "SoundCloud",
    appId: "336353151",
    kind: "music",
    probeUrls: ["soundcloud://"],
    openUrl: (q) => (q ? `https://soundcloud.com/search?q=${enc(q)}` : "soundcloud://"),
  },
  {
    id: "apple-music",
    name: "Apple Music",
    appId: "1108187390",
    kind: "music",
    probeUrls: ["music://"],
    openUrl: (q) => (q ? `https://music.apple.com/us/search?term=${enc(q)}` : "music://"),
  },
  {
    id: "youtube",
    name: "YouTube",
    appId: "544007664",
    kind: "video",
    probeUrls: ["vnd.youtube://", "youtube://"],
    openUrl: (q) => (q ? `vnd.youtube://results?search_query=${enc(q)}` : "vnd.youtube://"),
  },
  {
    id: "twitch",
    name: "Twitch",
    appId: "460177396",
    kind: "video",
    probeUrls: ["twitch.tv://"],
    openUrl: (q) => (q ? `https://www.twitch.tv/search?term=${enc(q)}` : "twitch.tv://"),
  },
  {
    id: "netflix",
    name: "Netflix",
    appId: "363590051",
    kind: "movie",
    probeUrls: ["nfx://", "nf://"],
    openUrl: () => "nfx://",
  },
  {
    id: "disney",
    name: "Disney+",
    appId: "1446075923",
    kind: "movie",
    probeUrls: ["disney://"],
    openUrl: () => "disney://",
  },
  {
    id: "prime-video",
    name: "Amazon Prime Video",
    appId: "545519333",
    kind: "movie",
    probeUrls: ["aiv://"],
    openUrl: () => "aiv://",
  },
];

/** Catalog entries for a kind, in preference order. */
export function preferredAppsFor(kind: MediaKind): MediaApp[] {
  return MEDIA_APPS.filter((app) => app.kind === kind);
}

export function appStorePageUrl(appId: string): string {
  return `itms-apps://itunes.apple.com/app/id${appId}`;
}
