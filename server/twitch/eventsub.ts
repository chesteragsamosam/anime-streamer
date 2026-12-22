/** Twitch EventSub over WebSocket: one session, kept alive and reconnected. */

export const EVENTSUB_URL = "wss://eventsub.wss.twitch.tv/ws?keepalive_timeout_seconds=30";
/** Extra wait past Twitch's keep-alive window before calling the connection dead. */
const KEEPALIVE_MARGIN_MS = 5_000;
const SEEN_MAX = 500;

export interface EventSubMessage {
  metadata: {
    message_id: string;
    message_type: "session_welcome" | "session_keepalive" | "notification" | "session_reconnect" | "revocation" | string;
    message_timestamp: string;
    subscription_type?: string;
  };
  payload: {
    session?: { id: string; keepalive_timeout_seconds: number | null; reconnect_url: string | null };
    subscription?: { type: string; status: string };
    event?: unknown;
  };
}

export interface EventSubHandlers {
  /** A fresh session: subscribe to everything again (within 10 s, or Twitch closes it). */
  onSession(sessionId: string): void | Promise<void>;
  onNotification(type: string, event: unknown): void;
  onRevocation(type: string, status: string): void;
  onDown(detail: string): void;
}

/** Remembers recent message ids: Twitch may deliver a notification more than once. */
export class SeenIds {
  private set = new Set<string>();
  private order: string[] = [];

  constructor(private readonly max = SEEN_MAX) {}

  /** True the first time an id is seen. */
  add(id: string): boolean {
    if (this.set.has(id)) return false;
    this.set.add(id);
    this.order.push(id);
    if (this.order.length > this.max) this.set.delete(this.order.shift()!);
    return true;
  }
}

type Socket = Pick<WebSocket, "close" | "onmessage" | "onclose" | "onerror">;

export class EventSubSocket {
  /** The socket whose session the subscriptions belong to. */
  private ws: Socket | null = null;
  /** During a session_reconnect: the new socket, until its welcome arrives. */
  private next: Socket | null = null;
  private idle: NodeJS.Timeout | null = null;
  private retry: NodeJS.Timeout | null = null;
  private backoff = 1_000;
  private keepaliveMs = 30_000;
  private stopped = true;
  private readonly seen = new SeenIds();

  constructor(
    private readonly handlers: EventSubHandlers,
    private readonly connect: (url: string) => Socket = (url) => new WebSocket(url),
    private readonly url = EVENTSUB_URL,
  ) {}

  start() {
    this.stopped = false;
    this.open(this.url, false);
  }

  stop() {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.clearIdle();
    for (const s of [this.ws, this.next]) s?.close();
    this.ws = this.next = null;
  }

  private open(url: string, isReconnect: boolean) {
    const ws = this.connect(url);
    if (isReconnect) {
      this.next?.close();
      this.next = ws;
    } else {
      this.ws = ws;
    }
    ws.onmessage = (ev: MessageEvent) => this.onMessage(ws, String(ev.data));
    ws.onerror = () => {}; // onclose follows
    ws.onclose = (ev: CloseEvent) => {
      if (ws === this.next) {
        // The reconnect failed; the old socket keeps going until Twitch closes it.
        this.next = null;
        return;
      }
      if (ws !== this.ws) return; // an old socket we already left
      this.lost(`closed (${ev.code}${ev.reason ? ` ${ev.reason}` : ""})`);
    };
  }

  private onMessage(ws: Socket, raw: string) {
    if (this.stopped || (ws !== this.ws && ws !== this.next)) return;
    let msg: EventSubMessage;
    try {
      msg = JSON.parse(raw) as EventSubMessage;
    } catch {
      return;
    }
    const type = msg.metadata?.message_type;

    if (type === "session_welcome") {
      const session = msg.payload.session;
      if (!session) return;
      if (ws === this.next) {
        // Reconnected: the subscriptions moved over by themselves.
        const old = this.ws;
        this.ws = ws;
        this.next = null;
        old?.close();
        this.armIdle(session.keepalive_timeout_seconds);
        return;
      }
      if (ws !== this.ws) return;
      this.backoff = 1_000;
      this.armIdle(session.keepalive_timeout_seconds);
      void this.handlers.onSession(session.id);
      return;
    }

    if (ws === this.ws) this.armIdle();

    switch (type) {
      case "notification": {
        const subType = msg.payload.subscription?.type ?? msg.metadata.subscription_type;
        if (subType && this.seen.add(msg.metadata.message_id)) this.handlers.onNotification(subType, msg.payload.event);
        break;
      }
      case "session_reconnect": {
        const url = msg.payload.session?.reconnect_url;
        if (url && ws === this.ws) this.open(url, true);
        break;
      }
      case "revocation": {
        const sub = msg.payload.subscription;
        if (sub) this.handlers.onRevocation(sub.type, sub.status);
        break;
      }
    }
  }

  private armIdle(keepaliveSec?: number | null) {
    if (keepaliveSec) this.keepaliveMs = keepaliveSec * 1000;
    this.clearIdle();
    this.idle = setTimeout(() => this.lost("no keep-alive from Twitch"), this.keepaliveMs + KEEPALIVE_MARGIN_MS);
  }

  private clearIdle() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
  }

  /** Drops the session and opens a fresh one (which needs new subscriptions). */
  private lost(detail: string) {
    this.clearIdle();
    const dead = this.ws;
    this.ws = null;
    this.next?.close();
    this.next = null;
    dead?.close();
    if (this.stopped) return;
    this.handlers.onDown(`${detail}; reconnecting in ${Math.round(this.backoff / 1000)}s`);
    this.retry = setTimeout(() => {
      this.retry = null;
      if (!this.stopped) this.open(this.url, false);
    }, this.backoff);
    this.backoff = Math.min(this.backoff * 2, 60_000);
  }
}
