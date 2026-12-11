"use client";

import { useMemo, useRef, useState } from "react";
import type { StreamState, VoiceGenerateResult } from "@/shared/types";
import type { StreamSocket } from "@/lib/useStream";
import { clipCost, clipDownloadUrl, type VoiceClip } from "@/shared/voice";
import {
  DIALOGUE,
  DIALOGUE_GROUPS,
  DIALOGUE_SECTIONS,
  DURATION_LABEL,
  dialogueFace,
  dialogueScript,
  lineClips,
  type DialogueGroup,
  type DialogueLine,
  isTemplateLine,
} from "@/shared/dialogue";
import { creditsLeft, CreditsLine, fmtSecs, TaggedText, useClipPlayer } from "./voice";

type Filter = "all" | "missing" | "ready";
type LineState = { busy: boolean; error?: string };

/** The saved clip for each line, found the same way the server finds it when it plays one. */
const useLineClips = (clips: VoiceClip[], voiceId: string) => useMemo(() => lineClips(clips, voiceId), [clips, voiceId]);

/** Every line from the dialogue spec, ready to voice, hear, play on stream or download. */
export function LinesPanel({ state, socket, clips }: { state: StreamState; socket: StreamSocket; clips: VoiceClip[] }) {
  const { voice } = state;
  const ready = useLineClips(clips, voice.voiceId);
  const [groupId, setGroupId] = useState<string>(DIALOGUE_GROUPS[0].id);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [work, setWork] = useState<Record<string, LineState>>({});
  const [batch, setBatch] = useState<{ group: string; done: number; total: number } | null>(null);
  const [confirmBatch, setConfirmBatch] = useState(false);
  const stopBatch = useRef(false);
  const { playing, toggle } = useClipPlayer();
  const elevenOff = state.services.elevenlabs.state === "off";

  const searching = query.trim().length > 0;
  const group = DIALOGUE_GROUPS.find((g) => g.id === groupId) ?? DIALOGUE_GROUPS[0];
  const lines = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pool = searching ? DIALOGUE : group.lines;
    return pool.filter((l) => {
      if (filter === "missing" && (ready.has(l.id) || isTemplateLine(l))) return false;
      if (filter === "ready" && !ready.has(l.id)) return false;
      return !q || l.text.toLowerCase().includes(q) || l.emotion.includes(q) || l.id.includes(q);
    });
  }, [query, searching, group, filter, ready]);

  // Lines filled in on stream ({opponent}, {opening}) are voiced when said, never ahead.
  const voiceable = DIALOGUE.filter((l) => !isTemplateLine(l));
  const voiced = voiceable.filter((l) => ready.has(l.id)).length;
  const missingIn = (g: DialogueGroup) => g.lines.filter((l) => !ready.has(l.id) && !isTemplateLine(l));
  const groupMissing = missingIn(group);
  const charsFor = (ls: DialogueLine[]) => ls.reduce((s, l) => s + dialogueScript(l).length, 0);
  const budgetLeft = voice.budget > 0 ? Math.max(0, voice.budget - voice.charsUsed) : Infinity;
  const accountLeft = creditsLeft(voice);

  const generate = (line: DialogueLine) =>
    new Promise<boolean>((resolve) => {
      setWork((w) => ({ ...w, [line.id]: { busy: true } }));
      // Long talks take ElevenLabs a minute or two to voice.
      socket.timeout(300_000).emit("admin:lineGenerate", line.id, (err: Error | null, res: VoiceGenerateResult) => {
        const error = err ? "No answer from the server" : res.ok ? undefined : res.error;
        setWork((w) => ({ ...w, [line.id]: { busy: false, error } }));
        resolve(!error);
      });
    });

  const generateMissing = async () => {
    setConfirmBatch(false);
    const todo = groupMissing;
    stopBatch.current = false;
    setBatch({ group: group.id, done: 0, total: todo.length });
    for (let i = 0; i < todo.length; i++) {
      if (stopBatch.current) break;
      const ok = await generate(todo[i]);
      setBatch({ group: group.id, done: i + 1, total: todo.length });
      if (!ok) break; // out of budget, key refused…: don't keep trying
    }
    setBatch(null);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
      {/* ── Groups ─────────────────────────────── */}
      <aside className="card h-fit space-y-4 lg:sticky lg:top-36 lg:max-h-[calc(100vh-10rem)] lg:overflow-auto">
        <div>
          <div className="text-[15px] font-semibold">
            {voiced} of {voiceable.length} voiced
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-cloud">
            <div className="h-full rounded-full bg-accent" style={{ width: `${(voiced / voiceable.length) * 100}%` }} />
          </div>
          {!elevenOff && (
            <div className="mt-2">
              <CreditsLine voice={voice} socket={socket} />
            </div>
          )}
        </div>
        {DIALOGUE_SECTIONS.map((sec) => (
          <div key={sec.id}>
            <h3 className="col-head mb-1">{sec.title}</h3>
            <ul>
              {DIALOGUE_GROUPS.filter((g) => g.section === sec.id).map((g) => {
                const done = g.lines.length - missingIn(g).length;
                const active = !searching && g.id === group.id;
                return (
                  <li key={g.id}>
                    <button
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm ${active ? "bg-navy font-semibold text-white" : "hover:bg-cloud"}`}
                      onClick={() => {
                        setGroupId(g.id);
                        setQuery("");
                        setConfirmBatch(false);
                      }}
                    >
                      <span className="truncate">{g.title}</span>
                      <span className={`shrink-0 tabular-nums text-xs ${active ? "text-haze" : done === g.lines.length ? "text-accent" : "text-dim"}`}>
                        {done === g.lines.length ? "✓" : `${done}/${g.lines.length}`}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </aside>

      {/* ── Lines ──────────────────────────────── */}
      <section className="card min-w-0">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <input
            className="input !w-auto min-w-0 flex-1 !py-2"
            placeholder={`Search all ${DIALOGUE.length} lines, emotions or ids`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="flex rounded-full bg-cloud p-1">
            {(["all", "missing", "ready"] as Filter[]).map((f) => (
              <button
                key={f}
                className={`rounded-full px-3.5 py-1 text-sm font-semibold ${filter === f ? "bg-white shadow-sm" : "text-mute"}`}
                onClick={() => setFilter(f)}
              >
                {f === "all" ? "All" : f === "missing" ? "No speech yet" : "Voiced"}
              </button>
            ))}
          </div>
        </div>

        {!searching && (
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
            <div>
              <h2 className="text-xl font-bold leading-tight">{group.title}</h2>
              <div className="mt-1 flex flex-wrap gap-1.5 text-sm text-dim">
                {group.trigger && <span className="pill !h-6 font-mono !text-xs">{group.trigger}</span>}
                {group.duration && <span className="pill !h-6 !text-xs">{DURATION_LABEL[group.duration]}</span>}
                <span className="pill !h-6 !text-xs">priority {group.priority}</span>
                <span className="pill !h-6 !text-xs">{group.category.replace("_", " ")}</span>
              </div>
            </div>
            {groupMissing.length > 0 &&
              (batch?.group === group.id ? (
                <div className="flex items-center gap-2 text-sm font-semibold text-accent">
                  Voicing {batch.done + 1 > batch.total ? batch.total : batch.done + 1} of {batch.total}…
                  <button className="btn btn-quiet btn-sm" onClick={() => (stopBatch.current = true)}>
                    Stop
                  </button>
                </div>
              ) : confirmBatch ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-mute">
                    {groupMissing.length} lines · about {charsFor(groupMissing).toLocaleString()} characters
                    {accountLeft !== null && ` · ${accountLeft.toLocaleString()} credits left`}
                    {charsFor(groupMissing) > budgetLeft && <b className="text-danger"> · more than this session has left</b>}
                    {accountLeft !== null && charsFor(groupMissing) > accountLeft && <b className="text-danger"> · may be more than your credits</b>}
                  </span>
                  <button className="btn btn-primary btn-sm" onClick={() => void generateMissing()}>
                    Voice them
                  </button>
                  <button className="btn btn-quiet btn-sm" onClick={() => setConfirmBatch(false)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <button className="btn btn-quiet btn-sm" disabled={elevenOff || Boolean(batch)} onClick={() => setConfirmBatch(true)}>
                  Generate all {groupMissing.length} missing
                </button>
              ))}
          </div>
        )}

        {elevenOff && (
          <p className="mb-3 rounded-xl border border-line p-3 text-sm text-mute">
            ElevenLabs isn&rsquo;t set up, so new speech can&rsquo;t be made. Lines that are already voiced still play.
          </p>
        )}

        {lines.length === 0 ? (
          <p className="py-6 text-center text-sm text-dim">
            {filter === "missing" ? "Every line here has speech." : filter === "ready" ? "Nothing voiced here yet." : "No lines match."}
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {lines.map((line) => (
              <LineRow
                key={line.id}
                line={line}
                clip={ready.get(line.id)}
                state={work[line.id]}
                playing={playing}
                showGroup={searching}
                showTrigger={searching || !group.trigger}
                canGenerate={!elevenOff && !batch}
                onGenerate={() => void generate(line)}
                onListen={toggle}
                onSay={() => socket.emit("admin:lineSay", line.id)}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function LineRow({
  line,
  clip,
  state,
  playing,
  showGroup,
  showTrigger,
  canGenerate,
  onGenerate,
  onListen,
  onSay,
}: {
  line: DialogueLine;
  clip?: VoiceClip;
  state?: LineState;
  playing: string | null;
  showGroup: boolean;
  /** The line has its own trigger (move comments: mine or the opponent's). */
  showTrigger: boolean;
  canGenerate: boolean;
  onGenerate: () => void;
  onListen: (id: string) => void;
  onSay: () => void;
}) {
  const face = dialogueFace(line);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-80">
        <div className="mb-0.5 flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-md bg-cloud px-1.5 py-0.5 font-semibold text-accent">{line.emotion}</span>
          {face !== line.emotion && <span className="text-dim">face: {face}</span>}
          <span className="font-mono text-dim">{line.id}</span>
          {(showGroup || showTrigger) && line.trigger && <span className="font-mono text-dim">· {line.trigger}</span>}
        </div>
        <LineText line={line} />
        {state?.error && <p className="mt-1 text-sm font-semibold text-danger">{state.error}</p>}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {isTemplateLine(line) ? (
          <span className="max-w-56 text-right text-xs leading-tight text-dim" title="The name or opening changes every game, so it can't be voiced ahead of time">
            Filled in during the game, voiced when she says it
          </span>
        ) : clip ? (
          <>
            <span className="text-right text-xs leading-tight tabular-nums text-dim">
              {fmtSecs(clip.durationMs)}
              <br />
              <span title="What ElevenLabs charged for it">{clipCost(clip)}</span>
            </span>
            <button className="btn btn-quiet btn-sm !px-3" onClick={() => onListen(clip.id)} aria-label={`Listen to ${line.id}`}>
              {playing === clip.id ? "■" : "▶"}
            </button>
            <button className="btn btn-quiet btn-sm" onClick={onSay} title="Plays the saved clip on stream, no characters used">
              Say on stream
            </button>
            <a className="btn btn-quiet btn-sm !px-3" href={clipDownloadUrl(clip.id)} download aria-label={`Download ${line.id}`} title="Download MP3">
              ↓
            </a>
          </>
        ) : state?.busy ? (
          <span className="px-2 text-sm font-semibold text-accent">Voicing…</span>
        ) : (
          <>
            <button className="btn btn-primary btn-sm" disabled={!canGenerate} onClick={onGenerate}>
              Generate speech
            </button>
            <button className="btn btn-quiet btn-sm" disabled={!canGenerate} onClick={onSay} title="Voices it, saves it, and plays it on stream">
              Say on stream
            </button>
          </>
        )}
      </div>
    </li>
  );
}

/** What she says. A story shows its title and a preview; open it to read the whole script with its emotion tags. */
function LineText({ line }: { line: DialogueLine }) {
  const [open, setOpen] = useState(false);
  if (!line.script) return <p className="text-[15px] leading-snug">{line.text}</p>;
  const long = line.text.length > 200;
  return (
    <div>
      {line.title && <p className="font-semibold leading-snug">{line.title}</p>}
      {open ? (
        <p className="text-[15px] leading-relaxed">
          <TaggedText text={line.script} />
        </p>
      ) : (
        <p className={`text-[15px] leading-snug ${long ? "line-clamp-3 text-mute" : ""}`}>{line.text}</p>
      )}
      {long && (
        <button className="mt-1 text-sm font-semibold text-accent hover:underline" onClick={() => setOpen((o) => !o)}>
          {open ? "Show less" : `Show the whole script · ${line.script.length.toLocaleString()} characters`}
        </button>
      )}
    </div>
  );
}
