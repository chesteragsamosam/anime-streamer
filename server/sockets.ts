import { challengeTerms } from "../shared/challenge-terms";
import type { Server, Socket } from "socket.io";
import { EMOTIONS, MAX_SAY, SPEECH_LENGTHS, type ClientRole, type ClientToServerEvents, type Emotion, type ServerToClientEvents } from "../shared/types";
import { config } from "./config";
import { store } from "./store";
import { speechQueue } from "./speech-queue";
import { voice } from "./tts";
import { summary } from "./tts/library";
import { dialogueFace, dialogueLine, dialogueScript, isTemplateLine, lineClip, type DialogueLine } from "../shared/dialogue";
import { isQuickAction } from "../shared/quick";
import { QuickLines } from "./quick-lines";
import { log } from "./log";
import { updateMusic } from "./music";
import { chooseMood } from "./mood";
import { fakeAlert, fakeChat, fakeReply, fakeResults, sampleGame } from "./test-fixtures";
import type { LichessBot } from "./lichess/bot";
import type { ViewerQueue } from "./lichess/viewer-queue";
import type { TwitchService } from "./twitch/twitch";
import type { YouTubeService } from "./youtube/youtube";
import type { Brain } from "./brain/brain";
import type { Rewriter } from "./brain/rewrite";
import type { Memory } from "./memory";
import type { FeedbackBox } from "./feedback";
import { isKnowledgeKey, type MemoryEdit } from "../shared/memory";
import type { FeedbackEdit } from "../shared/feedback";

type IO = Server<ClientToServerEvents, ServerToClientEvents>;
type Client = Socket<ClientToServerEvents, ServerToClientEvents>;

const isEmotion = (v: unknown): v is Emotion => typeof v === "string" && (EMOTIONS as readonly string[]).includes(v);

interface Services {
  bot: LichessBot | null;
  twitch: TwitchService | null;
  youtube: YouTubeService | null;
  viewerQueue: ViewerQueue;
  brain: Brain;
  rewriter: Rewriter;
  memory: Memory;
  feedback: FeedbackBox;
}

const MEMORY_EDITS: readonly MemoryEdit["type"][] = ["note", "forget", "story", "diary", "deleteDiary"];
const FEEDBACK_EDITS: readonly FeedbackEdit["type"][] = ["done", "delete", "clearDone"];

export function registerSockets(io: IO, { bot, twitch, youtube, viewerQueue, brain, rewriter, memory, feedback }: Services) {
  const withBot = (fn: (b: LichessBot) => unknown) => {
    if (bot) void fn(bot);
    else log.warn("lichess", "Lichess isn't set up: add LICHESS_TOKEN to .env and restart");
  };
  const quickLines = new QuickLines({ twitchActive: () => store.state.services.twitch.state !== "off" });

  /**
   * A library line, said as you asked. A saved clip (made here or imported) plays as it is, free.
   * Its own script goes with it, so the subtitle and lip-sync match the file even if an import's
   * text differs a little. `first`: a quick button, so it plays next.
   */
  const sayLine = (line: DialogueLine, first = false) => {
    const saved = lineClip(line, voice.clips(), voice.usage().voiceId);
    speechQueue.enqueue(
      saved
        ? { text: saved.script, emotion: dialogueFace(line), source: "admin", lineId: line.id, clipId: saved.id, first }
        : { text: dialogueScript(line), emotion: dialogueFace(line), source: "admin", lineId: line.id, first },
    );
  };

  // Coalesced state pushes to everyone.
  store.on("change", (state) => io.emit("state", state));
  store.on("alert", (alert) => io.emit("alert", alert));
  store.on("voiceLibrary", (clips) => io.to("admin").emit("voiceLibrary", clips));
  // Her memory names viewers and holds your notes: only admin sockets with the Memory tab open get it.
  memory.on("change", () => {
    if (io.sockets.adapter.rooms.get("memory")?.size) io.to("memory").emit("memory", memory.view());
  });
  // Viewers' !feedback names them: only admin sockets with the Feedback tab open get it.
  feedback.on("change", () => {
    if (io.sockets.adapter.rooms.get("feedback")?.size) io.to("feedback").emit("feedback", feedback.list());
  });

  io.on("connection", (socket: Client) => {
    const auth = socket.handshake.auth as { role?: ClientRole; token?: string; preview?: boolean };
    const role: ClientRole = auth.role === "admin" ? "admin" : "overlay";

    if (role === "admin" && config.ADMIN_TOKEN && auth.token !== config.ADMIN_TOKEN) {
      log.warn("socket", "Admin connection refused: bad or missing token");
      socket.disconnect(true);
      return;
    }

    socket.data.role = role;
    socket.data.preview = Boolean(auth.preview);
    socket.join(role);
    const syncOverlays = () => {
      const count = [...io.sockets.sockets.values()].filter((s) => s.data.role === "overlay" && !s.data.preview).length;
      store.setOverlays(count);
    };
    if (role === "overlay") {
      syncOverlays();
      socket.on("disconnect", syncOverlays);
    }
    socket.emit("state", store.state);

    // ── Overlay ──────────────────────────────────────────
    // The dashboard's muted preview must not time a line if OBS is also connected: OBS's audio decides.
    const livePreviewIgnored = () => socket.data.preview && [...io.sockets.sockets.values()].some((s) => s.data.role === "overlay" && !s.data.preview);
    socket.on("overlay:speechDone", (id) => {
      if (livePreviewIgnored()) return;
      speechQueue.finish(String(id));
    });
    socket.on("overlay:speechPlaying", (id, remainingMs) => {
      if (livePreviewIgnored() || typeof remainingMs !== "number" || !Number.isFinite(remainingMs)) return;
      speechQueue.playing(String(id), remainingMs);
    });

    if (role !== "admin") return;

    // ── Admin ────────────────────────────────────────────
    socket.emit("voiceLibrary", voice.clips());
    socket.on("admin:say", ({ text, emotion, writer }) => {
      if (typeof text !== "string" || !text.trim()) return;
      speechQueue.enqueue({
        text: text.slice(0, MAX_SAY),
        emotion: isEmotion(emotion) ? emotion : "neutral",
        source: "admin",
        writer: writer === "brain" ? "brain" : "you",
      });
    });
    socket.on("admin:mood", (choice) => (choice === "auto" || isEmotion(choice)) && chooseMood(choice));
    socket.on("admin:approve", (id) => speechQueue.approve(String(id)));
    socket.on("admin:skip", (id) => speechQueue.skip(String(id)));
    socket.on("admin:stopSpeaking", () => speechQueue.stop());
    socket.on("admin:autoApprove", (on) => speechQueue.setAutoApprove(Boolean(on)));
    socket.on("admin:acceptMode", (mode) => withBot((b) => b.setAcceptMode(mode)));
    socket.on("admin:botSettings", (settings) => withBot((b) => b.updateSettings(settings)));
    socket.on("admin:answerChallenge", (id, accept) => withBot((b) => b.answerChallenge(String(id), Boolean(accept))));
    socket.on("admin:challengeUser", (req) => withBot((b) => b.challengeUser(req)));
    socket.on("admin:gameAction", (action) => {
      if (action === "resign" || action === "abort") withBot((b) => b.gameAction(action));
    });
    socket.on("admin:challengeAi", (level) => withBot((b) => b.challengeAi(Number(level))));
    socket.on("admin:viewerQueue", (action) => {
      switch (action?.type) {
        case "next":
          void viewerQueue.next().then((why) => why && log.warn("queue", why));
          break;
        case "remove":
          viewerQueue.remove(String(action.id));
          break;
        case "clear":
          viewerQueue.clear();
          log.info("queue", "Viewer queue emptied");
          break;
        case "settings": {
          const err = viewerQueue.updateSettings(action.settings);
          if (err) log.warn("queue", `Queue settings not changed: ${err}`);
          break;
        }
      }
    });
    socket.on("admin:music", (patch) => updateMusic(patch));
    socket.on("admin:speechOutput", (patch) => store.setSpeechOutput(patch));
    socket.on("admin:moveComments", (mode) => store.setMoveComments(mode));
    socket.on("admin:musings", (mode) => store.setMusings(mode));
    socket.on("admin:noSpend", (on) => store.setNoSpend(on));
    socket.on("admin:goal", (patch) => store.setGoal(patch));
    socket.on("admin:gameTalk", (patch) => store.setGameTalk(patch));
    socket.on("admin:explain", (patch) => store.setExplain(patch));
    socket.on("admin:brain", (patch) => store.setBrainSettings(patch));
    socket.on("admin:brainTest", () => {
      // A sample chatter asks her something (never a !command).
      let message = fakeChat();
      while (message.text.startsWith("!")) {
        store.removeChat(message.id);
        message = fakeChat();
      }
      const why = brain.test(message);
      if (why) log.warn("brain", why);
      else log.info("brain", `Test: asking Gemini to answer ${message.displayName}`);
    });
    socket.on("admin:announcement", (patch) => store.setAnnouncement(patch));
    socket.on("admin:twitchSignOut", () => twitch?.signOut());
    socket.on("admin:youtubeSignOut", () => youtube?.signOut());
    socket.on("admin:youtubeFind", () => youtube?.findNow());
    socket.on("admin:rewrite", (req, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const idea = typeof req?.idea === "string" ? req.idea : "";
      const length = (SPEECH_LENGTHS as readonly unknown[]).includes(req?.length) ? req.length : "medium";
      const know = Array.isArray(req?.know) ? [...new Set(req.know.filter(isKnowledgeKey))] : undefined;
      const mood = isEmotion(req?.mood) ? req.mood : undefined;
      void rewriter.rewrite(idea, length, know, mood).then(reply);
    });
    socket.on("admin:memoryWatch", (on) => {
      if (on) {
        void socket.join("memory");
        socket.emit("memory", memory.view());
      } else void socket.leave("memory");
    });
    socket.on("admin:memoryEnd", (ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      void memory.end().then(reply);
    });
    socket.on("admin:memoryEdit", (edit) => {
      if (!edit || typeof edit !== "object" || !MEMORY_EDITS.includes(edit.type)) return;
      memory.edit(edit);
    });
    socket.on("admin:feedbackWatch", (on) => {
      if (on) {
        void socket.join("feedback");
        socket.emit("feedback", feedback.list());
      } else void socket.leave("feedback");
    });
    socket.on("admin:feedbackEdit", (edit) => {
      if (!edit || typeof edit !== "object" || !FEEDBACK_EDITS.includes(edit.type)) return;
      if (edit.type !== "clearDone" && typeof edit.id !== "string") return;
      if (edit.type === "done") feedback.edit({ type: "done", id: edit.id, done: edit.done === true });
      else feedback.edit(edit);
    });
    socket.on("admin:voiceGenerate", (payload, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const text = typeof payload?.text === "string" ? payload.text.slice(0, 1000) : "";
      if (!text.trim()) return reply({ ok: false, error: "Type a line first" });
      const emotion = isEmotion(payload?.emotion) ? payload.emotion : "neutral";
      voice.generate(text, emotion).then(
        ({ clip, reused }) => {
          log.info("voice", reused ? `Already saved, no characters used: “${clip.text}”` : `Saved “${clip.text}” (${clip.chars} characters)`);
          reply({ ok: true, clip: summary(clip), reused });
        },
        (err: unknown) => {
          const error = err instanceof Error ? err.message : String(err);
          log.error("voice", error);
          reply({ ok: false, error });
        },
      );
    });
    socket.on("admin:voicePlay", (id) => {
      const clip = voice.clips().find((c) => c.id === String(id));
      if (!clip) return log.warn("voice", "That clip isn't in the library any more");
      speechQueue.enqueue({ text: clip.script, emotion: clip.emotion, source: "admin", clipId: clip.id });
    });
    socket.on("admin:voiceDelete", (id) => voice.remove(String(id)));
    socket.on("admin:voiceAccount", () => void voice.refreshAccount());
    socket.on("admin:lineGenerate", (id, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const line = dialogueLine(String(id));
      if (!line) return reply({ ok: false, error: "That line isn't in the dialogue library" });
      if (isTemplateLine(line)) return reply({ ok: false, error: "This line is filled in on stream (the opponent or the opening), so it's voiced when she says it" });
      // Already voiced, maybe by an imported file whose text differs a little: nothing to pay for.
      const saved = lineClip(line, voice.clips(), voice.usage().voiceId);
      if (saved) return reply({ ok: true, clip: saved, reused: true });
      voice.generate(dialogueScript(line), dialogueFace(line), { lineId: line.id }).then(
        ({ clip, reused }) => {
          log.info("voice", `${reused ? "Already saved" : "Saved"} ${line.id}: “${clip.text}”`);
          reply({ ok: true, clip: summary(clip), reused });
        },
        (err: unknown) => {
          const error = err instanceof Error ? err.message : String(err);
          log.error("voice", `${line.id}: ${error}`);
          reply({ ok: false, error });
        },
      );
    });
    socket.on("admin:lineSay", (id) => {
      const line = dialogueLine(String(id));
      if (!line) return log.warn("voice", "That line isn't in the dialogue library");
      if (isTemplateLine(line)) return log.warn("voice", `${line.id} is filled in during a game (the opponent or the opening); she says it then`);
      sayLine(line);
    });
    socket.on("admin:quick", (action, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      if (!isQuickAction(action)) return reply({ ok: false, error: "Unknown quick button" });
      if (action === "reply") {
        const r = brain.replyNow();
        if (!r.ok) return reply(r);
        log.info("brain", `Quick reply to ${r.to} (${r.writer === "brain" ? "Gemini" : "hard-coded"})`);
        return reply({ ok: true, text: r.text, writer: r.writer, to: r.to });
      }
      if (action === "talk") {
        // Her own idea (persona or chat), written by her brain: approved like any brain line, then it plays next.
        void rewriter.freestyle().then((r) => {
          if (!r.ok) return reply(r);
          speechQueue.enqueue({ text: r.text, emotion: r.emotion, source: "brain", writer: "brain", first: true });
          log.info("brain", `Quick "Say something" (${r.idea ?? "her own idea"})`);
          reply({ ok: true, text: r.text, writer: "brain", about: r.idea });
        });
        return;
      }
      const line = quickLines.pick(action, Boolean(store.state.game && store.state.game.status === "started"));
      if (!line) return reply({ ok: false, error: "No line fits right now" });
      sayLine(line, true);
      // "Ask for challengers": then the rules, from the settings as they are now (voiced once, reused while they stay the same).
      const terms =
        action === "challenge" ? challengeTerms(store.state.bot.settings?.challenge, store.state.bot.mode !== "off", store.state.viewerQueue.settings) : null;
      if (terms) speechQueue.enqueue({ text: terms, emotion: "happy", source: "admin", writer: "scripted", first: true });
      reply({ ok: true, text: terms ? `${line.text} ${terms}` : line.text, writer: "scripted" });
    });
    socket.on("admin:test", (kind) => {
      switch (kind) {
        case "chat":
          fakeChat();
          break;
        case "reply":
          fakeReply();
          break;
        case "alert":
          fakeAlert();
          break;
        case "game":
          store.setGame(sampleGame());
          break;
        case "clearGame":
          store.setGame(null);
          break;
        case "results":
          fakeResults();
          break;
      }
    });
  });
}
