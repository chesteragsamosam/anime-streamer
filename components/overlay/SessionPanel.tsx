"use client";

import type { SessionGame, ViewerQueueView } from "@/shared/types";
import { QueueTag } from "./QueueTag";

const RESULT = {
  win: { label: "W", bg: "linear-gradient(135deg, #A9D6F8, #6CB4EE)", fg: "#23252A" },
  loss: { label: "L", bg: "linear-gradient(135deg, #3A3D45, #23252A)", fg: "#F8F9FA" },
  draw: { label: "D", bg: "#FFFFFF", fg: "#5A606B" },
} as const;

/** "3 wins in a row!" from the newest games. */
function streakText(games: SessionGame[]): string | null {
  const first = games[0];
  if (!first) return null;
  let n = 0;
  while (n < games.length && games[n].result === first.result) n++;
  if (n < 2) return null;
  if (first.result === "win") return `${n} wins in a row! She's on fire`;
  if (first.result === "loss") return `${n} losses in a row… she needs a hug`;
  return `${n} draws in a row. Nobody wants to lose today`;
}

/** This stream's games, her streak, and the viewers waiting to play her. */
export function SessionPanel({ games, queue }: { games: SessionGame[]; queue?: ViewerQueueView }) {
  const streak = streakText(games);
  const next = queue?.entries.slice(0, 3) ?? [];
  const shown = games.slice(0, next.length ? 4 : 6);

  return (
    <div className="panel tone-tip flex min-h-0 flex-1 flex-col px-4 py-4">
      <div className="mb-3 flex items-center justify-between px-1">
        <span className="panel-eyebrow">This stream</span>
        {games.length > 0 && (
          <span className="chip">
            {games.length} game{games.length === 1 ? "" : "s"}
          </span>
        )}
      </div>

      {streak && (
        <div className="mb-2.5 rounded-xl px-3 py-1.5 text-[16px] font-bold text-tip-deep" style={{ background: "rgb(255 255 255 / 70%)" }}>
          {streak}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-hidden">
        {shown.length === 0 ? (
          <p className="px-1 text-[17px] font-semibold text-jacket-mute">No games yet. Who&apos;s brave enough to go first?</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {shown.map((g, i) => {
              const r = RESULT[g.result];
              return (
                <li
                  key={g.id}
                  className="flex items-center gap-2.5 rounded-xl px-1.5 py-1"
                  style={{ animation: i === 0 ? "fade-up 300ms cubic-bezier(0.2, 0.9, 0.3, 1) both" : undefined }}
                >
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-pop text-[17px] font-bold"
                    style={{ background: r.bg, color: r.fg, boxShadow: "inset 0 0 0 1.5px #CFE6FA" }}
                  >
                    {r.label}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[17px] font-semibold leading-tight text-jacket">
                      {g.opponent}
                      {g.opponentRating !== undefined && <span className="ml-1.5 text-[14px] font-bold text-jacket-mute tabular-nums">{g.opponentRating}</span>}
                    </div>
                    <div className="truncate text-[13px] font-semibold text-jacket-mute">
                      {g.how}
                      {g.timeControl ? ` · ${g.timeControl}` : ""}
                      {g.rated ? " · rated" : ""}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {next.length > 0 && (
        <div className="mt-3 border-t border-white/70 pt-3">
          <div className="panel-eyebrow mb-2 px-1">Up next</div>
          <ol className="flex flex-col gap-1">
            {next.map((e, i) => (
              <li key={e.id} className="flex items-center gap-2 px-1 text-[16px] font-semibold">
                <span className="w-5 text-right font-pop font-bold text-tip-deep">{i + 1}</span>
                <span className="min-w-0 truncate text-jacket">{e.twitchName}</span>
                <QueueTag source={e.source} role={e.role} size={22} />
              </li>
            ))}
            {(queue?.entries.length ?? 0) > 3 && <li className="px-1 pl-8 text-[14px] font-semibold text-jacket-mute">+{queue!.entries.length - 3} more in line</li>}
          </ol>
        </div>
      )}
    </div>
  );
}
