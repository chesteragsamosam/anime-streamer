"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { Announcement } from "@/shared/types";

/** Scroll speed for text that doesn't fit, in px per second. */
const SCROLL_PX_S = 70;
/** Space between the end of the text and its next pass. */
const GAP_PX = 96;

/** The announcement bar in the top bar. Text that fits sits still; longer text scrolls by. */
export function AnnouncementBar({ announcement, large = false }: { announcement: Announcement | undefined; large?: boolean }) {
  const textSize = large ? "text-[32px]" : "text-[22px]";
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const [scrollPx, setScrollPx] = useState(0);
  const text = announcement?.on ? announcement.text.trim() : "";

  useLayoutEffect(() => {
    const measure = () => {
      const b = box.current;
      const l = line.current;
      if (!b || !l) return;
      setScrollPx(l.scrollWidth > b.clientWidth ? l.scrollWidth + GAP_PX : 0);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, [text]);

  if (!text) return null;
  return (
    <div key={text} className="panel tone-tip flex h-full min-w-0 flex-1 items-center gap-3 pl-2 pr-4" style={{ animation: "fade-up 300ms cubic-bezier(0.2, 0.9, 0.3, 1) both" }}>
      <span
        className={`flex shrink-0 items-center justify-center rounded-[14px] text-jacket ${large ? "h-14 w-14" : "h-10 w-10"}`}
        style={{ background: "linear-gradient(135deg, #A9D6F8, #6CB4EE 55%, #3D97E0)" }}
      >
        <svg viewBox="0 0 24 24" width={large ? 28 : 20} height={large ? 28 : 20} aria-hidden>
          <path d="M3 10v4a1 1 0 0 0 1 1h2l5 4V5L6 9H4a1 1 0 0 0-1 1zm13.5 2a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z" fill="currentColor" />
        </svg>
      </span>
      <div ref={box} className="relative min-w-0 flex-1 overflow-hidden" style={scrollPx ? { maskImage: "linear-gradient(90deg, transparent, #000 4%, #000 96%, transparent)" } : undefined}>
        <div
          className="flex w-max whitespace-nowrap"
          style={scrollPx ? { animation: `ticker ${(scrollPx / SCROLL_PX_S).toFixed(1)}s linear infinite`, ["--ticker" as string]: `-${scrollPx}px` } : undefined}
        >
          <span ref={line} className={`${textSize} font-semibold text-jacket`}>
            {text}
          </span>
          {scrollPx > 0 && (
            <span className={`${textSize} font-semibold text-jacket`} style={{ paddingLeft: GAP_PX }} aria-hidden>
              {text}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
