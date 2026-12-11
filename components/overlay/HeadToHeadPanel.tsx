"use client";

import type { GameView, HeadToHeadScore, SessionGame } from "@/shared/types";
import { gamesIn, headToHead } from "@/shared/head-to-head";

/** Same looks as the W / L / D in the top bar. */
const LOOK = {
  W: { bg: "linear-gradient(135deg, #A9D6F8, #6CB4EE)", fg: "#23252A" },
  L: { bg: "linear-gradient(135deg, #3A3D45, #23252A)", fg: "#F8F9FA" },
  D: { bg: "#FFFFFF", fg: "#5A606B" },
} as const;

/** Trixie against the opponent on the board: every game they've played, and this stream's. */
export function HeadToHeadPanel({ game, session }: { game: GameView | null; session: readonly SessionGame[] }) {
  const h = headToHead(game, session);
  if (!h) return null;
  return (
    <div className="panel tone-tip flex flex-col gap-2 px-4 py-4">
      <div className="mb-1 flex items-center justify-between gap-3 px-1">
        <span className="panel-eyebrow shrink-0">Head to head</span>
        <span className="chip min-w-0 truncate">vs {h.opponent}</span>
      </div>
      {h.lifetime && gamesIn(h.lifetime) === 0 ? (
        // They've never played: one line says it all.
        <p className="flex h-9 items-center px-1 text-[17px] font-bold text-tip-deep">First time playing her</p>
      ) : (
        <>
          {h.lifetime && <Row label="All time" score={h.lifetime} empty="" />}
          <Row label="This stream" score={h.stream} empty="First game this stream" />
        </>
      )}
    </div>
  );
}

function Row({ label, score, empty }: { label: string; score: HeadToHeadScore; empty: string }) {
  const n = gamesIn(score);
  return (
    <div className="flex h-9 items-center gap-2 px-1">
      <span className="w-[112px] shrink-0 text-[14px] font-extrabold uppercase tracking-[0.12em] text-jacket-mute">{label}</span>
      {n === 0 ? (
        <span className="truncate text-[16px] font-semibold text-jacket-mute">{empty}</span>
      ) : (
        <>
          <Pill k="W" n={score.wins} />
          <Pill k="L" n={score.losses} />
          <Pill k="D" n={score.draws} />
        </>
      )}
    </div>
  );
}

function Pill({ k, n }: { k: keyof typeof LOOK; n: number }) {
  const look = LOOK[k];
  return (
    <span
      className="flex h-9 min-w-[64px] items-center justify-center gap-1.5 rounded-xl px-2.5 font-pop"
      style={{ background: look.bg, color: look.fg, boxShadow: "inset 0 0 0 1.5px #CFE6FA" }}
    >
      <span className="text-[14px] font-bold opacity-75">{k}</span>
      <span className="text-[20px] font-bold tabular-nums leading-none">{n}</span>
    </span>
  );
}
