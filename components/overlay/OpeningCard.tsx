"use client";

import type { OpeningView } from "@/shared/types";

/**
 * The opening of the game on, the way lichess.org names it: the family in big letters
 * ("Sicilian Defense"), the variation under it ("Najdorf Variation"), the ECO code on the side.
 */
export function OpeningCard({ opening }: { opening: OpeningView }) {
  const colon = opening.name.indexOf(":");
  const family = colon < 0 ? opening.name : opening.name.slice(0, colon);
  const variation = colon < 0 ? null : opening.name.slice(colon + 1).trim();

  return (
    <div className="panel tone-tip flex shrink-0 flex-col p-4">
      <div className="mb-2 flex items-center justify-between px-1">
        <span className="panel-eyebrow">Opening</span>
        <span className="chip font-pop tabular-nums" title="ECO code">
          {opening.eco}
        </span>
      </div>
      <div key={opening.name} className="min-w-0 px-1" style={{ animation: "fade-up 300ms cubic-bezier(0.2, 0.9, 0.3, 1) both" }}>
        <div className="truncate font-pop text-[24px] font-bold leading-tight text-jacket">{family}</div>
        {variation && <div className="mt-0.5 line-clamp-2 text-[16px] font-semibold leading-snug text-jacket-mute">{variation}</div>}
      </div>
    </div>
  );
}
