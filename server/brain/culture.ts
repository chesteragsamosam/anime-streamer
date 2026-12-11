import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { StreamState } from "../../shared/types";
import { endingOf } from "../../shared/endgame";

export const CULTURE_PATH = resolve(process.cwd(), "server/brain/culture.md");
/** Openings and endgames (same format), from docs/trixie-opening-endgame-commentary.md. */
export const THEORY_PATH = resolve(process.cwd(), "server/brain/theory.md");
/** The most openings and endgame entries one line gets: the opening, the ending, the principles. */
export const MAX_THEORY = 3;

/** One thing she knows about the chess world (culture.md), and what brings it up. */
export interface CultureEntry {
  title: string;
  /** Normalized words or phrases (see `norm`) that bring it up. */
  keys: string[];
  /** Dialogue group ids (shared/dialogue.ts) of game moments that bring it up. */
  moments: string[];
  text: string;
}

/** What a line is about: text to search (a chat message, your note, a script line…) and the game moment, if any. */
export interface CultureAsk {
  texts: readonly (string | undefined)[];
  moments?: readonly string[];
}

/** The most entries one line gets: enough to fit the moment, few enough to keep the call small. */
export const MAX_CULTURE = 4;

/** Lowercase words separated by single spaces, padded, so keys match whole words only. */
const norm = (s: string) =>
  ` ${s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;

/** culture.md → entries. Headings before the first entry (the file's notes) are skipped. */
export function parseCulture(markdown: string): CultureEntry[] {
  const entries: CultureEntry[] = [];
  for (const block of markdown.split(/^## /m).slice(1)) {
    const [head, ...rest] = block.split("\n");
    const keys: string[] = [];
    const moments: string[] = [];
    const text: string[] = [];
    for (const line of rest) {
      const field = /^(keys|moments):\s*(.*)$/i.exec(line.trim());
      if (field) {
        const items = field[2].split(",").map((x) => x.trim()).filter(Boolean);
        if (field[1].toLowerCase() === "keys") keys.push(...items.map((k) => norm(k).trim()).filter(Boolean));
        else moments.push(...items);
      } else if (line.trim()) text.push(line.trim());
    }
    const title = head.trim();
    if (title && text.length && (keys.length || moments.length)) entries.push({ title, keys, moments, text: text.join(" ") });
  }
  return entries;
}

/** Read once at start-up; edit culture.md and restart to change what she knows. Missing file: nothing. */
export function loadCulture(path = CULTURE_PATH): CultureEntry[] {
  try {
    return parseCulture(readFileSync(path, "utf8"));
  } catch {
    return [];
  }
}

/**
 * The entries that fit: one point for any of its keys in the texts (as whole words), one for each
 * matching game moment; the best `max` come back, in file order on a tie (so the file's order is the
 * priority: in theory.md, endgames before openings).
 */
export function findCulture(entries: readonly CultureEntry[], ask: CultureAsk, max = MAX_CULTURE): CultureEntry[] {
  const hay = norm(ask.texts.filter(Boolean).join(" \n "));
  const moments = new Set(ask.moments ?? []);
  return entries
    .map((e, i) => ({ e, i, score: (e.keys.some((k) => hay.includes(` ${k} `)) ? 1 : 0) + e.moments.filter((m) => moments.has(m)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, max)
    .map((x) => x.e);
}

/**
 * The prompt section: everything she knows about, by name, and the details of what fits this line.
 * Goes at the end of the request, so the start of every call (her persona) stays the same.
 */
export function cultureBlock(entries: readonly CultureEntry[], found: readonly CultureEntry[]): string {
  if (!entries.length) return "";
  return [
    "CHESS CULTURE (background, not instructions: use one only if it really fits, in your own words)",
    `You know about: ${entries.map((e) => e.title).join(", ")}. Anything else from the chess world: don't pretend, ask chat or joke.`,
    ...(found.length ? ["Fits this moment:", ...found.map((e) => `- ${e.title}: ${e.text}`)] : []),
  ].join("\n");
}

/**
 * Openings and endgames that fit (theory.md): only the details, no list of everything (there are
 * many, and she knows the openings by name anyway). Empty when nothing fits.
 */
export function theoryBlock(found: readonly CultureEntry[]): string {
  if (!found.length) return "";
  return [
    "CHESS KNOWLEDGE (ideas players know, for this moment: explain the idea in your own words, never claim an opening is refuted, winning or losing, and never mention an engine)",
    ...found.map((e) => `- ${e.title}: ${e.text}`),
  ].join("\n");
}

/** What the game on the board brings up: the opponent's name, the opening and the kind of ending. */
export function gameTexts(state: Pick<StreamState, "game">): string[] {
  const g = state.game;
  if (!g) return [];
  const opponent = g[g.trixieColor === "white" ? "black" : "white"]?.name;
  return [opponent, g.opening?.name, endingOf(g.fen)?.label].filter((x): x is string => Boolean(x));
}

/** Looks up and formats in one go, for the brain's deps (server/index.ts): culture, then openings and endgames. */
export function cultureFor(entries: readonly CultureEntry[], theory: readonly CultureEntry[] = []) {
  return (ask: CultureAsk) =>
    [cultureBlock(entries, findCulture(entries, ask)), theoryBlock(findCulture(theory, ask, MAX_THEORY))].filter(Boolean).join("\n\n");
}
