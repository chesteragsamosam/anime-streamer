"use client";

import { squareXY, type Side } from "@/shared/board-svg";
import type { BoardFrame } from "@/shared/types";

/**
 * Over the board during her after-game review: which moment of the game is up ("Review ·
 * 7.Ba6?? · Trixie · 1 of 3") and what the arrows mean. It sits on the bottom edge, or the top
 * one when the arrows or rings reach the bottom row, so it never hides what she's pointing at.
 */
export function ReviewTag({ title, frame, orientation, scale = 1 }: { title: string; frame: BoardFrame; orientation: Side; scale?: number }) {
  const better = frame.arrows.some((a) => a.color === "green");
  const rows = [...frame.arrows.flatMap((a) => [a.from, a.to]), ...frame.marks].map((sq) => squareXY(sq, orientation)[1]);
  const top = rows.includes(7) && !rows.includes(0);
  const edge = 10 * scale;
  return (
    <div
      className="pointer-events-none absolute inset-x-0 flex justify-center"
      style={{ ...(top ? { top: edge } : { bottom: edge }), transform: `scale(${scale})`, transformOrigin: top ? "top center" : "bottom center" }}
    >
      <span className="chip chip-ink !gap-2 !px-4 !py-1 !text-[16px] shadow-md" style={{ background: "rgb(35 37 42 / 88%)" }}>
        {title}
        {frame.arrows.length > 0 && (
          <span className="ml-1 flex items-center gap-1.5 text-[13px] font-semibold opacity-90">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: "rgb(200 35 30)" }} /> played
            {better && (
              <>
                <span className="ml-1.5 h-2.5 w-2.5 rounded-full" style={{ background: "rgb(21 120 27)" }} /> better
              </>
            )}
          </span>
        )}
      </span>
    </div>
  );
}
