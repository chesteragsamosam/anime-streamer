import type { ChatMessage, TwitchSubscriptionStatus } from "../../shared/types";
import { log } from "../log";
import { store } from "../store";
import { speechQueue } from "../speech-queue";
import { trixieSays } from "../app-chat";
import { TwitchAuth, TwitchAuthError, missingScopes, type TokenInfo } from "./auth";
import { Helix, HelixError } from "./helix";
import { EventSubSocket } from "./eventsub";
import { SUBSCRIPTIONS, conditionFor, isPrivileged, toAlert, toChatMessage, type ChatMessageEvent } from "./events";
import { Cooldowns, parseCommand, runCommand, type CommandDeps } from "./commands";

const VALIDATE_EVERY_MS = 60 * 60_000;
/** While the follower goal is on, her follower total is asked again this often. */
const COUNT_EVERY_MS = 5 * 60_000;
const COUNT_CHECK_MS = 60_000;
/** Gap between Trixie's own chat messages (Twitch allows far more; this keeps her from spamming). */
const SEND_GAP_MS = 1_200;
const SEND_QUEUE_MAX = 8;
/** At most one spoken follow thank-you per this long; the toast always shows. */
const FOLLOW_SPEECH_GAP_MS = 20_000;
const CHAT_MAX = 500;

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

type Commands = Omit<CommandDeps, "state">;

/**
 * Trixie on Twitch, as her own account: reads chat (onto the overlay), answers
 * !commands, and turns follows, subs and raids into alerts with a spoken thank-you.
 */
export class TwitchService {
  private readonly helix: Helix;
  private readonly socket: EventSubSocket;
  private readonly cooldowns = new Cooldowns();
  private me: TokenInfo | null = null;
  private broadcasterId: string | null = null;
  private validateTimer: NodeJS.Timeout | null = null;
  private outbox: { text: string; replyTo?: string }[] = [];
  private sending = false;
  private lastFollowSpeech = 0;
  /** Checks her follower total for the follower goal (the overlay's info bar). */
  private countTimer: NodeJS.Timeout | null = null;
  private countedAt = 0;
  private running = false;

  constructor(
    private readonly auth: TwitchAuth,
    private readonly channel: string,
    private readonly commands: Commands,
    /** Chat messages that aren't !commands (from this channel, not Trixie): the brain may answer. */
    private readonly onTalk: (message: ChatMessage) => void = () => {},
  ) {
    this.helix = new Helix(auth);
    this.socket = new EventSubSocket({
      onSession: (id) => this.subscribeAll(id),
      onNotification: (type, ev) => this.onNotification(type, ev),
      onRevocation: (type, status) => {
        log.warn("twitch", `Twitch stopped sending ${type} (${status})`);
        this.setSubscription(type, false, status);
      },
      onDown: (detail) => store.setService("twitch", { state: "connecting", detail: `EventSub ${detail}` }),
    });
  }

  get connected() {
    return this.running && this.me !== null;
  }

  async start() {
    if (this.running) return;
    if (!this.auth.signedIn) {
      store.setService("twitch", { state: "ready", detail: "Not signed in. Press Connect Twitch in the dashboard." });
      return;
    }
    this.running = true;
    store.setService("twitch", { state: "connecting", detail: "Checking the Twitch login" });
    try {
      this.me = await this.auth.check();
      const missing = missingScopes(this.me.scopes);
      if (missing.length) log.warn("twitch", `The Twitch login is missing ${missing.join(", ")}. Press Connect Twitch again to fix.`);
      if (this.me.login === this.channel) {
        this.broadcasterId = this.me.userId;
      } else {
        const ch = await this.helix.user(this.channel);
        if (!ch) throw new Error(`No Twitch channel called "${this.channel}" (TWITCH_CHANNEL)`);
        this.broadcasterId = ch.id;
        log.warn("twitch", `Signed in as ${this.me.login}, not ${this.channel}: follows and subs only work when signed in as the channel`);
      }
    } catch (err) {
      this.running = false;
      this.me = null;
      const detail = errText(err);
      store.setService("twitch", { state: "error", detail });
      log.error("twitch", detail);
      return;
    }
    store.setTwitch({ login: this.me.login, subscriptions: [] });
    log.info("twitch", `Signed in as ${this.me.login}, joining #${this.channel}`);
    this.socket.start();
    this.validateTimer = setInterval(() => void this.revalidate(), VALIDATE_EVERY_MS);
    void this.recount(true);
    this.countTimer = setInterval(() => void this.recount(), COUNT_CHECK_MS);
  }

  /** Her follower total, for the follower goal: at sign-in, then every few minutes while the goal is on. */
  private async recount(now = false) {
    if (!this.connected || !this.broadcasterId) return;
    if (!now && (!store.state.goal.on || Date.now() - this.countedAt < COUNT_EVERY_MS)) return;
    this.countedAt = Date.now();
    try {
      const total = await this.helix.followerTotal(this.broadcasterId);
      if (this.connected) store.setFollowers({ twitch: total });
    } catch (err) {
      log.warn("twitch", `Couldn't check the follower count: ${errText(err)}`);
    }
  }

  private follows = new Map<string, boolean>();

  /**
   * Does this Twitch user follow the channel? For the "Follower" tag in the viewer queue.
   * Remembered for the session; false when it can't be checked.
   */
  async isFollower(userId: string): Promise<boolean> {
    const known = this.follows.get(userId);
    if (known !== undefined) return known;
    if (!this.connected || !this.broadcasterId) return false;
    try {
      const yes = await this.helix.follows(this.broadcasterId, userId);
      this.follows.set(userId, yes);
      return yes;
    } catch (err) {
      log.warn("twitch", `Couldn't check if a chatter follows: ${errText(err)}`);
      return false;
    }
  }

  stop() {
    this.running = false;
    this.socket.stop();
    if (this.validateTimer) clearInterval(this.validateTimer);
    this.validateTimer = null;
    if (this.countTimer) clearInterval(this.countTimer);
    this.countTimer = null;
    this.me = null;
    this.outbox = [];
  }

  /** After a new sign-in from the dashboard. */
  async restart() {
    this.stop();
    await this.start();
  }

  signOut() {
    this.stop();
    this.auth.signOut();
    store.setTwitch({ login: undefined, subscriptions: [] });
    store.setFollowers({ twitch: undefined });
    store.setService("twitch", { state: "ready", detail: "Signed out. Press Connect Twitch in the dashboard." });
    log.info("twitch", "Signed out of Twitch");
  }

  private async revalidate() {
    try {
      this.me = await this.auth.check();
    } catch (err) {
      log.error("twitch", errText(err));
      if (err instanceof TwitchAuthError && err.needsSignIn) {
        this.stop();
        store.setService("twitch", { state: "error", detail: "Login expired. Press Connect Twitch in the dashboard." });
      }
    }
  }

  // ── EventSub ────────────────────────────────────────────

  private async subscribeAll(sessionId: string) {
    if (!this.me || !this.broadcasterId) return;
    store.setService("twitch", { state: "connecting", detail: "Subscribing to chat and alerts" });
    const results: TwitchSubscriptionStatus[] = await Promise.all(
      SUBSCRIPTIONS.map(async (sub) => {
        try {
          await this.helix.subscribe(sessionId, sub.type, sub.version, conditionFor(sub.condition, this.broadcasterId!, this.me!.userId));
          return { type: sub.type, ok: true };
        } catch (err) {
          if (err instanceof HelixError && err.status === 409) return { type: sub.type, ok: true };
          const detail = err instanceof HelixError ? `${err.status} ${err.detail}` : errText(err);
          return { type: sub.type, ok: false, detail };
        }
      }),
    );
    store.setTwitch({ subscriptions: results });
    const failed = results.filter((r) => !r.ok);
    for (const f of failed) log.warn("twitch", `Couldn't subscribe to ${f.type}: ${f.detail}`);
    const chatOk = results.find((r) => r.type === "channel.chat.message")?.ok;
    if (!chatOk) {
      store.setService("twitch", { state: "error", detail: "Couldn't read chat; see the logs" });
      return;
    }
    store.setService("twitch", {
      state: "ok",
      detail: `#${this.channel} as ${this.me.login}${failed.length ? ` · ${failed.length} alert type${failed.length === 1 ? "" : "s"} unavailable` : ""}`,
    });
  }

  private setSubscription(type: string, ok: boolean, detail?: string) {
    store.setTwitch({ subscriptions: store.state.twitch.subscriptions.map((s) => (s.type === type ? { type, ok, detail } : s)) });
  }

  private onNotification(type: string, event: unknown) {
    const ev = (event ?? {}) as Record<string, unknown>;
    switch (type) {
      case "channel.chat.message":
        this.onChat(ev as unknown as ChatMessageEvent);
        return;
      case "channel.chat.message_delete":
        store.removeChat(String(ev.message_id));
        return;
      case "channel.chat.clear_user_messages":
        store.removeChatByUser(String(ev.target_user_login));
        return;
      case "channel.chat.clear":
        store.clearChat();
        return;
    }
    const alert = toAlert(type, ev);
    if (!alert) return;
    store.alert({ kind: alert.kind, title: alert.title, detail: alert.detail });
    if (alert.support) store.supported({ ...alert.support, at: Date.now() });
    log.info("twitch", alert.title);
    const now = Date.now();
    if (alert.throttled) {
      if (now - this.lastFollowSpeech < FOLLOW_SPEECH_GAP_MS) return;
      this.lastFollowSpeech = now;
    }
    speechQueue.enqueue({ text: alert.line, emotion: alert.emotion, source: "alert" });
  }

  private onChat(ev: ChatMessageEvent) {
    // Shared Chat: messages from the other channels show up too, but commands are only for this one.
    const fromHere = !ev.source_broadcaster_user_id || ev.source_broadcaster_user_id === ev.broadcaster_user_id;
    const msg = toChatMessage(ev);
    store.addChat(msg);
    if (!fromHere || ev.chatter_user_id === this.me?.userId) return;

    const cmd = parseCommand(msg.text);
    if (!cmd) {
      if (!msg.text.trim().startsWith("!")) this.onTalk(msg);
      return;
    }
    const chatter = {
      id: ev.chatter_user_id,
      login: ev.chatter_user_login,
      displayName: msg.displayName,
      privileged: isPrivileged(msg.badges),
      platform: "twitch" as const,
      badges: msg.badges,
    };
    if (!this.cooldowns.take(cmd.name, chatter)) return;
    void runCommand(cmd.name, cmd.args, chatter, { ...this.commands, state: () => store.state })
      // Replies show on the overlay only; she doesn't post in Twitch chat.
      .then((reply) => reply && trixieSays(reply))
      .catch((err) => log.warn("twitch", `!${cmd.name}: ${errText(err)}`));
  }

  // ── Chat out ────────────────────────────────────────────

  /** Sends a chat message as Trixie (queued, a little apart). */
  say(text: string, replyTo?: string) {
    const clean = text.replace(/\s+/g, " ").trim().slice(0, CHAT_MAX);
    if (!clean || !this.connected) return;
    if (this.outbox.length >= SEND_QUEUE_MAX) {
      log.warn("twitch", "Chat send queue full; dropped a message");
      return;
    }
    this.outbox.push({ text: clean, replyTo });
    void this.drain();
  }

  private async drain() {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.outbox.length && this.connected && this.broadcasterId && this.me) {
        const { text, replyTo } = this.outbox.shift()!;
        try {
          const r = await this.helix.sendChat(this.broadcasterId, this.me.userId, text, replyTo);
          if (r && !r.is_sent) log.warn("twitch", `Twitch dropped Trixie's message: ${r.drop_reason?.message ?? "no reason"}`);
        } catch (err) {
          log.warn("twitch", `Chat send failed: ${errText(err)}`);
        }
        await new Promise((r) => setTimeout(r, SEND_GAP_MS));
      }
    } finally {
      this.sending = false;
    }
  }
}
