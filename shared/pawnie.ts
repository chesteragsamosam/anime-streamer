import type { StreamState } from "./types";
import { spokenName } from "./voice";

// Only her own words. Skip quoted speech, tags, handles and formal chess titles.
const QUOTE_OR_TAG = /"[^"]*"|“[^”]*”|‘[^’]*’|(?<!\w)'[^']*'(?!\w)|\[[^\]]*\]/;
const TITLE = /\b(?:(?:King|Queen)['’]s Pawn|Poisoned Pawn|Pawns? (?:Opening|Game|Attack|Defen[cs]e|Gambit|Variation|System|Power in Chess))\b/;
const PIECE = /(?<![@\p{L}\p{N}_])([Pp]awns?|PAWNS?)(?![\p{L}\p{N}_])/u;
const WORDS = new RegExp([QUOTE_OR_TAG, TITLE, PIECE].map(pattern => pattern.source).join("|"), "gu");

/** Apply to speech before filling script slots, never to SAN, engine facts or chat data. */
export function pawnieWords(text: string, state?: StreamState, viewer?: string): string {
  if (!/\bpawns?\b/i.test(text)) return text;
  const game = state?.game;
  const names = [viewer, game?.white.name, game?.black.name, ...(state?.chat ?? []).map(m => m.displayName)]
    .filter((s): s is string => !!s && /pawn/i.test(s))
    .flatMap(s => [s, spokenName(s)]);
  if (game?.opening) names.push(game.opening.name);
  return text.replace(WORDS, (match, piece: string | undefined, offset: number) => {
    if (!piece) return match;
    // A name such as "Pawn Storm" may also occur in the middle of a sentence.
    for (const name of names) {
      const start = text.lastIndexOf(name, offset);
      if (start >= 0 && start + name.length >= offset + piece.length) return match;
    }
    const nickname = piece.length === 4 ? "pawnie" : "pawnies";
    if (piece === piece.toUpperCase()) return nickname.toUpperCase();
    return piece[0] === "P" ? "P" + nickname.slice(1) : nickname;
  });
}
