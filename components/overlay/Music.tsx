"use client";

import { useEffect, useRef } from "react";
import { MUSIC_TRACKS, TRACK_INFO, type MusicTrack, type MusicView } from "@/shared/music";

/** Time for a full crossfade between two tracks. */
const FADE_MS = 2_000;
/** Music level while Trixie talks (about −7 dB). */
const DUCK = 0.45;
/** How fast the music dips when she starts talking, and comes back after. */
const DUCK_DOWN_MS = 300;
const DUCK_UP_MS = 900;
const TICK_MS = 50;

/**
 * Plays the background music. Renders nothing: one looping <audio> per track, faded in and out
 * by volume. A track that fades out is paused, not rewound, so it picks up where it left off.
 */
export function MusicPlayer({ music, talking, enabled }: { music: MusicView | undefined; talking: boolean; enabled: boolean }) {
  const latest = useRef({ music, talking });
  latest.current = { music, talking };

  useEffect(() => {
    if (!enabled) return;
    const players = new Map<MusicTrack, HTMLAudioElement>();
    let blocked = false;

    const player = (track: MusicTrack) => {
      let a = players.get(track);
      if (!a) {
        a = new Audio(TRACK_INFO[track].src);
        a.loop = true;
        a.preload = "auto";
        a.volume = 0;
        players.set(track, a);
      }
      return a;
    };

    const start = (a: HTMLAudioElement) => {
      a.play().catch(() => {
        // A normal browser tab blocks sound until you click it; OBS doesn't.
        blocked = true;
      });
    };

    // Browsers allow sound after the first click or key press; the next tick starts it.
    const unblock = () => {
      blocked = false;
    };
    window.addEventListener("pointerdown", unblock);
    window.addEventListener("keydown", unblock);

    // Each track's fade (0–1) and the shared duck gain move separately, so a crossfade takes
    // FADE_MS at any volume and ducking reacts quickly.
    const fades = new Map<MusicTrack, number>();
    let duck = 1;
    const approach = (v: number, target: number, step: number) =>
      v < target ? Math.min(target, v + step) : Math.max(target, v - step);

    const timer = setInterval(() => {
      const { music: m, talking: t } = latest.current;
      const on = Boolean(m?.on && m.volume > 0);
      // Square the slider so it feels even: 50 sounds about half as loud as 100.
      const base = m ? (m.volume / 100) ** 2 : 0;
      duck = approach(duck, t ? DUCK : 1, TICK_MS / (t ? DUCK_DOWN_MS : DUCK_UP_MS));

      for (const track of MUSIC_TRACKS) {
        const wanted = on && m?.now === track ? 1 : 0;
        const fade = approach(fades.get(track) ?? 0, wanted, TICK_MS / FADE_MS);
        fades.set(track, fade);
        const a = fade > 0 ? player(track) : players.get(track);
        if (!a) continue;
        a.volume = Math.min(1, fade * base * duck);
        if (fade > 0 && a.paused && !blocked) start(a);
        if (fade === 0 && !a.paused) a.pause();
      }
    }, TICK_MS);

    return () => {
      clearInterval(timer);
      window.removeEventListener("pointerdown", unblock);
      window.removeEventListener("keydown", unblock);
      for (const a of players.values()) {
        a.pause();
        a.src = "";
      }
    };
  }, [enabled]);

  return null;
}
