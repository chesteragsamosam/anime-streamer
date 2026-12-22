import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import next from "next";
import { Server } from "socket.io";
import type { ClientToServerEvents, QueueRole, ServerToClientEvents } from "../shared/types";
import { brainChoice, config, dashboardBase, enginePath, isConfigured, stockfishPath, twitchChannel, twitchRedirectUri, youtubeRedirectUri } from "./config";
import { registerSockets } from "./sockets";
import { FeedbackBox, feedbackReply } from "./feedback";
import { startMusic } from "./music";
import { startMood } from "./mood";
import { IdleTalk, readSituation } from "./idle-talk";
import { speechQueue } from "./speech-queue";
import { log } from "./log";
import { PatriciaEngine } from "./engine/patricia";
import { LichessApi } from "./lichess/api";
import { LichessBot } from "./lichess/bot";
import { ViewerQueue } from "./lichess/viewer-queue";
import { gaveThisStream, queueRole } from "../shared/queue-tags";
import { store } from "./store";
import { TwitchAuth } from "./twitch/auth";
import { TwitchService } from "./twitch/twitch";
import type { Chatter } from "./twitch/commands";
import { GoogleAuth } from "./youtube/auth";
import { YouTubeApi } from "./youtube/api";
import { QuotaMeter } from "./youtube/quota";
import { YouTubeService } from "./youtube/youtube";
import { trixieSays } from "./app-chat";
import { Brain } from "./brain/brain";
import { Gemini } from "./brain/gemini";
import { BrainSwitch, type BrainModel } from "./brain/llm";
import { MeteredBrain, RateMeter } from "./brain/rate-meter";
import { geminiLimits } from "../shared/brain";
import { OpenAIBrain } from "./brain/openai";
import { loadRewriteSystem, Rewriter } from "./brain/rewrite";
import { BrainTalk, loadTalkSystem } from "./brain/talk";
import { ScriptedChat } from "./chat-replies";
import { ownTalk } from "./own-talk";
import { loadPersona, personaPrompt, PERSONA_PATH } from "./brain/persona";
import { cultureFor, loadCulture, THEORY_PATH } from "./brain/culture";

/** Chess culture, openings and endgames she knows (server/brain/culture.md, theory.md): only what fits a line goes to her brain. */
const culture = cultureFor(loadCulture(), loadCulture(THEORY_PATH));
import { GeminiDiary, loadDiarySystem } from "./brain/diary";
import { knowledgeBlock, newsSinceLastLine } from "./brain/knowledge";
import { isSelf, Memory } from "./memory";
import { Engage } from "./engage";
import { KNOWLEDGE_KEYS, type KnowledgeKey } from "../shared/memory";
import { voice } from "./tts";
import { voiceRoute } from "./tts/http";
import { spendBlock, spendGuard } from "./spend-guard";
import { StockfishEngine } from "./explain/stockfish";
import { BoardBanter } from "./explain/banter";
import { Explainer, type SpeakRequest } from "./explain/explainer";
import { appendReviewPgn, REVIEW_PGN_PATH } from "./explain/review-pgn";
import { mayPlay } from "./review-focus";
import { loadRephraseSystem, Rephraser } from "./explain/rephrase";
import type { DialogueLine } from "../shared/dialogue";

// The stream may spend on Gemini and ElevenLabs (spend-guard.ts), unless "No paid calls" is on in
// the control room, or Claude Code started this server to test something (then only with --spend).
const spendLock = spendBlock("server");
if (spendLock) store.lockSpend(`Started from Claude Code's shell: Gemini and ElevenLabs stay off for this run. Start it yourself (npm run dev) to spend.`);
else spendGuard.allow();
spendGuard.pause(store.state.noSpend);
if (store.state.noSpend) log.warn("spend", "No paid calls is on: Gemini and ElevenLabs stay off until you switch it back in the control room");

const dev = config.NODE_ENV !== "production";
const app = next({ dev, hostname: config.HOST, port: config.PORT });
const handle = app.getRequestHandler();

await app.prepare();

const httpServer = createServer((req, res) => {
  if (youtubeRoute(req, res)) return;
  if (twitchRoute(req, res)) return;
  if (voiceRoute(req, res)) return;
  handle(req, res).catch((err: unknown) => {
    log.error("http", err instanceof Error ? err.message : String(err));
    res.statusCode = 500;
    res.end("Internal error");
  });
});

const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
  // Leave other websocket upgrades (Next.js hot reload) alone.
  destroyUpgrade: false,
});

// Trixie's chess: Patricia + the Lichess bot. Without a token nothing connects.
let bot: LichessBot | null = null;
if (config.LICHESS_TOKEN) {
  const engine = isConfigured.engine
    ? new PatriciaEngine({
        path: enginePath,
        threads: config.ENGINE_THREADS,
        hashMb: config.ENGINE_HASH_MB,
        skillLevel: config.ENGINE_SKILL_LEVEL,
        moveOverheadMs: config.ENGINE_MOVE_OVERHEAD_MS,
        onExit: (code) => bot?.onEngineExit(code),
      })
    : null;
  bot = new LichessBot(new LichessApi(config.LICHESS_TOKEN), engine);
}

// Twitch: chat, !commands and alerts, signed in as Trixie's own account.
const twitchAuth =
  config.TWITCH_CLIENT_ID && config.TWITCH_CLIENT_SECRET
    ? new TwitchAuth(
        config.TWITCH_CLIENT_ID,
        config.TWITCH_CLIENT_SECRET,
        twitchRedirectUri,
        config.TWITCH_ACCESS_TOKEN && config.TWITCH_REFRESH_TOKEN
          ? { accessToken: config.TWITCH_ACCESS_TOKEN, refreshToken: config.TWITCH_REFRESH_TOKEN }
          : null,
      )
    : null;

// Viewers who typed !challenge, challenged one by one on Lichess.
const viewerQueue = new ViewerQueue(store.state.viewerQueue.settings, {
  isIdle: () => bot?.idle ?? false,
  lastGameEndedAt: () => bot?.lastGameEndedAt ?? 0,
  lookup: (name) => (bot ? bot.lookupUser(name) : Promise.reject(new Error("Lichess isn't set up"))),
  blocked: () => store.state.bot.settings.challenge.blocked,
  challenge: (name, opts, onCreated) =>
    bot ? bot.challengeAndWait(name, opts, onCreated) : Promise.resolve({ outcome: "error", reason: "Lichess isn't set up" }),
  acceptIncoming: (id) => (bot ? bot.acceptIncoming(id) : Promise.resolve({ outcome: "error", reason: "Lichess isn't set up" })),
  // Their tag in "Up next": Sub/Member from badges, Gifter from this stream's support, Follower (Twitch).
  roleOf: async (who): Promise<QueueRole> => {
    const platform = who.platform ?? "twitch";
    const badges = who.badges ?? [];
    const gifted = gaveThisStream(who.displayName, store.state.supporters);
    const follows: boolean = platform === "twitch" && who.id && twitch ? await twitch.isFollower(who.id) : false;
    return queueRole({ platform, badges, gifted, follows });
  },
  // Queue notices show on the overlay's chat only; she doesn't post on YouTube or Twitch.
  say: (text) => trixieSays(text),
  publish: (view) => store.setViewerQueue(view),
  log: (level, message) => log[level]("queue", message),
});
// Challenges sent on Lichess while she's busy wait in the same line as chat viewers.
bot?.useQueue({
  moving: () => viewerQueue.view.settings.auto && viewerQueue.view.settings.open,
  waiting: () => viewerQueue.view.entries.length + (viewerQueue.view.current ? 1 : 0),
  add: (c) => viewerQueue.addLichess(c),
  remove: (id) => viewerQueue.removeChallenge(id),
});

// Her brain, Gemini or OpenAI GPT (BRAIN_PROVIDER in .env): answers chat once switched on in the
// dashboard (lines wait for approval unless auto-approve is on). The service keeps the id "gemini".
// Which one and which model is picked in the control room (Brain settings); .env is the default.
const brainSwitch =
  config.GEMINI_API_KEY || config.OPENAI_API_KEY
    ? new BrainSwitch(
        {
          gemini: config.GEMINI_API_KEY ? (model) => new Gemini(config.GEMINI_API_KEY!, model) : null,
          openai: config.OPENAI_API_KEY ? (model) => new OpenAIBrain(config.OPENAI_API_KEY!, model) : null,
        },
        { provider: brainChoice.provider, gemini: config.GEMINI_MODEL, openai: config.OPENAI_MODEL },
        () => store.state.brain.settings,
      )
    : null;
// Gemini use is counted (data/gemini-usage.json) and kept under the limits set in the Talk tab.
const geminiMeter = new RateMeter();
const showGeminiUsage = () => {
  if (!config.GEMINI_API_KEY) return;
  const usage = geminiMeter.view(geminiLimits(store.state.brain.settings));
  const was = store.state.brain.geminiUsage;
  if (JSON.stringify(was) !== JSON.stringify(usage)) store.patchBrain({ geminiUsage: usage });
};
const gemini: BrainModel | null = brainSwitch
  ? new MeteredBrain(brainSwitch, geminiMeter, {
      limits: () => geminiLimits(store.state.brain.settings),
      isGemini: () => brainSwitch.provider === "gemini",
      changed: showGeminiUsage,
    })
  : null;
showGeminiUsage();
// The per-minute counts fall as calls age out; new limits show straight away.
setInterval(showGeminiUsage, 5_000).unref();
store.on("change", showGeminiUsage);
if (brainSwitch) {
  // The control room shows who answers now; a switch is logged and clears an old error.
  let shown = "";
  const showBrain = () => {
    const now = `${brainSwitch.name}|${brainSwitch.model}`;
    if (now === shown) return;
    const first = !shown;
    shown = now;
    store.patchBrain({ provider: brainSwitch.name, model: brainSwitch.model });
    log.info("brain", `${first ? "Brain" : "Brain switched to"}: ${brainSwitch.name} (${brainSwitch.model})`);
    if (!first) store.setService("gemini", { state: "ready", detail: `${brainSwitch.name} · ${brainSwitch.model}` });
  };
  showBrain();
  store.on("change", showBrain);
}
const scriptedChat = new ScriptedChat();

// Her memory (data/memory.json): every viewer she has met, everyone she has played, a diary per stream.
const memory = new Memory({
  writer: gemini
    ? new GeminiDiary({
        gemini,
        system: loadDiarySystem(),
        usage: (u) => {
          const b = store.state.brain;
          store.patchBrain({ calls: b.calls + 1, tokensIn: b.tokensIn + u.tokensIn, tokensOut: b.tokensOut + u.tokensOut });
        },
      })
    : null,
  sessionGames: (games) => store.setSession(games),
  log: { info: (m) => log.info("memory", m), warn: (m) => log.warn("memory", m) },
});
memory.start();
store.on("chat", (m) => memory.chat(m));
store.on("support", (e) => memory.support(e));
store.on("sessionGame", (g) => memory.game(g));
store.on("chatRemoved", (what) => memory.removeChat(what));
// Every line she starts saying on stream (and the chat message a reply answers).
store.on("spoke", (speech) => memory.said(speech));
/** "What you know right now" for a Gemini prompt (brain/knowledge.ts). */
const knowing = (keys: readonly KnowledgeKey[]) => knowledgeBlock(keys, store.state, memory.recall(), Date.now());

// Her own talk in brain mode: Gemini writes a fresh line wherever the library would say one.
ownTalk.useBrain(
  new BrainTalk({
    gemini,
    paidOff: () => spendGuard.blockedBecause(brainSwitch?.provider ?? brainChoice.provider),
    system: loadTalkSystem(),
    state: () => store.state,
    busy: () => speechQueue.isBusyWith("brain"),
    say: (line, routine) => speechQueue.enqueue({ ...line, source: "brain", routine }),
    patch: (p) => store.patchBrain(p),
    service: (s) => store.setService("gemini", s),
    log: { info: (m) => log.info("talk", m), warn: (m) => log.warn("talk", m) },
    // Her own Gemini talk always knows everything.
    knowledge: () => knowing(KNOWLEDGE_KEYS),
    culture,
    // Gemini failed or is rate-limited: the library line, as written, so the moment isn't silent.
    fallback: (line, source) => ownTalk.scripted(line, source),
    read: (at) => memory.read(at),
    news: () => newsSinceLastLine(memory.recall(), Date.now()),
  }),
);

// The explainer: Stockfish looks at the game on stream (only when Patricia isn't thinking, one
// thread, a short time per position) and she explains moves already played. It never picks her
// moves: Patricia does. Optional: without the binary, !eval answers with Patricia's number as before.
const stockfish = isConfigured.stockfish
  ? new StockfishEngine({
      path: stockfishPath,
      threads: config.EXPLAINER_THREADS,
      hashMb: config.EXPLAINER_HASH_MB,
      onExit: (code) => log.warn("explain", `Stockfish stopped (code ${code ?? "?"}); it starts again with the next position`),
    })
  : null;
// The optional Gemini hook: her voice for the explainer's facts, checked against them.
const rephraser = new Rephraser({
  brain: gemini,
  paidOff: () => spendGuard.blockedBecause(brainSwitch?.provider ?? brainChoice.provider),
  system: loadRephraseSystem(),
  usage: (u) => {
    const b = store.state.brain;
    store.patchBrain({ calls: b.calls + 1, tokensIn: b.tokensIn + u.tokensIn, tokensOut: b.tokensOut + u.tokensOut });
  },
  log: { info: (m) => log.info("explain", m), warn: (m) => log.warn("explain", m) },
});
/**
 * Says a line from the explainer or the board banter as written. A blunder explanation is paced
 * like a blunder line (priority 80): said when she's quiet, or as soon as she's done. The
 * after-game review (70) and board banter (50) only start when she's quiet (the review tries
 * again; banter lets the moment go).
 */
function sayExplained(req: SpeakRequest): boolean {
  const kind = req.kind ?? "explain";
  const line: DialogueLine = {
    id: req.id,
    category: "game_reaction",
    trigger: kind,
    emotion: req.writer === "brain" ? req.emotion : req.voice,
    text: req.text,
    // Gemini's version carries its own audio tags.
    ...(req.writer === "brain" ? { script: req.text } : {}),
    cooldownGroup: kind,
    priority: kind === "banter" ? 50 : kind === "review" ? 70 : 80,
    enabled: true,
    group: kind,
  };
  const filler = Boolean(store.state.speaking?.filler);
  const said = ownTalk.say(line, "game", { asWritten: true, brainWritten: req.writer === "brain", ...(req.boardKey ? { boardKey: req.boardKey } : {}) });
  // The board comes first: an explanation cuts filler talk short, like a move comment.
  if (said && filler && kind !== "banter") speechQueue.stop();
  return said;
}

const banter = new BoardBanter({
  state: () => store.state,
  settings: () => store.state.explain,
  speak: (req) => sayExplained(req),
  log: { info: (m) => log.info("banter", m) },
});
store.on("change", () => banter.sync());

const explainer = new Explainer({
  engine: stockfish,
  movetimeMs: config.EXPLAINER_MOVETIME_MS,
  state: () => store.state,
  settings: () => store.state.explain,
  patriciaBusy: () => store.state.bot.thinking,
  speak: (req) => sayExplained(req),
  talking: () => ownTalk.busy(),
  showReview: (view) => store.setReview(view),
  // Every reviewed game, with what she said, in one PGN file (data/reviews.pgn).
  saveReview: (game) => {
    appendReviewPgn(game);
    log.info("explain", `Saved the review of ${game.white.name} vs ${game.black.name} to ${REVIEW_PGN_PATH}`);
  },
  rephrase: (spoken) => rephraser.rephrase(spoken),
  canRephrase: () => store.state.brain.settings.ownTalk === "brain" && rephraser.ready(),
  service: (s) => store.setService("stockfish", s),
  log: { info: (m) => log.info("explain", m), warn: (m) => log.warn("explain", m) },
});
store.on("change", () => explainer.sync());
bot?.useExplainer(explainer);
// Her after-game review comes first: until it's done she says nothing else (your lines aside), and
// what comes up meanwhile (chat replies, alerts) waits its turn.
speechQueue.gate((line) => mayPlay(line, explainer.reviewPhase()));

const brain = new Brain({
  gemini,
  paidOff: () => spendGuard.blockedBecause(brainSwitch?.provider ?? brainChoice.provider),
  system: (() => {
    try {
      return loadPersona();
    } catch (err) {
      log.error("brain", `Couldn't read ${PERSONA_PATH}: ${err instanceof Error ? err.message : String(err)}`);
      return personaPrompt("");
    }
  })(),
  state: () => store.state,
  names: () =>
    [...new Set(["trixie", youtube?.handle, store.state.twitch.login])].filter((n): n is string => Boolean(n)),
  // Never a new reply while she's still talking or a line of hers is being written.
  // Nor during her after-game review: chat gets its answers once she's done (nothing written to wait).
  chatBusy: () => speechQueue.isBusyWith("chat") || speechQueue.isTalking() || ownTalk.writing() || explainer.reviewing(),
  say: (line) => speechQueue.enqueue({ ...line, source: "chat", writer: "brain" }),
  // Chat replies in hard-coded mode: pre-written, so they go straight out.
  callback: (message) => memory.queenCallback(message, store.state.game),
  scripted: (message, kind, first, callback) => {
    const reply = callback
      ? { text: callback, emotion: "smug" as const, rule: "queen-watch" }
      : scriptedChat.reply(message, kind, store.state);
    speechQueue.enqueue({ text: reply.text, emotion: reply.emotion, source: "chat", approved: true, replyTo: { id: message.id, displayName: message.displayName, text: message.text }, first });
    log.info("brain", `Hard-coded reply to ${message.displayName} (${reply.rule})`);
  },
  patch: (p) => store.patchBrain(p),
  service: (s) => store.setService("gemini", s),
  log: { info: (m) => log.info("brain", m), warn: (m) => log.warn("brain", m) },
  // Gemini chat replies always know everything too.
  knowledge: () => knowing(KNOWLEDGE_KEYS),
  culture,
  // Never two answers to one message, even after a restart.
  answered: (id) => memory.answered(id),
  read: (at) => memory.read(at),
  newcomer: (message) => memory.isNewcomer(message),
});
// How many messages the quick "Reply to chat" button could answer: after each message and each
// line she says, and every few seconds as old ones age out.
const countWaiting = () => {
  const waiting = brain.waiting().length;
  if (store.state.brain.waiting !== waiting) store.patchBrain({ waiting });
};
store.on("chat", countWaiting);
store.on("spoke", countWaiting);
setInterval(countWaiting, 5_000).unref();

// !feedback: what viewers think would make her a better streamer, for you to read (Feedback tab).
const feedback = new FeedbackBox();
const takeFeedback = (chatter: Chatter, text: string) => {
  const result = feedback.add(chatter, text);
  if (result === "saved") log.info("feedback", `${chatter.displayName}: ${text.slice(0, 120)}`);
  return feedbackReply(result, chatter.displayName);
};

const twitch = twitchAuth
  ? new TwitchService(
      twitchAuth,
      twitchChannel,
      {
        join: (chatter, name) => viewerQueue.join(chatter, name),
        leave: (chatter) => viewerQueue.leave(chatter),
        ratings: async () => (bot ? bot.ratings() : null),
        explain: () => explainer.evalReply(),
        feedback: takeFeedback,
      },
      (message) => brain.onChat(message),
    )
  : null;

// YouTube: live chat, !commands and alerts, signed in (read-only) as Trixie's channel.
const youtubeAuth =
  config.YOUTUBE_CLIENT_ID && config.YOUTUBE_CLIENT_SECRET
    ? new GoogleAuth(config.YOUTUBE_CLIENT_ID, config.YOUTUBE_CLIENT_SECRET, youtubeRedirectUri)
    : null;
const quota = new QuotaMeter();
store.setYouTube({ quotaUsed: quota.used });
const youtube = youtubeAuth
  ? new YouTubeService(
      youtubeAuth,
      new YouTubeApi(youtubeAuth, (units) => {
        quota.spend(units);
        store.setYouTube({ quotaUsed: quota.used });
      }),
      {
        join: (chatter, name) => viewerQueue.join(chatter, name),
        leave: (chatter) => viewerQueue.leave(chatter),
        ratings: async () => (bot ? bot.ratings() : null),
        explain: () => explainer.evalReply(),
        feedback: takeFeedback,
      },
      (message) => brain.onChat(message),
      { minPollMs: config.YOUTUBE_POLL_MIN_SEC * 1000 },
    )
  : null;

// The prompt panel: your note, rewritten by Gemini in her voice, said once you approve it.
const rewriter = new Rewriter({
  gemini,
  system: loadRewriteSystem(),
  state: () => store.state,
  patch: (p) => store.patchBrain(p),
  service: (s) => store.setService("gemini", s),
  log: { info: (m) => log.info("prompt", m), warn: (m) => log.warn("prompt", m) },
  // Only what you ticked in the prompt panel.
  knowledge: knowing,
  culture,
});

registerSockets(io, { bot, twitch, youtube, viewerQueue, brain, rewriter, memory, feedback });
startMusic();
startMood();
voice.start();

// She's never quiet for long, and what she says fits what's on stream: a game, or between games.
const streamSituation = () =>
  readSituation({
    game: bot?.gameOnStream() ?? null,
    lobby: store.state.bot.lobby,
    takingGames:
      Boolean(bot) &&
      store.state.services.lichess.state === "ok" &&
      (store.state.bot.mode !== "off" || store.state.viewerQueue.settings.open),
  });
const idleTalk = new IdleTalk({
  // Her own talk switched off: no silence-breaking either.
  maxSilenceSec: () => (ownTalk.mode() === "off" ? 0 : store.state.gameTalk.maxSilenceSec),
  quiet: () => !speechQueue.isTalking(),
  situation: streamSituation,
  lastGame: () => store.state.session[0],
  forceMusing: (view) => bot?.forceMusing(view) ?? null,
  forceFeeling: (view) => bot?.forceFeeling(view) ?? null,
  twitchActive: () => store.state.services.twitch.state === "ok",
  say: (line) => {
    if (!ownTalk.say(line, "idle")) return false;
    log.info("talk", `Breaking the silence (${streamSituation().kind}, ${line.trigger ?? line.category}): “${line.title ?? line.text}”`);
  },
});
setInterval(() => {
  // What waited for her to finish talking goes first: a big game moment, then a chat message.
  ownTalk.tick();
  brain.tick();
  idleTalk.tick();
  explainer.sync();
  // A line that waited for her review goes once it's done.
  speechQueue.tick();
}, 1_000).unref();

// Growing the channel: subscribe after a win, a members invite now and then, a question when chat goes quiet.
const engage = new Engage({
  settings: () => store.state.brain.settings,
  on: () => ownTalk.mode() !== "off",
  // Nothing during her after-game review either.
  quiet: () => !speechQueue.isTalking() && store.state.queue.length === 0 && !ownTalk.writing() && !explainer.reviewing(),
  busyGame: () => {
    const s = streamSituation();
    return s.kind === "game" && s.style === "moves";
  },
  say: (line) => {
    if (!ownTalk.say(line, "idle")) return false;
    log.info("talk", `Growing the channel (${line.trigger}): “${line.text}”`);
    return true;
  },
});
store.on("sessionGame", (g) => {
  if (g.result === "win") engage.won();
});
store.on("chat", (m) => {
  if (!isSelf(m)) engage.chat(m.ts || Date.now());
});
setInterval(() => engage.tick(), 1_000).unref();

/** YouTube sign-in: the dashboard's Connect button → Google → back here. */
function youtubeRoute(req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url ?? "/", "http://local");
  if (url.pathname !== "/youtube/connect" && url.pathname !== "/youtube/callback") return false;
  if (!youtubeAuth || !youtube) {
    page(res, 400, "YouTube isn't set up", "Add YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET to .env and restart.");
    return true;
  }

  if (url.pathname === "/youtube/connect") {
    if (config.ADMIN_TOKEN && url.searchParams.get("token") !== config.ADMIN_TOKEN) {
      page(res, 403, "Not allowed", "Open this from the dashboard.");
      return true;
    }
    res.writeHead(302, { Location: youtubeAuth.authorizeUrl() });
    res.end();
    return true;
  }

  // /youtube/callback
  if (!youtubeAuth.takeState(url.searchParams.get("state") ?? "")) {
    page(res, 400, "Sign-in expired", "Press Connect YouTube in the dashboard again.");
    return true;
  }
  const code = url.searchParams.get("code");
  if (!code) {
    page(res, 400, "YouTube sign-in cancelled", url.searchParams.get("error") ?? "No permission was given.");
    return true;
  }
  void (async () => {
    try {
      await youtubeAuth.signIn(code);
      log.info("youtube", "Signed in to YouTube");
      void youtube.restart();
      page(res, 200, "YouTube connected", "You can close this tab.", `${dashboardBase}/admin`);
    } catch (err) {
      log.error("youtube", err instanceof Error ? err.message : String(err));
      page(res, 500, "YouTube sign-in failed", err instanceof Error ? err.message : String(err));
    }
  })();
  return true;
}

/** Twitch sign-in: the dashboard's Connect button → Twitch → back here. */
function twitchRoute(req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url ?? "/", "http://local");
  if (url.pathname !== "/twitch/connect" && url.pathname !== "/twitch/callback") return false;
  if (!twitchAuth || !twitch) {
    page(res, 400, "Twitch isn't set up", "Add TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET to .env and restart.");
    return true;
  }

  if (url.pathname === "/twitch/connect") {
    if (config.ADMIN_TOKEN && url.searchParams.get("token") !== config.ADMIN_TOKEN) {
      page(res, 403, "Not allowed", "Open this from the dashboard.");
      return true;
    }
    res.writeHead(302, { Location: twitchAuth.authorizeUrl() });
    res.end();
    return true;
  }

  // /twitch/callback
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code");
  if (!twitchAuth.takeState(state)) {
    page(res, 400, "Sign-in expired", "Press Connect Twitch in the dashboard again.");
    return true;
  }
  if (!code) {
    page(res, 400, "Twitch sign-in cancelled", url.searchParams.get("error_description") ?? "No permission was given.");
    return true;
  }
  void (async () => {
    try {
      const tokens = await twitchAuth.exchangeCode(code);
      const info = await twitchAuth.validate(tokens.accessToken);
      if (!info) throw new Error("Twitch rejected the new token");
      if (info.login !== twitchChannel) {
        page(res, 400, "Wrong Twitch account", `You signed in as ${info.login}, but Trixie's channel is ${twitchChannel}. Sign out of Twitch in this browser, then press Connect Twitch again and sign in as ${twitchChannel}.`);
        return;
      }
      twitchAuth.adopt(tokens);
      log.info("twitch", `Signed in to Twitch as ${info.login}`);
      void twitch.restart();
      page(res, 200, `Signed in as ${info.login}`, "Check the Twitch panel for chat and alert status.", `${dashboardBase}/admin#stream`);
    } catch (err) {
      log.error("twitch", err instanceof Error ? err.message : String(err));
      page(res, 500, "Twitch sign-in failed", err instanceof Error ? err.message : String(err));
    }
  })();
  return true;
}

function page(res: ServerResponse, status: number, title: string, text: string, backTo?: string) {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const back = backTo ? `<p><a href="${esc(backTo)}">Back to the dashboard</a></p>` : "";
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(
    `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title>` +
      `<body style="font-family:system-ui,sans-serif;max-width:36rem;margin:4rem auto;padding:0 1rem;color:#0B1B3F">` +
      `<h1 style="font-size:1.5rem">${esc(title)}</h1><p>${esc(text)}</p>${back}</body>`,
  );
}

httpServer.listen(config.PORT, config.HOST, () => {
  const base = `http://${config.HOST}:${config.PORT}`;
  const token = config.ADMIN_TOKEN ? `?token=${config.ADMIN_TOKEN}` : "";
  log.info("server", `Overlay (OBS Browser Source): ${base}/overlay`);
  log.info("server", `Admin dashboard: ${base}/admin${token}`);
  if (!isConfigured.engine) log.warn("engine", `Patricia not found at ${enginePath}`);
  if (!isConfigured.stockfish) log.info("explain", `Stockfish not found at ${stockfishPath}: no move explanations (optional, see engine/README.md)`);
  void bot?.start().catch((err: unknown) => log.error("lichess", err instanceof Error ? err.message : String(err)));
  void youtube?.start();
  void twitch?.start();
  viewerQueue.start();
});

const shutdown = () => {
  log.info("server", "Shutting down");
  void bot?.stop();
  void stockfish?.quit();
  youtube?.stop();
  twitch?.stop();
  viewerQueue.stop();
  voice.stop();
  memory.flush();
  io.close();
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3_000).unref();
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
