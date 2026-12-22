"use client";

import { useRef, useState, type ReactNode } from "react";
import { Hint } from "./Hint";
import {
  ANNOUNCEMENT_MAX,
  BANTER_MODES,
  GOAL_LABEL_MAX,
  EMOTIONS,
  MAX_SAY,
  MOVE_COMMENT_MODES,
  MUSING_MODES,
  SERVICES,
  SPEECH_OUTPUTS,
  type ClientToServerEvents,
  type BanterMode,
  type ExplainSettings,
  type FollowerGoal,
  type Emotion,
  type GameTalk,
  type LogEntry,
  type MoveCommentMode,
  type MusingMode,
  type ServiceName,
  type Speech,
  type SpeechOutput,
  type SpeechOutputs,
  type SpeechWriter,
  type StreamState,
} from "@/shared/types";
import type { StreamSocket } from "@/lib/useStream";
import { MUSIC_TRACKS, TRACK_INFO, type MusicPick } from "@/shared/music";
import { clipCost, type VoiceClip } from "@/shared/voice";
import { buildRehearsalReport, defaultChatTarget, pickRehearsalClip, type ChatTarget, type CheckStatus, type RehearsalReport } from "@/shared/rehearsal";
import { followerTotal } from "@/shared/info-bar";
import { GAME_TALK_LIMITS, defaultGameTalk, talkStyle } from "@/shared/game-talk";
import { TagBar, TaggedText } from "./voice";

type TestKind = Parameters<ClientToServerEvents["admin:test"]>[0];

const SERVICE_LABEL: Record<ServiceName, string> = {
  lichess: "Lichess",
  engine: "Patricia engine",
  stockfish: "Stockfish explainer",
  youtube: "YouTube",
  twitch: "Twitch",
  gemini: "Brain",
  elevenlabs: "ElevenLabs",
};

const DOT: Record<string, string> = {
  ok: "#12B8E8",
  ready: "#1662F0",
  connecting: "#9BE6FF",
  off: "#C3D3EE",
  error: "#B3261E",
};

export function StatusPanel({ state }: { state: StreamState }) {
  return (
    <section className="card">
      <h2 className="col-head mb-3">Connections</h2>
      <ul className="space-y-2.5">
        {SERVICES.map((name) => {
          const s = state.services[name];
          return (
            <li key={name} className="flex items-start gap-3">
              <span className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: DOT[s.state] }} />
              <div className="min-w-0">
                <div className="text-[15px] font-semibold leading-tight">
                  {SERVICE_LABEL[name]} <span className="font-medium text-dim">· {s.state}</span>
                </div>
                {s.detail && <div className="truncate text-sm text-mute">{s.detail}</div>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Her exact words: the "Exact words" side of the Speak card (prompt.tsx). Skips the approval queue. */
export function SayBody({ socket }: { socket: StreamSocket }) {
  const [text, setText] = useState("");
  const [emotion, setEmotion] = useState<Emotion>("happy");
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const send = () => {
    if (!text.trim()) return;
    socket.emit("admin:say", { text, emotion });
    setText("");
    setNote(null);
  };

  /** Voice it into the library without playing it on stream. */
  const saveOnly = () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    setNote(null);
    socket.timeout(90_000).emit("admin:voiceGenerate", { text, emotion }, (err, res) => {
      setSaving(false);
      if (err || !res) setNote({ ok: false, text: "No answer from the server" });
      else if (!res.ok) setNote({ ok: false, text: res.error });
      else {
        setNote({
          ok: true,
          text: res.reused ? "Already in the library (no credits used)." : `Saved to the voice library · cost ${clipCost(res.clip)}.`,
        });
        setText("");
      }
    });
  };

  return (
    <>
      <textarea
        ref={box}
        className="input min-h-20 resize-y"
        placeholder="[excited] All hail Trixie! [whispers] Who's next?"
        value={text}
        maxLength={MAX_SAY}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send();
        }}
      />
      <TagBar inputRef={box} value={text} onChange={setText} />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <select
          aria-label="Her face"
          className="input ml-auto !w-auto !py-1.5"
          value={emotion}
          onChange={(e) => setEmotion(e.target.value as Emotion)}
        >
          {EMOTIONS.map((e) => (
            <option key={e}>{e}</option>
          ))}
        </select>
        <button className="btn btn-quiet" onClick={saveOnly} disabled={!text.trim() || saving} title="Voice it into the library without playing it">
          {saving ? "Voicing…" : "Save clip only"}
        </button>
        <button className="btn btn-primary" onClick={send} disabled={!text.trim()}>
          Say it
        </button>
      </div>
      {note && <p className={`mt-2 text-sm font-semibold ${note.ok ? "text-accent" : "text-[#B3261E]"}`}>{note.text}</p>}
      <p className="mt-2 text-xs text-dim">Word for word · Ctrl + Enter</p>
    </>
  );
}

/** Her face: follow the game, or hold one. */
export function MoodPanel({ state, socket }: { state: StreamState; socket: StreamSocket }) {
  return (
    <section className="card">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="col-head">Her face</h2>
        <span className="text-sm text-dim">{state.moodAuto ? `Following the game · ${state.mood}` : `Held on ${state.mood}`}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <button className={`btn btn-sm ${state.moodAuto ? "btn-ink" : "btn-quiet"}`} onClick={() => socket.emit("admin:mood", "auto")}>
          Follow the game
        </button>
        {EMOTIONS.map((e) => (
          <button
            key={e}
            className={`btn btn-sm ${!state.moodAuto && state.mood === e ? "btn-ink" : "btn-quiet"}`}
            onClick={() => socket.emit("admin:mood", e)}
          >
            {e}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Who wrote a line, by colour: gold for her brain (Gemini or OpenAI), blue for the pre-written (hard-coded) lines, grey for you. */
export const WRITER_STYLE: Record<SpeechWriter, { label: string; card: string; chip: string; dot: string }> = {
  brain: { label: "Brain", card: "border-[#E8B931] bg-[#FFF8E5]", chip: "bg-[#F2C230] text-[#3D2C00]", dot: "bg-[#E8B931]" },
  scripted: { label: "Hard-coded", card: "border-[#8DB5F8] bg-[#EEF4FF]", chip: "bg-accent text-white", dot: "bg-accent" },
  you: { label: "You", card: "border-line bg-white", chip: "bg-[#5B6475] text-white", dot: "bg-[#5B6475]" },
};

/** Who wrote it; lines queued before the server knew (or from an older server) are worked out from where they came from. */
export const writerOf = (s: Speech): SpeechWriter => s.writer ?? (s.source === "brain" ? "brain" : s.source === "admin" && !s.lineId ? "you" : "scripted");

/** What kind of talk it is, in words. */
function kindOf(s: Speech): string {
  switch (s.source) {
    case "admin":
      return s.writer === "brain" ? "your note, in her words" : s.lineId ? "played from Lines" : "typed by you";
    case "brain":
      return s.filler === "idle" ? "small talk" : s.filler ? "game filler" : "her own talk";
    case "game":
      return s.filler === "feeling" ? "how she feels" : s.filler === "musing" ? "thinking out loud" : "game talk";
    case "idle":
      return "small talk";
    case "chat":
      return "chat reply";
    case "alert":
      return "alert";
  }
}

/** The writer's coloured chip. */
export function WriterChip({ speech }: { speech: Speech }) {
  const w = WRITER_STYLE[writerOf(speech)];
  return <span className={`inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-xs font-bold ${w.chip}`}>{w.label}</span>;
}

export function QueuePanel({ state, socket }: { state: StreamState; socket: StreamSocket }) {
  const speaking = state.speaking;
  return (
    <section className="card">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h2 className="col-head">Speech queue</h2>
        <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[#1662F0]"
            checked={state.autoApprove}
            onChange={(e) => socket.emit("admin:autoApprove", e.target.checked)}
          />
          Auto-approve
        </label>
      </div>
      <div className="mb-3 flex flex-wrap gap-x-3 gap-y-1 text-xs font-semibold text-mute" aria-label="Who wrote it">
        {(Object.keys(WRITER_STYLE) as SpeechWriter[]).map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span className={`h-2.5 w-2.5 rounded-full ${WRITER_STYLE[k].dot}`} />
            {WRITER_STYLE[k].label}
          </span>
        ))}
      </div>

      {speaking && (
        <div className={`mb-3 rounded-xl border border-l-4 p-3 ${WRITER_STYLE[writerOf(speaking)].card}`}>
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <WriterChip speech={speaking} />
            <span className="eyebrow !text-[11px]">
              Speaking · {kindOf(speaking)} · {speaking.emotion}
              {speaking.audioUrl ? "" : speaking.output === "text" ? " · muted" : " · no audio"}
            </span>
          </div>
          <p className="text-[15px] font-medium">
            <TaggedText text={speaking.script ?? speaking.text} />
          </p>
        </div>
      )}

      {state.queue.length === 0 ? (
        <p className="text-sm text-dim">Nothing waiting.</p>
      ) : (
        <ul className="space-y-2">
          {state.queue.map((s) => (
            <li key={s.id} className={`rounded-xl border border-l-4 p-3 ${WRITER_STYLE[writerOf(s)].card}`}>
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <WriterChip speech={s} />
                <span className="text-xs font-semibold text-mute">
                  {kindOf(s)} · {s.emotion}
                </span>
                {s.awaitingApproval && <span className="ml-auto text-xs font-bold uppercase tracking-wider text-accent">needs approval</span>}
              </div>
              {s.replyTo && (
                <p className="text-sm text-mute">
                  ↳ {s.replyTo.displayName}: {s.replyTo.text}
                </p>
              )}
              <p className="text-[15px] font-medium">
                <TaggedText text={s.script ?? s.text} />
              </p>
              <div className="mt-2 flex gap-2">
                {s.awaitingApproval && (
                  <button className="btn btn-primary btn-sm" onClick={() => socket.emit("admin:approve", s.id)}>
                    Approve
                  </button>
                )}
                <button className="btn btn-quiet btn-sm" onClick={() => socket.emit("admin:skip", s.id)}>
                  Skip
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function MusicPanel({ state, socket }: { state: StreamState; socket: StreamSocket }) {
  const { music } = state;
  const picks: { pick: MusicPick; label: string }[] = [
    { pick: "auto", label: "Auto" },
    ...MUSIC_TRACKS.map((t) => ({ pick: t, label: TRACK_INFO[t].label })),
  ];
  return (
    <section className="card">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h2 className="col-head">
          Music
          <Hint>
            Auto: lobby between games, playing during one, winning when she&rsquo;s clearly ahead. Pick Intro at the start,
            then go back to Auto. The volume dips while she talks.
          </Hint>
        </h2>
        <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[#1662F0]"
            checked={music.on}
            onChange={(e) => socket.emit("admin:music", { on: e.target.checked })}
          />
          On
        </label>
      </div>
      <p className="mb-3 text-sm text-mute">
        {music.on ? "Playing" : "Off, would play"}: <span className="font-semibold">{TRACK_INFO[music.now].title}</span> (
        {TRACK_INFO[music.now].label.toLowerCase()})
      </p>
      <div className="flex flex-wrap gap-2">
        {picks.map((p) => (
          <button
            key={p.pick}
            className={`btn btn-sm ${music.pick === p.pick ? "btn-ink" : "btn-quiet"}`}
            onClick={() => socket.emit("admin:music", { pick: p.pick })}
          >
            {p.label}
          </button>
        ))}
      </div>
      <label className="mt-4 flex items-center gap-3 text-sm font-semibold">
        Volume
        <input
          type="range"
          min={0}
          max={100}
          value={music.volume}
          className="flex-1 accent-[#1662F0]"
          onChange={(e) => socket.emit("admin:music", { volume: Number(e.target.value) })}
        />
        <span className="w-8 text-right tabular-nums">{music.volume}</span>
      </label>
      <label className="mt-3 flex items-center gap-3 text-sm font-semibold">
        <span>
          Game sounds
          <Hint>
            Chess-site style sound effects on the stream: a knock for each move, a heavier one for captures, a ping for check,
            chimes when a game starts, when her clock drops under 10 seconds and for the result. 0 = off.
          </Hint>
        </span>
        <input
          type="range"
          min={0}
          max={100}
          value={music.sfx ?? 0}
          className="flex-1 accent-[#1662F0]"
          onChange={(e) => socket.emit("admin:music", { sfx: Number(e.target.value) })}
        />
        <span className="w-8 text-right tabular-nums">{music.sfx ?? 0}</span>
      </label>
    </section>
  );
}

export function TestPanel({ socket }: { socket: StreamSocket }) {
  const buttons: { kind: TestKind; label: string }[] = [
    { kind: "chat", label: "Fake chat message" },
    { kind: "reply", label: "Fake chat reply" },
    { kind: "alert", label: "Fake alert" },
    { kind: "game", label: "Load sample game" },
    { kind: "clearGame", label: "Clear game" },
    { kind: "results", label: "Fake game results" },
  ];
  return (
    <section className="card">
      <h2 className="col-head mb-3">
        Layout test<Hint>Sends fake events to the overlay until the real services are connected.</Hint>
      </h2>
      <div className="flex flex-wrap gap-2">
        {buttons.map((b) => (
          <button key={b.kind} className="btn btn-quiet btn-sm" onClick={() => socket.emit("admin:test", b.kind)}>
            {b.label}
          </button>
        ))}
      </div>
    </section>
  );
}

const LEVEL_COLOR: Record<LogEntry["level"], string> = { info: "#4A5A78", warn: "#0A4FD1", error: "#B3261E" };

export function LogPanel({ logs }: { logs: LogEntry[] }) {
  const recent = logs.slice(-80).reverse();
  return (
    <section className="card">
      <h2 className="col-head mb-3">Logs</h2>
      <div className="max-h-80 overflow-auto font-mono text-[12.5px] leading-relaxed">
        {recent.length === 0 && <p className="font-sans text-sm text-dim">No logs yet.</p>}
        {recent.map((l) => (
          <div key={l.id} className="flex gap-2">
            <span className="shrink-0 text-dim">{new Date(l.ts).toLocaleTimeString()}</span>
            <span className="shrink-0 font-bold" style={{ color: LEVEL_COLOR[l.level] }}>
              {l.scope}
            </span>
            <span className="break-words">{l.message}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

const OUTPUT_LABEL: Record<SpeechOutput, string> = { voice: "Voice", text: "Muted" };

/** Her voice or muted, separately for her own lines and her replies to chat. There are no subtitles. */
export function SpeechOutputPanel({ state, socket }: { state: StreamState; socket: StreamSocket }) {
  const rows: { kind: keyof SpeechOutputs; title: string; hint: string }[] = [
    { kind: "talk", title: "Talking", hint: "Her reactions to the game, alerts and lines you send" },
    { kind: "chat", title: "Chat replies", hint: "When she answers someone in chat" },
  ];
  return (
    <section className="card">
      <h2 className="col-head mb-3">
        Her voice
        <Hint>
          No subtitles on stream. Muted lines make no sound, show nothing and keep her mouth still (no ElevenLabs
          credits); you still see them in the queue. Without ElevenLabs, &ldquo;Voice&rdquo; only moves her mouth. Changes
          apply from her next line.
        </Hint>
      </h2>
      <div className="space-y-4">
        {rows.map((r) => (
          <div key={r.kind}>
            <div className="mb-2 text-sm font-semibold" title={r.hint}>
              {r.title}
            </div>
            <div className="flex flex-wrap gap-2">
              {SPEECH_OUTPUTS.map((o) => (
                <button
                  key={o}
                  className={`btn btn-sm ${state.speechOutput[r.kind] === o ? "btn-ink" : "btn-quiet"}`}
                  onClick={() => socket.emit("admin:speechOutput", { [r.kind]: o })}
                >
                  {OUTPUT_LABEL[o]}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

const MOVE_COMMENT_LABEL: Record<MoveCommentMode, string> = { every: "Every move", special: "Special moves", off: "Off" };
const MUSING_LABEL: Record<MusingMode, string> = { often: "Often", sometimes: "Sometimes", off: "Off" };

/** Whether she cracks a joke after moves in the game on stream. */
export function MoveCommentsPanel({ state, socket }: { state: StreamState; socket: StreamSocket }) {
  const talk = state.gameTalk;
  const set = (patch: Partial<GameTalk>) => socket.emit("admin:gameTalk", patch);
  const game = state.game && state.game.status === "started" ? state.game : null;
  const style = game ? talkStyle(game, Date.now(), talk) : null;
  const isDefault = JSON.stringify(talk) === JSON.stringify(defaultGameTalk());

  return (
    <section className="card">
      <h2 className="col-head mb-2">
        Talking during games
        <Hint>
          A long game: she thinks out loud in the quiet stretches and only special moves get a comment. A fast game, or
          any game once her clock runs low: comments on the moves, and how she feels in the silences.
        </Hint>
      </h2>
      {state.brain.settings.ownTalk === "off" && (
        <p className="mb-2 rounded-lg bg-cloud px-3 py-2 text-sm font-semibold text-accent">
          Her own talk is Off (Who writes her lines), so none of this plays right now.
        </p>
      )}
      <p className="mb-4 text-sm font-semibold">
        Now:{" "}
        {!game
          ? <span className="text-dim">no game on.</span>
          : style === "think"
            ? "a long game: thinking out loud, comments on special moves."
            : "a fast game (or her clock is low): move comments, and how she feels in between."}
      </p>

      <div className="space-y-2.5 text-sm">
        <TalkRule>
          A game is <b>long</b> when it lasts at least
          <TalkNumber field="longGameMin" talk={talk} set={set} /> minutes
          <Hint>The time plus 40 increments, like Lichess: 3+2 is 4⅓, 10+0 is 10.</Hint>
        </TalkRule>
        <TalkRule>
          Even in a long game, move comments take over when her clock is under
          <TalkNumber field="lowClockMin" talk={talk} set={set} /> minutes.
        </TalkRule>
        <TalkRule>
          Between two move comments, wait at least
          <TalkNumber field="moveGapSec" talk={talk} set={set} /> seconds.
        </TalkRule>
        <TalkRule>
          A move this special or more doesn&rsquo;t wait (and cuts her thinking out loud short): priority
          <TalkNumber field="urgentPriority" talk={talk} set={set} />
          <span className="text-dim">(101 = nothing).</span>
        </TalkRule>
        <TalkRule>
          In a fast game, after
          <TalkNumber field="feelingGapSec" talk={talk} set={set} /> seconds of quiet she says how she feels
          <span className="text-dim">(0 = never).</span>
        </TalkRule>
        <TalkRule>
          She&rsquo;s never quiet for more than
          <TalkNumber field="maxSilenceSec" talk={talk} set={set} /> seconds, in a game or between games
          <span className="text-dim">(0 = off)</span>
          <Hint>
            In a game she thinks out loud or says how she feels; between games she jokes, shares tips and trivia, talks to
            chat, says she&rsquo;s waiting for an opponent, and now and then tells a longer story.
          </Hint>
        </TalkRule>
      </div>

      <details className="mt-3 text-sm text-dim">
        <summary className="cursor-pointer font-semibold">How special is each move? (priority)</summary>
        <ul className="mt-2 space-y-0.5 pl-1">
          {PRIORITY_GUIDE.map(([p, what]) => (
            <li key={p}>
              <span className={`inline-block w-8 font-semibold tabular-nums ${p >= talk.urgentPriority ? "text-tip-deep" : ""}`}>{p}</span>
              {what}
              {p >= talk.urgentPriority && <span className="ml-1.5 text-tip-deep">· urgent</span>}
            </li>
          ))}
        </ul>
        <p className="mt-2">When a move does several things, the highest one gets the comment. You can change a line&rsquo;s priority in Lines.</p>
      </details>
      {!isDefault && (
        <button className="btn btn-quiet btn-sm mt-3" onClick={() => set(defaultGameTalk())}>
          Back to the defaults
        </button>
      )}

      <h3 className="col-head mt-6 mb-2">
        Move comments
        <Hint>
          A line about what the move just did, hers or her opponent&rsquo;s: a capture, a fork, a check, a pawn about to
          promote, castling… Big moments count too: sacrifices, brilliant moves and blunders. The lines are in Lines; voice
          them there first to save time and credits during the game.
        </Hint>
      </h3>
      <div className="flex flex-wrap gap-2">
        {MOVE_COMMENT_MODES.map((m) => (
          <button
            key={m}
            className={`btn btn-sm ${state.moveComments === m ? "btn-ink" : "btn-quiet"}`}
            onClick={() => socket.emit("admin:moveComments", m)}
          >
            {MOVE_COMMENT_LABEL[m]}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-dim">
        {state.moveComments === "every"
          ? "Any move in fast games; special ones in long games."
          : state.moveComments === "special"
            ? "Tactics, checks, promotions, castling and big moments."
            : "She stays quiet about moves."}
      </p>

      <ExplainSwitches state={state} socket={socket} />

      <h3 className="col-head mt-6 mb-2">
        Thinking out loud (long games)
        <Hint>
          In a quiet stretch of a long game she talks for a minute about how it&rsquo;s going. An urgent move cuts her
          short. The lines are in Lines → Thinking out loud.
        </Hint>
      </h3>
      <div className="flex flex-wrap gap-2">
        {MUSING_MODES.map((m) => (
          <button
            key={m}
            className={`btn btn-sm ${state.musings === m ? "btn-ink" : "btn-quiet"}`}
            onClick={() => socket.emit("admin:musings", m)}
          >
            {MUSING_LABEL[m]}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-dim">
        {state.musings === "often"
          ? "After 20 s of quiet, at most once a minute."
          : state.musings === "sometimes"
            ? "After 40 s of quiet, at most every 2½ minutes."
            : "She doesn't think out loud during games."}
      </p>
    </section>
  );
}

type ExplainSwitch = Exclude<keyof ExplainSettings, "banter">;

const EXPLAIN_SWITCHES: [ExplainSwitch, string][] = [
  ["reactions", "Explain blunders"],
  ["evalCommand", "!eval in words"],
  ["review", "Review after the game"],
  ["rephrase", "Gemini rewording"],
];

/** The Stockfish explainer (server/explain): it explains moves already played; Patricia still plays. */
function ExplainSwitches({ state, socket }: { state: StreamState; socket: StreamSocket }) {
  const ex = state.explain;
  const missing = state.services.stockfish.state === "off";
  const brainWrites = state.brain.settings.ownTalk === "brain";
  return (
    <>
      <h3 className="col-head mt-6 mb-2">
        Explaining moves (Stockfish)
        <Hint>
          Stockfish runs next to Patricia only to explain: one thread, a short look at each position, and it waits while
          Patricia thinks. It never picks her moves. Fair play: during a game she only explains moves already played, a
          blunder only once the board has punished it, and never names a move to play, a threat or a hanging piece. After
          the game, !eval may name the better move.
        </Hint>
      </h3>
      {missing && (
        <p className="mb-2 rounded-lg bg-cloud px-3 py-2 text-sm font-semibold text-accent">
          Stockfish isn&rsquo;t installed (engine/stockfish.exe, see engine/README.md): no explanations, and !eval shows
          Patricia&rsquo;s number as before.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {EXPLAIN_SWITCHES.map(([key, label]) => (
          <button
            key={key}
            className={`btn btn-sm ${ex[key] ? "btn-ink" : "btn-quiet"}`}
            onClick={() => socket.emit("admin:explain", { [key]: !ex[key] })}
          >
            {label}: {ex[key] ? "on" : "off"}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-dim">
        {ex.reactions
          ? "After a blunder is punished on the board, she says what went wrong (“it left my knight on f3 hanging”). "
          : "No blunder explanations. "}
        {ex.evalCommand ? "!eval: Stockfish's score in words, the material and the latest punished blunder. " : "!eval: Patricia's number. "}
        {ex.review ? "When a game ends, she reviews it out loud: her worst move, her opponent's, and what was better. " : "No review after the game. "}
        {ex.rephrase
          ? brainWrites
            ? "Gemini puts the explanation in her voice (only the facts; checked; it waits for approval unless auto-approve is on)."
            : "Gemini rewording only works while Gemini writes her own talk (Who writes her lines)."
          : "Explanations are said as written."}
      </p>
      <BanterControls state={state} socket={socket} />
    </>
  );
}

const BANTER_LABEL: Record<BanterMode, string> = { off: "Off", rare: "Rare", sometimes: "Sometimes", often: "Often" };
const BANTER_HINT: Record<BanterMode, string> = {
  off: "No board banter during games.",
  rare: "At most one line every 16 moves (8 each) and 3 minutes.",
  sometimes: "At most one line every 8 moves (4 each) and 75 seconds.",
  often: "At most one line every 4 moves (2 each) and 30 seconds.",
};
const BANTER_TOPICS: [ExplainSwitch, string][] = [
  ["banterPawns", "Doubled / lonely pawns"],
  ["banterBishops", "Bishop pair"],
  ["banterRooks", "Rook on an open file"],
];

/** Live board banter (server/explain/banter.ts): board facts only, no Stockfish; works without it. */
function BanterControls({ state, socket }: { state: StreamState; socket: StreamSocket }) {
  const ex = state.explain;
  return (
    <>
      <h3 className="col-head mt-6 mb-2">
        Board banter during games
        <Hint>
          She jokes about what the move just played changed on the board, like any streamer: doubled pawns, a lonely pawn,
          the bishop pair, a rook on an open file. Only what anyone watching can already see, never from Stockfish, never a
          threat, a target or a move to play (fair play). Only when she&rsquo;s quiet; works without Stockfish.
        </Hint>
      </h3>
      <div className="flex flex-wrap gap-2">
        {BANTER_MODES.map((mode) => (
          <button
            key={mode}
            className={`btn btn-sm ${ex.banter === mode ? "btn-ink" : "btn-quiet"}`}
            onClick={() => socket.emit("admin:explain", { banter: mode })}
          >
            {BANTER_LABEL[mode]}
          </button>
        ))}
      </div>
      {ex.banter !== "off" && (
        <div className="mt-2 flex flex-wrap gap-2">
          {BANTER_TOPICS.map(([key, label]) => (
            <button
              key={key}
              className={`btn btn-sm ${ex[key] ? "btn-ink" : "btn-quiet"}`}
              onClick={() => socket.emit("admin:explain", { [key]: !ex[key] })}
            >
              {label}: {ex[key] ? "on" : "off"}
            </button>
          ))}
        </div>
      )}
      <p className="mt-2 text-xs text-dim">{BANTER_HINT[ex.banter]}</p>
    </>
  );
}

/** What each priority means for a move comment (the lines' priorities in shared/dialogue.ts). */
const PRIORITY_GUIDE: [number, string][] = [
  [90, "A check that puts a king in real danger"],
  [85, "A royal fork, a double check"],
  [80, "A queen taken or queens traded, a blunder, a discovered check"],
  [75, "A fork or skewer, a sacrifice, a brilliant move"],
  [70, "A check, a pin, a queen attacked, en passant, a promotion, low on time"],
  [65, "Castling, a pawn about to promote"],
  [30, "A rook, knight or bishop attacked, rooks connected, a fianchetto"],
  [25, "An ordinary move or capture"],
];

/** A sentence with a number box in it. */
function TalkRule({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-2 gap-y-1">{children}</div>;
}

/** A number box for one pacing setting: sent when you leave the box or press Enter. */
function TalkNumber({ field, talk, set }: { field: keyof GameTalk; talk: GameTalk; set: (patch: Partial<GameTalk>) => void }) {
  const { min, max, step } = GAME_TALK_LIMITS[field];
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = Number(draft);
    if (draft.trim() !== "" && Number.isFinite(v) && v !== talk[field]) set({ [field]: Math.min(max, Math.max(min, v)) });
    setDraft(null);
  };
  return (
    <input
      className="input !w-20 !py-1 text-center tabular-nums"
      type="number"
      inputMode="decimal"
      min={min}
      max={max}
      step={step}
      aria-label={field}
      value={draft ?? String(talk[field])}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}

/** The bar across the top of the stream. */
export function AnnouncementPanel({ state, socket }: { state: StreamState; socket: StreamSocket }) {
  const { announcement } = state;
  const [draft, setDraft] = useState(announcement.text);
  const changed = draft.trim() !== announcement.text;
  const save = (on: boolean) => socket.emit("admin:announcement", { text: draft, on });

  return (
    <section className="card">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="col-head">
          Announcement bar
          <Hint>Stays at the top of the stream until you hide it, even after a restart. Long text scrolls. Ctrl + Enter to show.</Hint>
        </h2>
        <span className={`text-sm font-semibold ${announcement.on && announcement.text ? "text-tip-deep" : "text-dim"}`}>
          {announcement.on && announcement.text ? "On screen" : "Hidden"}
        </span>
      </div>
      <textarea
        className="input min-h-20 resize-y"
        placeholder="Tournament tonight at 8 PM! Type !challenge to play Trixie."
        value={draft}
        maxLength={ANNOUNCEMENT_MAX}
        onChange={(e) => setDraft(e.target.value.replace(/\n/g, " "))}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save(true);
        }}
      />
      <div className="mt-1 text-right text-sm text-dim tabular-nums">
        {draft.length}/{ANNOUNCEMENT_MAX}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className="btn btn-primary" onClick={() => save(true)} disabled={!draft.trim() || (!changed && announcement.on)}>
          {announcement.on && announcement.text ? "Update" : "Show"}
        </button>
        {announcement.on && announcement.text && (
          <button className="btn btn-quiet" onClick={() => socket.emit("admin:announcement", { on: false })}>
            Hide
          </button>
        )}
        {changed && announcement.text && (
          <button className="btn btn-quiet" onClick={() => setDraft(announcement.text)}>
            Undo changes
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * The follower goal in the info bar under the board (shared/info-bar.ts): YouTube subscribers plus
 * Twitch followers, checked every 5 minutes while it's on.
 */
export function GoalPanel({ state, socket }: { state: StreamState; socket: StreamSocket }) {
  const { goal, followers } = state;
  const [label, setLabel] = useState(goal.label);
  const [target, setTarget] = useState(String(goal.target));
  const total = followerTotal(followers);
  const parsed = Math.round(Number(target));
  const valid = Number.isFinite(parsed) && parsed >= 1;
  const changed = label.trim() !== goal.label || (valid && parsed !== goal.target);
  const save = (patch: Partial<FollowerGoal>) => socket.emit("admin:goal", { label, ...(valid ? { target: parsed } : {}), ...patch });
  const counts = [
    followers.youtube !== undefined && `YouTube ${followers.youtube.toLocaleString("en-US")} subscribers`,
    followers.twitch !== undefined && `Twitch ${followers.twitch.toLocaleString("en-US")} followers`,
  ].filter(Boolean);

  return (
    <section className="card">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="col-head">
          Follower goal
          <Hint>
            YouTube subscribers plus Twitch followers, checked every 5 minutes while the goal is on (YouTube rounds big
            counts to 3 figures).
          </Hint>
        </h2>
        <span className={`text-sm font-semibold ${goal.on && total !== null ? "text-tip-deep" : "text-dim"}`}>
          {!goal.on ? "Hidden" : total === null ? "Waiting for a count" : "In the info bar"}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <input
          className="input min-w-40 flex-1"
          placeholder="Follower goal"
          value={label}
          maxLength={GOAL_LABEL_MAX}
          onChange={(e) => setLabel(e.target.value)}
          aria-label="Goal name"
        />
        <input
          className="input w-28 tabular-nums"
          type="number"
          min={1}
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          aria-label="Goal target"
        />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {goal.on ? (
          <>
            <button className="btn btn-primary" onClick={() => save({})} disabled={!changed || !valid}>
              Update
            </button>
            <button className="btn btn-quiet" onClick={() => socket.emit("admin:goal", { on: false })}>
              Hide
            </button>
          </>
        ) : (
          <button className="btn btn-primary" onClick={() => save({ on: true })} disabled={!valid}>
            Show
          </button>
        )}
      </div>
      <p className="mt-2 text-xs text-dim">
        {total === null ? "No count yet: connect YouTube or Twitch." : `Now ${total.toLocaleString("en-US")}: ${counts.join(" + ")}`}
      </p>
    </section>
  );
}

const CHECK_BADGE: Record<CheckStatus, { label: string; cls: string }> = {
  pass: { label: "Pass", cls: "bg-[#E6F7FD] text-[#0A4FD1]" },
  warn: { label: "Attention", cls: "bg-[#FFF4E5] text-[#9A4D00]" },
  fail: { label: "Fail", cls: "bg-[#FDECEC] text-[#B3261E]" },
  off: { label: "Off", cls: "bg-cloud text-dim" },
};

const VERDICT_BADGE: Record<RehearsalReport["verdict"], { label: string; cls: string }> = {
  ready: { label: "Ready", cls: "bg-[#E6F7FD] text-[#0A4FD1]" },
  attention: { label: "Needs attention", cls: "bg-[#FFF4E5] text-[#9A4D00]" },
  blocked: { label: "Blocked", cls: "bg-[#FDECEC] text-[#B3261E]" },
};

/** One-click pre-stream rehearsal summary: checks core and optional services with zero paid calls. */
export function RehearsalPanel({
  state,
  clips,
  socket,
}: {
  state: StreamState;
  clips: VoiceClip[];
  socket: StreamSocket;
}) {
  const [report, setReport] = useState<RehearsalReport | null>(null);
  const [target, setTarget] = useState<ChatTarget>(() => defaultChatTarget(state));
  const [testedText, setTestedText] = useState<string | null>(null);

  const previewClip = report?.cachedClip ?? pickRehearsalClip(clips, state.voice.voiceId);
  const core = report?.items.filter((i) => i.required) ?? [];
  const optional = report?.items.filter((i) => !i.required) ?? [];

  const runCheck = () => {
    setReport(buildRehearsalReport(state, clips, Date.now(), target));
    setTestedText(null);
  };

  const playCached = () => {
    if (!previewClip) return;
    socket.emit("admin:voicePlay", previewClip.id);
    setTestedText(previewClip.text);
  };

  return (
    <section className="card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="col-head">
            Rehearsal check
            <Hint>
              Preflight summary of the engine, Lichess, Twitch and YouTube chat, overlay, cached audio, and spend guard. Runs locally
              with zero paid API calls and does not go live.
            </Hint>
          </h2>
          <p className="mt-1 text-sm text-mute">
            Check chat, chess, overlay, cached audio and spending before going live.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm font-semibold">
            Chat
            <select className="rounded-lg border border-line bg-white px-2 py-1.5" value={target}
              onChange={(e) => {
                setTarget(e.target.value as ChatTarget);
                setReport(null);
                setTestedText(null);
              }}>
              <option value="twitch">Twitch</option>
              <option value="youtube">YouTube</option>
              <option value="both">Twitch + YouTube</option>
            </select>
          </label>
          <button className="btn btn-primary btn-sm" onClick={runCheck}>
            {report ? "Re-run rehearsal check" : "Run rehearsal check"}
          </button>
          <button className="btn btn-quiet btn-sm" onClick={playCached} disabled={!previewClip}>
            Test cached voice (free)
          </button>
        </div>
      </div>

      {testedText && (
        <p className="mt-3 rounded-xl bg-cloud px-3 py-2 text-xs text-ink" role="status">
          Queued cached clip (0 ElevenLabs credits used): &ldquo;{testedText}&rdquo;
        </p>
      )}

      {report && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2.5 border-b border-line pb-3">
            <span className={`rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider ${VERDICT_BADGE[report.verdict].cls}`}>
              {VERDICT_BADGE[report.verdict].label}
            </span>
            <span className="text-sm font-semibold text-ink">{report.summary}</span>
            <span className="ml-auto text-xs text-dim">
              Checked {new Date(report.checkedAt).toLocaleTimeString()}
            </span>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <div className="eyebrow mb-2">Core checks</div>
              <ul className="space-y-2">
                {core.map((item) => (
                  <li key={item.id} className="flex items-start gap-2.5 rounded-xl border border-line px-3 py-2">
                    <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${CHECK_BADGE[item.status].cls}`}>
                      {CHECK_BADGE[item.status].label}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold leading-tight text-ink">{item.label}</div>
                      <div className="text-xs text-mute">{item.summary}</div>
                      {item.detail && <div className="break-words text-[11px] text-dim">{item.detail}</div>}
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <div className="eyebrow mb-2">Optional services</div>
              <ul className="space-y-2">
                {optional.map((item) => (
                  <li key={item.id} className="flex items-start gap-2.5 rounded-xl border border-line px-3 py-2">
                    <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${CHECK_BADGE[item.status].cls}`}>
                      {CHECK_BADGE[item.status].label}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold leading-tight text-ink">{item.label}</div>
                      <div className="text-xs text-mute">{item.summary}</div>
                      {item.detail && <div className="truncate text-[11px] text-dim">{item.detail}</div>}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
