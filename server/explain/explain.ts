import { pawnieWords } from "../../shared/pawnie";
import type { Highlight } from "./highlight";
import { Chess, type PieceSymbol } from "chess.js";
import type { BoardArrow, Emotion, ReviewFrame } from "../../shared/types";
import type { UciScore } from "../engine/uci";
import { PIECE_NAME, fenAfter, materialWords, moveWords, piecesWords, walk, type LossFacts } from "./features";
import { positionalSquares, positionalWords, type Positional } from "./positional";
import { scoreText, whoIsBetter, type Side, type Verdict } from "./judge";
import { imbalance, imbalanceSpoken, isMixed, piecesList } from "../../shared/material";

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
 * to tell (then nothing is explained out loud). `from` is the square the bad move left. `board`:
 * the position now; when the material is a real mix ("a queen for a rook") she says where that
 * leaves her, which the overlay's capture rows already show, so it's fair to say live.
 */
export function spokenStory(story: Story, from: string, board?: string): Spoken | null {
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
  const trixieSide: Side = own ? story.mover : story.mover === "white" ? "black" : "white";
  const now = board ? imbalance(board, trixieSide) : null;
  const where = now && isMixed(now) ? imbalanceSpoken(now) : null;
  const text = `${opener} ${whose} ${moved} was ${verdict}: ${why}${where ? ` Now ${where}.` : ""}`;
  const facts = [
    `${own ? "Your" : "Your opponent's"} move ${story.san} (${moved}) was ${verdict}.`,
    fact,
    `That was answered by ${story.punished.san} (${moveWords(story.punished.san)}), already played.`,
    ...(f.lost.length ? [`${own ? "You" : "Your opponent"} lost ${cost} with it.`] : []),
    ...(where ? [`The material on the board now, in your words: "${where}".`] : []),
  ];
  const squares = [...new Set([...squaresIn(story.san), ...squaresIn(story.punished.san), sq, from])];
  return { text: pawnieWords(text), voice, emotion, facts, allow: { san: [story.san, story.punished.san], squares } };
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
  /** Stockfish's line after the move (UCI), and its score of the position after the move (White's side). */
  line: string[];
  score: UciScore;
  /** Stockfish's better move (UCI), if any. */
  better?: string;
}

export interface ReviewInput {
  gameId: string;
  /** How the game went for Trixie. */
  result: GameResult;
  names: Names;
  /** The game: where it started and every move (UCI), so the board can go through it move by move. */
  start: string;
  moves: string[];
  /** Every important moment (mistakes and blunders, both sides), in game order. */
  moments: ReviewMoment[];
  highlight?: Highlight;
  /** Picks the wording (the game's length works: same game, same lines). */
  seed: number;
}

/** One step of the review: what the board plays, and what she says meanwhile (nothing: the board just moves). */
export interface ReviewStep {
  spoken?: Spoken;
  /** The move her line is about (1 = the first move; 0 = the game as a whole, before it): for the PGN (review-pgn.ts). */
  ply?: number;
  board: { title: string; frames: ReviewFrame[]; gapMs: number };
}

const COUNT_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
/** Stockfish's line is shown this many moves deep (the bad move included)… */
const LINE_PLIES = 6;
/** …or up to the mate, when it's that close. */
const MATE_PLIES = 10;
/** Going through the game: about this long for a stretch, one move at a time… */
const WALK_MS = 12_000;
const WALK_GAP_MIN = 280;
const WALK_GAP_MAX = 600;
/** …and sliding back after Stockfish's line, a little quicker. */
const BACK_GAP = 350;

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

/** Every position of the game (fens[i]: after i moves). Stops at a move that can't be played. */
function positions(start: string, moves: readonly string[]): string[] {
  const fens = [start];
  for (const step of walk(start, moves)) fens.push(fenAfter(step));
  return fens;
}

/** "Black is now winning, up a piece." / "and that's checkmate.": where Stockfish's line ends up. */
function lineEnd(fenBefore: string, endFen: string, score: UciScore): string {
  let mate = false;
  try {
    mate = new Chess(endFen).isCheckmate();
  } catch {
    // not a position: no mate
  }
  if (mate) return "and that's checkmate";
  const better = whoIsBetter(score);
  if (!better.side) return "and it's about level";
  const now = better.words.replace(" is ", " is now ");
  const material = materialWords(endFen, better.side);
  if (!(material.diff > 0 && material.diff > materialWords(fenBefore, better.side).diff)) return now;
  // Name the pieces when it's a real mix: "Black is now winning, with a queen for a rook."
  const mix = imbalance(endFen, better.side);
  if (!isMixed(mix)) return `${now}, ${material.words}`;
  return `${now}, with ${piecesList(mix.mine)} for ${piecesList(mix.theirs)}`;
}

/**
 * Her review of a finished game, on the board. The board goes back to the start and plays the
 * game one move at a time, stopping at every important moment from the beginning. At each one
 * she says what was played while Stockfish's line plays out on the board, each move sliding as
 * she names it ("After bishop to a6, pawn takes a6, bishop to g5, Black is now winning, up a
 * piece."), the board slides back, and she says why it was bad and what was better (green
 * arrow, the square that mattered ringed). Then on to the end of the game and a last word.
 * After the game everything is fair (fair-play.ts); still no engine numbers out loud (persona.md).
 */
export function reviewSteps(i: ReviewInput): ReviewStep[] {
  const [voice, emotion] = REVIEW_VOICE[i.result];
  const n = i.moments.length + (i.highlight ? 1 : 0);
  const fens = positions(i.start, i.moves);
  const last = fens.length - 1;
  const at = (ply: number): ReviewFrame => ({ fen: fens[ply]!, lastMove: i.moves[ply - 1], arrows: [], marks: [] });
  const plain = (text: string, facts: string[], san: string[] = [], squares: string[] = [], numbers: number[] = []): Spoken => ({
    text: pawnieWords(text),
    voice,
    emotion,
    facts,
    allow: { san: [...new Set(san)], squares: [...new Set(squares)], ...(numbers.length ? { numbers } : {}) },
  });
  const result = i.result === "win" ? "won" : i.result === "loss" ? "lost" : "drew";
  const openers = REVIEW_OPENERS[i.result];
  const opener = openers[i.seed % openers.length]!;
  const moveNo = (fen: string) => Number(fen.split(" ")[5]) || 1;

  if (n === 0) {
    return [
      {
        spoken: plain(`${opener} No real mistakes from either of us. Clean game!`, [`The game just ended: you ${result}.`, "Neither you nor your opponent made a real mistake."]),
        ply: 0,
        board: { title: "Review · clean game", frames: [at(last)], gapMs: 0 },
      },
    ];
  }

  const steps: ReviewStep[] = [
    {
      spoken: plain(
        `${opener} I found ${COUNT_WORDS[n] ?? "lots of"} ${n === 1 ? "moment" : "moments"} worth a look. Let's go from the start.`,
        [`The game just ended: you ${result}.`, `You'll go through ${COUNT_WORDS[n] ?? "many"} important ${n === 1 ? "moment" : "moments"} of it, from the start.`],
      ),
      ply: 0,
      board: { title: "Review", frames: [at(0)], gapMs: 0 },
    },
  ];
  /** Through the game, one move at a time, from position `from` to `to`. */
  const walkTo = (from: number, to: number, title: string) => {
    if (to <= from) return;
    const frames = Array.from({ length: to - from + 1 }, (_, k) => at(from + k));
    const gapMs = Math.round(Math.min(WALK_GAP_MAX, Math.max(WALK_GAP_MIN, WALK_MS / (to - from))));
    steps.push({ board: { title, frames, gapMs } });
  };

  let pos = 0;
  const events = [...i.moments, ...(i.highlight ? [i.highlight] : [])];
  const plyOf = (event: ReviewMoment | Highlight) => "story" in event ? event.story.ply : event.ply;
  events.sort((a, b) => plyOf(a) - plyOf(b)).forEach((m, k) => {
    if (!("story" in m)) {
      const base = m.ply - 1;
      const first = m.line[0]!;
      walkTo(pos, base, `Review · to move ${moveNo(first.before)}`);
      const words = m.line.map(step => pawnieWords(moveWords(step.san)));
      const title = `Move of the Game · ${moveNo(first.before)}${first.color === "white" ? "." : "..."} ${first.san}`;
      const rookSacrifice = m.sacrifice === "r" && first.color === i.names.trixie;
      const opening = rookSacrifice
        ? `[shouts] She sacrificed the roooookkk! [${voice}]`
        : `My move of the game was ${words[0]}.`;
      const text = `${opening} ${m.reason} Here's the line: ${words.join(", ")}.`;
      const spoken = plain(text, [m.reason], m.line.map(step => step.san));
      steps.push({
        ply: m.ply,
        spoken: rookSacrifice ? { ...spoken, voice: "excited", emotion: "happy" } : spoken,
        board: { title, gapMs: BACK_GAP, frames: [
          { ...at(base), arrows: [{ from: first.from, to: first.to, color: "green" }] },
          ...m.line.map((step, j) => ({ fen: fenAfter(step), lastMove: step.uci, marks: [], arrows: [], cue: j === 0 ? `line: ${words[0]}` : words[j] })),
        ] },
      });
      pos = m.ply;
      return;
    }
    const s = m.story;
    const base = s.ply - 1;
    if (base > last || base < 0) return;
    const own = s.trixie;
    const fenBefore = fens[base]!;
    const title = `Review · ${s.numbered}${s.verdict === "blunder" ? "??" : "?"} · ${own ? "Trixie" : s.mover === "white" ? i.names.white : i.names.black} · ${k + 1} of ${n}`;
    walkTo(pos, base, `Review · to move ${moveNo(fenBefore)}`);
    pos = base;

    // Stockfish's line, played out as she names each move.
    const played = i.moves[base]!;
    const line = walk(fenBefore, [played, ...m.line], s.allowsMate ? MATE_PLIES : LINE_PLIES);
    const red: BoardArrow = { from: played.slice(0, 2), to: played.slice(2, 4), color: "red" };
    const start: ReviewFrame = { ...at(base), arrows: [red] };
    const lineFens = line.map(fenAfter);
    const words = line.map((step) => pawnieWords(moveWords(step.san)));
    const frames: ReviewFrame[] = [
      start,
      ...line.map((step, j) => ({ fen: lineFens[j]!, lastMove: step.uci, arrows: [], marks: [], cue: j === 0 ? `after ${words[j]}` : words[j] })),
    ];
    const verdict = aVerdict(s.verdict);
    const end = lineEnd(fenBefore, lineFens.at(-1) ?? fenBefore, m.score);
    const sayLine = `Move ${moveNo(fenBefore)}, ${own ? "my" : "their"} ${moveWords(s.san)}: ${verdict}. After ${words.join(", ")}, ${end}.`;
    const lineSan = line.map((step) => step.san);
    steps.push({
      spoken: plain(
        sayLine,
        [`Move ${moveNo(fenBefore)}: ${own ? "your" : "your opponent's"} ${s.san} (${moveWords(s.san)}) was ${verdict}.`, `Stockfish's line after it: ${lineSan.join(" ")}; then ${end}.`],
        [s.san, ...lineSan],
        lineSan.flatMap(squaresIn),
        [moveNo(fenBefore)],
      ),
      ply: s.ply,
      board: { title, frames, gapMs: BACK_GAP },
    });

    // Back to the moment, one move at a time.
    if (line.length) {
      const back: ReviewFrame[] = [];
      for (let j = line.length; j >= 0; j--) back.push(j === 0 ? at(base) : { fen: lineFens[j - 1]!, lastMove: line[j - 1]!.uci, arrows: [], marks: [] });
      steps.push({ board: { title, frames: back, gapMs: BACK_GAP } });
    }

    // Why, and what was better.
    const why = reviewWhy(s, own);
    const better = s.better ? `${capFirst(moveWords(s.better.san))} was better.` : "";
    if (!why && !better) return;
    const marks: string[] = [];
    if (s.allowsMate) {
      const king = kingOn(fenBefore, s.mover);
      if (king) marks.push(king);
    } else if (!s.facts && s.positional) {
      marks.push(...positionalSquares(s.positional));
      const king = s.positional.kind === "king" || (s.positional.kind === "battery" && !s.positional.file) ? kingOn(fenBefore, s.mover) : undefined;
      if (king) marks.push(king);
    } else if (s.facts && s.facts.lost.includes(s.facts.victim.piece) && !(s.missed && s.missed.gain > s.facts.net)) marks.push(s.facts.victim.square);
    const arrows: BoardArrow[] = [red];
    if (m.better) arrows.push({ from: m.better.slice(0, 2), to: m.better.slice(2, 4), color: "green" });
    const text = [why ? `${capFirst(why)}.` : "", better].filter(Boolean).join(" ");
    const facts = [
      ...(why ? [`Why ${s.san} was bad: ${own ? why.replace(/\bmy\b/g, "your") : why.replace(/\bme\b/g, "you")}.`] : []),
      ...(s.better ? [`Better was ${s.better.san} (${moveWords(s.better.san)}).`] : []),
    ];
    steps.push({
      spoken: plain(text, facts, [s.san, ...(s.better ? [s.better.san] : [])], [...squaresIn(s.san), ...squaresIn(s.better?.san ?? ""), ...marks]),
      ply: s.ply,
      board: { title, frames: [{ ...at(base), arrows, marks }], gapMs: 0 },
    });
  });
  walkTo(pos, last, "Review · to the end");
  steps.push({ spoken: plain(REVIEW_CLOSERS[i.result], ["That was the last moment of the review."]), ply: last, board: { title: "Review", frames: [at(last)], gapMs: 0 } });
  return steps;
}
