const BASE = "https://www.googleapis.com/youtube/v3";
const REQUEST_TIMEOUT_MS = 15_000;

/** Quota units each call costs (YouTube Data API v3 quota table). */
export const COST = { channel: 1, broadcasts: 1, messages: 5 } as const;

export class YouTubeApiError extends Error {
  constructor(
    readonly status: number,
    /** Google's reason code: quotaExceeded, liveChatEnded, liveChatNotFound, liveChatDisabled, forbidden… */
    readonly reason: string,
    message: string,
  ) {
    super(message);
    this.name = "YouTubeApiError";
  }

  get quotaExceeded() {
    return this.reason === "quotaExceeded" || this.reason === "dailyLimitExceeded" || this.reason === "rateLimitExceeded";
  }

  /** The chat is gone: the broadcast ended or chat was switched off. */
  get chatGone() {
    return ["liveChatEnded", "liveChatNotFound", "liveChatDisabled"].includes(this.reason);
  }
}

/** One chat item as YouTube sends it (only the fields used). */
export interface LiveChatItem {
  id: string;
  snippet: {
    type: string;
    publishedAt?: string;
    displayMessage?: string;
    authorChannelId?: string;
    textMessageDetails?: { messageText?: string };
    superChatDetails?: { amountDisplayString?: string; userComment?: string; tier?: number };
    superStickerDetails?: { amountDisplayString?: string; superStickerMetadata?: { altText?: string } };
    newSponsorDetails?: { memberLevelName?: string; isUpgrade?: boolean };
    memberMilestoneChatDetails?: { memberLevelName?: string; memberMonth?: number; userComment?: string };
    membershipGiftingDetails?: { giftMembershipsCount?: number; giftMembershipsLevelName?: string };
    userBannedDetails?: { bannedUserDetails?: { channelId?: string; displayName?: string } };
    giftDetails?: { giftName?: string; comboCount?: number; altText?: string };
  };
  authorDetails?: {
    channelId: string;
    displayName: string;
    isChatOwner?: boolean;
    isChatModerator?: boolean;
    isChatSponsor?: boolean;
    isVerified?: boolean;
  };
}

export interface ChatPage {
  items: LiveChatItem[];
  nextPageToken?: string;
  pollingIntervalMillis?: number;
  /** Set once the broadcast has gone offline. */
  offlineAt?: string;
}

export interface Broadcast {
  id: string;
  title: string;
  liveChatId: string;
}

export interface Channel {
  id: string;
  title: string;
  /** "@trixietal" */
  handle?: string;
  /** Her subscriber count (YouTube rounds big ones to 3 figures); missing when she hides it. */
  subscribers?: number;
}

interface Auth {
  accessToken(): Promise<string>;
  refresh(): Promise<string>;
}

/** The few YouTube Data API calls Trixie needs, signed in as her channel. Every call reports its quota cost. */
export class YouTubeApi {
  constructor(
    private readonly auth: Auth,
    private readonly spend: (units: number) => void,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  private async get<T>(path: string, params: Record<string, string>, cost: number, retried = false): Promise<T> {
    const token = await this.auth.accessToken();
    const res = await this.fetcher(`${BASE}/${path}?${new URLSearchParams(params).toString()}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    this.spend(cost);
    if (res.status === 401 && !retried) {
      await this.auth.refresh();
      return this.get(path, params, cost, true);
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const err = (body.error ?? {}) as { message?: string; errors?: { reason?: string }[] };
      const reason = err.errors?.[0]?.reason ?? "";
      throw new YouTubeApiError(res.status, reason, `YouTube ${res.status}${reason ? ` ${reason}` : ""}: ${(err.message ?? "").slice(0, 200)}`);
    }
    return body as T;
  }

  /** The signed-in channel, with its subscriber count (the same 1 unit: statistics cost nothing extra). */
  async channel(): Promise<Channel | null> {
    const r = await this.get<{
      items?: { id: string; snippet?: { title?: string; customUrl?: string }; statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean } }[];
    }>("channels", { part: "snippet,statistics", mine: "true" }, COST.channel);
    const c = r.items?.[0];
    if (!c) return null;
    const subs = c.statistics?.hiddenSubscriberCount ? NaN : Number(c.statistics?.subscriberCount);
    return { id: c.id, title: c.snippet?.title ?? c.id, handle: c.snippet?.customUrl, ...(Number.isFinite(subs) ? { subscribers: subs } : {}) };
  }

  /** Her broadcast that's live right now (with its chat), or null. */
  async liveBroadcast(): Promise<Broadcast | null> {
    const r = await this.get<{ items?: { id: string; snippet?: { title?: string; liveChatId?: string } }[] }>(
      "liveBroadcasts",
      // broadcastType defaults to "event"; "all" includes the always-on stream key's broadcast too.
      { part: "snippet", broadcastStatus: "active", broadcastType: "all", maxResults: "5" },
      COST.broadcasts,
    );
    const b = r.items?.find((i) => i.snippet?.liveChatId);
    return b ? { id: b.id, title: b.snippet?.title ?? "", liveChatId: b.snippet!.liveChatId! } : null;
  }

  /** New chat items since `pageToken` (the first call returns recent history). */
  messages(liveChatId: string, pageToken?: string): Promise<ChatPage> {
    const params: Record<string, string> = { liveChatId, part: "snippet,authorDetails", maxResults: "200" };
    if (pageToken) params.pageToken = pageToken;
    return this.get<ChatPage>("liveChat/messages", params, COST.messages);
  }
}
