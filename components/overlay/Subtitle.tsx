"use client";

import { useEffect, useMemo, useState } from "react";
import type { Speech } from "@/shared/types";
import { lineTiming, pageAt, subtitlePages } from "@/shared/voice";

/**
 * The line she's saying. A long one (a story) pages through a sentence or two at a time,
 * following the audio's clock (or the wall clock for lines without sound).
 */
export function Subtitle({ speech, clock }: { speech: Speech | null; clock?: () => number | null }) {
  const pages = useMemo(
    () => (speech ? subtitlePages(speech.script ?? speech.text, lineTiming(speech)) : []),
    [speech?.id, speech?.alignment, speech?.script, speech?.durationMs], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [page, setPage] = useState(0);
  useEffect(() => {
    setPage(0);
    if (pages.length < 2) return;
    const start = performance.now();
    let raf = 0;
    const tick = () => {
      const t = clock ? (clock() ?? 0) : performance.now() - start;
      setPage(pageAt(pages, t));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [pages, clock]);

  if (!speech) return null;
  const text = pages.length > 1 ? (pages[page] ?? pages[0]).text : speech.text;
  return (
    <div
      key={speech.id}
      className="panel tone-tip relative flex h-full flex-col justify-center py-2 pl-[136px] pr-6"
      style={{ animation: "fade-up 260ms cubic-bezier(0.2, 0.9, 0.3, 1) both" }}
    >
      {/* Speaker tag */}
      <span
        className="absolute left-4 top-1/2 -translate-y-1/2 rounded-full px-4 py-1.5 font-pop text-[19px] font-bold tracking-wide text-jacket"
        style={{ background: "linear-gradient(135deg, #A9D6F8, #6CB4EE 55%, #3D97E0)", boxShadow: "0 0 18px rgb(108 180 238 / 70%)" }}
      >
        Trixie
      </span>
      {speech.replyTo && (
        <div className="truncate text-[15px] font-semibold text-jacket-mute">
          <span className="font-bold text-tip-deep">@{speech.replyTo.displayName}</span> {speech.replyTo.text}
        </div>
      )}
      <p className="line-clamp-2 text-balance text-[23px] font-semibold leading-[1.15] text-jacket">{text}</p>
    </div>
  );
}
