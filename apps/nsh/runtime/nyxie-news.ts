/**
 * NyxieNews — a tiny on-device tech-news curator.
 *
 * Pulls a couple of public RSS feeds, keeps an in-memory shortlist of unseen
 * headlines weighted toward "tech junkie" keywords, and serves one item at a
 * time for Nyxie's idle chatter. Network is used only for the fetch itself;
 * curation, dedupe and ranking all happen on the phone.
 */

const DEFAULT_FEEDS = [
  "https://news.ycombinator.com/rss",
  "https://www.theverge.com/rss/index.xml",
  "https://arstechnica.com/feed/",
];

const KEYWORDS = [
  "ai", "llm", "gpu", "nvidia", "amd", "intel", "apple", "silicon", "chip",
  "processor", "robot", "drone", "iphone", "mac", "linux", "kernel", "model",
  "openai", "anthropic", "agent", "ar ", "vr ", "vision pro", "ev ", "battery",
  "quantum", "server", "browser", "browser", "launch", "update", "beta",
  "release", "android", "windows", "steam", "space", "satellite", "wifi",
];

export interface NewsItem {
  title: string;
  link: string;
  score: number;
}

export class NyxieNews {
  private unseen: NewsItem[] = [];
  private seenTitles = new Set<string>();
  private lastFetchMs = 0;
  private lastError = "";

  constructor(
    private readonly fetcher: typeof fetch | undefined,
    private readonly feeds: string[] = DEFAULT_FEEDS,
  ) {}

  /** Refresh the shortlist; safe to call from a timer loop. */
  async refresh(force = false): Promise<void> {
    if (!this.fetcher) {
      this.lastError = "no fetch implementation";
      return;
    }
    const now = Date.now();
    if (!force && now - this.lastFetchMs < 20 * 60000) return;
    this.lastFetchMs = now;
    const items: NewsItem[] = [];
    for (const url of this.feeds) {
      try {
        const response = await this.fetcher(url, {
          headers: { Accept: "application/rss+xml, application/xml, text/xml", "User-Agent": "Nyxie/1.0" },
        });
        if (!response || !response.ok) continue;
        const xml = await response.text();
        items.push(...this.parseTitles(xml));
      } catch (error) {
        this.lastError = String(error).slice(0, 120);
      }
    }
    const fresh = items
      .filter(item => {
        const key = item.title.toLowerCase().trim();
        if (!key || this.seenTitles.has(key)) return false;
        this.seenTitles.add(key);
        return true;
      })
      .sort((a, b) => b.score - a.score);
    // Keep the queue short; oldest low-score items fall off.
    this.unseen = [...fresh.reverse(), ...this.unseen].slice(0, 24);
    if (this.seenTitles.size > 600) this.seenTitles = new Set([...this.seenTitles].slice(-300));
  }

  /** Next headline to mention, or null when nothing interesting remains. */
  pick(): NewsItem | null {
    while (this.unseen.length > 0) {
      const item = this.unseen.shift();
      if (item && item.score > 0) return item;
    }
    return null;
  }

  status(): string {
    return `${this.unseen.length} unseen stories, last error: ${this.lastError || "none"}`;
  }

  private parseTitles(xml: string): NewsItem[] {
    const out: NewsItem[] = [];
    const pattern = /<item>[\s\S]*?<title[^>]*>([\s\S]*?)<\/title>[\s\S]*?(?:<link[^>]*>([\s\S]*?)<\/link>)?[\s\S]*?<\/item>/gi;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(xml)) !== null && out.length < 20) {
      const title = this.clean(match[1] ?? "");
      const link = this.clean(match[2] ?? "");
      if (title.length < 12) continue;
      out.push({ title, link, score: this.score(title) });
    }
    return out;
  }

  private clean(raw: string): string {
    return raw
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/&#x?2?6;|&#x27;|&quot;|&gt;|&lt;|&#8217;/g, "'")
      .trim();
  }

  private score(title: string): number {
    const lower = ` ${title.toLowerCase()} `;
    let score = 1;
    for (const keyword of KEYWORDS) {
      if (lower.includes(keyword)) score += 2;
    }
    return score;
  }
}
