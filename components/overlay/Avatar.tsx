"use client";

import { useEffect, useMemo, useState } from "react";
import type { Emotion, Speech } from "@/shared/types";
import { mouthAt, mouthFor, timedMouthTimeline, type MouthShape } from "@/shared/lipsync";
import { lineTiming, lipSyncAlignment } from "@/shared/voice";
import { Caption } from "./Caption";

/** Each mood tints the spotlight with a shade of Trixie's blue (black would muddy the light panel). */
const MOOD: Record<Emotion, { a: string; b: string }> = {
  neutral: { a: "#6CB4EE", b: "#A9D6F8" },
  happy: { a: "#8FD0FF", b: "#6CB4EE" },
  smug: { a: "#6CB4EE", b: "#1F6FB8" },
  thinking: { a: "#3D97E0", b: "#A9D6F8" },
  shocked: { a: "#A9D6F8", b: "#3D97E0" },
  sad: { a: "#8EA6BF", b: "#6CB4EE" },
  angry: { a: "#1F6FB8", b: "#3D97E0" },
  scared: { a: "#8EA6BF", b: "#3D97E0" },
};

/** Full-frame "webcam" still of Trixie at her desk, used until the cut-out art exists. */
const WEBCAM = "/avatar/webcam.jpg";

/** Which layers exist per emotion, written by scripts/avatar/cutout.ps1. */
type Manifest = Partial<Record<string, string[]>>;
const layerUrl = (set: string, layer: string) => `/avatar/trixie_${set}_${layer}.png`;

/**
 * Trixie's portrait. With the cut-out art in /public/avatar (see its README) she is
 * built from layers: a base picture, a mouth picture that follows her words, and
 * closed eyes for blinking. Emotions without art use the neutral set; without any
 * art the overlay shows the webcam still.
 */
/** captionSize: the caption's font size in px (bigger on the vertical layout). */
export function Avatar({ emotion, speech, clock, captionSize, frameless = false }: { emotion: Emotion; speech: Speech | null; clock?: () => number | null; captionSize?: number; frameless?: boolean }) {
  const manifest = useManifest();
  const set = manifest?.[emotion]?.includes("base") ? emotion : manifest?.neutral?.includes("base") ? "neutral" : null;
  const layers = set ? (manifest?.[set] ?? []) : [];

  const shape = useMouth(speech, clock);
  const blinking = useBlink(Boolean(set));
  const mood = MOOD[emotion] ?? MOOD.neutral;
  const speaking = Boolean(speech);

  // A missing manifest (no art yet) or one without a usable set falls back to the webcam still.
  const [camBroken, setCamBroken] = useState(false);

  return (
    <div className={`relative h-full overflow-hidden ${frameless ? "" : `panel tone-tip ${speaking ? "panel-live" : ""}`}`}>
      {set ? (
        <PngTuber sets={usableSets(manifest)} set={set} mouth={mouthLayer(shape, layers)} blinking={blinking} mood={mood} frameless={frameless} />
      ) : manifest === undefined ? null : camBroken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/avatar/placeholder.svg" alt="Trixie" className="absolute inset-0 h-full w-full object-contain" />
      ) : (
        <>
          {/* Camera feed: cropped and framed on Trixie */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={WEBCAM}
            alt="Trixie"
            className="absolute inset-0 h-full w-full object-cover"
            style={{ objectPosition: "53% 50%", transform: "scale(1.12)", transformOrigin: "51% 36%" }}
            draggable={false}
            onError={() => setCamBroken(true)}
          />
          {/* Mood tint along the bottom, behind the subtitle */}
          <div
            className="absolute inset-x-0 bottom-0 h-1/3"
            style={{ background: `linear-gradient(to top, ${mood.a}66, transparent)` }}
          />
          <span className="absolute right-4 top-4 flex items-center gap-2 rounded-full bg-jacket/85 py-1 pl-2.5 pr-3 text-[13px] font-extrabold uppercase tracking-[0.16em] text-hair">
            <span className="h-2.5 w-2.5 rounded-full bg-tip" style={{ animation: "signal 1.4s ease-in-out infinite" }} />
            Cam
          </span>
        </>
      )}
      {/* What she's saying, word by word with her mouth */}
      {!frameless && <div className="absolute inset-x-4 bottom-4 flex justify-center">
        <Caption speech={speech} clock={clock} size={captionSize} />
      </div>}
    </div>
  );
}

/** Loads the layer list once. undefined while loading, null when there is no art. */
function useManifest(): Manifest | null | undefined {
  const [manifest, setManifest] = useState<Manifest | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    fetch("/avatar/manifest.json", { cache: "no-cache" })
      .then((r) => (r.ok ? (r.json() as Promise<Manifest>) : null))
      .catch(() => null)
      .then((m) => {
        if (!live) return;
        setManifest(m);
        // Warm the cache so mouth and blink swaps never wait on the network.
        for (const [set, layers] of Object.entries(m ?? {})) for (const l of layers ?? []) new Image().src = layerUrl(set, l);
      });
    return () => {
      live = false;
    };
  }, []);
  return manifest;
}

/** The mouth shape for this moment of the current line, following its timing. */
const legacyMouthFor = (chars: string[], index: number) => mouthFor(chars[index]);
function useMouth(speech: Speech | null, clock?: () => number | null): MouthShape {
  return useTimedMouth(speech, clock, legacyMouthFor);
}

export function useTimedMouth<S extends string>(
  speech: Speech | null, clock: (() => number | null) | undefined, shapeAt: (chars: string[], index: number) => S,
): S | "closed" {
  const [shape, setShape] = useState<S | "closed">("closed");
  const frames = useMemo(() => {
    if (!speech) return [];
    // Spoken letters plus laughs, gasps and sighs; silent direction tags are left out.
    return timedMouthTimeline(lipSyncAlignment(lineTiming(speech)), shapeAt);
  }, [speech?.id, speech?.alignment, speech?.script, speech?.text, speech?.durationMs, shapeAt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!frames.length) {
      setShape("closed");
      return;
    }
    // With real audio, follow its playback position (closed until it starts); otherwise the wall clock.
    const start = performance.now();
    let raf = 0;
    const tick = () => {
      const t = clock ? clock() : performance.now() - start;
      setShape(t === null ? "closed" : mouthAt(frames, t));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [frames, clock]);
  return shape;
}

/** Natural blinking: every few seconds, sometimes twice in a row. */
export function useBlink(enabled: boolean): boolean {
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let t: ReturnType<typeof setTimeout>;
    const blink = (thenAgain: boolean) => {
      setClosed(true);
      t = setTimeout(() => {
        setClosed(false);
        t = setTimeout(thenAgain ? () => blink(false) : wait, thenAgain ? 180 : 0);
      }, 130);
    };
    const wait = () => {
      t = setTimeout(() => blink(Math.random() < 0.2), 2_500 + Math.random() * 3_500);
    };
    wait();
    return () => clearTimeout(t);
  }, [enabled]);
  return closed;
}

/** The mouth picture to show, or null for the base (closed) mouth. Missing shapes use the nearest one there is. */
function mouthLayer(shape: MouthShape, layers: string[]): string | null {
  if (shape === "closed") return null;
  const order: Record<Exclude<MouthShape, "closed">, string[]> = {
    small: ["small", "wide", "round"],
    wide: ["wide", "small", "round"],
    round: ["round", "small", "wide"],
  };
  const found = order[shape].find((s) => layers.includes(`mouth_${s}`));
  return found ? `mouth_${found}` : null;
}

/** The room behind her cut-out art. */
const ROOM = "/avatar/room.jpg";

/** Size of the cut-out pictures (head to chest), so the layers line up. */
const ART_W = 832;
const ART_H = 800;

/** Every emotion that has a base picture, with its layers. */
function usableSets(manifest: Manifest | null | undefined): [string, string[]][] {
  return Object.entries(manifest ?? {}).filter((e): e is [string, string[]] => Boolean(e[1]?.includes("base")));
}

/**
 * Layered cut-out art in front of her room. Every emotion's pictures stay mounted and
 * only the current one is visible, so a new face, mouth or blink appears on the very
 * next frame: no fade, no movement, no image loading in between.
 */
function PngTuber({
  sets,
  set,
  mouth,
  blinking,
  mood,
  frameless,
}: {
  sets: [string, string[]][];
  set: string;
  mouth: string | null;
  blinking: boolean;
  mood: { a: string; b: string };
  frameless: boolean;
}) {
  return (
    <>
      {/* Center the gaming chair behind her shoulders */}
      {!frameless && <div
        className="absolute inset-0"
        style={{ backgroundImage: `url(${ROOM})`, backgroundSize: "cover", backgroundPosition: "center top" }}
        aria-hidden
      />}
      {/* Soft mood-coloured glow behind her, so she stands out from the dark chair */}
      <div
        className="absolute inset-0"
        style={{ background: `radial-gradient(42% 48% at 50% 46%, ${mood.a}40, transparent 72%), linear-gradient(to top, ${mood.a}33, transparent 35%)` }}
        aria-hidden
      />
      {/* Trixie: only slow breathing moves her body; talking shows in her mouth, not by bouncing. */}
      <div
        className="absolute inset-x-0 top-1"
        style={{ aspectRatio: `${ART_W} / ${ART_H}`, animation: "breathe 3.6s ease-in-out infinite" }}
      >
        {sets.map(([name, layers]) => {
          const shown = name === set;
          return (
            // Each layer hides itself: a child set to "visible" would show through a hidden parent.
            <div key={name} className="absolute inset-0" aria-hidden={!shown}>
              <Layer src={layerUrl(name, "base")} alt={shown ? "Trixie" : ""} hidden={!shown} />
              {layers
                .filter((l) => l.startsWith("mouth_"))
                .map((m) => (
                  <Layer key={m} src={layerUrl(name, m)} hidden={!shown || m !== mouth} />
                ))}
              {layers.includes("eyes_closed") && <Layer src={layerUrl(name, "eyes_closed")} hidden={!shown || !blinking} />}
            </div>
          );
        })}
      </div>
    </>
  );
}

function Layer({ src, alt = "", hidden = false }: { src: string; alt?: string; hidden?: boolean }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      aria-hidden={alt ? undefined : true}
      className="absolute inset-0 h-full w-full select-none"
      style={{ visibility: hidden ? "hidden" : "visible" }}
      draggable={false}
    />
  );
}
