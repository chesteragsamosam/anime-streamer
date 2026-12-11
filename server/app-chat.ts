import { randomUUID } from "node:crypto";
import { store } from "./store";

const MAX = 500;

/**
 * Trixie's written replies (!commands, the viewer queue) go only to the overlay's chat feed,
 * never to YouTube or Twitch: posting there costs YouTube quota and needs more permissions.
 */
export function trixieSays(text: string) {
  const clean = text.replace(/\s+/g, " ").trim().slice(0, MAX);
  if (!clean) return;
  store.addChat({ id: randomUUID(), user: "trixie", displayName: "Trixie", text: clean, badges: ["trixie"], platform: "app", ts: Date.now() });
}
