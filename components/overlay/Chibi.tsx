/* eslint-disable @next/next/no-img-element */
import type { CSSProperties } from "react";

/** Trixie's chibi stickers in /public/chibi, cut from one sheet (each with its own pastel background). */
export const CHIBI = [
  "grin", // confident grin, sparkle
  "singing", // eyes closed, singing, music notes
  "crying", // teary, holding a tissue
  "pouting", // puffed cheeks, anger mark
  "shocked", // wide-eyed panic
  "flustered", // blushing, fists up
  "sleepy", // yawning, Zzz
  "smug", // cat mouth, half-closed eyes
  "nervous", // sweat drop, wobbly mouth
  "starry", // star eyes, fists up
  "deadpan", // flat, unimpressed
  "hearts", // heart eyes
  "curious", // finger on chin, "?"
  "wink", // wink, tongue out, pointing
  "content", // eyes closed, calm smile
  "dizzy", // swirly eyes, stars
] as const;
export type ChibiName = (typeof CHIBI)[number];

/** One chibi sticker, `size` px square, with rounded corners. */
export function Chibi({ name, size, round = 0.28, style, className }: { name: ChibiName; size: number; round?: number; style?: CSSProperties; className?: string }) {
  return (
    <img
      src={`/chibi/${name}.png`}
      alt=""
      aria-hidden
      draggable={false}
      width={size}
      height={size}
      className={`shrink-0 select-none ${className ?? ""}`}
      style={{ width: size, height: size, borderRadius: size * round, ...style }}
    />
  );
}
