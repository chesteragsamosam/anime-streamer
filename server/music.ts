import { MUSIC_TRACKS, resolveTrack, type MusicPick, type MusicView } from "../shared/music";
import { store } from "./store";
import { log } from "./log";

/** Keeps `music.now` in step with the game: lobby → playing → winning, or the track the admin picked. */
export function startMusic() {
  const refresh = () => {
    const { music, game } = store.state;
    const now = resolveTrack(music, game);
    if (now !== music.now) store.setMusic({ now });
  };
  store.on("change", refresh);
  refresh();
}

const isPick = (v: unknown): v is MusicPick => v === "auto" || (MUSIC_TRACKS as readonly unknown[]).includes(v);

/** Applies a dashboard change; ignores anything malformed. */
export function updateMusic(patch: unknown) {
  if (!patch || typeof patch !== "object") return;
  const p = patch as Record<string, unknown>;
  const next: Partial<MusicView> = {};
  if (typeof p.on === "boolean") next.on = p.on;
  if (typeof p.volume === "number" && Number.isFinite(p.volume)) next.volume = Math.round(Math.max(0, Math.min(100, p.volume)));
  if (typeof p.sfx === "number" && Number.isFinite(p.sfx)) next.sfx = Math.round(Math.max(0, Math.min(100, p.sfx)));
  if (isPick(p.pick)) {
    next.pick = p.pick;
    next.now = resolveTrack({ pick: p.pick, now: store.state.music.now }, store.state.game);
    log.info("music", p.pick === "auto" ? "Music follows the game" : `Music held on ${p.pick}`);
  }
  if (Object.keys(next).length) store.setMusic(next);
}
