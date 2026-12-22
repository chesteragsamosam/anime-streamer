import type { ChatMessage, ServiceStatus } from "../../shared/types";
import { trixieSays } from "../app-chat";
import { log } from "../log";
import { store } from "../store";
import { speechQueue } from "../speech-queue";
import { Cooldowns, parseCommand, runCommand, type CommandDeps } from "../twitch/commands";
import { GoogleAuthError, type GoogleAuth } from "./auth";
import { YouTubeApiError, type Channel, type LiveChatItem, type YouTubeApi } from "./api";
import { isPrivileged, readItem } from "./events";

/** While she isn't live, look for her broadcast this often (1 quota unit each). */
const FIND_EVERY_MS = 60_000;
/** Out of quota: check again this rarely (it resets at midnight Pacific time). */
const QUOTA_RETRY_MS = 30 * 60_000;
/** After a network hiccup or a YouTube error, try again after this long. */
const RETRY_MS = 15_000;
/** Messages from before she connected that still show on the overlay (no commands or alerts for them). */
const HISTORY_SHOWN = 15;
/** At most one spoken thank-you for gifts per this long; the toast always shows. */
const GIFT_SPEECH_GAP_MS = 20_000;
const SEEN_MAX = 2_000;
/** While the follower goal is on, her subscriber count is asked again this often (1 quota unit). */
const COUNT_EVERY_MS = 5 * 60_000;
const COUNT_CHECK_MS = 60_000;

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

type Commands = Omit<CommandDeps, "state">;

export interface YouTubeOptions {
  /** Read chat at most this often (ms), even if YouTube says sooner is fine. */
  minPollMs: number;
}

/**
 * Trixie on YouTube, signed in as her channel (read-only): finds her live broadcast, reads its
 * chat onto the overlay, answers !commands on the overlay, and turns Super Chats, memberships and
 * gifts into alerts with a spoken thank-you. She never posts in YouTube chat.
 */
export class YouTubeService {
  private running = false;
  /** Bumped on every stop, so a loop from before can't carry on. */
  private generation = 0;
  private timer: NodeJS.Timeout | null = null;
  private channel: Channel | null = null;
  private chatId: string | null = null;
  private pageToken: string | undefined;
  private firstPage = true;
  private seen = new Set<string>();
  private readonly cooldowns = new Cooldowns();
  private lastGiftSpeech = 0;
  /** Checks her subscriber count for the follower goal (the overlay's info bar). */
  private countTimer: NodeJS.Timeout | null = null;
  private countedAt = 0;

  constructor(
    private readonly auth: GoogleAuth,
    private readonly api: YouTubeApi,
    private readonly commands: Commands,
    /** Chat messages that aren't !commands (not from her own channel): the brain may answer. */
    private readonly onTalk: (message: ChatMessage) => void,
    private readonly options: YouTubeOptions,
  ) {}

  /** The signed-in channel's handle ("trixietal"), for spotting her name in chat. */
  get handle(): string | undefined {
    return this.channel?.handle?.replace(/^@/, "").toLowerCase();
  }

  async start() {
    if (this.running) return;
    if (!this.auth.signedIn) {
      this.status({ state: "ready", detail: "Not signed in. Press Connect YouTube in the dashboard." });
      return;
    }
    this.running = true;
    const gen = ++this.generation;
    this.status({ state: "connecting", detail: "Checking the YouTube login" });
    try {
      this.channel = await this.api.channel();
      if (gen !== this.generation) return;
      if (!this.channel) throw new Error("This Google account has no YouTube channel. Sign in with Trixie's channel.");
      const { subscribers, ...channel } = this.channel;
      store.setYouTube({ channel });
      this.counted(subscribers);
      log.info("youtube", `Signed in as ${this.channel.title}${this.channel.handle ? ` (${this.channel.handle})` : ""}`);
    } catch (err) {
      if (gen === this.generation) this.fail(err, gen, () => this.restartLater(gen));
      return;
    }
    void this.find(gen);
  }

  /** Her subscriber count, for the follower goal; asked again every few minutes while the goal is on. */
  private counted(subscribers: number | undefined) {
    this.countedAt = Date.now();
    store.setFollowers({ youtube: subscribers });
    this.countTimer ??= setInterval(() => void this.recount(), COUNT_CHECK_MS);
    this.countTimer.unref?.();
  }

  private async recount() {
    if (!this.running || !store.state.goal.on || Date.now() - this.countedAt < COUNT_EVERY_MS) return;
    this.countedAt = Date.now();
    try {
      const c = await this.api.channel();
      if (c && this.running) store.setFollowers({ youtube: c.subscribers });
    } catch (err) {
      log.warn("youtube", `Couldn't check the subscriber count: ${errText(err)}`);
    }
  }

  stop() {
    this.running = false;
    this.generation++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.chatId = null;
    store.setYouTube({ broadcast: undefined });
  }

  async restart() {
    this.stop();
    await this.start();
  }

  signOut() {
    this.stop();
    this.auth.signOut();
    this.channel = null;
    if (this.countTimer) clearInterval(this.countTimer);
    this.countTimer = null;
    store.setYouTube({ channel: undefined, broadcast: undefined });
    store.setFollowers({ youtube: undefined });
    this.status({ state: "ready", detail: "Signed out. Press Connect YouTube in the dashboard." });
    log.info("youtube", "Signed out of YouTube");
  }

  /** Dashboard: look for the live broadcast now. */
  findNow() {
    if (!this.running) return void this.start();
    if (this.chatId) return;
    if (this.timer) clearTimeout(this.timer);
    void this.find(this.generation);
  }

  private later(fn: () => void, ms: number, gen: number) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (gen === this.generation) fn();
    }, ms);
  }

  private restartLater(gen: number) {
    this.later(() => void this.restart(), RETRY_MS, gen);
  }

  private status(s: ServiceStatus) {
    store.setService("youtube", s);
  }

  private async find(gen: number) {
    try {
      const b = await this.api.liveBroadcast();
      if (gen !== this.generation) return;
      if (!b) {
        store.setYouTube({ broadcast: undefined });
        this.status({ state: "ok", detail: `${this.channel?.title ?? "Signed in"} · not live (checking every minute)` });
        this.later(() => void this.find(gen), FIND_EVERY_MS, gen);
        return;
      }
      this.chatId = b.liveChatId;
      this.pageToken = undefined;
      this.firstPage = true;
      store.setYouTube({ broadcast: { id: b.id, title: b.title } });
      this.status({ state: "ok", detail: `Live: ${b.title}` });
      log.info("youtube", `Reading the chat of “${b.title}”`);
      void this.poll(gen);
    } catch (err) {
      this.fail(err, gen, () => void this.find(gen));
    }
  }

  private async poll(gen: number) {
    const chatId = this.chatId;
    if (!chatId) return;
    try {
      const page = await this.api.messages(chatId, this.pageToken);
      if (gen !== this.generation) return;
      if (page.nextPageToken) this.pageToken = page.nextPageToken;
      const history = this.firstPage;
      this.firstPage = false;
      this.take(page.items ?? [], history);
      if (page.offlineAt) return this.chatEnded(gen);
      const wait = Math.max(this.options.minPollMs, page.pollingIntervalMillis ?? 0);
      if (store.state.youtube.pollSec !== wait / 1000) store.setYouTube({ pollSec: wait / 1000 });
      this.later(() => void this.poll(gen), wait, gen);
    } catch (err) {
      this.fail(err, gen, () => void this.poll(gen));
    }
  }

  private chatEnded(gen: number) {
    log.info("youtube", "The live stream ended; waiting for the next one");
    this.chatId = null;
    store.setYouTube({ broadcast: undefined });
    this.status({ state: "ok", detail: `${this.channel?.title ?? "Signed in"} · not live (checking every minute)` });
    this.later(() => void this.find(gen), FIND_EVERY_MS, gen);
  }

  private fail(err: unknown, gen: number, retry: () => void) {
    if (gen !== this.generation) return;
    if (err instanceof GoogleAuthError && err.needsSignIn) {
      this.stop();
      this.status({ state: "error", detail: err.message });
      log.error("youtube", err.message);
      return;
    }
    if (err instanceof YouTubeApiError) {
      if (err.chatGone) return this.chatEnded(gen);
      if (err.quotaExceeded) {
        const detail = "Out of YouTube API quota for today (it resets at midnight Pacific time). Chat is paused.";
        this.chatId = null;
        this.status({ state: "error", detail });
        log.error("youtube", detail);
        this.later(() => void this.find(gen), QUOTA_RETRY_MS, gen);
        return;
      }
    }
    const detail = errText(err);
    this.status({ state: "error", detail: `${detail} · retrying` });
    log.warn("youtube", detail);
    this.later(retry, RETRY_MS, gen);
  }

  // ── Chat in ─────────────────────────────────────────────

  private take(items: LiveChatItem[], history: boolean) {
    const fresh = items.filter((i) => !this.seen.has(i.id));
    for (const i of fresh) this.seen.add(i.id);
    if (this.seen.size > SEEN_MAX) this.seen = new Set([...this.seen].slice(-SEEN_MAX / 2));

    if (history) {
      // What was said before she connected: shown, but not answered or thanked again.
      const chat = fresh.map((i) => readItem(i).chat).filter((m): m is ChatMessage => Boolean(m));
      for (const m of chat.slice(-HISTORY_SHOWN)) store.addChat(m);
      return;
    }

    for (const item of fresh) {
      const effect = readItem(item);
      if (effect.removeId) store.removeChat(effect.removeId, "youtube");
      if (effect.removeUser) store.removeChatByUser(effect.removeUser, "youtube");
      if (effect.chat) {
        store.addChat(effect.chat);
        if (item.authorDetails?.channelId !== this.channel?.id) this.onChat(effect.chat, item);
      }
      if (effect.alert) {
        const a = effect.alert;
        store.alert({ kind: a.kind, title: a.title, detail: a.detail });
        if (a.support) store.supported({ ...a.support, at: Date.now() });
        log.info("youtube", `${a.title}${a.detail ? ` (${a.detail})` : ""}`);
        const now = Date.now();
        if (a.throttled) {
          if (now - this.lastGiftSpeech < GIFT_SPEECH_GAP_MS) continue;
          this.lastGiftSpeech = now;
        }
        speechQueue.enqueue({ text: a.line, emotion: a.emotion, source: "alert" });
      }
    }
  }

  private onChat(msg: ChatMessage, item: LiveChatItem) {
    const cmd = parseCommand(msg.text);
    if (!cmd) {
      if (!msg.text.trim().startsWith("!")) this.onTalk(msg);
      return;
    }
    const chatter = {
      id: msg.user,
      login: msg.user,
      displayName: msg.displayName,
      privileged: isPrivileged(item.authorDetails),
      platform: "youtube" as const,
      badges: msg.badges,
    };
    if (!this.cooldowns.take(cmd.name, chatter)) return;
    void runCommand(cmd.name, cmd.args, chatter, { ...this.commands, state: () => store.state })
      .then((reply) => reply && trixieSays(reply))
      .catch((err) => log.warn("youtube", `!${cmd.name}: ${errText(err)}`));
  }
}
