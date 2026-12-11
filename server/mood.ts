import { FEELING_EMOTION, readFeeling } from "../shared/feelings";
import type { Emotion, GameView } from "../shared/types";
import { store } from "./store";
import { log } from "./log";

/** Her face shouldn't flip faster than this, even in a fast game. */
export const MIN_HOLD_MS = 2_500;

/** The face that matches how the game is going for her. */
export function gameMood(game: GameView | null, nowMs: number): Emotion {
  return FEELING_EMOTION[readFeeling(game, nowMs).key];
}

/**
 * Keeps `mood` in step with the game while `moodAuto` is on.
 * A line she is speaking keeps its own emotion until it ends; then her face follows the game again.
 * Runs on every state change, plus once a second so her clock running low is noticed.
 */
export function startMood() {
  let changedAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const refresh = () => {
    const { moodAuto, speaking, game, mood } = store.state;
    if (!moodAuto || speaking) return;
    const next = gameMood(game, Date.now());
    if (next === mood) return;
    const wait = changedAt + MIN_HOLD_MS - Date.now();
    if (wait > 0) {
      timer ??= setTimeout(() => {
        timer = null;
        refresh();
      }, wait);
      return;
    }
    changedAt = Date.now();
    store.setMood(next);
  };

  store.on("change", refresh);
  setInterval(refresh, 1_000).unref();
  refresh();
}

/** Dashboard: hold one face (`emotion`), or let her face follow the game again (`"auto"`). */
export function chooseMood(choice: Emotion | "auto") {
  if (choice === "auto") {
    store.setMoodAuto(true);
    store.setMood(gameMood(store.state.game, Date.now()));
    log.info("mood", "Her face follows the game");
  } else {
    store.setMoodAuto(false);
    store.setMood(choice);
    log.info("mood", `Her face held on ${choice}`);
  }
}
