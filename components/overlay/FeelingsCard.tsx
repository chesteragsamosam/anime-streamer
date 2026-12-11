"use client";

import { useEffect, useState } from "react";
import type { GameView } from "@/shared/types";
import { readFeeling, type FeelingKey } from "@/shared/feelings";
import { Chibi, type ChibiName } from "./Chibi";

const BLUE = "#3D97E0";
const DEEP = "#1F6FB8";
const INK = "#23252A";
const GREY = "#5A606B";
const RED = "#D93A40";

/** The word and chibi face for each feeling, how fast her heart beats (beats a minute), and its colour. */
const FEELINGS: Record<FeelingKey, { word: string; face: ChibiName; bpm: number; color: string }> = {
  overTheMoon: { word: "Over the moon", face: "hearts", bpm: 70, color: BLUE },
  happy: { word: "Happy", face: "singing", bpm: 76, color: BLUE },
  hopeful: { word: "Hopeful", face: "starry", bpm: 84, color: DEEP },
  thinkingHard: { word: "Thinking hard", face: "curious", bpm: 96, color: INK },
  worried: { word: "Worried", face: "nervous", bpm: 116, color: GREY },
  scared: { word: "Scared", face: "shocked", bpm: 138, color: RED },
  holdingOn: { word: "Holding on", face: "flustered", bpm: 160, color: RED },
  waiting: { word: "Getting ready", face: "sleepy", bpm: 64, color: DEEP },
  starting: { word: "Excited", face: "wink", bpm: 90, color: DEEP },
  won: { word: "Overjoyed", face: "grin", bpm: 100, color: BLUE },
  lost: { word: "A little sad", face: "crying", bpm: 80, color: GREY },
  tied: { word: "Relieved", face: "content", bpm: 74, color: INK },
  cancelled: { word: "Puzzled", face: "deadpan", bpm: 72, color: GREY },
  goodNews: { word: "Surprised!", face: "smug", bpm: 120, color: BLUE },
  badNews: { word: "Shocked!", face: "dizzy", bpm: 140, color: RED },
  rushing: { word: "In a hurry", face: "pouting", bpm: 150, color: RED },
};

/** Re-reads the time every second while a game is on, so "In a hurry" shows as her clock runs low. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/** How Trixie feels, as a small badge on her webcam: her chibi face, a heart that beats faster when she's nervous, and one word. */
export function FeelingBadge({ game }: { game: GameView | null }) {
  const now = useNow(game?.status === "started");
  const feeling = FEELINGS[readFeeling(game, now).key];

  return (
    <div
      className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-4"
      style={{ background: "rgb(255 255 255 / 92%)", boxShadow: "0 0 0 2px #CFE6FA, 0 4px 16px rgb(35 37 42 / 22%)", backdropFilter: "blur(4px)" }}
    >
      <span className="relative">
        <Chibi key={feeling.face} name={feeling.face} size={52} round={0.5} style={{ boxShadow: "0 0 0 2px #FFFFFF", animation: "pop-in 320ms cubic-bezier(0.2, 1.4, 0.4, 1) both" }} />
        {/* Her heart, beating faster when she's nervous */}
        <svg
          viewBox="0 0 24 24"
          width="22"
          height="22"
          aria-hidden
          className="absolute -bottom-1 -right-1"
          style={{ animation: `heartbeat ${(60 / feeling.bpm).toFixed(2)}s ease-in-out infinite`, transformOrigin: "center", filter: "drop-shadow(0 0 2px #FFFFFF) drop-shadow(0 0 1px #FFFFFF)" }}
        >
          <path
            d="M12 21s-7.5-4.6-9.6-9.3C.9 8.3 3 4.5 6.7 4.5c2.1 0 3.6 1.2 4.3 2.4.2.3.6.3.8 0 .7-1.2 2.2-2.4 4.3-2.4 3.7 0 5.8 3.8 4.3 7.2C19.5 16.4 12 21 12 21z"
            fill={feeling.color}
          />
        </svg>
      </span>
      <span
        key={feeling.word}
        className="font-pop text-[21px] font-bold leading-none"
        style={{ color: feeling.color, animation: "fade-up 300ms cubic-bezier(0.2, 0.9, 0.3, 1) both" }}
      >
        {feeling.word}
      </span>
    </div>
  );
}
