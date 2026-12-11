"use client";

import { SPEECH_LENGTHS, type BrainSettings, type SpeechLength, type StreamState, type TalkWriter } from "@/shared/types";
import type { StreamSocket } from "@/lib/useStream";
import { useEffect, useState } from "react";
import { BRAIN_LIMITS, MODEL_SUGGESTIONS } from "@/shared/brain";
import type { BrainProvider } from "@/shared/types";
import { Hint } from "./Hint";

const WRITERS: { id: TalkWriter; label: string }[] = [
  { id: "off", label: "Off" },
  { id: "scripted", label: "Hard-coded" },
  { id: "brain", label: "Brain (Gemini)" },
];

/** "How long she talks": what each length means for her own talk and her chat replies. */
const LENGTHS: Record<SpeechLength, { label: string; hint: string }> = {
  short: { label: "Short", hint: "One or two short sentences. Quick quips." },
  medium: { label: "Medium", hint: "Two to four sentences: a thought with a reaction." },
  long: { label: "Long", hint: "A full paragraph (about 70–120 words) when she talks on her own; three to five sentences to chat." },
  story: {
    label: "Story",
    hint: "Long, chatty talk (about 150–250 words) when she talks on her own: anecdotes, rants and tall tales told conversationally, straight into the topic with no intro, a twist at the end, sometimes a cliffhanger, so viewers stay to hear the end. Chat replies may turn into little anecdotes.",
  },
};

/** Who her brain is ("Gemini" or "OpenAI", from BRAIN_PROVIDER in .env), for the labels below. */
const brainName = (state: StreamState) => state.brain.provider ?? "Gemini";
const keyHint = "Add GEMINI_API_KEY or OPENAI_API_KEY to .env and restart";
/** The texts here say "Gemini": swapped for her real brain. */
const named = (text: string, ai: string) => text.replaceAll("Gemini", ai);

function WriterSwitch({ value, onChange, geminiOff, ai }: { value: TalkWriter; onChange: (v: TalkWriter) => void; geminiOff: boolean; ai: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      {WRITERS.map((w) => (
        <button
          key={w.id}
          className={`btn btn-sm ${value === w.id ? "btn-ink" : "btn-quiet"}`}
          disabled={w.id === "brain" && geminiOff && value !== "brain"}
          title={w.id === "brain" && geminiOff ? keyHint : undefined}
          onClick={() => onChange(w.id)}
        >
          {named(w.label, ai)}
        </button>
      ))}
    </div>
  );
}

const OWN_TALK: Record<TalkWriter, string> = {
  off: "Quiet on her own; she still says your lines, alerts and chat replies.",
  scripted: "Lines from the library, said straight away.",
  brain: "Gemini writes each line fresh from the stream.",
};

const CHAT: Record<TalkWriter, string> = {
  off: "She doesn't answer chat.",
  scripted: "Pre-written answers picked by keywords.",
  brain: "Gemini answers in her voice.",
};

/** Who writes her own talk and her chat replies (off, hard-coded or Gemini), approval, and Gemini use. */
export function BrainPanel({ state, socket }: { state: StreamState; socket: StreamSocket }) {
  const { settings: s, calls, tokensIn, tokensOut, dropped, thinking, model } = state.brain;
  const set = (patch: Partial<BrainSettings>) => socket.emit("admin:brain", patch);
  const geminiOff = state.services.gemini.state === "off";
  const ai = brainName(state);
  const usesGemini = s.ownTalk === "brain" || s.chatReplies === "brain";
  const num = (field: keyof typeof BRAIN_LIMITS, wide = false) => (
    <input
      type="number"
      className={`input mx-1 !inline-block ${wide ? "!w-32" : "!w-20"} !py-1 text-center tabular-nums`}
      min={BRAIN_LIMITS[field].min}
      max={BRAIN_LIMITS[field].max}
      step={BRAIN_LIMITS[field].step}
      value={s[field]}
      onChange={(e) => e.target.value !== "" && set({ [field]: Number(e.target.value) })}
    />
  );

  return (
    <section className="card">
      <h2 className="col-head mb-3">
        Who writes her lines
        <Hint>
          Off keeps her quiet. Hard-coded uses pre-written lines and fixed rules. Brain lets {ai} write them, knowing the stream,
          the game, today&apos;s games, chat and support, her ratings and her memories.
        </Hint>
      </h2>
      {geminiOff && <p className="mb-3 text-xs text-dim">Brain needs GEMINI_API_KEY or OPENAI_API_KEY in .env.</p>}

      <h3 className="mb-1.5 text-sm font-bold">Her own talk</h3>
      <WriterSwitch value={s.ownTalk} onChange={(ownTalk) => set({ ownTalk })} geminiOff={geminiOff} ai={ai} />
      <p className="mt-1.5 text-xs text-dim">{named(OWN_TALK[s.ownTalk], ai)}</p>
      {s.ownTalk === "brain" && <div className="mt-1.5 text-sm">At least {num("ownTalkGapSec")} s between her Gemini lines.</div>}
      {s.ownTalk !== "off" && (
        <div className="mt-3 rounded-lg border border-line p-3 text-sm">
          <div className="mb-1.5 font-bold">
            Growing the channel
            <Hint>
              Always to chat as a whole, never to one person, and never pushy: watching for free is just as welcome. The lines
              are in Lines → Growing the channel.
            </Hint>
          </div>
          <div className="space-y-1.5">
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-[#1662F0]" checked={s.subscribeAfterWin} onChange={(e) => set({ subscribeAfterWin: e.target.checked })} />
              After a win, invite chat to like and subscribe.
            </label>
            <div>Invite chat to become channel members every {num("memberInviteMin")} min (0 = never; not during fast games).</div>
            <div>Ask chat a question after {num("chatQuietMin")} min without a chat message (0 = never).</div>
          </div>
        </div>
      )}

      <h3 className="mb-1.5 mt-4 text-sm font-bold">Chat replies</h3>
      <div className="flex flex-wrap items-center gap-2">
        <WriterSwitch value={s.chatReplies} onChange={(chatReplies) => set({ chatReplies })} geminiOff={geminiOff} ai={ai} />
        {s.chatReplies === "brain" && (
          <button className="btn btn-sm btn-quiet" disabled={thinking} onClick={() => socket.emit("admin:brainTest")}>
            {thinking ? "Thinking…" : "Test"}
          </button>
        )}
      </div>
      <p className="mt-1.5 text-xs text-dim">{named(CHAT[s.chatReplies], ai)}</p>
      {s.chatReplies !== "off" && (
        <div className="mt-2 space-y-1.5 text-sm">
          <label className="flex cursor-pointer items-center gap-2 font-semibold">
            <input type="checkbox" className="h-4 w-4 accent-[#1662F0]" checked={s.mentionsOnly} onChange={(e) => set({ mentionsOnly: e.target.checked })} />
            Only messages that name her
          </label>
          <label className="flex cursor-pointer items-center gap-2 font-semibold">
            <input type="checkbox" className="h-4 w-4 accent-[#1662F0]" checked={s.welcomeNewcomers} onChange={(e) => set({ welcomeNewcomers: e.target.checked })} />
            Always welcome first-time chatters
            <Hint>Their first message ever gets a warm welcome, even a bare &ldquo;hi&rdquo;, in mentions-only mode too.</Hint>
          </label>
          <div>At least {num("replyGapSec")} s between replies.</div>
          <div>One chatter at most every {num("userGapSec")} s.</div>
          {!s.mentionsOnly && <div>Answer {num("chancePct")} % of messages that don&rsquo;t name her or ask something.</div>}
        </div>
      )}

      <h3 className="mb-1.5 mt-4 text-sm font-bold">
        How long she talks
        <Hint>
          For lines {ai} writes; hard-coded lines stay as written. In a game her reactions stay quick, and invites stay short.
          Longer lines use more ElevenLabs credits. Hover a length for what it means.
        </Hint>
      </h3>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="How long she talks">
        {SPEECH_LENGTHS.map((l) => (
          <button key={l} role="radio" aria-checked={s.talkLength === l} title={LENGTHS[l].hint} className={`btn btn-sm ${s.talkLength === l ? "btn-ink" : "btn-quiet"}`} onClick={() => set({ talkLength: l })}>
            {LENGTHS[l].label}
          </button>
        ))}
      </div>

      {!geminiOff && <BrainModelPicker state={state} set={set} />}

      {state.brain.geminiUsage && (
        <>
          <h3 className="mb-1.5 mt-4 text-sm font-bold">
            Gemini limits
            <Hint>
              She stops calling Gemini before she&apos;d pass these, so Google never cuts her off mid-stream; hard-coded lines still
              work. Copy your project&apos;s real limits from Google AI Studio → Rate limits (they depend on the model and your
              tier). The day resets at midnight Pacific. 0 = no limit.
            </Hint>
          </h3>
          <div className="space-y-1.5 text-sm">
            <div>Requests a minute: {num("geminiRpm", true)}</div>
            <div>Tokens a minute: {num("geminiTpm", true)}</div>
            <div>Requests a day: {num("geminiRpd", true)}</div>
          </div>
        </>
      )}

      <h3 className="mb-1.5 mt-4 text-sm font-bold">{ai}&rsquo;s lines</h3>
      <div className="flex flex-wrap gap-2">
        <button className={`btn btn-sm ${!state.autoApprove ? "btn-ink" : "btn-quiet"}`} onClick={() => socket.emit("admin:autoApprove", false)}>
          Wait for my approval
        </button>
        <button className={`btn btn-sm ${state.autoApprove ? "btn-ink" : "btn-quiet"}`} onClick={() => socket.emit("admin:autoApprove", true)}>
          Auto-approve
        </button>
      </div>
      <p className="mt-1.5 text-xs text-dim">
        {state.autoApprove ? "They go straight out, alerts too." : "They wait in the queue for you; hard-coded lines never wait."}
      </p>

      {(usesGemini || calls > 0) && (
        <p className="mt-3 text-xs text-dim">
          {ai} this session: {calls} calls · {tokensIn.toLocaleString()} in / {tokensOut.toLocaleString()} out tokens · {dropped} dropped · {model}
        </p>
      )}
    </section>
  );
}

const PROVIDER_LABEL: Record<BrainProvider, string> = { gemini: "Gemini", openai: "OpenAI GPT" };
const KEY_VAR: Record<BrainProvider, string> = { gemini: "GEMINI_API_KEY", openai: "OPENAI_API_KEY" };

/** Which AI writes her lines, and which model: switched live, the next line uses it. */
function BrainModelPicker({ state, set }: { state: StreamState; set: (patch: Partial<BrainSettings>) => void }) {
  const { settings: s, available, model } = state.brain;
  const current: BrainProvider = state.brain.provider === "OpenAI" ? "openai" : "gemini";
  const field = current === "openai" ? "openaiModel" : "geminiModel";
  const envModel = available?.[current].model ?? model;
  const saved = s[field] ?? "";
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved, current]);
  const save = () => {
    const v = draft.trim();
    if (v !== saved) set({ [field]: v } as Partial<BrainSettings>);
  };

  return (
    <>
      <h3 className="mb-1.5 mt-4 text-sm font-bold">
        Brain model
        <Hint>
          Switches straight away: her next line uses it. Leave the box empty for the model in .env ({envModel}); any model id the
          API knows works, the list is only suggestions.
        </Hint>
      </h3>
      <div className="flex flex-wrap items-center gap-2">
        {(["gemini", "openai"] as const).map((p) => {
          const noKey = available ? !available[p].key : p !== current;
          return (
            <button
              key={p}
              className={`btn btn-sm ${current === p ? "btn-ink" : "btn-quiet"}`}
              disabled={noKey && current !== p}
              title={noKey ? `Add ${KEY_VAR[p]} to .env and restart` : undefined}
              onClick={() => set({ provider: p })}
            >
              {PROVIDER_LABEL[p]}
            </button>
          );
        })}
        <input
          className="input !w-56 !py-1"
          list={`models-${current}`}
          placeholder={envModel}
          value={draft}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === "Enter" && save()}
          aria-label={`${PROVIDER_LABEL[current]} model`}
        />
        <datalist id={`models-${current}`}>
          {MODEL_SUGGESTIONS[current].map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        {saved && (
          <button className="btn btn-sm btn-quiet" onClick={() => set({ [field]: "" } as Partial<BrainSettings>)} title={`Back to ${envModel} from .env`}>
            Reset
          </button>
        )}
      </div>
      <p className="mt-1.5 text-xs text-dim">
        Now: {PROVIDER_LABEL[current]} · <span className="font-mono">{model}</span>
      </p>
    </>
  );
}

const SHORT: Record<TalkWriter, string> = { off: "quiet", scripted: "pre-written lines", brain: "Gemini writes" };
const PILL: Record<TalkWriter, string> = { off: "Off", scripted: "Hard-coded", brain: "Gemini" };

/** The three modes as one small pill group, for the Live page. */
function WriterPills({ value, onChange, geminiOff, ai }: { value: TalkWriter; onChange: (v: TalkWriter) => void; geminiOff: boolean; ai: string }) {
  return (
    <div className="flex shrink-0 gap-0.5 rounded-full bg-cloud p-0.5">
      {WRITERS.map((w) => (
        <button
          key={w.id}
          className={`rounded-full px-2.5 py-1 text-[13px] font-semibold disabled:opacity-40 ${value === w.id ? "bg-navy text-white" : "text-mute hover:text-ink"}`}
          disabled={w.id === "brain" && geminiOff && value !== "brain"}
          title={w.id === "brain" && geminiOff ? keyHint : undefined}
          onClick={() => onChange(w.id)}
        >
          {named(PILL[w.id], ai)}
        </button>
      ))}
    </div>
  );
}

/** The Live page's short version: who writes her own talk and her chat replies, and a way to the details. */
export function TalkModesCard({ state, socket, onMore }: { state: StreamState; socket: StreamSocket; onMore: () => void }) {
  const s = state.brain.settings;
  const set = (patch: Partial<BrainSettings>) => socket.emit("admin:brain", patch);
  const geminiOff = state.services.gemini.state === "off";
  const ai = brainName(state);
  const usesGemini = s.ownTalk === "brain" || s.chatReplies === "brain";
  const row = (label: string, value: TalkWriter, onChange: (v: TalkWriter) => void) => (
    <div className="flex items-center justify-between gap-2">
      <div className="min-w-0">
        <div className="text-sm font-bold">{label}</div>
        <div className="text-xs text-dim">{named(SHORT[value], ai)}</div>
      </div>
      <WriterPills value={value} onChange={onChange} geminiOff={geminiOff} ai={ai} />
    </div>
  );

  return (
    <section className="card">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="col-head">Talk</h2>
        <button className="text-sm font-semibold text-accent hover:underline" onClick={onMore}>
          Settings ›
        </button>
      </div>
      <div className="space-y-3">
        {row("Her own talk", s.ownTalk, (ownTalk) => set({ ownTalk }))}
        {row("Chat replies", s.chatReplies, (chatReplies) => set({ chatReplies }))}
      </div>
      {usesGemini && (
        <p className="mt-3 text-xs text-dim">
          {ai}&rsquo;s lines {state.autoApprove ? "go straight out (auto-approve is on)" : "wait in the queue for your approval"}.
        </p>
      )}
    </section>
  );
}
