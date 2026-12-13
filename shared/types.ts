/** Types shared by the Node server, the overlay and the admin dashboard. */

import type { SpeechAlignment } from "./lipsync";
import type { MusicView } from "./music";
import type { KnowledgeKey, MemoryEdit, MemoryEndResult, MemoryView, SupportEvent } from "./memory";
import type { FeedbackEdit, FeedbackEntry } from "./feedback";
import type { VoiceClip, VoiceUsage } from "./voice";
import type { QuickAction, QuickResult } from "./quick";

export const EMOTIONS = ["neutral", "happy", "smug", "thinking", "shocked", "sad", "angry", "scared"] as const;
export type Emotion = (typeof EMOTIONS)[number];

/** "stockfish": the second engine that only explains moves (server/explain), never plays them. */
export const SERVICES = ["lichess", "engine", "stockfish", "youtube", "twitch", "gemini", "elevenlabs"] as const;
export type ServiceName = (typeof SERVICES)[number];

/** off = not configured, ready = configured but not connected yet. */
export type ServiceState = "off" | "ready" | "connecting" | "ok" | "error";

export interface ServiceStatus {
  state: ServiceState;
  detail?: string;
}

/** A piece of a chat message: plain text, or a Twitch emote drawn as an image. */
export type ChatPart = { type: "text"; text: string } | { type: "emote"; text: string; url: string };

/** Where a chat message came from. "app": Trixie's own replies, shown only on the overlay. */
export type ChatPlatform = "youtube" | "twitch" | "app";
/** Where someone in the "Up next" line came from: chat on Twitch or YouTube, or straight from Lichess. */
export type QueueSource = "twitch" | "youtube" | "lichess";
/** The tag shown next to their name ("anonymous": a Lichess challenger we can't link to chat). */
export type QueueRole = "anonymous" | "viewer" | "follower" | "gifter" | "sub" | "member";

export interface ChatMessage {
  id: string;
  /** Twitch login (lowercase), YouTube channel id, or "trixie" for her own lines. */
  user: string;
  displayName: string;
  color?: string;
  text: string;
  /** Role badges: broadcaster, moderator, vip, subscriber (Twitch), member (YouTube), trixie (her own lines). */
  badges: string[];
  /** Missing = Twitch (older messages). */
  platform?: ChatPlatform;
  /** Text and emotes in order. Missing = plain `text`. */
  parts?: ChatPart[];
  ts: number;
}

/** "game": a pre-written line reacting to the game (move comments); plays without approval. */
/** Who a line comes from. "idle": something to say when she has been quiet too long (server/idle-talk.ts). */
export type SpeechSource = "admin" | "brain" | "alert" | "chat" | "game" | "idle";

/** When she comments on moves: every move (when she's quiet), only castling / en passant / promotion, or never. */
/** An arrow on the board (from–to squares): red for the move played, green for the better one, blue for the answer. */
export interface BoardArrow {
  from: string;
  to: string;
  color: "red" | "green" | "blue";
}

/** One position on the board, with what's drawn on it. */
export interface BoardFrame {
  fen: string;
  lastMove?: string;
  arrows: BoardArrow[];
  /** Squares ringed on the board (the piece that fell, the weakened king…). */
  marks: string[];
}

/** A position in her review's playback. */
export interface ReviewFrame extends BoardFrame {
  /** Words of her line: this position goes up as she says them. Missing: `gapMs` after the one before. */
  cue?: string;
}

/**
 * Her after-game review on the board: she goes through the game from the start, one move at a
 * time, stopping at each important moment, where she plays out Stockfish's line as she talks
 * and slides back. Each step is a short playback of positions (the pieces slide between them).
 */
export interface ReviewView {
  /** New for every step: the overlay starts the playback over. */
  id: string;
  gameId: string;
  /** Over the board: "Review · 7.Ba6?? · Trixie · 1 of 3". */
  title: string;
  /** Shown one after the other: the first at once, the rest by their cues or every `gapMs`. */
  frames: ReviewFrame[];
  gapMs: number;
  /** The line of hers this step follows (Speech.boardKey): frames go up as she says their cues. */
  speech?: string;
}

/** How often she banters about the board during a game (board facts only, never Stockfish). */
export const BANTER_MODES = ["off", "rare", "sometimes", "often"] as const;
export type BanterMode = (typeof BANTER_MODES)[number];

export const MOVE_COMMENT_MODES = ["every", "special", "off"] as const;
export type MoveCommentMode = (typeof MOVE_COMMENT_MODES)[number];

/** How often she thinks out loud during quiet stretches of a game (a paragraph about how it's going). */
export const MUSING_MODES = ["often", "sometimes", "off"] as const;
export type MusingMode = (typeof MUSING_MODES)[number];

/**
 * The Stockfish explainer (server/explain): Stockfish looks at the game on stream and she explains
 * moves already played. Patricia still picks every move. Saved with the stream settings.
 */
export interface ExplainSettings {
  /** She explains a blunder out loud once the board has punished it (hers or her opponent's). */
  reactions: boolean;
  /** !eval answers with Stockfish's view in words. Off: Patricia's number, as before. */
  evalCommand: boolean;
  /** Gemini rewords her explanations in her voice (only the facts; only when Gemini writes her own talk). */
  rephrase: boolean;
  /** When a game ends, she reviews it out loud: her worst move, her opponent's, and what was better. */
  review: boolean;
  /**
   * Live banter about what the move just played changed on the board (anyone watching can see it;
   * no Stockfish, no threats, no advice): how often, and about what.
   */
  banter: BanterMode;
  /** Doubled and isolated pawns. */
  banterPawns: boolean;
  /** Who has the bishop pair. */
  banterBishops: boolean;
  /** A rook moving onto an open file. */
  banterRooks: boolean;
}

/** How she paces her talk during a game (shared/game-talk.ts). */
export interface GameTalk {
  /** Games at least this long (minutes: the time plus 40 increments, like Lichess) get her thinking out loud. */
  longGameMin: number;
  /** With less than this on her clock (minutes) she switches to move comments. */
  lowClockMin: number;
  /** At least this long between two move comments (seconds). */
  moveGapSec: number;
  /** A move at least this special (line priority, 0–100) is commented on at once, without the wait. */
  urgentPriority: number;
  /** In a fast game, after this much quiet (seconds) she says how she feels. 0 = never. */
  feelingGapSec: number;
  /** She's never quiet longer than this (seconds), in a game or between games. 0 = she may stay quiet. */
  maxSilenceSec: number;
}

/**
 * Who writes a kind of her talk: nobody (off), the line library and its rules (scripted, said
 * straight away), or Gemini (brain: lines wait for approval unless auto-approve is on).
 */
export type TalkWriter = "off" | "scripted" | "brain";

/** Who writes her lines, and when she answers chat. Saved with the stream settings. */
export interface BrainSettings {
  /** Her own talk: game comments, thinking out loud, how she feels, end-of-game lines, breaking the silence. */
  ownTalk: TalkWriter;
  /** In brain mode, at least this long between two lines Gemini writes for her own talk (seconds). */
  ownTalkGapSec: number;
  /** Her answers to chat messages. */
  chatReplies: TalkWriter;
  /** Only messages that name her (Trixie, @trixie_tal). Off: questions too, and now and then anything else. */
  mentionsOnly: boolean;
  /** At least this long between two chat replies (seconds). */
  replyGapSec: number;
  /** One chatter gets an answer at most once in this long (seconds). Mods too. */
  userGapSec: number;
  /** Chance (%) she answers a message that neither names her nor asks a question. */
  chancePct: number;
  /** A viewer's first message ever always gets a welcome (even "hi", even in mentions-only, through the reply gap). */
  welcomeNewcomers: boolean;
  /** Right after a win, she invites chat to like and subscribe (her own talk). */
  subscribeAfterWin: boolean;
  /** Every this many minutes she invites chat to become channel members (her own talk); 0 = never. */
  memberInviteMin: number;
  /** Chat silent this many minutes: she asks chat a question to get it talking (her own talk); 0 = never. */
  chatQuietMin: number;
  /** How long the lines Gemini writes for her run: her own talk and her chat replies ("story": storytelling). */
  talkLength: SpeechLength;
  /** Who writes her lines, picked in the control room. Not set: BRAIN_PROVIDER in .env. */
  provider?: BrainProvider;
  /** The Gemini model to use. Not set: GEMINI_MODEL in .env. */
  geminiModel?: string;
  /** The OpenAI model to use. Not set: OPENAI_MODEL in .env. */
  openaiModel?: string;
  /** Gemini limits she stays under (your project's limits from AI Studio); 0 = no limit. */
  geminiRpm: number;
  geminiTpm: number;
  geminiRpd: number;
}

/** Gemini's rate limits: requests a minute, tokens a minute, requests a day (0 = no limit). */
export interface GeminiLimits {
  rpm: number;
  tpm: number;
  rpd: number;
}

/** Gemini use counted by this server (server/brain/rate-meter.ts), against the limits. */
export interface GeminiUsage {
  requestsMinute: number;
  tokensMinute: number;
  requestsToday: number;
  tokensToday: number;
  limits: GeminiLimits;
  /** Google's quota day (Pacific), "2026-12-11". */
  day: string;
  /** When Google last answered 429 (too many requests) anyway. */
  limitedAt?: number;
}

export const BRAIN_PROVIDERS = ["gemini", "openai"] as const;
export type BrainProvider = (typeof BRAIN_PROVIDERS)[number];

/** Brain (Gemini or OpenAI) use this server run, for the control room. */
export interface BrainView {
  settings: BrainSettings;
  model: string;
  /** Who writes her lines right now: "Gemini" or "OpenAI". */
  provider?: string;
  /** Which providers have a key in .env, and their .env models (the defaults). */
  available?: Record<BrainProvider, { key: boolean; model: string }>;
  calls: number;
  tokensIn: number;
  tokensOut: number;
  /** Replies Gemini wrote that were thrown away (blocked, empty, or quoting chat). */
  dropped: number;
  /** A Gemini call is running right now. */
  thinking: boolean;
  /** Recent chat messages she hasn't answered and could: what the quick "Reply to chat" button would answer. */
  waiting?: number;
  /** Gemini use against its limits (missing without a Gemini key). */
  geminiUsage?: GeminiUsage;
}

/**
 * How her lines come out: her voice, or muted (no sound, nothing on screen, no ElevenLabs characters).
 * There are no subtitles: the overlay's info bar has the room (a saved "both" loads as "voice").
 */
export const SPEECH_OUTPUTS = ["voice", "text"] as const;
export type SpeechOutput = (typeof SPEECH_OUTPUTS)[number];

/** `talk`: her own lines (game reactions, alerts, lines from the dashboard). `chat`: her replies to chat. */
export interface SpeechOutputs {
  talk: SpeechOutput;
  chat: SpeechOutput;
}

/** Which output setting a line follows. */
export const outputKind = (source: SpeechSource): keyof SpeechOutputs => (source === "chat" ? "chat" : "talk");

/** The bar across the top of the stream; stays up until it's switched off. */
export interface Announcement {
  text: string;
  on: boolean;
}
export const ANNOUNCEMENT_MAX = 160;

/**
 * The follower goal in the overlay's info bar. It counts her followers across platforms: YouTube
 * subscribers plus Twitch followers, as each platform reports them.
 */
export interface FollowerGoal {
  on: boolean;
  target: number;
  /** "Follower goal", "Road to 100"… */
  label: string;
}
export const GOAL_LABEL_MAX = 32;
export const GOAL_TARGET_MAX = 10_000_000;

/** Her follower counts as the platforms report them; missing: not connected, or the count is hidden. */
export interface FollowerCounts {
  youtube?: number;
  twitch?: number;
}

/** Who wrote a line: Gemini, the pre-written lines and rules (hard-coded), or you, typing it. */
export type SpeechWriter = "brain" | "scripted" | "you";

/** Talk that only fills a silence, so game talk may cut it short (see server/lichess/bot.ts). */
export type FillerKind = "idle" | "feeling" | "musing";

export interface Speech {
  id: string;
  /** Who wrote it (the speech queue colours it: gold for Gemini, blue for hard-coded). */
  writer?: SpeechWriter;
  /** Routine own talk may go stale while awaiting approval or voice. */
  routine?: boolean;
  /** Filler talk: breaking the silence, how she feels, thinking out loud. Library or Gemini-written. */
  filler?: FillerKind;
  /** What she says, without [audio tags]: the subtitle. */
  text: string;
  /** The line with its [audio tags], as written. Missing = same as `text`. */
  script?: string;
  /** A saved voice clip to play instead of asking ElevenLabs. */
  clipId?: string;
  /** The dialogue-library line this is (shared/dialogue.ts). */
  lineId?: string;
  emotion: Emotion;
  source: SpeechSource;
  /** The chat message Trixie is answering, highlighted on the overlay. */
  replyTo?: { id: string; displayName: string; text: string };
  /** How this line comes out, set when it starts playing. The TTS step skips "text" lines. */
  output?: SpeechOutput;
  /** Filled by the TTS step when the line starts. */
  audioUrl?: string;
  durationMs?: number;
  /** When each character is spoken (ElevenLabs timestamps); drives the lip sync. Estimated from the text when missing. */
  alignment?: SpeechAlignment;
  /** Her after-game review: the board step (ReviewView.speech) that moves along with this line. */
  boardKey?: string;
  /** True while the line waits for the admin to approve it. */
  awaitingApproval?: boolean;
  createdAt: number;
}

/** superchat: Super Chats and Super Stickers · member: new members and milestones · gift: gifted memberships and gifts (YouTube). */
export type AlertKind = "follow" | "sub" | "raid" | "challenge" | "info" | "superchat" | "member" | "gift";

export interface StreamAlert {
  id: string;
  kind: AlertKind;
  title: string;
  detail?: string;
}

export interface PlayerView {
  name: string;
  title?: string;
  rating?: number;
  /** Remaining time in ms at `GameView.clockAt`. */
  clockMs?: number;
}

/** One engine evaluation during the game, from White's side. Mates count as ±10000. */
export interface EvalSample {
  ply: number;
  cp: number;
}

/** Games between Trixie and one opponent, from her side. */
export interface HeadToHeadScore {
  wins: number;
  draws: number;
  losses: number;
}

/** A verified, stream-safe detail from their latest completed game. */
export type RematchMoment = "won_on_time" | "lost_on_time" | "won_by_mate" | "lost_by_mate" | "stalemate" | "draw";

/** What Lichess knows about the opponent, looked up when the game starts. */
export interface OpponentInfo {
  /** Lichess flag code, e.g. "PH" or "GB-ENG". */
  flag?: string;
  /** All games played on Lichess. */
  games?: number;
  /** Games in this game's speed (blitz, rapid…). */
  speedGames?: number;
  /** Account created, epoch ms. */
  createdAt?: number;
  /**
   * Every earlier finished game between them, from Trixie's side (this game not included). Missing:
   * not known (the Lichess AI, or the lookup failed); all zero: their first game against her.
   */
  vsTrixie?: HeadToHeadScore;
  lastVsTrixie?: RematchMoment;
  /** The bio on their Lichess profile, as they wrote it (trimmed). Missing: none. */
  bio?: string;
}

/** A finished game this stream, newest first in StreamState.session. */
export interface SessionGame {
  id: string;
  opponent: string;
  opponentRating?: number;
  result: "win" | "loss" | "draw";
  /** How it ended, in words ("Checkmate", "Resigned"…). */
  how: string;
  timeControl?: string;
  /** bullet, blitz, rapid… */
  speed?: string;
  rated?: boolean;
  /** The colour she played. */
  color?: "white" | "black";
  /** The opening, named from Lichess's list. */
  opening?: string;
  url?: string;
  at: number;
}

/** A game's opening, named from Lichess's official list (server/lichess/openings.ts). */
export interface OpeningView {
  /** ECO code, e.g. "B90". */
  eco: string;
  /** e.g. "Sicilian Defense: Najdorf Variation". */
  name: string;
}

export interface GameView {
  id: string;
  /** Link to the game on Lichess (real games only). */
  url?: string;
  fen: string;
  /** UCI of the last move, e.g. "e2e4". */
  lastMove?: string;
  /** The side Trixie plays; the board is drawn from her side. */
  trixieColor: "white" | "black";
  white: PlayerView;
  black: PlayerView;
  turn: "white" | "black";
  /** SAN move list. */
  moves: string[];
  status: string;
  winner?: "white" | "black";
  speed?: string;
  timeControl?: string;
  /** The clock it started with; missing for games without a clock. */
  clockLimit?: { initialMs: number; incrementMs: number };
  rated?: boolean;
  /** Engine score from White's side. */
  evalCp?: number;
  mate?: number;
  /** Her evaluations so far, one per move she thought about. */
  evalHistory?: EvalSample[];
  /** The starting position, when the game didn't start from the usual one ("From position"). */
  initialFen?: string;
  opponentInfo?: OpponentInfo;
  /** The opening so far, the way lichess.org names it. Missing before the first named position. */
  opening?: OpeningView;
  /** False until both sides have moved (Lichess starts the clocks then). Missing = running. */
  clockRunning?: boolean;
  /** Epoch ms when the clocks above were last set. */
  clockAt: number;
}

/** Lichess speed categories a bot may play with a clock (UltraBullet is banned for bots). */
export const CLOCK_SPEEDS = ["bullet", "blitz", "rapid", "classical"] as const;
export type ClockSpeed = (typeof CLOCK_SPEEDS)[number];

/** Which incoming challenges Trixie takes. Saved to data/bot-settings.json. */
export interface ChallengeSettings {
  speeds: ClockSpeed[];
  /** Starting time on the clock, seconds. */
  minInitialSec: number;
  maxInitialSec: number;
  /** Increment per move, seconds. */
  minIncrementSec: number;
  maxIncrementSec: number;
  /**
   * Longest game she takes, both players together, in minutes; 0 = no limit. A game counts as
   * (starting minutes + increment seconds as minutes) × 2: 10+5 is 30 minutes, 10+0 is 20.
   */
  maxGameMin: number;
  rated: boolean;
  casual: boolean;
  /** Speeds a game may be rated in (when `rated` is on); the other speeds are casual only. */
  ratedSpeeds: ClockSpeed[];
  /** Rated games against other BOT accounts; off = bots get casual games only. */
  ratedBots: boolean;
  humans: boolean;
  bots: boolean;
  /** Challenger's rating in the game's speed. 0 / 4000 = no limit. */
  minRating: number;
  maxRating: number;
  /** Accept players whose rating is still provisional ("?"). */
  provisional: boolean;
  /** Standard chess from a custom start position (variant "fromPosition"). */
  fromPosition: boolean;
  /** Accept rematch offers after a game. */
  rematches: boolean;
  /** Lichess usernames always declined (lowercase). */
  blocked: string[];
}

export type DrawPolicy = "never" | "level" | "worse";

/** How Trixie plays once a game is on. Saved to data/bot-settings.json. */
export interface PlaySettings {
  /** Patricia Skill_Level: 1–20 play like a human of a set rating, 21 is full strength. */
  skillLevel: number;
  /**
   * Chance (0–100 %), rolled once per game, that she plays her favorite openings
   * (server/lichess/repertoire.ts) until the opponent leaves them. 0 = the engine from move 1.
   */
  openingChance: number;
  /** When to accept the opponent's draw offer. Judged by her last evaluation. */
  draws: DrawPolicy;
  /** "Level" for accepting a draw: her evaluation within ± this many centipawns. */
  drawAcceptCp: number;
  /** Offer a draw herself when the position stays level. */
  offerDraws: boolean;
  /** "Level" for offering: within ± this many centipawns… */
  offerDrawCp: number;
  /** …on each of her last this-many moves… */
  offerDrawStreak: number;
  /** …and not before this move number. */
  offerDrawAfterMove: number;
  /** Resign lost games. */
  resign: boolean;
  /** Lost = down at least this many centipawns (or facing a forced mate)… */
  resignCp: number;
  /** …on each of her last this-many moves. */
  resignStreak: number;
  /** Accept the opponent's takeback requests. */
  takebacks: boolean;
  /** Claim the win when the opponent leaves and Lichess allows it. */
  claimVictory: boolean;
  /** Sent to the game chat at the start. Empty = say nothing. {opponent} is replaced. */
  greeting: string;
  /** Sent to the game chat at the end. Empty = say nothing. {opponent} is replaced. */
  goodbye: string;
}

export interface BotSettings {
  challenge: ChallengeSettings;
  play: PlaySettings;
}

/** off: decline everything · ask: wait for the admin · auto: accept what fits the rules. */
export type AcceptMode = "off" | "ask" | "auto";

export interface ChallengeSummary {
  id: string;
  user: string;
  title?: string;
  rating?: number;
  provisional?: boolean;
  /** "rated blitz 3+2" */
  label: string;
  /** Epoch ms when it arrived. */
  at: number;
}

export interface ChallengeLogEntry extends ChallengeSummary {
  outcome: "accepted" | "declined" | "canceled" | "sent" | "they declined" | "no answer" | "queued";
  /** Why, in plain words. */
  reason?: string;
}

/** Lichess bot status for the dashboard. */
/** Her Lichess rating per speed; `games` 0 means she hasn't played that speed yet. */
export type Ratings = Partial<Record<ClockSpeed, { rating: number; prov?: boolean; games?: number }>>;

/** What's going on between games, for the overlay's "next game" card. */
export type LobbyView =
  /** A game is on. */
  | { kind: "playing" }
  /** The game is over and she's still talking about it; nobody is accepted or challenged yet. */
  | { kind: "wrappingUp" }
  /** The next game is on its way: a challenge she accepted, one waiting for the admin, or one she sent. */
  | { kind: "liningUp"; opponent?: string; sent?: boolean }
  /** Free, and nobody has challenged her. */
  | { kind: "waiting" };

export interface BotView {
  /** The bot's Lichess username, once connected. */
  account?: string;
  /** Her current Lichess ratings, refreshed after each game. */
  ratings?: Ratings;
  mode: AcceptMode;
  settings: BotSettings;
  /** Challenges that fit the rules, waiting for the admin ("ask" mode). */
  pending: ChallengeSummary[];
  /** Newest first. */
  recent: ChallengeLogEntry[];
  /** Trixie is thinking about a move right now. */
  thinking: boolean;
  /** Between games: wrapping up, the next game lining up, or waiting for an opponent. */
  lobby: LobbyView;
}

export interface ChallengeUserRequest {
  username: string;
  limitSec: number;
  incrementSec: number;
  rated: boolean;
  color: "random" | "white" | "black";
}

/** How long the viewer gets to accept, and the game they're offered. */
export interface ViewerQueueSettings {
  /** Challenge the next viewer by itself whenever Trixie is free. */
  auto: boolean;
  /** Viewers can join with !challenge. */
  open: boolean;
  limitSec: number;
  incrementSec: number;
  rated: boolean;
  /** Seconds the viewer gets to accept on Lichess. */
  waitSec: number;
}

export interface ViewerQueueEntry {
  id: string;
  /** Chat user: Twitch login or YouTube channel id ("lichess:<id>" for a Lichess challenger). */
  twitchUser: string;
  /** Display name in chat (the Lichess name for a Lichess challenger). */
  twitchName: string;
  /** Where they joined from. Missing = Twitch (older entries). */
  source?: QueueSource;
  /** Who they are, for the tag next to their name. Missing = viewer. */
  role?: QueueRole;
  /** A challenge they sent Trixie on Lichess, accepted when it's their turn. */
  challengeId?: string;
  lichessName: string;
  at: number;
}

/** Viewers waiting to play Trixie, filled by !challenge in Twitch chat. */
export interface ViewerQueueView {
  entries: ViewerQueueEntry[];
  settings: ViewerQueueSettings;
  /** The viewer being challenged right now. */
  current: (ViewerQueueEntry & { until: number; challengeUrl?: string }) | null;
}

export interface TwitchSubscriptionStatus {
  type: string;
  ok: boolean;
  detail?: string;
}

/** Twitch connection details for the dashboard. */
export interface TwitchView {
  channel: string;
  /** The signed-in Twitch account. */
  login?: string;
  /** Client id and secret are in .env, so the Connect button works. */
  canConnect: boolean;
  /** Paste this into the Twitch app's OAuth Redirect URLs. */
  redirectUri: string;
  subscriptions: TwitchSubscriptionStatus[];
}

/** YouTube connection details for the dashboard. */
export interface YouTubeView {
  /** Client id and secret are in .env, so the Connect button works. */
  canConnect: boolean;
  /** Paste this into the Google OAuth client's Authorized redirect URIs. */
  redirectUri: string;
  /** The signed-in channel. */
  channel?: { id: string; title: string; handle?: string };
  /** Her live broadcast whose chat is being read; missing = not live (checked every minute). */
  broadcast?: { id: string; title: string };
  /** YouTube API quota units used today (resets at midnight Pacific time). */
  quotaUsed: number;
  quotaDaily: number;
  /** Seconds between chat reads (never faster than YouTube asks). */
  pollSec: number;
}

export interface GameRecord {
  wins: number;
  losses: number;
  draws: number;
}

export interface LogEntry {
  id: string;
  ts: number;
  level: "info" | "warn" | "error";
  scope: string;
  message: string;
}

export interface StreamState {
  services: Record<ServiceName, ServiceStatus>;
  /** Number of live (non-preview) overlay connections (OBS or browser tabs). */
  overlays?: number;
  game: GameView | null;
  /** Her after-game review walking through the game on the board; null otherwise (the board shows the game). */
  review: ReviewView | null;
  bot: BotView;
  twitch: TwitchView;
  youtube: YouTubeView;
  viewerQueue: ViewerQueueView;
  record: GameRecord;
  /** Games finished this stream, newest first. */
  session: SessionGame[];
  chat: ChatMessage[];
  mood: Emotion;
  /** On: her face follows the game (and what she says). Off: it stays on the mood the admin picked. */
  moodAuto: boolean;
  speaking: Speech | null;
  queue: Speech[];
  autoApprove: boolean;
  music: MusicView;
  speechOutput: SpeechOutputs;
  announcement: Announcement;
  moveComments: MoveCommentMode;
  musings: MusingMode;
  /** "No paid calls": Gemini and ElevenLabs stay off, for testing without spending (server/spend-guard.ts). */
  noSpend: boolean;
  /** Set when the server itself may not spend this run (Claude Code started it to test): why. */
  spendLock: string | null;
  /** This stream's follows, subs, members, raids and Super Chats, newest first: the info bar thanks them. */
  supporters: SupportEvent[];
  /** The follower goal in the info bar (stream settings). */
  goal: FollowerGoal;
  /** Her follower counts as the platforms report them, for the goal. */
  followers: FollowerCounts;
  gameTalk: GameTalk;
  /** The Stockfish explainer's switches. */
  explain: ExplainSettings;
  /** ElevenLabs model and character use this session. */
  voice: VoiceUsage;
  /** Gemini: chat-reply settings and token use this session. */
  brain: BrainView;
  logs: LogEntry[];
}

/** How long her version of your note is: one sentence, two or three, or a paragraph. */
export const SPEECH_LENGTHS = ["short", "medium", "long", "story"] as const;
export type SpeechLength = (typeof SPEECH_LENGTHS)[number];

/** The longest line she can be given to say (characters, audio tags included): more than Gemini ever writes in one answer. */
export const MAX_SAY = 10_000;

/** Answer to admin:rewrite: your note in Trixie's voice, for you to approve. */
export type RewriteResult = { ok: true; text: string; emotion: Emotion; /** "Say something" (quick line): what she picked to talk about. */ idea?: string } | { ok: false; error: string };

/** Answer to admin:voiceGenerate. */
export type VoiceGenerateResult = { ok: true; clip: VoiceClip; reused: boolean } | { ok: false; error: string };

export type ViewerQueueAction =
  | { type: "next" }
  | { type: "remove"; id: string }
  | { type: "clear" }
  | { type: "settings"; settings: Partial<ViewerQueueSettings> };

export type ClientRole = "overlay" | "admin";

export interface ServerToClientEvents {
  state: (state: StreamState) => void;
  alert: (alert: StreamAlert) => void;
  /** Saved voice clips, newest first (admin only). */
  voiceLibrary: (clips: VoiceClip[]) => void;
  /** Her memory, for the Memory tab (admin sockets that asked with admin:memoryWatch). */
  memory: (view: MemoryView) => void;
  /** Viewers' !feedback, newest first (admin sockets that asked with admin:feedbackWatch). */
  feedback: (entries: FeedbackEntry[]) => void;
}

export interface ClientToServerEvents {
  /** `writer: "brain"`: a Gemini draft you approved (the Speak card's "In her words"). */
  "admin:say": (payload: { text: string; emotion: Emotion; writer?: "brain" }) => void;
  "admin:mood": (choice: Emotion | "auto") => void;
  "admin:approve": (id: string) => void;
  "admin:skip": (id: string) => void;
  "admin:stopSpeaking": () => void;
  "admin:autoApprove": (on: boolean) => void;
  "admin:test": (kind: "chat" | "alert" | "game" | "clearGame" | "reply" | "results") => void;
  "admin:acceptMode": (mode: AcceptMode) => void;
  /** Replaces the saved bot settings (validated on the server). */
  "admin:botSettings": (settings: BotSettings) => void;
  /** Answer a challenge waiting in "ask" mode. */
  "admin:answerChallenge": (id: string, accept: boolean) => void;
  "admin:challengeUser": (req: ChallengeUserRequest) => void;
  /** Resign or abort the current Lichess game. */
  "admin:gameAction": (action: "resign" | "abort") => void;
  /** Start a casual test game against Lichess's AI (level 1–8). */
  "admin:challengeAi": (level: number) => void;
  /** Viewer queue: challenge the next viewer, drop one, empty it, or change its settings. */
  "admin:viewerQueue": (action: ViewerQueueAction) => void;
  /** Background music: on/off, volume 0–100, and which track (auto follows the game). */
  "admin:speechOutput": (patch: Partial<SpeechOutputs>) => void;
  "admin:moveComments": (mode: MoveCommentMode) => void;
  "admin:musings": (mode: MusingMode) => void;
  /** "No paid calls": Gemini and ElevenLabs off (server/spend-guard.ts). */
  "admin:noSpend": (on: boolean) => void;
  /** The follower goal in the overlay's info bar. */
  "admin:goal": (patch: Partial<FollowerGoal>) => void;
  "admin:gameTalk": (patch: Partial<GameTalk>) => void;
  /** The Stockfish explainer: blunder explanations, !eval, Gemini rewording. */
  "admin:explain": (patch: Partial<ExplainSettings>) => void;
  /** Gemini chat replies: on/off, who she answers and how often. */
  "admin:brain": (patch: Partial<BrainSettings>) => void;
  /** Ask Gemini to answer a sample chat message now (skips the filter and cooldowns). */
  "admin:brainTest": () => void;
  /** Prompt panel: Gemini puts your note in Trixie's voice (nothing is said until you approve it). */
  /** `mood`: how she should sound (and her face); left out, the brain picks it. */
  "admin:rewrite": (req: { idea: string; length: SpeechLength; know?: KnowledgeKey[]; mood?: Emotion }, ack: (result: RewriteResult) => void) => void;
  /** The Memory tab is open (true) or closed: its socket gets `memory` updates while open. */
  "admin:memoryWatch": (on: boolean) => void;
  /** "End stream & remember": she writes the diary entry and today's games start over. */
  "admin:memoryEnd": (ack: (result: MemoryEndResult) => void) => void;
  "admin:memoryEdit": (edit: MemoryEdit) => void;
  /** The Feedback tab is open (true) or closed: its socket gets `feedback` updates while open. */
  "admin:feedbackWatch": (on: boolean) => void;
  "admin:feedbackEdit": (edit: FeedbackEdit) => void;
  "admin:announcement": (patch: Partial<Announcement>) => void;
  "admin:music": (patch: Partial<Pick<MusicView, "on" | "volume" | "pick" | "sfx">>) => void;
  /** Voice a line into the library without playing it on stream. */
  "admin:voiceGenerate": (payload: { text: string; emotion: Emotion }, ack: (result: VoiceGenerateResult) => void) => void;
  /** Play a saved clip on stream (no ElevenLabs characters used). */
  "admin:voicePlay": (id: string) => void;
  "admin:voiceDelete": (id: string) => void;
  /** Check the ElevenLabs credit balance again. */
  "admin:voiceAccount": () => void;
  /** Voice a dialogue-library line into the voice library (no playing). */
  "admin:lineGenerate": (id: string, ack: (result: VoiceGenerateResult) => void) => void;
  /** Say a dialogue-library line on stream; voiced (and saved) first if it has no clip yet. */
  "admin:lineSay": (id: string) => void;
  /** A quick button on the Live tab (shared/quick.ts): a fresh line for it, or a reply to chat, played next. */
  "admin:quick": (action: QuickAction, ack: (result: QuickResult) => void) => void;
  /** Forget the saved Twitch login and disconnect. */
  "admin:twitchSignOut": () => void;
  /** Forget the saved Google login and stop reading YouTube chat. */
  "admin:youtubeSignOut": () => void;
  /** Look for her live broadcast now (instead of waiting for the next minute's check). */
  "admin:youtubeFind": () => void;
  /** The overlay reports that a line finished playing (audio end). */
  "overlay:speechDone": (id: string) => void;
  /** The line's audio started playing in the overlay, with this much of it left (ms): the server waits for it to end. */
  "overlay:speechPlaying": (id: string, remainingMs: number) => void;
}
