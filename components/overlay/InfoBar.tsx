"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { Speech, StreamState } from "@/shared/types";
import { infoSlides, SLIDE_MS, type InfoSlide } from "@/shared/info-bar";
import { Chibi, type ChibiName } from "./Chibi";
import { QueueTag } from "./QueueTag";

/**
 * The strip under the board (where subtitles used to be). It cycles through how to play her, this
 * stream's latest supporters and the follower goal (shared/info-bar.ts). While she answers someone
 * in chat it shows who she's answering, so the reply makes sense without subtitles.
 */
export function InfoBar({ state, speaking, boardCard }: { state: StreamState | null; speaking: Speech | null; boardCard: boolean }) {
  const slides = state ? infoSlides(state, { boardCard }) : [];
  const count = slides.length;
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (count < 2) return;
    const t = setInterval(() => setTick((n) => n + 1), SLIDE_MS);
    return () => clearInterval(t);
  }, [count]);

  // A muted reply shows nothing, like every muted line.
  const reply = speaking?.replyTo && speaking.output !== "text" ? speaking.replyTo : null;
  if (reply) {
    return (
      <Shell key={`reply-${speaking!.id}`} tag="Replying" icon="singing">
        <div className="truncate text-[15px] font-bold uppercase tracking-[0.12em] text-tip-deep">@{reply.displayName}</div>
        <p className="line-clamp-2 text-balance text-[21px] font-semibold leading-[1.2] text-jacket">{reply.text}</p>
      </Shell>
    );
  }
  if (!count) return null;
  const at = tick % count;
  const slide = slides[at];
  return (
    <Shell key={`${slide.kind}-${tick}`} tag={TAG[slide.kind]} icon={ICON[slide.kind]} timer={count > 1} dots={count > 1 ? { at, count } : undefined}>
      <Slide slide={slide} />
    </Shell>
  );
}

const TAG: Record<InfoSlide["kind"], string> = { play: "Play her", supporters: "Thank you", goal: "Goal" };
const ICON: Record<InfoSlide["kind"], ChibiName> = { play: "wink", supporters: "hearts", goal: "starry" };

function Shell({ tag, icon, timer, dots, children }: { tag: string; icon: ChibiName; timer?: boolean; dots?: { at: number; count: number }; children: ReactNode }) {
  return (
    <div
      className="panel tone-tip relative flex h-full items-center gap-5 overflow-hidden py-2 pl-3 pr-6"
      style={{ animation: "fade-up 260ms cubic-bezier(0.2, 0.9, 0.3, 1) both" }}
    >
      <span
        className="flex shrink-0 items-center gap-2.5 rounded-full py-1 pl-1 pr-4 font-pop text-[18px] font-bold tracking-wide text-jacket"
        style={{ background: "linear-gradient(135deg, #A9D6F8, #6CB4EE 55%, #3D97E0)" }}
      >
        <Chibi name={icon} size={44} round={0.5} style={{ boxShadow: "0 0 0 2px #FFFFFF" }} />
        {tag}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
      {dots && (
        <div className="absolute right-4 top-2.5 flex gap-1.5" aria-hidden>
          {Array.from({ length: dots.count }, (_, i) => (
            <span key={i} className={`h-1.5 rounded-full ${i === dots.at ? "w-4 bg-tip-bright" : "w-1.5 bg-tip-soft"}`} />
          ))}
        </div>
      )}
      {timer && (
        <span
          className="absolute bottom-0 left-0 h-[3px] w-full origin-left bg-tip"
          style={{ animation: `info-progress ${SLIDE_MS}ms linear both` }}
          aria-hidden
        />
      )}
    </div>
  );
}

const Command = ({ children }: { children: ReactNode }) => (
  <span className="whitespace-nowrap rounded-lg px-2 py-0.5 font-bold text-hair" style={{ background: "#23252A" }}>
    {children}
  </span>
);

function Slide({ slide }: { slide: InfoSlide }) {
  switch (slide.kind) {
    case "play": {
      // Line 1: the way in. Line 2: the queue, then the other way in (Lichess) when chat is the first.
      const queue = slide.current ? (
        <>
          Challenge sent to <b className="text-tip-deep">{slide.current}</b>, accept it on Lichess!
        </>
      ) : slide.next ? (
        <>
          Next up: <b className="text-tip-deep">{slide.next}</b>
          {slide.nextTag && (
            <span className="mx-1.5 inline-flex align-[-4px]">
              <QueueTag source={slide.nextTag.source} role={slide.nextTag.role} size={20} />
            </span>
          )}
          {slide.waiting > 1 && <> · {slide.waiting} waiting</>}
        </>
      ) : slide.chat ? (
        "Nobody in line yet. Be the first!"
      ) : null;
      const lichess = slide.chat && slide.account && (
        <>
          or challenge <b className="text-tip-deep">@{slide.account}</b> on Lichess
        </>
      );
      return (
        <div>
          <p className="truncate text-[22px] font-semibold leading-[1.25] text-jacket">
            {slide.chat ? (
              <>
                Type <Command>!challenge YourLichessName</Command> in chat
              </>
            ) : (
              <>
                Challenge <b className="text-tip-deep">@{slide.account}</b> on Lichess
              </>
            )}
          </p>
          {(queue || lichess) && (
            <p className="mt-1 truncate text-[16px] font-semibold text-jacket-mute">
              {queue}
              {queue && lichess && " · "}
              {lichess}
            </p>
          )}
        </div>
      );
    }
    case "supporters":
      return (
        <div className="flex min-w-0 gap-6">
          {slide.items.map((s) => (
            <div key={s.label} className="min-w-0 flex-1">
              <div className="truncate text-[12px] font-extrabold uppercase tracking-[0.14em] text-tip-deep">{s.label}</div>
              <div className="truncate font-pop text-[21px] font-bold leading-tight text-jacket">{s.name}</div>
              {s.detail && <div className="truncate text-[14px] font-semibold text-jacket-mute">{s.detail}</div>}
            </div>
          ))}
        </div>
      );
    case "goal": {
      const done = slide.current >= slide.target;
      const pct = Math.min(100, (slide.current / slide.target) * 100);
      return (
        <div>
          <div className="flex items-baseline justify-between gap-4">
            <span className="truncate text-[20px] font-bold text-jacket">{done ? `${slide.label}: reached!` : slide.label}</span>
            <span className="shrink-0 font-pop text-[22px] font-bold tabular-nums text-jacket">
              {slide.current.toLocaleString("en-US")}
              <span className="text-jacket-mute"> / {slide.target.toLocaleString("en-US")}</span>
            </span>
          </div>
          <div className="mt-2 h-3.5 overflow-hidden rounded-full bg-white/70">
            <div
              className="h-full rounded-full"
              style={{ width: `${pct}%`, background: "linear-gradient(90deg, #1F6FB8, #3D97E0 45%, #6CB4EE)" }}
            />
          </div>
        </div>
      );
    }
  }
}
