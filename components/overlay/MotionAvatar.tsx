"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { motionMouthFor, motionPose, type Pose } from "@/shared/trixie-motion";
import type { Emotion, Speech } from "@/shared/types";
import { Avatar, useBlink, useTimedMouth } from "./Avatar";
import css from "./MotionAvatar.module.css";
import { MotionMouth } from "./MotionMouth";

const ATLAS = "/trixie-motion/sprites.png";
const slots: Record<Pose, number> = { rest: 0, board: 1, tactic: 3, explain: 5 };
const tile = (cell: number): CSSProperties => ({ backgroundPosition: `${(cell % 3) * 50}% ${Math.floor(cell / 3) * 100}%` });

type Props = { emotion: Emotion; speech: Speech | null; onMove: boolean; reviewKey?: string; clock?: () => number | null };

export function MotionAvatar(props: Props) {
  const [asset, setAsset] = useState<"waiting" | "loaded" | "failed">("waiting");
  useEffect(() => {
    const img = new Image();
    img.onload = () => setAsset(img.naturalWidth === 1536 && img.naturalHeight === 1024 ? "loaded" : "failed");
    img.onerror = () => setAsset("failed");
    img.src = ATLAS;
    return () => { img.onload = img.onerror = null; };
  }, []);

  if (asset === "waiting") return null;
  if (asset === "failed") return <Avatar frameless emotion={props.emotion} speech={props.speech?.output === "text" ? null : props.speech} clock={props.clock} />;
  return <SpriteActor {...props} />;
}

/** Co-registered black-coat poses. CSS eases the seated shift between poses. */
function SpriteActor({ emotion, speech, onMove, reviewKey, clock }: Props) {
  const audible = speech?.output === "text" ? null : speech;
  const mouth = useTimedMouth(audible, clock, motionMouthFor);
  const blinking = useBlink(true);
  const gesturingId = reviewKey && audible?.boardKey === reviewKey && !audible.replyTo ? audible.id : null;
  const [gesture, setGesture] = useState<{ id: string; elapsed: number } | null>(null);

  useEffect(() => {
    if (!gesturingId) return;
    let frame = 0;
    const start = performance.now();
    const tick = () => {
      const elapsed = clock ? clock() : performance.now() - start;
      const active = elapsed !== null && elapsed >= 160 && elapsed < 1420;
      setGesture((old) => active ? (old?.id === gesturingId ? old : { id: gesturingId, elapsed }) : old ? null : old);
      if (elapsed === null || elapsed < 1420) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [gesturingId, clock]);

  const pose = motionPose({ emotion, onMove, speech, reviewKey, elapsed: gesture?.id === gesturingId ? gesture.elapsed : null });
  const cell = pose === "board" && blinking ? 2 : slots[pose];
  return <div className={css.camera} role="img" aria-label="Trixie" data-motion-pose={pose} data-mouth={mouth}>
    <div className={css.actor}>
      <div className={css.tile} style={tile(cell)} />
      {audible && (pose === "rest" || pose === "explain") && <MotionMouth className={css.mouth} shape={mouth} />}
    </div>
  </div>;
}
