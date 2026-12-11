import type { TwitchAuth } from "./auth";

const BASE = "https://api.twitch.tv/helix";
const REQUEST_TIMEOUT_MS = 15_000;

export class HelixError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly detail: string,
  ) {
    super(`Twitch ${status} on ${path}${detail ? `: ${detail}` : ""}`);
    this.name = "HelixError";
  }
}

export interface HelixUser {
  id: string;
  login: string;
  display_name: string;
}

export interface SentChat {
  message_id: string;
  is_sent: boolean;
  drop_reason?: { code: string; message: string } | null;
}

/** Twitch's REST API as Trixie's account. A 401 refreshes the token once and retries. */
export class Helix {
  constructor(private readonly auth: TwitchAuth) {}

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown, retried = false): Promise<T> {
    const res = await fetch(BASE + path, {
      method,
      headers: {
        Authorization: `Bearer ${this.auth.accessToken}`,
        "Client-Id": this.auth.clientId,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (res.status === 401 && !retried) {
      await this.auth.refresh();
      return this.request<T>(method, path, body, true);
    }
    const text = await res.text();
    if (!res.ok) {
      let detail = text.slice(0, 200);
      try {
        detail = String((JSON.parse(text) as { message?: string }).message ?? detail);
      } catch {
        // keep the raw text
      }
      throw new HelixError(res.status, path, detail);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  async user(login: string): Promise<HelixUser | null> {
    const r = await this.request<{ data: HelixUser[] }>("GET", `/users?login=${encodeURIComponent(login)}`);
    return r.data[0] ?? null;
  }

  /**
   * The channel's follower total. Without the moderator:read:followers scope Twitch still
   * returns the total (just not the list), so no new sign-in is needed.
   */
  async followerTotal(broadcasterId: string): Promise<number> {
    const r = await this.request<{ total?: number }>("GET", `/channels/followers?broadcaster_id=${encodeURIComponent(broadcasterId)}&first=1`);
    return r.total ?? 0;
  }

  /** Does `userId` follow the channel? Needs the moderator:read:followers scope (signed in as the channel). */
  async follows(broadcasterId: string, userId: string): Promise<boolean> {
    const r = await this.request<{ data?: unknown[] }>(
      "GET",
      `/channels/followers?broadcaster_id=${encodeURIComponent(broadcasterId)}&user_id=${encodeURIComponent(userId)}`,
    );
    return (r.data?.length ?? 0) > 0;
  }

  async sendChat(broadcasterId: string, senderId: string, message: string, replyTo?: string): Promise<SentChat | null> {
    const r = await this.request<{ data: SentChat[] }>("POST", "/chat/messages", {
      broadcaster_id: broadcasterId,
      sender_id: senderId,
      message,
      ...(replyTo ? { reply_parent_message_id: replyTo } : {}),
    });
    return r.data[0] ?? null;
  }

  /** Subscribes this EventSub WebSocket session to one event type. */
  subscribe(sessionId: string, type: string, version: string, condition: Record<string, string>) {
    return this.request("POST", "/eventsub/subscriptions", {
      type,
      version,
      condition,
      transport: { method: "websocket", session_id: sessionId },
    });
  }
}
