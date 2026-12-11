/** Background music: which loop plays for each part of the stream. */

import type { GameView } from "./types";
import { winChance } from "./material";

export const MUSIC_TRACKS = ["intro", "lobby", "playing", "winning"] as const;
export type MusicTrack = (typeof MUSIC_TRACKS)[number];

export const TRACK_INFO: Record<MusicTrack, { label: string; title: string; src: string }> = {
  intro: { label: "Intro", title: "Teasing the Final Boss", src: "/music/Teasing_the_Final_Boss.mp3" },
  lobby: { label: "Lobby", title: "Tea and High Scores", src: "/music/Tea_and_High_Scores.mp3" },
  playing: { label: "Playing", title: "Victory Screen Grin", src: "/music/Victory_Screen_Grin.mp3" },
  winning: { label: "Winning", title: "Checkmate in Pink", src: "/music/Checkmate_in_Pink.mp3" },
};

/** "auto" follows the game; a track name holds that track until the admin changes it. */
export type MusicPick = "auto" | MusicTrack;

export interface MusicView {
  on: boolean;
  /** 0–100. */
  volume: number;
  pick: MusicPick;
  /** The track playing now (worked out on the server). */
  now: MusicTrack;
  /** Game sound effects (moves, captures, check, the result), 0–100; 0 = off. */
  sfx: number;
}

/** Her winning chance to switch to the winning music (about +3 pawns)… */
export const WINNING_ENTER = 0.75;
/** …and to switch back (about +1.7 pawns), so the music doesn't flip back and forth on small swings. */
export const WINNING_LEAVE = 0.65;

const isLive = (g: GameView) => g.status === "created" || g.status === "started";

/** Trixie's winning chance now (0–1), or undefined before her first evaluation. */
function herChance(game: GameView): number | undefined {
  if (game.mate !== undefined && game.mate !== 0) {
    const whiteMates = game.mate > 0;
    return whiteMates === (game.trixieColor === "white") ? 1 : 0;
  }
  const cp = game.evalCp ?? game.evalHistory?.at(-1)?.cp;
  return cp === undefined ? undefined : winChance(cp, game.trixieColor);
}

/** The track "auto" plays: lobby between games, playing during one, winning when she's clearly ahead. */
export function autoTrack(game: GameView | null, previous: MusicTrack): MusicTrack {
  if (!game || !isLive(game)) return "lobby";
  const p = herChance(game);
  if (p === undefined) return "playing";
  const threshold = previous === "winning" ? WINNING_LEAVE : WINNING_ENTER;
  return p >= threshold ? "winning" : "playing";
}

export function resolveTrack(music: Pick<MusicView, "pick" | "now">, game: GameView | null): MusicTrack {
  return music.pick === "auto" ? autoTrack(game, music.now) : music.pick;
}
