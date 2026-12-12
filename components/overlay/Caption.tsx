"use client";

import { useEffect, useRef, useState } from "react";
import type { Speech } from "@/shared/types";
import { captionAt, captionPages, lineTiming, type CaptionPage } from "@/shared/voice";

/**
 * What she's saying, on her webcam, in step with her mouth: each word pops up as she starts it,
 * like live captions. Words she hasn't said yet are never shown (no preview, so it doesn't look
 * like she's reading a script). Timing follows subtitling practice (shared/voice.ts captionAt): a
 * short lead-in, a hang after she finishes, a minimum time up, and a blank beat in pauses.
 * Follows the audio's clock (the wall clock for silent lines), the same way her lip-sync does.
 */
export function Caption({ speech, clock, size = 20, neon = false }: { speech: Speech | null; clock?: () => number | null; size?: number; neon?: boolean }) {
  // The line on screen. It outlives `speech` by the hang time: the server ends the line when the
  // audio ends, but the last words stay up a moment so they can be read.
  const [line, setLine] = useState<{ id: string; pages: CaptionPage[] } | null>(null);
  const id = speech?.id;
  useEffect(() => {
    if (!speech) return;
    setLine({ id: speech.id, pages: captionPages(speech.script ?? speech.text, lineTiming(speech)) });
  }, [id, speech?.alignment, speech?.script, speech?.text, speech?.durationMs]); // eslint-disable-line react-hooks/exhaustive-deps

  // Read through a ref, so the line ending (clock gone) doesn't restart the loop.
  const clockRef = useRef(clock);
  clockRef.current = speech ? clock : undefined;
  const live = useRef(false);
  live.current = Boolean(speech);

  const [at, setAt] = useState<{ page: number; spoken: number } | null>(null);
  useEffect(() => {
    setAt(null);
    if (!line?.pages.length) return;
    const start = performance.now();
    // Last known time into the line, to run on after the audio stops.
    let last: { t: number; wall: number } | null = null;
    let raf = 0;
    const tick = () => {
      const wall = performance.now();
      let t: number | null;
      if (live.current) {
        const c = clockRef.current;
        t = c ? c() : wall - start;
      } else {
        t = last ? last.t + (wall - last.wall) : null;
      }
      if (t !== null && live.current) last = { t, wall };
      const now = t === null ? null : captionAt(line.pages, t);
      setAt((cur) => (cur?.page === now?.page && cur?.spoken === now?.spoken ? cur : now));
      // The line is over and its hang time is up: stop.
      if (!live.current && now === null) {
        setLine((l) => (l === line ? null : l));
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [line]);

  const page = line && at ? line.pages[at.page] : null;
  if (!line || !at || !page || at.spoken === 0) return null;
  return (
    <div key={`${line.id}-${at.page}`} style={{ animation: "fade-up 220ms cubic-bezier(0.2, 0.9, 0.3, 1) both" }}>
      {/* No box: her blue, with a white outline so it reads over the webcam */}
      <p
        className="text-center font-pop font-medium leading-[1.4]"
        style={{
          fontSize: size,
          color: neon ? "#f3faff" : "var(--color-tip-deep)",
          WebkitTextStroke: neon ? undefined : `${Math.round((size * 3) / 20)}px #FFFFFF`,
          fontStyle: neon ? "italic" : undefined,
          paintOrder: "stroke fill",
          filter: "drop-shadow(0 2px 6px rgb(35 37 42 / 35%))",
        }}
      >
        {page.words.slice(0, at.spoken).map((w, i) => (
          <span key={i} style={{ animation: "word-in 140ms ease-out both" }}>
            {i > 0 ? " " : ""}
            {w.text}
          </span>
        ))}
      </p>
    </div>
  );
}
