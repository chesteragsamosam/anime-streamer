import { Chess, type PieceSymbol } from "chess.js";
import type { BoardArrow, Emotion, ReviewView } from "../../shared/types";
import type { UciScore } from "../engine/uci";
import { PIECE_NAME, moveWords, piecesWords, type LossFacts } from "./features";
import { positionalSquares, positionalWords, type Positional } from "./positional";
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
  /** The move that punished it on the board (already played); `at`: which move after the bad one (1 = at once). */
  punished?: { san: string; numbered: string; by: PieceSymbol; at: number };
  /** Stockfish's better move: only ever shown after the game. */
  better?: { san: string; numbered: string };
  /** What the better move would have won (after the game only: "it missed a free bishop"). */
  missed?: { gain: number; won: PieceSymbol[]; lost: PieceSymbol[] };
  /** A human reason when no material was lost ("it weakened my king"): after the game only. */
  positional?: Positional;
}

/** What she says, plus what a rephrase may use (rephrase.ts). */
export interface Spoken {
  text: string;
  /** Voice direction for ElevenLabs ([tag]); her face follows it. */
  voice: string;
  emotion: Emotion;
  /** The facts in plain sentences, for Gemini to put in her voice. */
  facts: string[];
  /** Moves (SAN), squares and move numbers the line may name: everything else is off limits. */
  allow: { san: string[]; squares: string[]; numbers?: number[] };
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

  // What the board did, not the order Stockfish's line had in mind.
  const atOnce = story.punished.at === 1;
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
    const atOnce = (story.punished?.at ?? f.victim.at) === 1;
    if (atOnce && real && f.victim.undefended) why = `it left the ${victim} on ${f.victim.square} hanging${by ? `, and ${by} took it` : ""}`;
    else if (atOnce && real) why = `it lost the ${victim} on ${f.victim.square}${by ? ` to ${by}` : ""}`;
    else if (f.tactic) why = `it walked into a ${f.tactic} and lost ${cost}${by ? ` (${by})` : ""}`;
    else why = `it lost ${cost}${by ? ` (${by})` : ""}`;
  } else if (post && story.positional) {
    const color = (s: Side) => (s === "white" ? "White" : "Black");
    why = positionalWords(story.positional, `${color(story.mover)}'s`, color(story.mover === "white" ? "black" : "white"));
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

const REVIEW_OPENERS: Record<GameResult, string[]> = {
  win: ["Quick review of that win!", "Let's look back at that one!"],
  loss: ["Okay, let's review that one.", "Time to learn from that game."],
  draw: ["Quick review of that draw.", "Let's look back at that one."],
};
const REVIEW_CLOSERS: Record<GameResult, string> = {
  win: "And that's the review. GG!",
  loss: "And that's the review. Lesson learned!",
  draw: "And that's the review!",
};
const REVIEW_VOICE: Record<GameResult, [string, Emotion]> = {
  win: ["cheerfully", "happy"],
  loss: ["thoughtfully", "thinking"],
  draw: ["curious", "thinking"],
};

/** Why a move was bad, after the game, from her side ("it left my bishop on a6 hanging"). Null: no material story. */
function reviewWhy(s: Story, own: boolean): string | null {
  const f = s.facts;
  if (s.allowsMate) return "it allowed a forced mate";
  const missed = s.missed && (!f || s.missed.gain > f.net) ? s.missed : null;
  if (missed) return `it missed winning ${piecesWords(missed.won, missed.lost)}`;
  if (!f && s.positional) return positionalWords(s.positional, own ? "my" : "their", own ? "them" : "me");
  if (!f || !f.lost.includes(f.victim.piece)) return null;
  const victim = `${own ? "my" : "their"} ${PIECE_NAME[f.victim.piece]}`;
  const atOnce = (s.punished?.at ?? f.victim.at) === 1;
  if (atOnce && f.victim.undefended) return `it left ${victim} on ${f.victim.square} hanging`;
  if (atOnce) return `it lost ${victim} on ${f.victim.square}`;
  if (f.tactic) return `it walked into a ${f.tactic} and lost ${piecesWords(f.lost, f.won)}`;
  return `it lost ${piecesWords(f.lost, f.won)}`;
}

const aVerdict = (v: Verdict) => (v === "inaccuracy" ? "an inaccuracy" : `a ${v}`);

type GameResult = "win" | "loss" | "draw";

/** One important moment of the game, for the review. */
export interface ReviewMoment {
  story: Story;
  /** The position before the move, and the move (UCI); Stockfish's better move (UCI), if any. */
  fenBefore: string;
  played: string;
  better?: string;
}

export interface ReviewInput {
  gameId: string;
  /** How the game went for Trixie. */
  result: GameResult;
  /** Every important moment (mistakes and blunders, both sides), in game order. */
  moments: ReviewMoment[];
  names: Names;
  /** The final position and last move: where the review starts and ends. */
  finalFen: string;
  finalLastMove?: string;
  /** Picks the wording (the game's length works: same game, same lines). */
  seed: number;
}

/** One step of the review: what the board shows while she says the line. */
export interface ReviewStep {
  spoken: Spoken;
  board: ReviewView;
}

const COUNT_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/** The square of `side`'s king in `fen`. */
function kingOn(fen: string, side: Side): string | undefined {
  try {
    const color = side === "white" ? "w" : "b";
    for (const row of new Chess(fen).board()) for (const p of row) if (p?.type === "k" && p.color === color) return p.square;
  } catch {
    // no board, no ring
  }
  return undefined;
}

/**
 * Her review of a finished game, step by step on the board: an opening line on the final position,
 * then every important moment from the start of the game (the position before the move, the move
 * played in red, the better move in green, the square that mattered ringed, while she says what
 * happened), then a closing line. After the game everything is fair (fair-play.ts); still no
 * engine numbers out loud (persona.md).
 */
export function reviewSteps(i: ReviewInput): ReviewStep[] {
  const [voice, emotion] = REVIEW_VOICE[i.result];
  const n = i.moments.length;
  const finalBoard = (title: string): ReviewView => ({ gameId: i.gameId, fen: i.finalFen, lastMove: i.finalLastMove, arrows: [], marks: [], title });
  const plain = (text: string, facts: string[], san: string[] = [], squares: string[] = [], numbers: number[] = []): Spoken => ({
    text,
    voice,
    emotion,
    facts,
    allow: { san: [...new Set(san)], squares: [...new Set(squares)], ...(numbers.length ? { numbers } : {}) },
  });
  const result = i.result === "win" ? "won" : i.result === "loss" ? "lost" : "drew";
  const openers = REVIEW_OPENERS[i.result];
  const opener = openers[i.seed % openers.length]!;

  if (n === 0) {
    return [
      {
        spoken: plain(`${opener} No real mistakes from either of us. Clean game!`, [`The game just ended: you ${result}.`, "Neither you nor your opponent made a real mistake."]),
        board: finalBoard("Review · clean game"),
      },
    ];
  }

  const steps: ReviewStep[] = [
    {
      spoken: plain(
        `${opener} I found ${COUNT_WORDS[n] ?? "lots of"} ${n === 1 ? "moment" : "moments"} worth a look. Let's go from the start.`,
        [`The game just ended: you ${result}.`, `You'll go through ${COUNT_WORDS[n] ?? "many"} important ${n === 1 ? "moment" : "moments"} of it, from the start.`],
      ),
      board: finalBoard("Review"),
    },
  ];
  i.moments.forEach((m, k) => {
    const s = m.story;
    const own = s.trixie;
    const why = reviewWhy(s, own);
    const moveNo = Number(m.fenBefore.split(" ")[5]) || 1;
    const verdict = aVerdict(s.verdict);
    const better = s.better ? `${capFirst(moveWords(s.better.san))} was better.` : "";
    const text = `Move ${moveNo}, ${own ? "my" : "their"} ${moveWords(s.san)}. ${capFirst(verdict)}${why ? `: ${why}` : ""}.${better ? ` ${better}` : ""}`;
    const marks: string[] = [];
    if (s.facts && s.facts.lost.includes(s.facts.victim.piece) && !(s.missed && s.missed.gain > s.facts.net)) marks.push(s.facts.victim.square);
    if (s.allowsMate) {
      // The king that got mated (or would have been).
      const king = kingOn(m.fenBefore, s.mover);
      if (king) marks.push(king);
    } else if (!s.facts && s.positional) {
      marks.push(...positionalSquares(s.positional));
      const king = s.positional.kind === "king" || (s.positional.kind === "battery" && !s.positional.file) ? kingOn(m.fenBefore, s.mover) : undefined;
      if (king) marks.push(king);
    }
    const arrows: BoardArrow[] = [{ from: m.played.slice(0, 2), to: m.played.slice(2, 4), color: "red" }];
    if (m.better) arrows.push({ from: m.better.slice(0, 2), to: m.better.slice(2, 4), color: "green" });
    const who = own ? "Trixie" : s.mover === "white" ? i.names.white : i.names.black;
    const facts = [
      `Move ${moveNo}: ${own ? "your" : "your opponent's"} ${s.san} (${moveWords(s.san)}) was ${verdict}${why ? `: ${own ? why.replace(/\bmy\b/g, "your") : why.replace(/\bme\b/g, "you")}` : ""}.`,
      ...(s.better ? [`Better was ${s.better.san} (${moveWords(s.better.san)}).`] : []),
    ];
    steps.push({
      spoken: plain(text, facts, [s.san, ...(s.better ? [s.better.san] : [])], [...squaresIn(s.san), ...squaresIn(s.better?.san ?? ""), ...marks], [moveNo]),
      board: {
        gameId: i.gameId,
        fen: m.fenBefore,
        arrows,
        marks,
        title: `Review · ${s.numbered}${s.verdict === "blunder" ? "??" : "?"} · ${who} · ${k + 1} of ${n}`,
      },
    });
  });
  steps.push({ spoken: plain(REVIEW_CLOSERS[i.result], ["That was the last moment of the review."]), board: finalBoard("Review") });
  return steps;
}
