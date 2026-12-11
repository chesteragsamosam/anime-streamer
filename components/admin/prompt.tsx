"use client";

import { useEffect, useRef, useState } from "react";
import { EMOTIONS, MAX_SAY, SPEECH_LENGTHS, type Emotion, type SpeechLength, type StreamState } from "@/shared/types";
import { DEFAULT_KNOWLEDGE, KNOWLEDGE, isKnowledgeKey, type KnowledgeKey } from "@/shared/memory";
import type { StreamSocket } from "@/lib/useStream";
import { SayBody } from "./panels";
import { TagBar, TaggedText } from "./voice";
import { Hint } from "./Hint";

interface Draft {
  /** What you typed. */
  idea: string;
  /** Her version, with [audio tags]. */
  text: string;
  emotion: Emotion;
  /** The length it was written at. */
  length?: SpeechLength;
}

const LENGTH_LABEL: Record<SpeechLength, { title: string; hint: string }> = {
  short: { title: "Short", hint: "1 sentence" },
  medium: { title: "Medium", hint: "2–3 sentences" },
  long: { title: "Long", hint: "a paragraph" },
  story: { title: "Story", hint: "long and chatty" },
};

const KEY = "trixie-prompt";

/** Your note, her draft and the Speak mode survive switching tabs or reloading the control room. */
function load(): { idea: string; draft: Draft | null; mode?: SpeakMode; length?: SpeechLength; mood?: Emotion | null } {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (saved && typeof saved.idea === "string") return saved;
  } catch {}
  return { idea: "", draft: null };
}

type SpeakMode = "prompt" | "exact";

const KNOW_KEY = "trixie-know";

/** What she knows when Gemini writes your note: your ticks are kept in this browser. */
function loadKnow(): KnowledgeKey[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KNOW_KEY) ?? "null");
    if (Array.isArray(saved)) return saved.filter(isKnowledgeKey);
  } catch {}
  return [...DEFAULT_KNOWLEDGE];
}

/**
 * Speak: make her say something. "In her words": you write a note, Gemini puts it in her voice
 * (grammar fixed, ElevenLabs audio tags, her face), you approve it. "Exact words": said as typed.
 */
export function SpeakPanel({ state, socket }: { state: StreamState; socket: StreamSocket }) {
  const geminiOff = state.services.gemini.state === "off";
  const [mode, setMode] = useState<SpeakMode>(() => load().mode ?? (geminiOff ? "exact" : "prompt"));

  return (
    <section className="card">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="col-head">Speak</h2>
        <div className="flex gap-1 rounded-full bg-cloud p-1" role="tablist" aria-label="How she says it">
          {(
            [
              ["prompt", "In her words"],
              ["exact", "Exact words"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={mode === id}
              className={`rounded-full px-3 py-1 text-sm font-semibold ${mode === id ? "bg-navy text-white" : "text-mute hover:text-ink"}`}
              onClick={() => {
                setMode(id);
                sessionStorage.setItem(KEY, JSON.stringify({ ...load(), mode: id }));
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {state.speaking && (
          <button className="btn btn-quiet btn-sm ml-auto" onClick={() => socket.emit("admin:stopSpeaking")}>
            Stop talking
          </button>
        )}
      </div>
      {mode === "prompt" ? <PromptBody state={state} socket={socket} /> : <SayBody socket={socket} />}
    </section>
  );
}

/** Your note → Gemini → her version, which you can edit, then approve. Nothing goes out before that. */
function PromptBody({ state, socket }: { state: StreamState; socket: StreamSocket }) {
  const [idea, setIdea] = useState(() => load().idea);
  const [draft, setDraft] = useState<Draft | null>(() => load().draft);
  const [length, setLength] = useState<SpeechLength>(() => {
    const saved = load().length;
    return saved && SPEECH_LENGTHS.includes(saved) ? saved : "medium";
  });
  // How she should sound; null = she picks it from the note.
  const [mood, setMood] = useState<Emotion | null>(() => {
    const saved = load().mood;
    return saved && EMOTIONS.includes(saved) ? saved : null;
  });
  const [know, setKnow] = useState<KnowledgeKey[]>(loadKnow);
  const [writing, setWriting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const editBox = useRef<HTMLTextAreaElement>(null);
  const geminiOff = state.services.gemini.state === "off";

  useEffect(() => {
    sessionStorage.setItem(KEY, JSON.stringify({ ...load(), idea, draft, length, mood }));
  }, [idea, draft, length, mood]);

  const pickKnow = (next: KnowledgeKey[]) => {
    // Kept in the panel's order, so the prompt is the same however you ticked them.
    const ordered = KNOWLEDGE.map((k) => k.key).filter((k) => next.includes(k));
    setKnow(ordered);
    localStorage.setItem(KNOW_KEY, JSON.stringify(ordered));
  };
  const allKnown = know.length === KNOWLEDGE.length;

  const write = (from = idea) => {
    if (!from.trim() || writing || geminiOff) return;
    setWriting(true);
    setNote(null);
    socket.timeout(30_000).emit("admin:rewrite", { idea: from, length, know, ...(mood ? { mood } : {}) }, (err, res) => {
      setWriting(false);
      if (err || !res) return setNote({ ok: false, text: "No answer from the server. Try again." });
      if (!res.ok) return setNote({ ok: false, text: res.error });
      setDraft({ idea: from, text: res.text, emotion: res.emotion, length });
      setEditing(false);
    });
  };

  const approve = () => {
    if (!draft?.text.trim()) return;
    const busy = Boolean(state.speaking) || state.queue.some((s) => !s.awaitingApproval);
    socket.emit("admin:say", { text: draft.text, emotion: draft.emotion, writer: "brain" });
    setNote({ ok: true, text: busy ? "Approved. She'll say it after what she's saying now." : "Approved. She's saying it now." });
    setDraft(null);
    setIdea("");
    setEditing(false);
  };

  return (
    <>
      <textarea
        className="input min-h-20 resize-y"
        placeholder="Write it as her, in first person: thanks for the raid magnus! we play viewers after this game"
        value={idea}
        maxLength={1000}
        disabled={geminiOff}
        onChange={(e) => setIdea(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) write();
        }}
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">How long</span>
        <div className="flex gap-1 rounded-full bg-cloud p-1" role="radiogroup" aria-label="How long her version is">
          {SPEECH_LENGTHS.map((l) => (
            <button
              key={l}
              role="radio"
              aria-checked={length === l}
              disabled={geminiOff}
              className={`rounded-full px-3 py-1 text-sm font-semibold ${length === l ? "bg-navy text-white" : "text-mute hover:text-ink"}`}
              onClick={() => setLength(l)}
            >
              {LENGTH_LABEL[l].title} <span className={length === l ? "text-white/70" : "text-dim"}>· {LENGTH_LABEL[l].hint}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">Mood</span>
        <div className="flex flex-wrap gap-1 rounded-full bg-cloud p-1" role="radiogroup" aria-label="How she sounds">
          {([null, ...EMOTIONS] as const).map((m) => (
            <button
              key={m ?? "auto"}
              role="radio"
              aria-checked={mood === m}
              disabled={geminiOff}
              title={m ? `She says it ${m}, with that face` : "She picks the mood that fits your note"}
              className={`rounded-full px-3 py-1 text-sm font-semibold ${mood === m ? "bg-navy text-white" : "text-mute hover:text-ink"}`}
              onClick={() => setMood(m)}
            >
              {m ?? "Her pick"}
            </button>
          ))}
        </div>
      </div>
      <fieldset className="mt-2 flex flex-wrap items-center gap-1.5" disabled={geminiOff}>
        <legend className="float-left mr-1 text-sm font-semibold">
          She knows<Hint>What her brain is told for this line. Hover a chip for what it covers.</Hint>
        </legend>
        {KNOWLEDGE.map((k) => {
          const on = know.includes(k.key);
          return (
            <label
              key={k.key}
              title={k.hint}
              className={`inline-flex cursor-pointer select-none items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${
                on ? "border-navy bg-navy text-white" : "border-line-strong bg-paper text-mute hover:text-ink"
              }`}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={on}
                onChange={() => pickKnow(on ? know.filter((x) => x !== k.key) : [...know, k.key])}
              />
              <span aria-hidden className="w-2.5 text-center">
                {on ? "✓" : "+"}
              </span>
              {k.label}
            </label>
          );
        })}
        <button type="button" className="ml-1 text-xs font-semibold text-dim underline-offset-2 hover:text-ink hover:underline" onClick={() => pickKnow(allKnown ? [] : KNOWLEDGE.map((k) => k.key))}>
          {allKnown ? "None" : "All"}
        </button>
      </fieldset>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-xs text-dim">
          {geminiOff ? (
            "Needs GEMINI_API_KEY or OPENAI_API_KEY in .env."
          ) : (
            <>
              You approve before she says it.
              <Hint>
                {state.brain.provider ?? "Gemini"} fixes the grammar, says it her way{mood ? ` in a ${mood} mood` : ""} and adds voice
                tags. Nothing goes out until you approve.
              </Hint>
            </>
          )}
        </span>
        <button className={`btn ml-auto ${draft ? "btn-quiet" : "btn-primary"}`} onClick={() => write()} disabled={!idea.trim() || writing || geminiOff}>
          {writing ? "Writing…" : draft ? "Write a new one" : "Write it for her"}
        </button>
      </div>

      {note && <p className={`mt-2 text-sm font-semibold ${note.ok ? "text-accent" : "text-[#B3261E]"}`}>{note.text}</p>}

      {draft && (
        <div className="mt-3 rounded-xl border border-accent/40 bg-cloud p-3">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <span className="eyebrow !text-[11px]">Her version</span>
            <span className="text-xs font-bold uppercase tracking-wider text-accent">needs your approval</span>
            {draft.length && <span className="text-xs text-dim">{LENGTH_LABEL[draft.length].title.toLowerCase()}</span>}
          </div>

          {editing ? (
            <>
              <textarea
                ref={editBox}
                className="input min-h-20 resize-y bg-white"
                value={draft.text}
                maxLength={MAX_SAY}
                onChange={(e) => setDraft({ ...draft, text: e.target.value })}
              />
              <TagBar inputRef={editBox} value={draft.text} onChange={(text) => setDraft({ ...draft, text })} />
            </>
          ) : (
            <p className="text-[16px] font-medium leading-relaxed">
              <TaggedText text={draft.text} />
            </p>
          )}

          <p className="mt-1.5 text-sm text-mute">From your note: {draft.idea}</p>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <select
              aria-label="Her face"
              className="input !w-auto !py-1.5"
              value={draft.emotion}
              onChange={(e) => setDraft({ ...draft, emotion: e.target.value as Emotion })}
            >
              {EMOTIONS.map((e) => (
                <option key={e}>{e}</option>
              ))}
            </select>
            <button className="btn btn-quiet btn-sm" onClick={() => setEditing((v) => !v)}>
              {editing ? "Done editing" : "Edit"}
            </button>
            <button className="btn btn-quiet btn-sm" onClick={() => write(draft.idea)} disabled={writing} title="Writes it again at the length picked above">
              Try again
            </button>
            <button
              className="btn btn-quiet btn-sm"
              onClick={() => {
                setDraft(null);
                setEditing(false);
              }}
            >
              Discard
            </button>
            <button className="btn btn-primary ml-auto" onClick={approve} disabled={!draft.text.trim()}>
              Approve and say it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
