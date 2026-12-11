"use client";

import { useEffect, useRef, useState } from "react";
import { cueTimes, frameAt } from "@/shared/review-board";
import type { ReviewFrame, ReviewView, Speech } from "@/shared/types";
import { lineTiming } from "@/shared/voice";

/** How often the board checks whether the next position is due (ms). */
const TICK_MS = 40;

/**
 * The position on the board during her after-game review. A step without a line plays its
 * positions one after the other from when it arrives (going through the game, sliding back); a
 * step with a line follows her voice: each position goes up as she says its words (the clock of
 * the audio, or of the subtitle when there's no voice), and the last one stays after she's done.
 */
export function useReviewFrame(review: ReviewView | null, speaking: Speech | null, clock: (() => number | null) | undefined): ReviewFrame | null {
  const [shown, setShown] = useState<{ id: string; index: number } | null>(null);
  const started = useRef<{ id: string; at: number } | null>(null);
  /** Her line for this step: when we first saw it, so a line without audio has a clock too. */
  const line = useRef<{ reviewId: string; speechId: string; seenAt: number } | null>(null);

  useEffect(() => {
    if (!review) return;
    if (started.current?.id !== review.id) started.current = { id: review.id, at: performance.now() };
    const startedAt = started.current.at;
    const tick = () => {
      let elapsed: number;
      let cues: (number | null)[] = [];
      if (review.speech) {
        if (speaking?.boardKey === review.speech) {
          if (line.current?.speechId !== speaking.id) line.current = { reviewId: review.id, speechId: speaking.id, seenAt: performance.now() };
          const c = clock?.();
          // With audio: its clock (null until it plays). Without: since the line came up.
          elapsed = clock ? (c ?? -1) : performance.now() - line.current.seenAt;
          cues = cueTimes(review.frames, lineTiming(speaking));
        } else {
          // Said and done: the last position stays. Not said yet: the first.
          elapsed = line.current?.reviewId === review.id ? Number.POSITIVE_INFINITY : -1;
        }
      } else elapsed = performance.now() - startedAt;
      const index = frameAt(review.frames, review.gapMs, elapsed, cues);
      setShown((s) => (s && s.id === review.id && s.index === index ? s : { id: review.id, index }));
    };
    tick();
    if (review.frames.length < 2) return;
    const timer = setInterval(tick, TICK_MS);
    return () => clearInterval(timer);
  }, [review, speaking, clock]);

  if (!review) return null;
  const index = shown?.id === review.id ? shown.index : 0;
  return review.frames[Math.min(index, review.frames.length - 1)] ?? null;
}
