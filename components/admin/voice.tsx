"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { StreamState } from "@/shared/types";
import type { StreamSocket } from "@/lib/useStream";
import { Hint } from "./Hint";
import { clipCost, clipDownloadUrl, clipUrl, creditsBar, fmtPct, TAG_PALETTE, type VoiceClip, type VoiceUsage } from "@/shared/voice";

const TAG_SPLIT = /(\[[^[\]\n]{1,60}\])/g;
const IS_TAG = /^\[[^[\]\n]{1,60}\]$/;

/** A line with its [audio tags] picked out, so you can see where her delivery changes. */
export function TaggedText({ text }: { text: string }) {
  return (
    <>
      {text.split(TAG_SPLIT).map((part, i) =>
        IS_TAG.test(part) ? (
          <span key={i} className="mx-0.5 rounded-md bg-cloud px-1.5 py-0.5 text-[13px] font-semibold text-accent">
            {part}
          </span>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

/**
 * Buttons that drop an [audio tag] into the text box where the cursor is. ElevenLabs
 * changes her delivery from that word on: "[excited] All hail Trixie! [whispers] he missed it".
 */
export function TagBar({
  inputRef,
  value,
  onChange,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);

  const insert = (tag: string) => {
    const el = inputRef.current;
    const at = el ? el.selectionStart : value.length;
    const end = el ? el.selectionEnd : value.length;
    const before = value.slice(0, at);
    const after = value.slice(end);
    const pad = before && !/\s$/.test(before) ? " " : "";
    const insertText = `${pad}[${tag}] `;
    onChange(before + insertText + after.replace(/^\s+/, ""));
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      const pos = before.length + insertText.length;
      el.setSelectionRange(pos, pos);
    });
  };

  return (
    <div className="mt-2">
      <button type="button" className="text-sm font-semibold text-accent hover:underline" onClick={() => setOpen((o) => !o)}>
        {open ? "Hide emotion tags" : "Add emotion tags ▸"}
      </button>
      {open && (
        <div className="mt-2 space-y-2 rounded-xl border border-line p-3">
          {TAG_PALETTE.map((g) => (
            <div key={g.group} className="flex flex-wrap items-center gap-1.5">
              <span className="w-20 shrink-0 text-xs font-bold uppercase tracking-wider text-dim">{g.group}</span>
              {g.tags.map((t) => (
                <button key={t} type="button" className="btn btn-quiet btn-sm !h-7 !px-2.5 !text-[13px]" onClick={() => insert(t)}>
                  [{t}]
                </button>
              ))}
            </div>
          ))}
          <p className="text-xs text-dim">
            Put a tag right before the words it changes.
            <Hint>
              You can write your own too, like [teasing] or [out of breath]. Without a tag at the start, the Emotion picker
              sets the opening tone.
            </Hint>
          </p>
        </div>
      )}
    </div>
  );
}

/** Plays one clip at a time in the dashboard (not on stream). */
export function useClipPlayer() {
  const [playing, setPlaying] = useState<string | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => player.current?.pause(), []);

  const toggle = (id: string) => {
    player.current?.pause();
    if (playing === id) {
      setPlaying(null);
      return;
    }
    const a = new Audio(clipUrl(id));
    a.addEventListener("ended", () => setPlaying((cur) => (cur === id ? null : cur)));
    void a.play().catch(() => setPlaying(null));
    player.current = a;
    setPlaying(id);
  };
  return { playing, toggle };
}

export const fmtSecs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const fmtDay = (ts: number) => new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const fmtTime = (ts: number) => new Date(ts).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** Credits left on the ElevenLabs account, or null when unknown. */
export const creditsLeft = (voice: VoiceUsage) => (voice.account?.ok ? Math.max(0, voice.account.limit - voice.account.used) : null);

function RefreshCredits({ socket }: { socket: StreamSocket }) {
  return (
    <button
      className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-base text-dim hover:bg-cloud hover:text-ink"
      onClick={() => socket.emit("admin:voiceAccount")}
      title="Check the balance again"
      aria-label="Check the ElevenLabs balance again"
    >
      ↻
    </button>
  );
}

/** The ElevenLabs credit balance, what this session spent, or how to let the key read it. */
export function CreditsPanel({ state, socket }: { state: StreamState; socket: StreamSocket }) {
  const { voice } = state;
  const a = voice.account;
  if (state.services.elevenlabs.state === "off") return null;
  const left = creditsLeft(voice);
  return (
    <section className="card">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="col-head">ElevenLabs credits</h2>
        <RefreshCredits socket={socket} />
      </div>
      {!a ? (
        <p className="text-sm text-dim">Checking…</p>
      ) : a.ok && left !== null ? (
        <>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-3xl font-bold tabular-nums">{left.toLocaleString()}</span>
            <span className="text-mute">left of {a.limit.toLocaleString()}</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-cloud">
            <div
              className={`h-full rounded-full ${left / Math.max(1, a.limit) < 0.1 ? "bg-danger" : "bg-accent"}`}
              style={{ width: `${Math.min(100, (left / Math.max(1, a.limit)) * 100)}%` }}
            />
          </div>
          <p className="mt-2 text-sm text-dim">
            {a.tier && <span className="capitalize">{a.tier.replace(/_/g, " ")} plan</span>}
            {a.resetsAt && ` · back to ${a.limit.toLocaleString()} on ${fmtDay(a.resetsAt)}`} · checked {fmtTime(a.checkedAt)}
          </p>
        </>
      ) : !a.ok && a.needsPermission ? (
        <div className="text-sm text-mute">
          <p className="font-semibold text-ink">Your API key isn&rsquo;t allowed to read the balance.</p>
          <p className="mt-1">
            On elevenlabs.io open <b>Developers → API Keys</b>, edit this key and set <b>User</b> to <b>Read</b> (or make a
            new key with it and put that in .env). Then press ↻. Voicing lines works either way.
          </p>
        </div>
      ) : !a.ok ? (
        <p className="text-sm text-mute">Couldn&rsquo;t check the balance: {a.error}</p>
      ) : null}
      <p className="mt-3 border-t border-line pt-3 text-sm text-mute tabular-nums">
        This session: <b className="text-ink">{voice.creditsUsed.toLocaleString()} credits</b> ({voice.charsUsed.toLocaleString()}{" "}
        characters{voice.budget > 0 ? ` of the ${voice.budget.toLocaleString()} allowed` : ""}) · {voice.modelId}
      </p>
    </section>
  );
}

/** The orange of the bar's slices: what this stream's lines cost. */
const SPEND = "#F28C28";

/**
 * The Live page's credits bar: how many ElevenLabs credits are left (blue), with an orange slice for
 * every line voiced this stream (newest next to the blue, brightest) and what was used before (grey).
 * Hover a slice for the line and its cost.
 */
export function CreditsBar({ state, socket }: { state: StreamState; socket: StreamSocket }) {
  const { voice } = state;
  if (state.services.elevenlabs.state === "off") return null;
  const a = voice.account;
  if (!a?.ok) {
    return (
      <section className="card !py-3">
        <CreditsLine voice={voice} socket={socket} />
      </section>
    );
  }
  const bar = creditsBar(a.limit, a.used, voice.spends ?? []);
  const low = bar.leftPct < 10;
  return (
    <section className="card !py-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="col-head">ElevenLabs credits</h2>
        <span className="tabular-nums">
          <b className={`text-lg ${low ? "text-danger" : "text-ink"}`}>{bar.left.toLocaleString()}</b>
          <span className="text-mute"> left of {a.limit.toLocaleString()} ({fmtPct(bar.leftPct)})</span>
        </span>
        <span className="ml-auto flex items-center gap-1 text-xs text-dim">
          {a.resetsAt && <>resets {fmtDay(a.resetsAt)} · </>}checked {fmtTime(a.checkedAt)}
          <RefreshCredits socket={socket} />
        </span>
      </div>
      <div
        className="mt-2 flex h-3.5 overflow-hidden rounded-full bg-cloud"
        role="meter"
        aria-label="ElevenLabs credits left"
        aria-valuemin={0}
        aria-valuemax={a.limit}
        aria-valuenow={bar.left}
      >
        <div className={`h-full shrink-0 ${low ? "bg-danger" : "bg-accent"}`} style={{ width: `${bar.leftPct}%` }} title={`${bar.left.toLocaleString()} credits left`} />
        {bar.slices.map((s, i) => (
          <div
            key={`${s.at}-${i}`}
            className="h-full shrink-0 border-l border-white"
            style={{ width: `max(3px, ${s.pct}%)`, background: SPEND, opacity: i === 0 ? 1 : 0.7 }}
            title={`${s.estimated ? "about " : ""}${s.credits.toLocaleString()} credits (${fmtPct(s.pct)}) · ${fmtTime(s.at)} · “${s.label}”`}
          />
        ))}
        {bar.before > 0 && (
          <div className="h-full min-w-0 flex-1 border-l border-white bg-haze" title={`${bar.before.toLocaleString()} credits used before this stream (${fmtPct(bar.beforePct)})`} />
        )}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-mute tabular-nums">
        <span>
          <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: SPEND }} />
          Last line:{" "}
          {bar.last ? (
            <b className="text-ink">
              {bar.last.estimated ? "≈" : ""}
              {bar.last.credits.toLocaleString()} credits ({fmtPct(bar.last.pct)})
            </b>
          ) : (
            "none voiced yet"
          )}
        </span>
        <span>
          This stream:{" "}
          <b className="text-ink">
            {bar.session.toLocaleString()} credits ({fmtPct(bar.sessionPct)})
          </b>{" "}
          · {voice.spends?.length ?? 0} line{voice.spends?.length === 1 ? "" : "s"}
        </span>
        <span className="text-dim">
          <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full bg-accent align-middle" />
          left
          <span className="mx-1.5 ml-3 inline-block h-2.5 w-2.5 rounded-full bg-haze align-middle" />
          used before · replays of saved lines are free
        </span>
      </p>
    </section>
  );
}

/** How full one Gemini limit is: orange from 80%, red when reached. */
function UsageMeter({ label, used, limit, unit }: { label: string; used: number; limit: number; unit: string }) {
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  const color = limit > 0 && used >= limit ? "bg-danger" : pct >= 80 ? "" : "bg-accent";
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="text-mute">{label}</span>
        <span className="tabular-nums">
          <b className="text-ink">{used.toLocaleString()}</b>
          <span className="text-dim">{limit > 0 ? ` / ${limit.toLocaleString()}` : " · no limit"}</span>
        </span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-cloud" role="meter" aria-label={`${label}, ${unit}`} aria-valuenow={used} aria-valuemin={0} aria-valuemax={limit || undefined}>
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%`, ...(color === "" ? { background: SPEND } : {}) }} />
      </div>
    </div>
  );
}

/** Gemini use against its limits (server/brain/rate-meter.ts), for the Live page. Limits are set in the Talk tab. */
export function GeminiUsageBar({ state }: { state: StreamState }) {
  const u = state.brain.geminiUsage;
  if (!u) return null;
  const limited = u.limitedAt && Date.now() - u.limitedAt < 10 * 60_000;
  return (
    <section className="card !py-3">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
        <h2 className="col-head">
          Gemini usage
          <Hint>
            Counted by this server; Google AI Studio has the exact numbers. She stops calling Gemini before a limit (set them in
            Talk → Gemini limits). The day resets at midnight Pacific.
          </Hint>
        </h2>
        <span className="text-xs text-dim tabular-nums">{u.tokensToday.toLocaleString()} tokens today</span>
        {limited && <span className="text-xs font-semibold text-danger">Google said &ldquo;too many requests&rdquo; recently</span>}
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <UsageMeter label="Today" used={u.requestsToday} limit={u.limits.rpd} unit="requests today" />
        <UsageMeter label="This minute" used={u.requestsMinute} limit={u.limits.rpm} unit="requests this minute" />
        <UsageMeter label="Tokens / min" used={u.tokensMinute} limit={u.limits.tpm} unit="tokens this minute" />
      </div>
    </section>
  );
}

/** One line for tight spots: "98,800 credits left ↻". */
export function CreditsLine({ voice, socket }: { voice: VoiceUsage; socket: StreamSocket }) {
  const left = creditsLeft(voice);
  const a = voice.account;
  return (
    <div className="flex items-center justify-between gap-2 text-sm text-mute">
      <span className="tabular-nums" title={a && !a.ok ? a.error : undefined}>
        {left !== null ? (
          <>
            <b className="text-ink">{left.toLocaleString()}</b> credits left
          </>
        ) : a ? (
          "Credits unknown (see Voice tab)"
        ) : (
          "Checking credits…"
        )}
      </span>
      <RefreshCredits socket={socket} />
    </div>
  );
}
const fmtWhen = (ts: number) =>
  new Date(ts).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Every line ElevenLabs has voiced: listen here, play it on stream again for free, or download the MP3. */
export function VoiceLibraryPanel({ state, socket, clips }: { state: StreamState; socket: StreamSocket; clips: VoiceClip[] }) {
  const { voice } = state;
  const [query, setQuery] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const { playing: listening, toggle: listen } = useClipPlayer();

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? clips.filter((c) => c.script.toLowerCase().includes(q) || c.emotion.includes(q)) : clips;
  }, [clips, query]);

  const totalMs = clips.reduce((s, c) => s + c.durationMs, 0);

  return (
    <section className="card">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="col-head">
          Voice library
          <Hint>
            Every line she voices is saved here; playing a saved clip again uses no credits. &ldquo;Play on stream&rdquo; queues
            it like a line you typed. Files live in data/voice-library.
          </Hint>
        </h2>
        {voice.generating && <span className="text-sm font-semibold text-accent">Voicing…</span>}
      </div>

      {!voice.tags && (
        <div className="mb-3 rounded-xl border border-[#B3261E]/40 p-3 text-sm">
          <span className="font-semibold">{voice.modelId} can&rsquo;t do emotion tags.</span> They are removed before
          sending, so she speaks in one flat tone. Set <code>ELEVENLABS_MODEL_ID=eleven_v4</code> in .env and restart.
        </div>
      )}
      {state.services.elevenlabs.state === "off" && (
        <div className="mb-3 rounded-xl border border-line p-3 text-sm text-mute">
          ElevenLabs isn&rsquo;t set up: add <code>ELEVENLABS_API_KEY</code> and <code>ELEVENLABS_VOICE_ID</code> to .env
          and restart. Saved clips still play.
        </div>
      )}

      {clips.length > 0 && (
        <input
          className="input mb-3"
          placeholder={`Search ${clips.length} clip${clips.length === 1 ? "" : "s"} (${fmtSecs(totalMs)} in all)`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}

      {clips.length === 0 ? (
        <p className="text-sm text-dim">
          No clips yet. Use &ldquo;Say it&rdquo; or &ldquo;Save clip only&rdquo; above, run <code>pnpm tts</code>, or bring in
          an MP3 you made on the ElevenLabs website with <code>pnpm tts --import file.mp3</code>.
        </p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-dim">Nothing matches &ldquo;{query}&rdquo;.</p>
      ) : (
        <ul className="max-h-[32rem] space-y-2 overflow-auto pr-1">
          {shown.map((c) => (
            <li key={c.id} className="rounded-xl border border-line p-3">
              <p className="text-[15px] font-medium leading-relaxed">
                <TaggedText text={c.script} />
              </p>
              <div className="mt-1 text-sm text-dim tabular-nums">
                {c.emotion} · {fmtSecs(c.durationMs)}
                {" · "}
                <span className="font-semibold text-ink">{clipCost(c)}</span> · {fmtWhen(c.createdAt)}
                {c.replays > 0 && ` · replayed ${c.replays}×`}
                {c.modelId !== voice.modelId && ` · ${c.modelId}`}
                {c.lineId && ` · line ${c.lineId}`}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button className="btn btn-quiet btn-sm" onClick={() => listen(c.id)}>
                  {listening === c.id ? "■ Stop" : "▶ Listen"}
                </button>
                <button className="btn btn-primary btn-sm" onClick={() => socket.emit("admin:voicePlay", c.id)}>
                  Play on stream
                </button>
                <a className="btn btn-quiet btn-sm" href={clipDownloadUrl(c.id)} download>
                  Download MP3
                </a>
                {confirmDelete === c.id ? (
                  <>
                    <button
                      className="btn btn-sm ml-auto !bg-[#B3261E] !text-white"
                      onClick={() => {
                        socket.emit("admin:voiceDelete", c.id);
                        setConfirmDelete(null);
                      }}
                    >
                      Delete for good
                    </button>
                    <button className="btn btn-quiet btn-sm" onClick={() => setConfirmDelete(null)}>
                      Keep
                    </button>
                  </>
                ) : (
                  <button className="btn btn-quiet btn-sm ml-auto" onClick={() => setConfirmDelete(c.id)}>
                    Delete
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
