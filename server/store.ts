import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import type {
  ReviewView,
  BotView,
  BrainView,
  ChatMessage,
  ChatPlatform,
  Emotion,
  FollowerCounts,
  GameRecord,
  GameView,
  LogEntry,
  ServiceName,
  ServiceStatus,
  SessionGame,
  Speech,
  StreamAlert,
  StreamState,
  TwitchView,
  YouTubeView,
  ViewerQueueView,
} from "../shared/types";
import type { MusicView } from "../shared/music";
import { supportsAudioTags, type VoiceClip, type VoiceUsage } from "../shared/voice";
import { brainChoice, config, isConfigured, twitchChannel, twitchRedirectUri, youtubeRedirectUri } from "./config";
import { defaultSettings } from "./lichess/settings";
import { mergeGameTalk } from "../shared/game-talk";
import { mergeBrainSettings } from "../shared/brain";
import type { SupportEvent } from "../shared/memory";
import { loadStreamSettings, mergeAnnouncement, mergeExplain, mergeGoal, mergeSpeechOutput, saveStreamSettings, isMoveCommentMode, isMusingMode } from "./stream-settings";
import { spendGuard } from "./spend-guard";

const streamSettings = loadStreamSettings();

const MAX_CHAT = 60;
const MAX_LOGS = 300;
/** This stream's supporters kept for the info bar (it shows the newest of each kind). */
const MAX_SUPPORTERS = 30;

function initialServices(): Record<ServiceName, ServiceStatus> {
  const s = (configured: boolean, off: string): ServiceStatus =>
    configured ? { state: "ready", detail: "Configured, not connected yet" } : { state: "off", detail: off };
  return {
    lichess: s(isConfigured.lichess, "LICHESS_TOKEN missing"),
    engine: s(isConfigured.engine, "Patricia binary not found"),
    stockfish: s(isConfigured.stockfish, "Stockfish not found: explanations off (optional)"),
    youtube: s(isConfigured.youtube, "YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET missing"),
    twitch: s(isConfigured.twitch, "TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET missing"),
    gemini: s(isConfigured.gemini, "GEMINI_API_KEY / OPENAI_API_KEY missing"),
    elevenlabs: s(isConfigured.elevenlabs, "ElevenLabs key or voice missing"),
  };
}

/**
 * Single source of truth for everything the overlay and dashboard show.
 * Emits "change" (coalesced per tick) and "alert".
 */
class Store extends EventEmitter {
  state: StreamState = {
    services: initialServices(),
    overlays: 0,
    game: null,
    review: null,
    bot: {
      mode: config.ACCEPT_ON_START ? "auto" : "off",
      settings: defaultSettings(),
      pending: [],
      recent: [],
      thinking: false,
      lobby: { kind: "waiting" },
    },
    twitch: {
      channel: twitchChannel,
      canConnect: isConfigured.twitch,
      redirectUri: twitchRedirectUri,
      subscriptions: [],
    },
    youtube: {
      canConnect: isConfigured.youtube,
      redirectUri: youtubeRedirectUri,
      quotaUsed: 0,
      quotaDaily: config.YOUTUBE_DAILY_QUOTA,
      pollSec: config.YOUTUBE_POLL_MIN_SEC,
    },
    viewerQueue: {
      entries: [],
      settings: { auto: false, open: true, limitSec: 180, incrementSec: 2, rated: false, waitSec: 60 },
      current: null,
    },
    record: { wins: 0, losses: 0, draws: 0 },
    session: [],
    chat: [],
    mood: "neutral",
    moodAuto: true,
    speaking: null,
    queue: [],
    autoApprove: false,
    music: { on: true, volume: 35, pick: "auto", now: "lobby", sfx: 60 },
    speechOutput: streamSettings.speechOutput,
    announcement: streamSettings.announcement,
    moveComments: streamSettings.moveComments,
    musings: streamSettings.musings,
    noSpend: streamSettings.noSpend,
    spendLock: null,
    supporters: [],
    goal: streamSettings.goal,
    followers: {},
    gameTalk: streamSettings.gameTalk,
    explain: streamSettings.explain,
    voice: {
      modelId: config.ELEVENLABS_MODEL_ID,
      voiceId: config.ELEVENLABS_VOICE_ID ?? "",
      tags: supportsAudioTags(config.ELEVENLABS_MODEL_ID),
      charsUsed: 0,
      creditsUsed: 0,
      spends: [],
      budget: config.ELEVENLABS_SESSION_CHAR_BUDGET,
      account: null,
      generating: false,
    },
    brain: {
      settings: streamSettings.brain,
      model: brainChoice.model,
      provider: brainChoice.name,
      available: {
        gemini: { key: Boolean(config.GEMINI_API_KEY), model: config.GEMINI_MODEL },
        openai: { key: Boolean(config.OPENAI_API_KEY), model: config.OPENAI_MODEL },
      },
      calls: 0,
      tokensIn: 0,
      tokensOut: 0,
      dropped: 0,
      thinking: false,
    },
    logs: [],
  };

  private pending = false;

  private changed() {
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      this.emit("change", this.state);
    });
  }

  setService(name: ServiceName, status: ServiceStatus) {
    this.state.services = { ...this.state.services, [name]: status };
    this.changed();
  }

  setOverlays(count: number) {
    const next = Math.max(0, Math.floor(count));
    if (this.state.overlays === next) return;
    this.state.overlays = next;
    this.changed();
  }

  setGame(game: GameView | null) {
    this.state.game = game;
    this.changed();
  }

  patchGame(patch: Partial<GameView>) {
    if (!this.state.game) return;
    this.state.game = { ...this.state.game, ...patch };
    this.changed();
  }

  setBot(patch: Partial<BotView>) {
    this.state.bot = { ...this.state.bot, ...patch };
    this.changed();
  }

  setTwitch(patch: Partial<TwitchView>) {
    this.state.twitch = { ...this.state.twitch, ...patch };
    this.changed();
  }

  setYouTube(patch: Partial<YouTubeView>) {
    this.state.youtube = { ...this.state.youtube, ...patch };
    this.changed();
  }

  setViewerQueue(patch: Partial<ViewerQueueView>) {
    this.state.viewerQueue = { ...this.state.viewerQueue, ...patch };
    this.changed();
  }

  addSessionGame(game: SessionGame) {
    this.state.session = [game, ...this.state.session.filter((g) => g.id !== game.id)].slice(0, 50);
    this.changed();
    this.emit("sessionGame", game);
  }

  /** A stream starts (or carries on after a restart): today's games and her record, newest game first. */
  setSession(games: SessionGame[]) {
    this.state.session = games.slice(0, 50);
    this.state.record = {
      wins: games.filter((g) => g.result === "win").length,
      losses: games.filter((g) => g.result === "loss").length,
      draws: games.filter((g) => g.result === "draw").length,
    };
    this.changed();
  }

  setRecord(record: GameRecord) {
    this.state.record = record;
    this.changed();
  }

  addChat(message: ChatMessage) {
    this.state.chat = [...this.state.chat, message].slice(-MAX_CHAT);
    this.changed();
    this.emit("chat", message);
  }

  removeChatByUser(user: string, platform: ChatPlatform) {
    this.state.chat = this.state.chat.filter((m) => m.user !== user || (m.platform ?? "twitch") !== platform);
    this.changed();
    this.emit("chatRemoved", { user, platform });
  }

  removeChat(id: string, platform?: ChatPlatform) {
    this.state.chat = this.state.chat.filter((m) => m.id !== id || (platform && (m.platform ?? "twitch") !== platform));
    this.changed();
    this.emit("chatRemoved", { id, platform });
  }

  clearChat(platform: ChatPlatform) {
    this.state.chat = this.state.chat.filter((m) => (m.platform ?? "twitch") !== platform);
    this.changed();
    this.emit("chatRemoved", { all: true, platform });
  }

  /** A follow, sub, gift, raid or Super Chat: for her memory (server/memory.ts) and the overlay's info bar. */
  supported(event: SupportEvent) {
    this.state.supporters = [event, ...this.state.supporters].slice(0, MAX_SUPPORTERS);
    this.changed();
    this.emit("support", event);
  }

  /** The follower goal in the overlay's info bar; bad values are ignored. */
  setGoal(patch: unknown) {
    this.state.goal = mergeGoal(this.state.goal, patch);
    this.saveStreamSettings();
    this.changed();
  }

  /** A platform's follower count (YouTube subscribers, Twitch followers); undefined forgets it. */
  setFollowers(patch: Partial<Record<keyof FollowerCounts, number | undefined>>) {
    const next = { ...this.state.followers, ...patch };
    for (const k of Object.keys(next) as (keyof FollowerCounts)[]) if (next[k] === undefined) delete next[k];
    if (JSON.stringify(next) === JSON.stringify(this.state.followers)) return;
    this.state.followers = next;
    this.changed();
  }

  setMood(mood: Emotion) {
    this.state.mood = mood;
    this.changed();
  }

  setMoodAuto(on: boolean) {
    this.state.moodAuto = on;
    this.changed();
  }

  setSpeaking(speech: Speech | null) {
    this.state.speaking = speech;
    if (speech) this.state.mood = speech.emotion;
    this.changed();
    // She started saying it on stream: her memory logs it (and the chat message it answers).
    if (speech) this.emit("spoke", speech);
  }

  setQueue(queue: Speech[]) {
    this.state.queue = queue;
    this.changed();
  }

  setAutoApprove(on: boolean) {
    this.state.autoApprove = on;
    this.changed();
  }

  setMusic(patch: Partial<MusicView>) {
    this.state.music = { ...this.state.music, ...patch };
    this.changed();
  }

  /** Dashboard changes; saved so they survive a restart. Malformed parts are ignored. */
  setSpeechOutput(patch: unknown) {
    this.state.speechOutput = mergeSpeechOutput(this.state.speechOutput, patch);
    this.saveStreamSettings();
    this.changed();
  }

  setAnnouncement(patch: unknown) {
    this.state.announcement = mergeAnnouncement(this.state.announcement, patch);
    this.saveStreamSettings();
    this.changed();
  }

  setMoveComments(mode: unknown) {
    if (!isMoveCommentMode(mode)) return;
    this.state.moveComments = mode;
    this.saveStreamSettings();
    this.changed();
  }

  setMusings(mode: unknown) {
    if (!isMusingMode(mode)) return;
    this.state.musings = mode;
    this.saveStreamSettings();
    this.changed();
  }

  /** "No paid calls" (spend-guard.ts): Gemini and ElevenLabs stay off until it's switched back. */
  setNoSpend(on: unknown) {
    if (typeof on !== "boolean") return;
    this.state.noSpend = on;
    spendGuard.pause(on);
    this.addLog({ level: on ? "warn" : "info", scope: "spend", message: on ? "No paid calls: Gemini and ElevenLabs are off" : "Paid calls are back on" });
    this.saveStreamSettings();
    this.changed();
  }

  /** This run may not spend at all (Claude Code started the server to test): see spend-guard.ts. */
  lockSpend(reason: string) {
    this.state.spendLock = reason;
    spendGuard.lock(reason);
    this.addLog({ level: "warn", scope: "spend", message: reason });
    this.changed();
  }

  /** Changes some of the game-talk pacing; bad values are ignored, numbers kept in range. */
  setGameTalk(patch: unknown) {
    this.state.gameTalk = mergeGameTalk(this.state.gameTalk, patch);
    this.saveStreamSettings();
    this.changed();
  }

  /** Her after-game review on the board (server/explain): a position from the game, or null for the game itself. */
  setReview(review: ReviewView | null) {
    this.state.review = review;
    this.changed();
  }

  /** The Stockfish explainer's switches; bad values are ignored. */
  setExplain(patch: unknown) {
    this.state.explain = mergeExplain(this.state.explain, patch);
    this.saveStreamSettings();
    this.changed();
  }

  /** Chat-reply settings from the dashboard; bad values are ignored, numbers kept in range. */
  setBrainSettings(patch: unknown) {
    this.state.brain = { ...this.state.brain, settings: mergeBrainSettings(this.state.brain.settings, patch) };
    this.saveStreamSettings();
    this.changed();
  }

  /** Gemini usage counters and the "thinking" flag. */
  patchBrain(patch: Partial<Omit<BrainView, "settings">>) {
    this.state.brain = { ...this.state.brain, ...patch };
    this.changed();
  }

  private saveStreamSettings() {
    try {
      const { speechOutput, announcement, moveComments, musings, gameTalk, noSpend, goal, explain } = this.state;
      saveStreamSettings({ speechOutput, announcement, moveComments, musings, gameTalk, brain: this.state.brain.settings, noSpend, goal, explain });
    } catch (err) {
      this.addLog({ level: "warn", scope: "settings", message: `Couldn't save stream settings: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  setVoice(voice: VoiceUsage) {
    this.state.voice = voice;
    this.changed();
  }

  /** The saved clip list changed; only the dashboard gets it (it can be long). */
  voiceLibrary(clips: VoiceClip[]) {
    this.emit("voiceLibrary", clips);
  }

  alert(alert: Omit<StreamAlert, "id">) {
    this.emit("alert", { ...alert, id: randomUUID() } satisfies StreamAlert);
  }

  addLog(entry: Omit<LogEntry, "id" | "ts">) {
    const full: LogEntry = { ...entry, id: randomUUID(), ts: Date.now() };
    this.state.logs = [...this.state.logs, full].slice(-MAX_LOGS);
    this.changed();
  }
}

export const store = new Store();
