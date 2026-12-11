import type { PieceSymbol } from "chess.js";
import type { Emotion } from "../../shared/types";
import type { UciScore } from "../engine/uci";
import { PIECE_NAME, moveWords, piecesWords, type LossFacts } from "./features";
import { scoreText, whoIsBetter, type Side, type Verdict } from "./judge";

/**
 * Rule-based explanations: engine facts turned into plain words. Two kinds:
 * - spoken (her voice): chess words and feelings, no numbers, no engine talk;
 * - written (the !eval chat reply): the score, who's better, and the last big swing.
 * The fair-play rules (fair-play.ts) decide WHAT may be told; this only words it.
 */

/** A bad move worth a word: who played it, what it cost, how the game punished it. */
export interface Story {
  /** 1-based index of the move in the game. */
  ply: number;
  mover: Side;
  /** The mover is Trixie. */
  trixie: boolean;
  san: string;
  /** "21.Bc4", "21...Bxf3". */
  numbered: string;
  verdict: Verdict;
  /** What it lost (null: not a material story, e.g. a slow positional slip). */
  facts: LossFacts | null;
  allowsMate: boolean;
  /** The move that punished it on the board (already played). */
  punished?: { san: string; numbered: string; by: PieceSymbol };
  /** Stockfish's better move: only ever shown after the game. */
  better?: { san: string; numbered: string };
  /** What the better move would have won (after the game only: "it missed a free bishop"). */
  missed?: { gain: number; won: PieceSymbol[]; lost: PieceSymbol[] };
}

/** What she says, plus what a rephrase may use (rephrase.ts). */
export interface Spoken {
  text: string;
  /** Voice direction for ElevenLabs ([tag]); her face follows it. */
  voice: string;
  emotion: Emotion;
  /** The facts in plain sentences, for Gemini to put in her voice. */
  facts: string[];
  /** Moves (SAN) and squares the line may name: everything else is off limits. */
  allow: { san: string[]; squares: string[] };
}

const OWN_OPENERS = ["Ugh.", "Ouch.", "Oops."];
const THEIR_OPENERS = ["Thank you!", "Oh, yes!", "Gotcha!"];
const OWN_VOICE: [string, Emotion][] = [
  ["sighs", "sad"],
  ["frustrated", "angry"],
];
const THEIR_VOICE: [string, Emotion][] = [
  ["mischievously", "smug"],
  ["excited", "happy"],
];

const squaresIn = (san: string) => san.match(/[a-h][1-8]/g) ?? [];

/**
 * Her line about a punished blunder, hers or her opponent's. Null when there's no material story
 * to tell (then nothing is explained out loud). `from` is the square the bad move left.
 */
export function spokenStory(story: Story, from: string): Spoken | null {
  const f = story.facts;
  // Out loud only a real loss of at least the exchange, where the piece that fell is part of it.
  if (!f || !story.punished || f.net < 2 || !f.lost.includes(f.victim.piece)) return null;
  const own = story.trixie;
  const pick = <T>(list: readonly T[]) => list[story.ply % list.length]!;
  const opener = pick(own ? OWN_OPENERS : THEIR_OPENERS);
  const [voice, emotion] = pick(own ? OWN_VOICE : THEIR_VOICE);
  const moved = moveWords(story.san);
  const victim = PIECE_NAME[f.victim.piece];
  const by = PIECE_NAME[story.punished.by];
  const sq = f.victim.square;
  const movedTo = squaresIn(story.san.replace(/=.*/, "")).at(-1);
  // The piece that moved is the one that fell, where it landed.
  const sameAsMoved = movedTo === sq && moveWords(story.san).startsWith(victim);
  const cost = piecesWords(f.lost, f.won);
  const verdict = story.verdict === "blunder" ? "a blunder" : "a mistake";

  const atOnce = f.victim.at === 1;
  let why: string;
  let fact: string;
  if (own) {
    if (atOnce && f.victim.undefended) {
      why = sameAsMoved ? `nothing guarded my ${victim} there, and they took it.` : `it left my ${victim} on ${sq} hanging, and they took it.`;
      fact = sameAsMoved ? `Nothing guarded your ${victim} on ${sq}, and your opponent took it.` : `It left your ${victim} on ${sq} undefended, and your opponent took it.`;
    } else if (atOnce) {
      why = `it let their ${by} take my ${victim} on ${sq}.`;
      fact = `It let your opponent's ${by} take your ${victim} on ${sq}.`;
    } else if (f.tactic) {
      why = `it walked into a ${f.tactic}, and it cost me ${cost}.`;
      fact = `It walked into a ${f.tactic} by your opponent, and it cost you ${cost}.`;
    } else {
      why = `it cost me ${cost}.`;
      fact = `It cost you ${cost}.`;
    }
  } else if (atOnce && f.victim.undefended) {
    why = sameAsMoved ? `nothing guarded the ${victim} there, so I took it.` : `it left their ${victim} on ${sq} hanging, so I took it.`;
    fact = sameAsMoved ? `Nothing guarded their ${victim} on ${sq}, so you took it.` : `It left their ${victim} on ${sq} undefended, so you took it.`;
  } else if (atOnce) {
    why = `it let my ${by} take their ${victim} on ${sq}.`;
    fact = `It let your ${by} take their ${victim} on ${sq}.`;
  } else if (f.tactic) {
    why = `it allowed my ${f.tactic}, and I won ${cost}.`;
    fact = `It allowed your ${f.tactic}, and you won ${cost}.`;
  } else {
    why = `it cost them ${cost}.`;
    fact = `It cost your opponent ${cost}.`;
  }

  const whose = own ? "My" : "Their";
  const text = `${opener} ${whose} ${moved} was ${verdict}: ${why}`;
  const facts = [
    `${own ? "Your" : "Your opponent's"} move ${story.san} (${moved}) was ${verdict}.`,
    fact,
    `That was answered by ${story.punished.san} (${moveWords(story.punished.san)}), already played.`,
    ...(f.lost.length ? [`${own ? "You" : "Your opponent"} lost ${cost} with it.`] : []),
  ];
  const squares = [...new Set([...squaresIn(story.san), ...squaresIn(story.punished.san), sq, from])];
  return { text, voice, emotion, facts, allow: { san: [story.san, story.punished.san], squares } };
}

/** "Trixie" or the opponent's name, for chat. */
export interface Names {
  white: string;
  black: string;
  trixie: Side;
}

const whoName = (side: Side, names: Names) => (side === names.trixie ? "Trixie" : names[side]);

/**
 * The bad move, for chat: "21.Bc4 by Trixie was a blunder: it left the knight on f3 hanging
 * (21...Bxf3)." After the game (`post`), with Stockfish's better move.
 */
export function storyText(story: Story, names: Names, mode: "live" | "post"): string {
  const who = whoName(story.mover, names);
  const head = `${story.numbered} by ${who} was ${story.verdict === "blunder" ? "a blunder" : story.verdict === "mistake" ? "a mistake" : "an inaccuracy"}`;
  const f = story.facts;
  const post = mode === "post";
  let why = "";
  // After the game, a win it walked past is the bigger story than a smaller loss.
  const missed = post && story.missed && (!f || story.missed.gain > f.net) ? story.missed : null;
  if (story.allowsMate) why = post ? "it allowed a forced mate" : "";
  else if (missed) why = `it missed winning ${piecesWords(missed.won, missed.lost)}`;
  else if (f && f.lost.length) {
    const by = story.punished?.numbered;
    const victim = PIECE_NAME[f.victim.piece];
    const real = f.lost.includes(f.victim.piece);
    const cost = piecesWords(f.lost, f.won);
    if (f.victim.at === 1 && real && f.victim.undefended) why = `it left the ${victim} on ${f.victim.square} hanging${by ? `, and ${by} took it` : ""}`;
    else if (f.victim.at === 1 && real) why = `it lost the ${victim} on ${f.victim.square}${by ? ` to ${by}` : ""}`;
    else if (f.tactic) why = `it walked into a ${f.tactic} and lost ${cost}${by ? ` (${by})` : ""}`;
    else why = `it lost ${cost}${by ? ` (${by})` : ""}`;
  }
  const better = post && story.better ? ` Better was ${story.better.numbered}.` : "";
  return `${head}${why ? `: ${why}` : ""}.${better}`;
}

export interface EvalReplyInput {
  mode: "live" | "post";
  /** Stockfish's score of the position the reply is about, White's side. */
  white: UciScore;
  /** Which position that is: "at Trixie's last turn (move 24)", "final position". */
  at: string;
  /** "White is up a pawn", "material is level". */
  material: string;
  /** The last big swing that may be told (storyText), if any. */
  swing?: string;
  /** Live only: why the newest move isn't judged yet. */
  note?: string;
}

/**
 * The !eval reply. Live, a forced mate shows as "winning" only (no mate count: that would point the
 * way), and the position is the one Trixie last moved in, like the overlay's eval bar.
 */
export function evalReplyText(i: EvalReplyInput): string {
  const better = whoIsBetter(i.white);
  const mateLive = i.mode === "live" && "mate" in i.white;
  const score = mateLive ? "" : ` ${scoreText(i.white)},`;
  const parts = [`Stockfish ${i.at}:${score} ${better.words}.`, `${capFirst(i.material)}.`];
  if (i.swing) parts.push(`${i.mode === "live" ? "Latest swing" : "Biggest swing"}: ${i.swing}`);
  if (i.note) parts.push(i.note);
  return parts.join(" ");
}

const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
