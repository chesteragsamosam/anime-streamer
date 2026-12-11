"use client";

import { useEffect, useRef } from "react";
import type { GameView } from "@/shared/types";
import { gameSounds, lowTime, SFX, SFX_DIR, type GameSound } from "@/shared/game-sounds";

/**
 * The game's sound effects: the wooden-set MP3s in public/sounds/chess (`pnpm sfx` makes them), a
 * random take each time; a sound without a file is made in the browser instead (Web Audio: a wooden
 * knock for a move, a heavier one for a capture, a ping for check, chimes for the start and the
 * result). Renders nothing.
 */
export function GameSounds({ game, volume, enabled }: { game: GameView | null | undefined; volume: number; enabled: boolean }) {
  const prev = useRef<GameView | null | undefined>(undefined);
  const ctx = useRef<AudioContext | null>(null);
  // A closed context stays silent forever (React's dev double-mount closes the first one): make a new one.
  const audio = () => {
    if (!ctx.current || ctx.current.state === "closed") ctx.current = new AudioContext();
    return ctx.current;
  };
  const level = useRef(volume);
  level.current = volume;
  const files = useRef(new Map<GameSound, AudioBuffer[]>());

  // Load the MP3s once; a missing or broken one just leaves that sound to the fallback.
  useEffect(() => {
    if (!enabled) return;
    const ac = audio();
    let gone = false;
    for (const s of SFX) {
      void fetch(`${SFX_DIR}/${s.file}`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((data) => ac.decodeAudioData(data))
        .then((buf) => {
          if (gone) return;
          files.current.set(s.sound, [...(files.current.get(s.sound) ?? []), buf]);
        })
        .catch(() => {});
    }
    // A normal browser tab keeps sound off until the first click or key press (OBS doesn't).
    const unblock = () => void audio().resume().catch(() => {});
    window.addEventListener("pointerdown", unblock);
    window.addEventListener("keydown", unblock);
    return () => {
      gone = true;
      window.removeEventListener("pointerdown", unblock);
      window.removeEventListener("keydown", unblock);
    };
  }, [enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const before = prev.current;
    prev.current = game;
    // The first state after loading is where we are, not something that just happened.
    if (before === undefined || !enabled || level.current <= 0) return;
    const sounds: GameSound[] = [...gameSounds(before, game), ...(lowTime(before, game) ? (["lowTime"] as const) : [])];
    if (!sounds.length) return;
    const ac = audio();
    if (ac.state === "suspended") void ac.resume().catch(() => {});
    // Square the slider so it feels even, like the music.
    const gain = (level.current / 100) ** 2;
    sounds.forEach((s, i) => {
      const at = ac.currentTime + 0.02 + i * 0.12;
      const takes = files.current.get(s);
      if (takes?.length) playFile(ac, takes[Math.floor(Math.random() * takes.length)], gain, at);
      else play(ac, s, gain, at);
    });
  }, [game, enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () => () => {
      void ctx.current?.close().catch(() => {});
      ctx.current = null;
    },
    [],
  );
  return null;
}

/** One of the MP3 takes. */
function playFile(ac: AudioContext, buffer: AudioBuffer, volume: number, at: number) {
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const g = ac.createGain();
  g.gain.value = volume;
  src.connect(g).connect(ac.destination);
  src.start(at);
}

/** A short burst of noise through a band filter, with a low thump under it: a piece set on wood. */
function knock(ac: AudioContext, out: AudioNode, at: number, { freq, decay, body, gain }: { freq: number; decay: number; body: number; gain: number }) {
  const len = Math.ceil(ac.sampleRate * decay);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  const noise = ac.createBufferSource();
  noise.buffer = buf;
  const band = ac.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = freq;
  band.Q.value = 1.4;
  const ng = ac.createGain();
  ng.gain.value = gain;
  noise.connect(band).connect(ng).connect(out);
  noise.start(at);

  const thump = ac.createOscillator();
  thump.type = "sine";
  thump.frequency.setValueAtTime(body, at);
  thump.frequency.exponentialRampToValueAtTime(body * 0.6, at + decay * 1.5);
  const tg = ac.createGain();
  tg.gain.setValueAtTime(gain * 0.9, at);
  tg.gain.exponentialRampToValueAtTime(0.0001, at + decay * 1.5);
  thump.connect(tg).connect(out);
  thump.start(at);
  thump.stop(at + decay * 1.5 + 0.02);
}

/** Soft bell notes, one after another. */
function chime(ac: AudioContext, out: AudioNode, at: number, notes: number[], { step = 0.11, length = 0.45, gain = 0.35, type = "triangle" as OscillatorType } = {}) {
  notes.forEach((f, i) => {
    const t = at + i * step;
    const osc = ac.createOscillator();
    osc.type = type;
    osc.frequency.value = f;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(g).connect(out);
    osc.start(t);
    osc.stop(t + length + 0.02);
  });
}

function play(ac: AudioContext, sound: GameSound, volume: number, at: number) {
  const out = ac.createGain();
  out.gain.value = volume;
  out.connect(ac.destination);
  switch (sound) {
    case "move":
      return knock(ac, out, at, { freq: 1900, decay: 0.05, body: 210, gain: 0.9 });
    case "capture":
      knock(ac, out, at, { freq: 1300, decay: 0.07, body: 170, gain: 1 });
      return knock(ac, out, at + 0.018, { freq: 2800, decay: 0.05, body: 260, gain: 0.7 });
    case "castle":
      knock(ac, out, at, { freq: 1900, decay: 0.05, body: 210, gain: 0.85 });
      return knock(ac, out, at + 0.1, { freq: 1700, decay: 0.05, body: 190, gain: 0.85 });
    case "check":
      knock(ac, out, at, { freq: 1900, decay: 0.05, body: 210, gain: 0.9 });
      return chime(ac, out, at + 0.03, [1318], { length: 0.3, gain: 0.25, type: "sine" });
    case "promote":
      knock(ac, out, at, { freq: 1900, decay: 0.05, body: 210, gain: 0.9 });
      return chime(ac, out, at + 0.05, [880, 1318], { step: 0.09, length: 0.35, gain: 0.25 });
    case "start":
      return chime(ac, out, at, [659, 988], { step: 0.14, length: 0.6, gain: 0.3 });
    case "lowTime":
      return chime(ac, out, at, [1047, 1047, 1047], { step: 0.16, length: 0.1, gain: 0.18, type: "square" });
    case "win":
      return chime(ac, out, at, [523, 659, 784, 1047], { step: 0.12, length: 0.7, gain: 0.3 });
    case "loss":
      return chime(ac, out, at, [523, 440, 349], { step: 0.18, length: 0.7, gain: 0.25, type: "sine" });
    case "draw":
      return chime(ac, out, at, [587, 587], { step: 0.2, length: 0.5, gain: 0.25 });
  }
}
