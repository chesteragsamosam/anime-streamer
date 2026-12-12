"use client";

import { useEffect, useState } from "react";
import type { OpponentInfo, PlayerView } from "@/shared/types";

export function formatClock(ms: number) {
  const total = Math.max(0, ms);
  const m = Math.floor(total / 60_000);
  const s = Math.floor((total % 60_000) / 1000);
  if (total < 10_000) return `${m}:${String(s).padStart(2, "0")}.${Math.floor((total % 1000) / 100)}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Re-renders every `ms` while `active`. */
function useNow(active: boolean, ms = 100) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [active, ms]);
  return now;
}

/** Shared countdown for every overlay skin; the inactive side stays still. */
export function usePlayerClock(clockMs: number | undefined, active: boolean, clockAt: number) {
  const ticking = active && clockMs !== undefined;
  const now = useNow(ticking);
  return clockMs === undefined ? undefined : clockMs - (ticking ? Math.max(0, now - clockAt) : 0);
}

/** Trixie's running clock wears her hair-tip blue; her opponent's wears her jacket black. */
const CLOCK = {
  trixie: { bg: "linear-gradient(135deg, #A9D6F8, #6CB4EE 50%, #3D97E0)", fg: "#23252A", bar: "#3D97E0" },
  opponent: { bg: "linear-gradient(135deg, #3A3D45, #23252A)", fg: "#FFFFFF", bar: "#23252A" },
} as const;
const LOW = "linear-gradient(135deg, #F0646A, #D93A40)";

/** Sizes: md fits the 488px landscape column, lg is a full-width bar on the vertical layout. */
const SIZE = {
  md: { row: "gap-3 px-3 py-2.5", tile: 44, glyph: 26, name: "text-[22px]", title: "text-[13px] px-1.5", sub: "text-[14px] gap-1.5", flag: 14, clock: "h-[52px] min-w-[124px] px-3 text-[30px] rounded-[14px]", bar: 4 },
  lg: { row: "gap-5 px-5 py-4", tile: 68, glyph: 42, name: "text-[38px]", title: "text-[20px] px-2", sub: "text-[22px] gap-2.5", flag: 20, clock: "h-[84px] min-w-[220px] px-5 text-[54px] rounded-[20px]", bar: 6 },
} as const;
export type PlayerSize = keyof typeof SIZE;

export interface PlayerRowProps {
  player?: PlayerView;
  color: "white" | "black";
  isTrixie: boolean;
  toMove: boolean;
  running: boolean;
  clockAt: number;
  /** Opponent only: Lichess background. */
  info?: OpponentInfo;
}

/**
 * One player as a scoreboard row: piece colour, name and rating on the left, the clock on the right.
 * The side to move lights up (a white wash, an accent bar and a filled clock); under 20 seconds the
 * clock turns red and pulses.
 */
export function PlayerRow({ player, color, isTrixie, toMove, running, clockAt, info, size = "md" }: PlayerRowProps & { size?: PlayerSize }) {
  const z = SIZE[size];
  const remaining = usePlayerClock(player?.clockMs, running && toMove, clockAt);
  const low = remaining !== undefined && remaining < 20_000;
  const live = toMove && running;
  const look = isTrixie ? CLOCK.trixie : CLOCK.opponent;
  const flag = info?.flag && /^[A-Z]{2}(-[A-Z]{2,3})?$/.test(info.flag) ? info.flag.toLowerCase() : undefined;

  return (
    <div
      className={`relative flex items-center overflow-hidden rounded-2xl transition-colors duration-300 ${z.row}`}
      style={{ background: live ? "rgb(255 255 255 / 78%)" : "transparent" }}
    >
      {/* Whose move it is, at a glance */}
      <span
        className="absolute inset-y-2 left-0 rounded-r-full transition-opacity duration-300"
        style={{ width: z.bar, background: low && live ? "#D93A40" : look.bar, opacity: live ? 1 : 0 }}
        aria-hidden
      />
      {/* Piece colour */}
      <span
        className="flex shrink-0 items-center justify-center rounded-[28%] leading-none"
        style={{
          width: z.tile,
          height: z.tile,
          fontSize: z.glyph,
          background: color === "white" ? "#FFFFFF" : "#23252A",
          color: color === "white" ? "#23252A" : "#F8F9FA",
          boxShadow: color === "white" ? "inset 0 0 0 1.5px #D5DAE1" : undefined,
        }}
        aria-label={`plays ${color}`}
      >
        ♚︎
      </span>

      <div className="min-w-0 flex-1">
        <div className={`flex items-center gap-2 font-pop font-bold leading-tight text-jacket ${z.name}`}>
          {player?.title && (
            <span
              className={`shrink-0 rounded-md py-px font-sans font-extrabold tracking-wide ${z.title}`}
              style={isTrixie ? { background: "#6CB4EE", color: "#23252A" } : { background: "#23252A", color: "#F8F9FA" }}
            >
              {player.title}
            </span>
          )}
          <span className="truncate">{player?.name ?? "Waiting…"}</span>
        </div>
        <div className={`mt-0.5 flex items-center font-semibold text-jacket-mute ${z.sub}`}>
          {flag && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`https://flagcdn.com/h24/${flag}.png`}
              alt={info?.flag}
              className="w-auto shrink-0 rounded-[3px] shadow-[0_0_0_1px_rgb(35_37_42/15%)]"
              style={{ height: z.flag }}
              onError={(e) => (e.currentTarget.style.display = "none")}
            />
          )}
          {player?.rating !== undefined && <span className="font-bold tabular-nums text-jacket">{player.rating}</span>}
          {info?.games !== undefined && <span className="truncate">· {info.games.toLocaleString("en-US")} games</span>}
        </div>
      </div>

      {remaining !== undefined && (
        <div
          className={`flex shrink-0 items-center justify-center font-mono font-bold tabular-nums transition-colors duration-300 ${z.clock}`}
          style={{
            background: live ? (low ? LOW : look.bg) : "rgb(255 255 255 / 85%)",
            color: live ? (low ? "#FFFFFF" : look.fg) : low ? "#D93A40" : "#23252A",
            boxShadow: live ? "0 4px 14px rgb(35 37 42 / 18%)" : "inset 0 0 0 1.5px #DDE3EA",
            animation: live && low ? "low-time 700ms ease-in-out infinite" : undefined,
          }}
        >
          {formatClock(remaining)}
        </div>
      )}
    </div>
  );
}

/**
 * Both players in one panel, laid out like the board: her opponent on top, Trixie at the bottom
 * (the board is always shown from her side).
 */
export function MatchCard({ opponent, trixie }: { opponent: PlayerRowProps; trixie: PlayerRowProps }) {
  return (
    <div className="panel tone-tip flex flex-col gap-1 p-1.5">
      <PlayerRow {...opponent} />
      <div className="mx-3 h-px bg-jacket/10" aria-hidden />
      <PlayerRow {...trixie} />
    </div>
  );
}
