import type { SupportEvent, SupportKind } from "./memory";
import type { FollowerCounts, StreamState, QueueRole, QueueSource } from "./types";

/**
 * The info bar under the board (where subtitles used to be): it cycles through how to play her,
 * this stream's latest supporters and the follower goal. While she answers someone in chat it
 * shows who she's answering instead (components/overlay/InfoBar.tsx).
 */
export const SLIDE_MS = 8_000;

export interface SupporterItem {
  /** "Follower", "Member", "Super Chat"… (the slide's tag already says "Thank you"). */
  label: string;
  name: string;
  /** "$5.00", "12 months", "23 viewers"… */
  detail?: string;
}

export type InfoSlide =
  | {
      kind: "play";
      /** !challenge works in chat (the viewer queue is open). */
      chat: boolean;
      /** Her Lichess account, when she takes challenges there. */
      account?: string;
      /** Challenge sent to this Lichess name, waiting for them to accept. */
      current?: string;
      /** Who plays her next from the queue, and how many are waiting in all. */
      next?: string;
      /** Where the next one came from and who they are, for their tag. */
      nextTag?: { source?: QueueSource; role?: QueueRole };
      waiting: number;
    }
  | { kind: "supporters"; items: SupporterItem[] }
  | { kind: "goal"; label: string; current: number; target: number };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The groups shown, in order; each shows the newest event of its kinds. */
const GROUPS: { kinds: readonly SupportKind[]; label: (e: SupportEvent) => string }[] = [
  { kinds: ["follow"], label: () => "Follower" },
  { kinds: ["sub", "resub", "giftsub", "member"], label: (e) => (e.platform === "youtube" ? "Member" : "Sub") },
  { kinds: ["raid"], label: () => "Raid" },
  { kinds: ["superchat", "gift"], label: (e) => (e.kind === "gift" ? "Gift" : "Super Chat") },
];

function detailOf(e: SupportEvent): string | undefined {
  switch (e.kind) {
    case "resub":
      return e.amount ? plural(e.amount, "month") : e.detail;
    case "giftsub":
      return `gifted ${e.amount ?? 1}`;
    case "raid":
      return e.amount ? plural(e.amount, "viewer") : undefined;
    case "gift":
      return e.detail ? `${e.detail}${e.amount ? ` ×${e.amount}` : ""}` : undefined;
    default:
      return e.detail;
  }
}

/** The newest follower, sub or member, raid and Super Chat this stream (`events` newest first). */
export function latestSupporters(events: readonly SupportEvent[]): SupporterItem[] {
  const items: SupporterItem[] = [];
  for (const g of GROUPS) {
    const e = events.find((x) => g.kinds.includes(x.kind));
    if (e) items.push({ label: g.label(e), name: e.name, ...(detailOf(e) ? { detail: detailOf(e) } : {}) });
  }
  return items;
}

/** YouTube subscribers plus Twitch followers; null when no platform has reported a count. */
export function followerTotal(c: FollowerCounts | undefined): number | null {
  const counts = [c?.youtube, c?.twitch].filter((n): n is number => typeof n === "number");
  return counts.length ? counts.reduce((a, b) => a + b, 0) : null;
}

type BarState = Pick<StreamState, "bot" | "viewerQueue" | "supporters" | "goal" | "followers">;

/**
 * What the bar cycles through right now. `boardCard`: the big "Play Trixie!" card is on the board
 * (between games), so the bar doesn't say the same thing again, unless it would be empty: then it
 * keeps how to play her, so the space under the board is never a blank hole.
 */
export function infoSlides(state: BarState, { boardCard }: { boardCard: boolean }): InfoSlide[] {
  const slides: InfoSlide[] = [];
  const items = latestSupporters(state.supporters ?? []);
  const total = followerTotal(state.followers);
  const goal = state.goal?.on && total !== null;
  const queue = state.viewerQueue;
  const chat = queue.settings.open;
  const account = state.bot.mode !== "off" && state.bot.account ? state.bot.account : undefined;
  if ((!boardCard || (!items.length && !goal)) && (chat || account)) {
    slides.push({
      kind: "play",
      chat,
      ...(account ? { account } : {}),
      ...(queue.current ? { current: queue.current.lichessName } : {}),
      ...(queue.entries[0] ? { next: queue.entries[0].twitchName, nextTag: { source: queue.entries[0].source, role: queue.entries[0].role } } : {}),
      waiting: queue.entries.length,
    });
  }
  if (items.length) slides.push({ kind: "supporters", items });
  if (goal) slides.push({ kind: "goal", label: state.goal!.label, current: total!, target: state.goal!.target });
  return slides;
}
