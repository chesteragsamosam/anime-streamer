import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameView } from "../../shared/types";
import { DIALOGUE_GROUPS } from "../../shared/dialogue";
import { cultureBlock, cultureFor, findCulture, gameTexts, loadCulture, MAX_CULTURE, MAX_THEORY, parseCulture, theoryBlock, THEORY_PATH } from "./culture";
import { rewritePrompt } from "./rewrite";

const MD = `# Notes for humans

## Not an entry, has no keys
Just notes.

## Botez Gambit
keys: botez, lost my queen
moments: trixie_blunder
Losing your queen by accident.

## Anish Giri
keys: giri, draw
moments: draw
King of draws.

## En passant chain
keys: en passant, holy hell
Google en passant. Holy hell!
`;

test("culture.md: entries with keys or moments; notes are skipped", () => {
  const entries = parseCulture(MD);
  assert.deepEqual(
    entries.map((e) => e.title),
    ["Botez Gambit", "Anish Giri", "En passant chain"],
  );
  assert.deepEqual(entries[0], { title: "Botez Gambit", keys: ["botez", "lost my queen"], moments: ["trixie_blunder"], text: "Losing your queen by accident." });
  assert.equal(entries[2].text, "Google en passant. Holy hell!");
});

test("only what fits: whole-word keys and game moments, best first, at most a few", () => {
  const entries = parseCulture(MD);
  const titles = (texts: string[], moments?: string[]) => findCulture(entries, { texts, moments }).map((e) => e.title);
  assert.deepEqual(titles(["HOLY HELL, en-passant!!"]), ["En passant chain"], "case and punctuation don't matter");
  assert.deepEqual(titles(["I LOST MY QUEEN"]), ["Botez Gambit"]);
  assert.deepEqual(titles(["drawing a card", "withdraw"]), [], "whole words only");
  assert.deepEqual(titles([], ["trixie_blunder"]), ["Botez Gambit"], "a game moment brings it up on its own");
  assert.deepEqual(titles(["giri draw", "botez"]), ["Botez Gambit", "Anish Giri"], "a tie goes by file order, however many keys hit");
  assert.deepEqual(titles(["giri"], ["draw"]), ["Anish Giri"], "a key and a moment both count");
  assert.deepEqual(titles(["nothing to see"]), []);
  assert.equal(findCulture(entries, { texts: ["botez giri en passant"] }, 2).length, 2);
});

test("the prompt block: what she knows by name, details only for what fits", () => {
  const entries = parseCulture(MD);
  const none = cultureBlock(entries, []);
  assert.match(none, /You know about: Botez Gambit, Anish Giri, En passant chain\./);
  assert.doesNotMatch(none, /Fits this moment/);
  const one = cultureFor(entries)({ texts: ["holy hell"] });
  assert.match(one, /Fits this moment:\n- En passant chain: Google en passant\. Holy hell!/);
  assert.doesNotMatch(one, /King of draws/, "the rest stays out");
  assert.equal(cultureBlock([], []), "", "no file, no block");
});

test("the game brings up the opponent and the opening", () => {
  const game = { trixieColor: "white", white: { name: "Trixie_Tal" }, black: { name: "HikaruFan" }, opening: { eco: "C42", name: "Russian Game: Stafford Gambit" } } as unknown as GameView;
  assert.deepEqual(gameTexts({ game }), ["HikaruFan", "Russian Game: Stafford Gambit"]);
  assert.deepEqual(gameTexts({ game: null }), []);
});

test("notes: the culture block comes after the note and before the final instruction", () => {
  const p = rewritePrompt("google en passant", "short", undefined, "CHESS CULTURE x");
  assert.ok(p.indexOf("CHESS CULTURE x") > p.indexOf("LENGTH:"));
  assert.ok(p.trimEnd().endsWith("JSON only."));
  assert.doesNotMatch(rewritePrompt("hi"), /CHESS CULTURE/);
});

test("the real culture.md: every entry loads, moments are real dialogue groups, and it finds the classics", () => {
  const entries = loadCulture();
  assert.ok(entries.length >= 15, `${entries.length} entries`);
  const groups = new Set(DIALOGUE_GROUPS.map((g) => g.id));
  for (const e of entries) for (const m of e.moments) assert.ok(groups.has(m), `${e.title}: no dialogue group "${m}"`);
  const top = (texts: string[], moments?: string[]) => findCulture(entries, { texts, moments })[0]?.title;
  assert.equal(top(["google en passant"]), "En passant chain");
  assert.equal(top(["she just played the bongcloud lol"]), "Bongcloud");
  assert.equal(top(["is hikaru better than you?"]), "Hikaru Nakamura");
  assert.equal(top([], ["trixie_blunder"]), "Botez Gambit");
  assert.equal(top([], ["draw"]), "Anish Giri");
  assert.ok(findCulture(entries, { texts: ["levy hikaru botez giri magnus bongcloud london"] }).length <= MAX_CULTURE);
});

test("openings and endgames (theory.md): the ending on the board comes first, then the opening", () => {
  const theory = loadCulture(THEORY_PATH);
  assert.ok(theory.length >= 25, `${theory.length} entries`);
  const titles = (game: Partial<GameView>, texts: string[] = []) =>
    findCulture(theory, { texts: [...texts, ...gameTexts({ game: { trixieColor: "white", white: { name: "Trixie_Tal" }, black: { name: "Opp" }, ...game } as GameView })] }, MAX_THEORY).map((e) => e.title);
  // A rook endgame that came out of a Najdorf.
  const rookEnding = titles({ fen: "3r4/5pk1/6p1/8/8/6P1/5PK1/3R4 w - - 0 40", opening: { eco: "B90", name: "Sicilian Defense: Najdorf Variation" } });
  assert.deepEqual(rookEnding.slice(0, 2), ["Rook endgame", "Endgame principles"]);
  assert.ok(rookEnding.includes("Sicilian Defense"));
  // Still in the opening: just the opening.
  assert.deepEqual(titles({ fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", opening: { eco: "C42", name: "Russian Game: Stafford Gambit" } }), ["Petroff Defense", "Stafford Gambit"]);
  assert.deepEqual(titles({ fen: "6k1/5ppp/3b4/8/8/3B4/5PPP/6K1 w - - 0 40" }).slice(0, 1), ["Opposite-colored bishops"]);
  // From chat, and no false hits on everyday words.
  assert.deepEqual(titles({}, ["how does the lucena work?"]), ["Rook endgame"]);
  assert.deepEqual(titles({}, ["do you speak english? my bird is french"]), []);
});

test("the knowledge block: details only, with the honesty rules; nothing when nothing fits", () => {
  const theory = loadCulture(THEORY_PATH);
  assert.equal(theoryBlock([]), "");
  const block = theoryBlock(findCulture(theory, { texts: ["philidor"] }, MAX_THEORY));
  assert.match(block, /^CHESS KNOWLEDGE \(.*never claim an opening is refuted.*never mention an engine\)\n- Rook endgame: /);
  // Both lookups in one go, culture first.
  const both = cultureFor(parseCulture(MD), theory)({ texts: ["holy hell, a philidor"] });
  assert.ok(both.indexOf("CHESS CULTURE") < both.indexOf("CHESS KNOWLEDGE"));
});
