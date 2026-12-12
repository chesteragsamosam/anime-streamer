import { useId } from "react";
import type { MotionMouthShape } from "@/shared/trixie-motion";

/** Drawn on the approved black-coat atlas's 512px face registration. No stretching. */
export function MotionMouth({ shape, className }: { shape: MotionMouthShape; className: string }) {
  const id = useId();
  return <svg className={className} viewBox="0 0 512 512" data-drawn-mouth={shape} aria-hidden>
    <defs>
      <radialGradient id={id + "-skin"}>
        <stop offset="69%" stopColor="#ead3de" />
        <stop offset="100%" stopColor="#ead3de" stopOpacity="0" />
      </radialGradient>
      <linearGradient id={id + "-mouth"} x2="0%" y2="100%">
        <stop stopColor="#3f2631"/>
        <stop offset="71%" stopColor="#9a586d"/>
        <stop offset="100%" stopColor="#be7d91"/>
      </linearGradient>
    </defs>
    <ellipse cx="273" cy="253" rx="32" ry="22" fill={`url(#${id}-skin)`} />
    <g fill={`url(#${id}-mouth)`} stroke="#76505f" strokeWidth=".6">
      {shape === "closed" && <path d="M253 251Q264 253 275 250Q285 249 292 246Q288 251 275 252Q262 254 253 252Z" fill="#774e60" stroke="none"/>}
      {shape === "small" && <path d="M258 252Q266 249 271 249Q280 247 286 249Q283 255 277 257Q268 260 258 252Z"/>}
      {shape === "wide" && <>
        <path d="M254 251Q270 245 287 248Q284 262 274 266Q263 268 254 251Z"/>
        <path d="M258 251Q271 247 284 249L282 251Q271 249 260 253Z" fill="#efdae3" stroke="none"/>
        <path d="M263 260Q272 255 281 260Q274 270 263 260Z" fill="#c5899b" stroke="none"/>
      </>}
      {shape === "round" && <>
        <path d="M263 253Q264 247 272 247Q282 246 283 255Q284 263 277 266Q266 269 263 260Z"/>
        <path d="M266 260Q273 257 281 260Q276 267 269 264Z" fill="#c5899b" stroke="none"/>
      </>}
      {shape === "teeth" && <>
        <path d="M255 251Q270 248 289 247Q287 251 283 252Q269 259 255 252Z"/>
        <path d="M259 250Q274 248 285 248L281 252Q268 255 260 252Z" fill="#f2dce5" stroke="none"/>
        <path d="M262 254Q274 253 280 252Q272 258 262 254Z" fill="#ad697e" stroke="none"/>
      </>}
      {shape === "spread" && <>
        <path d="M251 251Q266 250 277 250Q288 249 294 246Q291 252 282 254Q264 258 251 251Z"/>
        <path d="M256 251Q270 250 282 250L289 248Q285 252 280 252Q268 254 256 251Z" fill="#eedbe4" stroke="none"/>
      </>}
    </g>
  </svg>;
}
