"use client";

import { lichessTerms, speedFits } from "@/shared/challenge-terms";
import { useEffect, useState, type ReactNode } from "react";
import {
  CLOCK_SPEEDS,
  type AcceptMode,
  type BotSettings,
  type ChallengeLogEntry,
  type ChallengeSummary,
  type ClockSpeed,
  type DrawPolicy,
  type StreamState,
} from "@/shared/types";
import type { StreamSocket } from "@/lib/useStream";
import { Hint } from "./Hint";

type Props = { state: StreamState; socket: StreamSocket };

const SKILL_ELO = [500, 800, 1000, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000, 2100, 2200, 2300, 2400, 2500, 2650, 2800, 3000];
const skillText = (level: number) => (level >= 21 ? "Full strength (no human can keep up)" : `Plays like a ~${SKILL_ELO[level - 1]} rated human`);

const SPEED_LABEL: Record<ClockSpeed, string> = { bullet: "Bullet", blitz: "Blitz", rapid: "Rapid", classical: "Classical" };
const SPEED_HINT: Record<ClockSpeed, string> = { bullet: "< 3 min", blitz: "3–8 min", rapid: "8–25 min", classical: "25+ min" };

/** Starting times offered in the pickers, seconds (all valid on Lichess). */
export const LIMITS = [0, 15, 30, 45, 60, 90, 120, 180, 240, 300, 420, 600, 900, 1200, 1500, 1800, 2700, 3600, 5400, 7200, 10_800];
export const INCREMENTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 45, 60, 90, 120, 180];

const FRAC: Record<number, string> = { 0.25: "¼", 0.5: "½", 0.75: "¾", 1.5: "1½" };

export function limitLabel(sec: number) {
  if (sec < 60) return sec === 0 ? "0" : `${sec}s`;
  const m = sec / 60;
  if (m >= 60 && m % 60 === 0) return `${m / 60} h`;
  return `${FRAC[m] ?? m} min`;
}

export const clockText = (limitSec: number, incSec: number) => {
  const m = limitSec / 60;
  return `${Number.isInteger(m) ? m : (FRAC[m] ?? m.toFixed(1))}+${incSec}`;
};

const DRAW_LABEL: Record<DrawPolicy, string> = {
  never: "Never: she always plays on",
  level: "When the position is level",
  worse: "When it's level or she's worse",
};

// ── Small building blocks ─────────────────────────────────

/** A number box that edits centipawns in pawns (8.0 = 800). */
function Pawns({ id, cp, onChange, min, max, label }: { id?: string; cp: number; onChange: (cp: number) => void; min: number; max: number; label: string }) {
  return (
    <input
      id={id}
      className="input !w-24 !py-1.5 text-center tabular-nums"
      type="number"
      inputMode="decimal"
      step={0.1}
      min={min / 100}
      max={max / 100}
      aria-label={label}
      value={cp / 100}
      onChange={(e) => {
        const v = Number(e.target.value);
        if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, Math.round(v * 100))));
      }}
    />
  );
}

function Count({ id, value, onChange, min, max, label }: { id?: string; value: number; onChange: (n: number) => void; min: number; max: number; label: string }) {
  return (
    <input
      id={id}
      className="input !w-20 !py-1.5 text-center tabular-nums"
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      aria-label={label}
      value={value}
      onChange={(e) => {
        const v = Math.round(Number(e.target.value));
        if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
      }}
    />
  );
}

/** A sentence with inputs in it, e.g. "when she's down [8.0] pawns for [4] moves". */
function Rule({ children, disabled }: { children: ReactNode; disabled?: boolean }) {
  return <div className={`flex flex-wrap items-center gap-x-2 gap-y-1.5 pl-6.5 text-sm ${disabled ? "opacity-50" : ""}`}>{children}</div>;
}

export function Check({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className={`flex items-start gap-2.5 ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}>
      <input
        type="checkbox"
        className="mt-1 h-4 w-4 shrink-0 accent-[#1662F0]"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="min-w-0">
        <span className="block text-[15px] font-semibold leading-snug">
          {label}
          {hint && <Hint>{hint}</Hint>}
        </span>
      </span>
    </label>
  );
}

export function Field({ label, htmlFor, children, hint }: { label: string; htmlFor?: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-sm font-semibold">
        <label htmlFor={htmlFor}>{label}</label>
        {hint && <Hint>{hint}</Hint>}
      </div>
      {children}
    </div>
  );
}

function Range({
  id,
  options,
  format,
  min,
  max,
  onChange,
}: {
  id: string;
  options: number[];
  format: (v: number) => string;
  min: number;
  max: number;
  onChange: (min: number, max: number) => void;
}) {
  // Saved values that aren't in the list (e.g. edited by hand) still show.
  const opts = (v: number) => [...new Set([...options, v])].sort((a, b) => a - b);
  return (
    <div className="flex items-center gap-2">
      <select id={id} className="input !py-2" value={min} onChange={(e) => onChange(Number(e.target.value), max)} aria-label="Minimum">
        {opts(min).map((v) => (
          <option key={v} value={v} disabled={v > max}>
            {format(v)}
          </option>
        ))}
      </select>
      <span className="text-dim">to</span>
      <select className="input !py-2" value={max} onChange={(e) => onChange(min, Number(e.target.value))} aria-label="Maximum">
        {opts(max).map((v) => (
          <option key={v} value={v} disabled={v < min}>
            {format(v)}
          </option>
        ))}
      </select>
    </div>
  );
}

function Who({ c }: { c: ChallengeSummary }) {
  return (
    <span className="min-w-0">
      {c.title && <span className="mr-1 font-bold text-[#B3261E]">{c.title}</span>}
      <a className="font-semibold underline-offset-2 hover:underline" href={`https://lichess.org/@/${c.user}`} target="_blank" rel="noreferrer">
        {c.user}
      </a>
      {c.rating !== undefined && (
        <span className="text-dim">
          {" "}
          ({c.rating}
          {c.provisional ? "?" : ""})
        </span>
      )}
    </span>
  );
}

export const timeAgo = (at: number) => {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
};

const OUTCOME_STYLE: Record<ChallengeLogEntry["outcome"], string> = {
  accepted: "bg-[#DDF3FB] text-[#0B6E8C]",
  declined: "bg-line text-mute",
  canceled: "bg-line text-dim",
  sent: "bg-[#E3ECFD] text-[#1662F0]",
  "they declined": "bg-line text-mute",
  "no answer": "bg-line text-dim",
  queued: "bg-[#FFF4D6] text-[#8A6100]",
};

// ── Aside: live control ───────────────────────────────────

const MODES: { mode: AcceptMode; label: string; hint: string }[] = [
  { mode: "off", label: "Off", hint: "Every challenge is declined with \"later\"." },
  { mode: "ask", label: "Ask me", hint: "Challenges that fit the rules wait here for you." },
  { mode: "auto", label: "Automatic", hint: "She accepts the first challenge that fits the rules." },
];

export function LichessPanel({ state, socket }: Props) {
  const { bot, game } = state;
  const [aiLevel, setAiLevel] = useState(3);
  const live = game?.status === "started" || game?.status === "created";
  const real = Boolean(game?.url);
  const online = state.services.lichess.state === "ok";
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);

  return (
    <section className="card">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="col-head">Lichess</h2>
        {bot.account && (
          <a className="text-sm font-semibold underline underline-offset-2" href={`https://lichess.org/@/${bot.account}`} target="_blank" rel="noreferrer">
            @{bot.account} ↗
          </a>
        )}
      </div>

      <div className="text-[15px] font-semibold">Challenges</div>
      <div className="mt-2 grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Accept challenges">
        {MODES.map((m) => (
          <button
            key={m.mode}
            role="radio"
            aria-checked={bot.mode === m.mode}
            className={`btn btn-sm justify-center ${bot.mode === m.mode ? "btn-ink" : "btn-quiet"}`}
            onClick={() => socket.emit("admin:acceptMode", m.mode)}
            disabled={!online}
          >
            {m.label}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-xs text-dim">{online ? MODES.find((m) => m.mode === bot.mode)?.hint : "Lichess isn't connected."}</p>

      {bot.pending.length > 0 && (
        <ul className="mt-3 space-y-2">
          {bot.pending.map((c) => (
            <li key={c.id} className="rounded-xl border-2 border-[#1662F0] bg-[#F3F7FF] p-3">
              <div className="text-[15px]">
                <Who c={c} /> wants a <span className="font-semibold">{c.label}</span>
              </div>
              <div className="mt-2 flex gap-2">
                <button className="btn btn-sm btn-primary" onClick={() => socket.emit("admin:answerChallenge", c.id, true)}>
                  Accept
                </button>
                <button className="btn btn-sm btn-quiet" onClick={() => socket.emit("admin:answerChallenge", c.id, false)}>
                  Decline
                </button>
                <span className="ml-auto self-center text-sm text-dim">{timeAgo(c.at)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}

      <h3 className="col-head mb-2 mt-5">Current game</h3>
      {real && game ? (
        <div className="space-y-2">
          <div className="text-[15px]">
            <span className="font-semibold">{game.white.name}</span> vs <span className="font-semibold">{game.black.name}</span>
            <span className="text-dim">
              {" "}
              · {game.rated ? "rated" : "casual"} {game.timeControl ?? game.speed} · {game.status}
            </span>
            {bot.thinking && <span className="text-dim"> · thinking…</span>}
          </div>
          {game.opening && (
            <div className="text-[14px]">
              <span className="text-dim">Opening:</span> <span className="font-semibold">{game.opening.name}</span>{" "}
              <span className="text-dim">({game.opening.eco})</span>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <a className="btn btn-quiet btn-sm" href={game.url} target="_blank" rel="noreferrer">
              Watch on Lichess ↗
            </a>
            {live && game.moves.length < 2 && (
              <button className="btn btn-quiet btn-sm" onClick={() => socket.emit("admin:gameAction", "abort")}>
                Abort
              </button>
            )}
            {live && game.moves.length >= 2 && (
              <button className="btn btn-quiet btn-sm" onClick={() => socket.emit("admin:gameAction", "resign")}>
                Resign
              </button>
            )}
          </div>
        </div>
      ) : (
        <p className="text-sm text-mute">No Lichess game yet.</p>
      )}

      <h3 className="col-head mb-2 mt-5">Recent challenges</h3>
      {bot.recent.length ? (
        <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
          {bot.recent.map((e) => (
            <li key={`${e.id}-${e.outcome}`} className="text-sm leading-snug">
              <span className={`mr-1.5 inline-block rounded-md px-1.5 py-px text-xs font-bold ${OUTCOME_STYLE[e.outcome]}`}>{e.outcome}</span>
              <Who c={e} /> <span className="text-dim">· {e.label}</span>
              {e.reason && <span className="block pl-1 text-dim">{e.reason}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-mute">None yet.</p>
      )}

      <h3 className="col-head mb-2 mt-5">Test game</h3>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm font-semibold" htmlFor="ai-level">
          Stockfish level
        </label>
        <select id="ai-level" className="input !w-auto !py-2" value={aiLevel} onChange={(e) => setAiLevel(Number(e.target.value))}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((l) => (
            <option key={l}>{l}</option>
          ))}
        </select>
        <button className="btn btn-sm btn-ink ml-auto" onClick={() => socket.emit("admin:challengeAi", aiLevel)} disabled={!online || live}>
          Play casual 3+2
        </button>
      </div>
    </section>
  );
}

export function ChallengeSomeonePanel({ state, socket }: Props) {
  const [username, setUsername] = useState("");
  const [limitSec, setLimitSec] = useState(180);
  const [incrementSec, setIncrementSec] = useState(2);
  const [rated, setRated] = useState(false);
  const [color, setColor] = useState<"random" | "white" | "black">("random");
  const online = state.services.lichess.state === "ok";
  const live = Boolean(state.game?.url) && (state.game?.status === "started" || state.game?.status === "created");
  const ultra = limitSec + 40 * incrementSec < 29;
  const valid = /^@?[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/.test(username.trim()) && !(limitSec === 0 && incrementSec === 0) && !ultra;

  const send = () => {
    if (!valid) return;
    socket.emit("admin:challengeUser", { username: username.trim(), limitSec, incrementSec, rated, color });
    setUsername("");
  };

  return (
    <section className="card">
      <h2 className="col-head mb-3">Challenge someone</h2>
      <div className="space-y-3">
        <Field label="Lichess username" htmlFor="ch-user">
          <input
            id="ch-user"
            className="input"
            placeholder="e.g. a viewer's name"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && send()}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Starting time" htmlFor="ch-limit">
            <select id="ch-limit" className="input !py-2" value={limitSec} onChange={(e) => setLimitSec(Number(e.target.value))}>
              {LIMITS.map((v) => (
                <option key={v} value={v}>
                  {limitLabel(v)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Increment" htmlFor="ch-inc">
            <select id="ch-inc" className="input !py-2" value={incrementSec} onChange={(e) => setIncrementSec(Number(e.target.value))}>
              {INCREMENTS.map((v) => (
                <option key={v} value={v}>
                  {v}s
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Trixie plays" htmlFor="ch-color">
            <select id="ch-color" className="input !py-2" value={color} onChange={(e) => setColor(e.target.value as typeof color)}>
              <option value="random">Random</option>
              <option value="white">White</option>
              <option value="black">Black</option>
            </select>
          </Field>
          <div className="self-end pb-2">
            <Check checked={rated} onChange={setRated} label="Rated" />
          </div>
        </div>
        {ultra && limitSec + incrementSec > 0 && (
          <p className="text-sm font-semibold text-[#B3261E]">That&apos;s UltraBullet, which Lichess doesn&apos;t allow for bots.</p>
        )}
        <button className="btn btn-primary w-full justify-center" onClick={send} disabled={!online || !valid || live}>
          Send {rated ? "rated" : "casual"} {clockText(limitSec, incrementSec)} challenge
        </button>
        <p className="text-sm text-dim">They get a minute to accept on Lichess.</p>
      </div>
    </section>
  );
}

// ── Main column: rules and play style ─────────────────────

const parseBlocked = (text: string) =>
  text
    .split(/[\s,]+/)
    .map((n) => n.trim().replace(/^@/, "").toLowerCase())
    .filter(Boolean);

export function BotSettingsPanel({ state, socket }: Props) {
  const saved = state.bot.settings;
  const savedKey = JSON.stringify(saved);
  const [draft, setDraft] = useState<BotSettings>(saved);
  const [blockedText, setBlockedText] = useState(saved.challenge.blocked.join("\n"));
  /** The server copy the draft was last based on. */
  const [base, setBase] = useState(savedKey);

  const current: BotSettings = { ...draft, challenge: { ...draft.challenge, blocked: parseBlocked(blockedText) } };
  const dirty = JSON.stringify(current) !== base;

  // Take the server's copy when it changes (saved here or in another tab), unless mid-edit.
  if (savedKey !== base) {
    if (!dirty || JSON.stringify(current) === savedKey) {
      setDraft(saved);
      setBlockedText(saved.challenge.blocked.join("\n"));
    }
    setBase(savedKey);
  }

  const c = draft.challenge;
  const p = draft.play;
  const setC = (patch: Partial<BotSettings["challenge"]>) => setDraft((d) => ({ ...d, challenge: { ...d.challenge, ...patch } }));
  const setP = (patch: Partial<BotSettings["play"]>) => setDraft((d) => ({ ...d, play: { ...d.play, ...patch } }));
  const toggleSpeed = (s: ClockSpeed, on: boolean) =>
    setC({ speeds: on ? CLOCK_SPEEDS.filter((x) => x === s || c.speeds.includes(x)) : c.speeds.filter((x) => x !== s) });

  const revert = () => {
    setDraft(saved);
    setBlockedText(saved.challenge.blocked.join("\n"));
  };

  const problems: string[] = [];
  if (!c.speeds.length) problems.push("No speed is ticked, so she'll decline everything.");
  if (!c.rated && !c.casual) problems.push("Rated and casual are both off, so she'll decline everything.");
  const unfit = c.speeds.filter((s) => !speedFits(c, s));
  if (!c.casual && c.speeds.some((s) => !c.ratedSpeeds.includes(s)))
    problems.push("Casual is off, so speeds that can't be rated (unticked under “Rated games allowed in”) are declined entirely.");
  if (!c.humans && !c.bots) problems.push("Humans and bots are both off, so she'll decline everything.");
  const invalid = c.minRating > c.maxRating;

  return (
    <section className="card">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="col-head">
            Bot settings<Hint>Saved on the server and kept across restarts.</Hint>
          </h2>
        </div>
        <div className="flex items-center gap-2">
          {dirty && <span className="text-sm font-semibold text-[#1662F0]">Unsaved changes</span>}
          <button className="btn btn-sm btn-quiet" onClick={revert} disabled={!dirty}>
            Undo
          </button>
          <button className="btn btn-sm btn-primary" onClick={() => socket.emit("admin:botSettings", current)} disabled={!dirty || invalid}>
            Save
          </button>
        </div>
      </div>

      {problems.length > 0 && (
        <ul className="mb-4 space-y-1 rounded-xl bg-[#FDECEC] px-3 py-2 text-sm font-semibold text-[#B3261E]">
          {problems.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}

      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
        {/* Which challenges */}
        <div className="space-y-5">
          <h3 className="col-head">Which challenges she takes</h3>

          <div>
            <div className="mb-1.5 text-sm font-semibold">
              Speeds<Hint>Lichess sorts games by starting time + 40 × increment.</Hint>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {CLOCK_SPEEDS.map((s) => (
                <Check
                  key={s}
                  checked={c.speeds.includes(s)}
                  onChange={(on) => toggleSpeed(s, on)}
                  label={
                    <>
                      {SPEED_LABEL[s]} <span className="text-sm font-normal text-dim">{SPEED_HINT[s]}</span>
                    </>
                  }
                />
              ))}
              <Check checked={false} onChange={() => {}} disabled label="UltraBullet" hint="Lichess bans it for bots" />
              <Check checked={false} onChange={() => {}} disabled label="Correspondence" hint="Not supported" />
            </div>
          </div>

          <Field label="Starting time" htmlFor="rule-limit">
            <Range
              id="rule-limit"
              options={LIMITS}
              format={limitLabel}
              min={c.minInitialSec}
              max={c.maxInitialSec}
              onChange={(min, max) => setC({ minInitialSec: min, maxInitialSec: max })}
            />
          </Field>
          <Field label="Increment" htmlFor="rule-inc">
            <Range
              id="rule-inc"
              options={INCREMENTS}
              format={(v) => `${v}s`}
              min={c.minIncrementSec}
              max={c.maxIncrementSec}
              onChange={(min, max) => setC({ minIncrementSec: min, maxIncrementSec: max })}
            />
          </Field>
          <Field label="Longest game (both players)" htmlFor="rule-game">
            <div className="flex items-center gap-2 text-sm">
              <input
                id="rule-game"
                className="input !w-24 !py-2 text-center tabular-nums"
                type="number"
                inputMode="numeric"
                min={0}
                max={720}
                step={5}
                placeholder="Any"
                value={c.maxGameMin === 0 ? "" : c.maxGameMin}
                onChange={(e) => setC({ maxGameMin: Math.min(720, Math.max(0, Math.round(Number(e.target.value)) || 0)) })}
              />
              <span className="text-dim">minutes</span>
            </div>
            <p className="mt-1 text-xs text-dim">
              Empty = no limit.
              <Hint>A game counts as (starting minutes + increment seconds) × 2: 10+0 is 20 minutes, 5+3 is 16, 10+5 is 30.</Hint>
            </p>
            {unfit.length > 0 && (
              <p className="mt-1 text-sm font-semibold text-dim">
                {unfit.map((s) => SPEED_LABEL[s]).join(", ")} can&apos;t fit in {c.maxGameMin} minutes, so {unfit.length === 1 ? "it isn't" : "they aren't"} taken
                (or mentioned) until you raise this.
              </p>
            )}
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Check checked={c.rated} onChange={(v) => setC({ rated: v })} label="Rated" hint="Changes her rating" />
            <Check checked={c.casual} onChange={(v) => setC({ casual: v })} label="Casual" hint="Just for fun" />
            <Check checked={c.humans} onChange={(v) => setC({ humans: v })} label="Humans" hint="Your viewers" />
            <Check checked={c.bots} onChange={(v) => setC({ bots: v })} label="Bots" hint="Other BOT accounts" />
          </div>

          {c.rated && (
            <div>
              <div className="mb-1.5 text-sm font-semibold">Rated games allowed in</div>
              <div className="grid grid-cols-2 gap-2">
                {CLOCK_SPEEDS.map((s) => (
                  <Check
                    key={s}
                    checked={c.ratedSpeeds.includes(s)}
                    onChange={(on) => setC({ ratedSpeeds: on ? CLOCK_SPEEDS.filter((x) => x === s || c.ratedSpeeds.includes(x)) : c.ratedSpeeds.filter((x) => x !== s) })}
                    label={SPEED_LABEL[s]}
                    hint={c.ratedSpeeds.includes(s) ? "Rated or casual" : "Casual only"}
                  />
                ))}
                {c.bots && <Check checked={c.ratedBots} onChange={(v) => setC({ ratedBots: v })} label="Rated vs bots" hint={c.ratedBots ? "Bots can play rated" : "Bots: casual only"} />}
              </div>
            </div>
          )}

          <div className="rounded-xl bg-cloud px-3 py-2 text-sm">
            <span className="font-semibold">She says, when she asks for challengers:</span>{" "}
            <span className="text-dim">{lichessTerms(c) ?? "Nothing: she takes no Lichess challenges with these settings."}</span>
          </div>

          <div>
            <div className="mb-1 text-sm font-semibold">Challenger&apos;s rating</div>
            <div className="flex items-center gap-2">
              <input
                className="input !py-2"
                type="number"
                inputMode="numeric"
                min={0}
                max={4000}
                step={50}
                placeholder="Any"
                aria-label="Minimum rating"
                value={c.minRating === 0 ? "" : c.minRating}
                onChange={(e) => setC({ minRating: Math.min(4000, Math.max(0, Math.round(Number(e.target.value)) || 0)) })}
              />
              <span className="text-dim">to</span>
              <input
                className="input !py-2"
                type="number"
                inputMode="numeric"
                min={0}
                max={4000}
                step={50}
                placeholder="Any"
                aria-label="Maximum rating"
                value={c.maxRating === 4000 ? "" : c.maxRating}
                onChange={(e) =>
                  setC({ maxRating: e.target.value === "" ? 4000 : Math.min(4000, Math.max(0, Math.round(Number(e.target.value)) || 0)) })
                }
              />
            </div>
            <p className="mt-1 text-xs text-dim">In that game&apos;s speed. Blank = any.</p>
            {invalid && <p className="mt-1 text-sm font-semibold text-[#B3261E]">The minimum is above the maximum.</p>}
          </div>

          <div className="space-y-2.5">
            <Check checked={c.provisional} onChange={(v) => setC({ provisional: v })} label="New players" hint="Accept provisional ratings (shown with a ?)" />
            <Check checked={c.rematches} onChange={(v) => setC({ rematches: v })} label="Rematches" hint="Accept a rematch offer after a game" />
            <Check
              checked={c.fromPosition}
              onChange={(v) => setC({ fromPosition: v })}
              label="Custom start positions"
              hint="Standard chess from a set-up position. Other variants are always declined."
            />
          </div>

          <Field label="Block list" htmlFor="rule-blocked" hint="Lichess usernames, one per line. Always declined.">
            <textarea
              id="rule-blocked"
              className="input min-h-20 resize-y font-mono text-sm"
              value={blockedText}
              onChange={(e) => setBlockedText(e.target.value)}
              spellCheck={false}
              placeholder="someone_rude"
            />
          </Field>
        </div>

        {/* How she plays */}
        <div className="space-y-5">
          <h3 className="col-head">How she plays</h3>

          <Field label={`Strength: ${p.skillLevel}`} htmlFor="play-skill" hint={skillText(p.skillLevel)}>
            <input
              id="play-skill"
              type="range"
              min={1}
              max={21}
              value={p.skillLevel}
              className="w-full"
              onChange={(e) => setP({ skillLevel: Number(e.target.value) })}
            />
          </Field>

          <Field
            label={`Favorite openings: ${p.openingChance}% of games`}
            htmlFor="play-openings"
            hint="Plays her repertoire (the Smith-Morra Gambit against the Sicilian, the Alien Gambit against the Caro-Kann) until the opponent leaves it. 0 = Patricia from move 1."
          >
            <input
              id="play-openings"
              type="range"
              min={0}
              max={100}
              step={5}
              value={p.openingChance}
              className="w-full"
              onChange={(e) => setP({ openingChance: Number(e.target.value) })}
            />
          </Field>

          <div className="space-y-4 rounded-xl bg-[#F3F7FF] p-3.5">
            <div>
              <div className="text-sm font-semibold">
                Draws and resigning
                <Hint>
                  Based on Patricia&apos;s evaluation of each position, in pawns, from Trixie&apos;s side. Patricia decides how long to
                  think from the real clocks.
                </Hint>
              </div>
            </div>

            <Field label="When the opponent offers a draw" htmlFor="play-draws">
              <select id="play-draws" className="input !py-2" value={p.draws} onChange={(e) => setP({ draws: e.target.value as DrawPolicy })}>
                {(Object.keys(DRAW_LABEL) as DrawPolicy[]).map((k) => (
                  <option key={k} value={k}>
                    {DRAW_LABEL[k]}
                  </option>
                ))}
              </select>
            </Field>
            {p.draws !== "never" && (
              <div className="-mt-2 flex flex-wrap items-center gap-2 text-sm">
                Level means within ±
                <Pawns cp={p.drawAcceptCp} min={0} max={500} label="Level for accepting, pawns" onChange={(v) => setP({ drawAcceptCp: v })} />
                pawns
              </div>
            )}

            <div className="space-y-2">
              <Check checked={p.offerDraws} onChange={(v) => setP({ offerDraws: v })} label="Offer draws herself" />
              <Rule disabled={!p.offerDraws}>
                when it stays within ±
                <Pawns cp={p.offerDrawCp} min={0} max={300} label="Level for offering, pawns" onChange={(v) => setP({ offerDrawCp: v })} />
                pawns for
                <Count value={p.offerDrawStreak} min={1} max={30} label="Moves in a row" onChange={(v) => setP({ offerDrawStreak: v })} />
                of her moves, from move
                <Count value={p.offerDrawAfterMove} min={1} max={200} label="Earliest move" onChange={(v) => setP({ offerDrawAfterMove: v })} />
              </Rule>
              <p className="pl-6.5 text-xs text-dim">At most once every 10 of her moves.</p>
            </div>

            <div className="space-y-2">
              <Check checked={p.resign} onChange={(v) => setP({ resign: v })} label="Resign lost games" />
              <Rule disabled={!p.resign}>
                when she&apos;s down
                <Pawns cp={p.resignCp} min={200} max={3000} label="Resign threshold, pawns" onChange={(v) => setP({ resignCp: v })} />
                pawns or more (or faces mate) for
                <Count value={p.resignStreak} min={1} max={20} label="Moves in a row" onChange={(v) => setP({ resignStreak: v })} />
                moves in a row
              </Rule>
              <p className="pl-6.5 text-xs text-dim">Not while they have under 15 s (they might flag).</p>
            </div>
          </div>

          <div className="space-y-2.5">
            <Check checked={p.takebacks} onChange={(v) => setP({ takebacks: v })} label="Allow takebacks" hint="Accept when the opponent asks to undo a move" />
            <Check
              checked={p.claimVictory}
              onChange={(v) => setP({ claimVictory: v })}
              label="Claim the win if they leave"
              hint="When the opponent disconnects and Lichess allows it"
            />
          </div>

          <Field label="Greeting in the game chat" htmlFor="play-hello" hint="Sent when a game starts. {opponent} becomes their name. Empty = say nothing.">
            <input id="play-hello" className="input" maxLength={140} value={p.greeting} onChange={(e) => setP({ greeting: e.target.value })} />
          </Field>
          <Field label="Message after the game" htmlFor="play-bye">
            <input id="play-bye" className="input" maxLength={140} value={p.goodbye} onChange={(e) => setP({ goodbye: e.target.value })} />
          </Field>
        </div>
      </div>
    </section>
  );
}
