import { test } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import type { ExplainSettings, GameView, ReviewView, ServiceStatus, StreamState } from "../../shared/types";
import type { UciScore } from "../engine/uci";
import { defaultExplain } from "../stream-settings";
import { Explainer, terminalAnalysis, type ExplainerDeps, type SpeakRequest } from "./explainer";
import type { Analysis, AnalysisEngine } from "./stockfish";
import type { ReviewedGame } from "./review-pgn";

// A fake Stockfish throughout: nothing here starts an engine.

const ITALIAN = "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O".split(" ");

function fenAfter(moves: readonly string[]): string {
  const c = new Chess();
  for (const m of moves) c.move(m);
  return c.fen();
}

function uci(fen: string, sans: string): string[] {
  const c = new Chess(fen);
  return sans
    .split(" ")
    .map((m) => c.move(m))
    .map((m) => `${m.from}${m.to}${m.promotion ?? ""}`);
}

const POINTS: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
function materialDiff(fen: string): number {
  let d = 0;
  for (const ch of fen.split(" ")[0]) {
    const v = POINTS[ch.toLowerCase()];
    if (v !== undefined) d += ch === ch.toLowerCase() ? -v : v;
  }
  return d;
}

/** Scores by material (White's side), with set answers where the test needs them. */
class FakeEngine implements AnalysisEngine {
  asked: string[] = [];
  failNext = false;
  constructor(private readonly special = new Map<string, { white: UciScore; pv: string[] }>()) {}
  analyse(fen: string): Promise<Analysis> {
    this.asked.push(fen);
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error("Stockfish stopped"));
    }
    const set = this.special.get(fen);
    return Promise.resolve({ fen, white: set?.white ?? { cp: 30 + 150 * materialDiff(fen) }, pv: set?.pv ?? [], depth: 12 });
  }
}

/** Stockfish's view of 7.Ba6?? (Trixie is White): 7.Nbd2 was fine, and the bishop just hangs. */
function blunderEngine(): FakeEngine {
  const before = fenAfter(ITALIAN);
  const after = fenAfter([...ITALIAN, "Ba6"]);
  return new FakeEngine(
    new Map([
      [before, { white: { cp: 30 }, pv: uci(before, "Nbd2") }],
      [after, { white: { cp: -470 }, pv: uci(after, "bxa6 Bg5 Bb6 Nbd2") }],
    ]),
  );
}

function setup(engine: FakeEngine, opts: { trixie?: "white" | "black"; extra?: Partial<ExplainerDeps>; settings?: Partial<ExplainSettings> } = {}) {
  const trixie = opts.trixie ?? "white";
  const game: GameView = {
    id: "g1",
    fen: fenAfter([]),
    trixieColor: trixie,
    white: { name: trixie === "white" ? "Trixie" : "Opponent" },
    black: { name: trixie === "black" ? "Trixie" : "Opponent" },
    turn: "white",
    moves: [],
    status: "started",
    clockAt: 0,
  };
  const state = { game, moveComments: "every", brain: { settings: { ownTalk: "scripted" } }, bot: { thinking: false } } as unknown as StreamState;
  const said: SpeakRequest[] = [];
  const services: ServiceStatus[] = [];
  const flags = { busy: false };
  const settings = { ...defaultExplain(), ...opts.settings };
  const explainer = new Explainer({
    engine,
    movetimeMs: 100,
    state: () => state,
    settings: () => settings,
    patriciaBusy: () => flags.busy,
    speak: (req) => {
      said.push(req);
      return true;
    },
    service: (s) => services.push(s),
    log: { info: () => {}, warn: () => {} },
    ...opts.extra,
  });
  const play = async (moves: readonly string[]) => {
    game.moves = [...moves];
    game.fen = fenAfter(moves);
    await settle(explainer);
  };
  return { explainer, state, game, said, services, flags, settings, play };
}

async function settle(e: Explainer) {
  e.sync();
  for (let i = 0; i < 500 && !e.idle(); i++) {
    await new Promise((r) => setImmediate(r));
    e.sync();
  }
  await new Promise((r) => setImmediate(r));
}

const OWN_LINE = "Ouch. My bishop to a6 was a blunder: nothing guarded my bishop there, and they took it.";

test("a blunder is said only once the board has punished it", async () => {
  const { said, play } = setup(blunderEngine());
  await play([...ITALIAN, "Ba6"]);
  assert.deepEqual(said, [], "nothing while the bishop can still be taken (fair play)");
  await play([...ITALIAN, "Ba6", "bxa6"]);
  assert.equal(said.length, 1);
  assert.deepEqual(said[0], { id: "explain_g1_13", text: OWN_LINE, voice: "frustrated", emotion: "angry", writer: "scripted" });
  await play([...ITALIAN, "Ba6", "bxa6", "Bg5"]);
  assert.equal(said.length, 1, "said once");
});

test("her opponent's blunder, from her side", async () => {
  const { said, play } = setup(blunderEngine(), { trixie: "black" });
  await play([...ITALIAN, "Ba6", "bxa6"]);
  assert.equal(said.length, 1);
  assert.equal(said[0].text, "Oh, yes! Their bishop to a6 was a blunder: nothing guarded the bishop there, so I took it.");
});

test("a blunder nobody punished is never said", async () => {
  const { said, play } = setup(blunderEngine());
  await play([...ITALIAN, "Ba6", "h6", "Bb5", "a6", "Ba4"]);
  assert.deepEqual(said, []);
});

test("quiet when switched off, when her own talk is off, or when move comments are off", async () => {
  for (const [what, tweak] of [
    ["reactions off", (s: ReturnType<typeof setup>) => (s.settings.reactions = false)],
    ["own talk off", (s: ReturnType<typeof setup>) => ((s.state.brain.settings as { ownTalk: string }).ownTalk = "off")],
    ["move comments off", (s: ReturnType<typeof setup>) => ((s.state as { moveComments: string }).moveComments = "off")],
  ] as const) {
    const s = setup(blunderEngine());
    tweak(s);
    await s.play([...ITALIAN, "Ba6", "bxa6"]);
    assert.deepEqual(s.said, [], what);
  }
});

test("Patricia first: nothing is analysed in the background while she thinks", async () => {
  const engine = blunderEngine();
  const { flags, play, explainer } = setup(engine);
  flags.busy = true;
  await play(["e4"]);
  assert.deepEqual(engine.asked, []);
  flags.busy = false;
  await settle(explainer);
  assert.equal(engine.asked.length, 2);
});

test("!eval during the game: the position before Trixie's last move, never her newest one", async () => {
  const { explainer, play } = setup(blunderEngine());
  await play([...ITALIAN, "Ba6"]);
  const reply = await explainer.evalReply();
  assert.equal(reply, "Stockfish at Trixie's last turn (move 7): +0.3, about level. Material is level.");
  for (const leak of ["-4.7", "blunder", "Nbd2", "a6"]) assert.ok(!reply?.includes(leak), `no ${leak}`);

  await play([...ITALIAN, "Ba6", "bxa6"]);
  assert.equal(
    await explainer.evalReply(),
    "Stockfish at Trixie's last turn (move 7): +0.3, about level. Black is up a bishop. Latest swing: 7.Ba6 by Trixie was a blunder: it left the bishop on a6 hanging, and 7...bxa6 took it.",
  );
});

test("!eval before Trixie's first move, and after the game", async () => {
  const { explainer, play, game } = setup(blunderEngine(), { trixie: "black" });
  await play(["e4"]);
  assert.equal(await explainer.evalReply(), "Stockfish weighs in once Trixie has made her first move.");
  await play([...ITALIAN, "Ba6", "bxa6"]);
  game.status = "resign";
  assert.equal(
    await explainer.evalReply(),
    "Stockfish on the final position: -4.2, Black is winning. Black is up a bishop. Biggest swing: 7.Ba6 by Opponent was a blunder: it left the bishop on a6 hanging, and 7...bxa6 took it. Better was 7.Nbd2.",
  );
});

test("!eval falls back to the old reply when it's off or there's no engine", async () => {
  const off = setup(blunderEngine(), { settings: { evalCommand: false } });
  await off.play(["e4", "e5"]);
  assert.equal(await off.explainer.evalReply(), null);
  const none = setup(blunderEngine(), { extra: { engine: null } });
  await none.play(["e4", "e5"]);
  assert.equal(await none.explainer.evalReply(), null);
});

test("a takeback forgets what came after it", async () => {
  const { explainer, play, game, said } = setup(blunderEngine());
  await play([...ITALIAN, "Ba6"]);
  await play(ITALIAN);
  await play([...ITALIAN, "Nbd2", "h6"]);
  assert.deepEqual(said, []);
  game.status = "draw";
  const reply = await explainer.evalReply();
  assert.ok(reply && !reply.includes("Ba6"), reply ?? "");
});

test("the Gemini hook rewords the line; without an answer the plain line is said", async () => {
  const worded = setup(blunderEngine(), {
    settings: { rephrase: true },
    extra: { canRephrase: () => true, rephrase: async () => ({ text: "[sighs] My bishop on a6, gone to bxa6. Rude.", emotion: "sad" }) },
  });
  await worded.play([...ITALIAN, "Ba6", "bxa6"]);
  assert.deepEqual(worded.said.map((s) => [s.text, s.writer, s.emotion]), [["[sighs] My bishop on a6, gone to bxa6. Rude.", "brain", "sad"]]);

  const plain = setup(blunderEngine(), { settings: { rephrase: true }, extra: { canRephrase: () => true, rephrase: async () => null } });
  await plain.play([...ITALIAN, "Ba6", "bxa6"]);
  assert.deepEqual(plain.said.map((s) => [s.text, s.writer]), [[OWN_LINE, "scripted"]]);

  const notNow = setup(blunderEngine(), { settings: { rephrase: true }, extra: { canRephrase: () => false, rephrase: async () => assert.fail("not asked") } });
  await notNow.play([...ITALIAN, "Ba6", "bxa6"]);
  assert.deepEqual(notNow.said.map((s) => s.writer), ["scripted"]);
});

test("an engine failure shows in the control room, and it tries again later", async () => {
  let now = 0;
  const engine = blunderEngine();
  engine.failNext = true;
  const { services, play, explainer } = setup(engine, { extra: { now: () => now } });
  await play(["e4"]);
  assert.equal(services[0]?.state, "error");
  assert.equal(explainer.available, false);
  assert.equal(engine.asked.length, 1, "waits before retrying");
  now += 6_000;
  await settle(explainer);
  assert.equal(explainer.available, true);
  assert.equal(services.at(-1)?.state, "ok");
});

test("checkmate and stalemate are scored without the engine", () => {
  assert.deepEqual(terminalAnalysis(fenAfter(["f3", "e5", "g4", "Qh4#"]))?.white, { mate: -1 });
  assert.deepEqual(terminalAnalysis("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")?.white, { cp: 0 });
  assert.equal(terminalAnalysis(fenAfter(["e4"])), null);
});

/** A finished game (7.Ba6?? bxa6, she resigns) and her review, with a clock, her voice and the board under test control. */
async function reviewSetup(rephrase?: ExplainerDeps["rephrase"]) {
  const clock = { now: 0, quiet: false, talking: false };
  const lines: SpeakRequest[] = [];
  const boards: (ReviewView | null)[] = [];
  const saved: ReviewedGame[] = [];
  const s = setup(blunderEngine(), {
    settings: { rephrase: Boolean(rephrase) },
    extra: {
      rephrase,
      canRephrase: () => Boolean(rephrase),
      now: () => clock.now,
      talking: () => clock.talking,
      showReview: (v) => boards.push(v),
      saveReview: (g) => saved.push(g),
      speak: (req) => {
        if (!clock.quiet) return false;
        lines.push(req);
        return true;
      },
    },
  });
  await s.play([...ITALIAN, "Ba6", "bxa6", "Bg5"]);
  s.game.status = "resign";
  s.game.winner = "black";
  await settle(s.explainer);
  /** Time passes; the explainer looks again (it does every second on stream). */
  const wait = async (ms: number) => {
    clock.now += ms;
    await settle(s.explainer);
  };
  return { ...s, clock, lines, boards, saved, wait };
}

test("after the game she goes through it on the board from the start, stopping at each important moment", async () => {
  const { clock, lines, boards, wait, explainer } = await reviewSetup();
  assert.equal(explainer.reviewing(), true, "the next game waits for the review");
  assert.equal(explainer.reviewPhase(), "coming", "her game-end words still go; chat and alerts wait");
  assert.equal(lines.length, 0, "not straight away: her game-end line first");
  await wait(7_000);
  assert.equal(lines.length, 0, "she's still talking");
  assert.equal(boards.length, 0);
  /** She says the line on the board now, and stops. */
  const sayIt = async () => {
    clock.talking = true;
    await wait(2_000);
    clock.talking = false;
    await wait(1_000);
    await wait(2_000);
  };
  /** The board plays the stretch on it now (no line). */
  const playIt = async () => {
    const b = boards.at(-1)!;
    assert.equal(b.speech, undefined, "nothing said meanwhile");
    await wait((b.frames.length - 1) * b.gapMs + 700);
  };

  // The intro, on the starting position.
  clock.quiet = true;
  await wait(3_000);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].kind, "review");
  assert.equal(explainer.reviewPhase(), "onBoard", "from now on, only the review");
  assert.equal(lines[0].text, "Time to learn from that game. I found one moment worth a look. Let's go from the start.");
  assert.equal(boards[0]?.frames[0].fen, fenAfter([]));
  assert.equal(boards[0]?.speech, lines[0].boardKey, "the board follows her line");

  // To the moment, one move at a time.
  await sayIt();
  assert.equal(boards.length, 2);
  assert.deepEqual(
    boards[1]!.frames.map((f) => f.fen),
    Array.from({ length: 13 }, (_, k) => fenAfter(ITALIAN.slice(0, k))),
  );
  await wait(1_000);
  assert.equal(lines.length, 1, "the board is still going");
  await playIt();

  // Stockfish's line, move by move as she names each one.
  assert.equal(lines.length, 2);
  assert.equal(
    lines[1].text,
    "Move 7, my bishop to a6: a blunder. After bishop to a6, pawnie takes a6, bishop to g5, bishop to b6, knight to d2, Black is now winning, up a piece.",
  );
  assert.equal(boards[2]?.speech, lines[1].boardKey);
  assert.deepEqual(
    boards[2]!.frames.map((f) => f.cue),
    [undefined, "after bishop to a6", "pawnie takes a6", "bishop to g5", "bishop to b6", "knight to d2"],
  );

  // Never heard (her line went missing, or waits for approval): the board moves on after a while.
  await wait(30_000);
  assert.equal(boards.length, 3);
  await wait(16_000);
  assert.equal(boards.length, 4);

  // Back to the moment, then why and what was better.
  assert.deepEqual(boards[3]!.frames.at(-1)?.fen, fenAfter(ITALIAN));
  await playIt();
  assert.equal(lines.length, 3);
  assert.equal(lines[2].text, "It left my bishop on a6 hanging. Knight to d2 was better.");
  assert.deepEqual(boards[4]!.frames[0].arrows, [
    { from: "c4", to: "a6", color: "red" },
    { from: "b1", to: "d2", color: "green" },
  ]);
  assert.deepEqual(boards[4]!.frames[0].marks, ["a6"]);

  // On to the end of the game, and a last word.
  await sayIt();
  assert.equal(boards[5]!.frames.at(-1)?.fen, fenAfter([...ITALIAN, "Ba6", "bxa6", "Bg5"]));
  await playIt();
  assert.equal(lines.at(-1)?.text, "And that's the review. Lesson learned!");
  assert.equal(explainer.reviewing(), true);

  // Done: the board goes back to the game, and the bot may start the next one.
  await sayIt();
  assert.equal(boards.at(-1), null);
  assert.equal(explainer.reviewing(), false);
  assert.equal(explainer.reviewPhase(), "none", "everything that waited may go now");
  await wait(60_000);
  assert.equal(lines.length, 4, "once");
});

test("a new game cuts the review short and gives the board back", async () => {
  const { clock, lines, boards, wait, explainer, game, play } = await reviewSetup();
  clock.quiet = true;
  await wait(10_000);
  assert.equal(lines.length, 1);
  assert.equal(boards.length, 1);
  game.id = "g2";
  game.status = "started";
  game.winner = undefined;
  await play(["e4"]);
  assert.equal(boards.at(-1), null);
  assert.equal(explainer.reviewing(), false);
  await wait(60_000);
  assert.equal(lines.filter((l) => l.kind === "review").length, 1);
});

test("the review starts only while the game is news, but then runs to the end", async () => {
  const late = await reviewSetup();
  await late.wait(121_000);
  late.clock.quiet = true;
  await late.wait(1_000);
  assert.equal(late.lines.length, 0, "too late to start");
  assert.equal(late.explainer.reviewing(), false);

  const slow = await reviewSetup();
  slow.clock.quiet = true;
  await slow.wait(110_000);
  assert.equal(slow.lines.length, 1);
  for (let i = 0; i < 20 && slow.explainer.reviewing(); i++) await slow.wait(50_000);
  assert.equal(slow.lines.length, 4, "past two minutes, still going to the end");
  assert.equal(slow.explainer.reviewing(), false);
});

test("no review when it's switched off, for an aborted or very short game, or a game not seen live", async () => {
  const cases: [string, (s: ReturnType<typeof setup>) => void, string[]][] = [
    ["switched off", (s) => (s.settings.review = false), [...ITALIAN, "Ba6", "bxa6"]],
    ["aborted", (s) => (s.game.status = "aborted"), ["e4", "e5"]],
    ["too short", (s) => (s.game.status = "resign"), ["e4", "e5", "Qh5"]],
  ];
  for (const [what, end, moves] of cases) {
    let now = 0;
    const s = setup(blunderEngine(), { extra: { now: () => now } });
    await s.play(moves);
    if (what !== "aborted" && what !== "too short") s.game.status = "resign";
    end(s);
    await settle(s.explainer);
    now += 10_000;
    await settle(s.explainer);
    assert.deepEqual(s.said.filter((l) => l.kind === "review"), [], what);
  }
  // Started after the game was over (a restart): nothing to review.
  let now = 0;
  const late = setup(blunderEngine(), { extra: { now: () => now } });
  late.game.status = "mate";
  await late.play([...ITALIAN, "Ba6", "bxa6"]);
  now += 10_000;
  await settle(late.explainer);
  assert.deepEqual(late.said, []);
});

test("a finished review goes to the PGN file: every line she said, after the move it was about", async () => {
  const { clock, lines, saved, wait, explainer } = await reviewSetup();
  clock.quiet = true;
  await wait(3_000);
  for (let i = 0; i < 40 && explainer.reviewing(); i++) await wait(50_000);
  assert.equal(explainer.reviewing(), false);
  assert.equal(saved.length, 1, "once, when it's over");
  const g = saved[0]!;
  assert.deepEqual(
    g.comments.map((c) => c.ply),
    [0, 13, 13, 15],
    "intro before the game, both lines on 7.Ba6, the last word after the last move",
  );
  assert.deepEqual(g.comments.map((c) => c.text), lines.map((l) => l.text));
  assert.deepEqual(g.marks, [{ ply: 13, verdict: "blunder", better: "Nbd2" }]);
  assert.equal(g.status, "resign");
  assert.equal(g.winner, "black");
  assert.deepEqual(g.san, [...ITALIAN, "Ba6", "bxa6", "Bg5"]);
  await wait(60_000);
  assert.equal(saved.length, 1);
});

test("a review cut short is saved with what she said so far; one never started isn't", async () => {
  const cut = await reviewSetup();
  cut.clock.quiet = true;
  await cut.wait(10_000);
  cut.game.id = "g2";
  cut.game.status = "started";
  cut.game.winner = undefined;
  await cut.play(["e4"]);
  assert.equal(cut.saved.length, 1);
  assert.deepEqual(cut.saved[0]!.comments.map((c) => c.ply), [0]);

  const never = await reviewSetup();
  await never.wait(121_000);
  never.clock.quiet = true;
  await never.wait(1_000);
  assert.equal(never.saved.length, 0);
});

test("Move of the Game reaches the postgame board, narration and PGN comment at the queen offer", async () => {
  const moves = "e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#".split(" ");
  const before = fenAfter(moves.slice(0, 30));
  const after = fenAfter(moves.slice(0, 31));
  const engine = new FakeEngine(new Map([
    [before, { white: { mate: 2 }, pv: uci(before, "Qb8+ Nxb8 Rd8#") }],
    [after, { white: { mate: 1 }, pv: uci(after, "Nxb8 Rd8#") }],
  ]));
  const boards: ReviewView[] = [];
  const saved: ReviewedGame[] = [];
  let now = 0;
  const s = setup(engine, { extra: {
    now: () => now,
    showReview: v => { if (v) boards.push(v); },
    saveReview: g => saved.push(g),
  } });
  await s.play(moves);
  assert.equal(boards.length, 0);
  assert.ok(!s.said.some(req => req.text.includes("move of the game")));
  s.game.status = "mate";
  s.game.winner = "white";
  await settle(s.explainer);
  for (let i = 0; i < 100 && s.explainer.reviewing(); i++) {
    now += 10_000;
    await settle(s.explainer);
  }
  const highlight = boards.find(b => b.title.includes("Move of the Game"));
  assert.deepEqual(highlight?.frames.slice(1).map(f => f.lastMove), uci(before, "Qb8+ Nxb8 Rd8#"));
  assert.match(saved[0]?.comments.find(c => c.ply === 31)?.text ?? "", /offered my queen.*rook delivers checkmate on d8/);
});

test("review keeps the hanging bishop and better move out of the optional rewrite", async () => {
  const asked: string[] = [];
  const { clock, wait } = await reviewSetup(async spoken => {
    asked.push(spoken.text);
    return { text: "My brilliant sacrifice!", emotion: "smug" };
  });
  asked.length = 0;
  clock.quiet = true;
  await wait(10_000);
  assert.equal(asked.length, 2);
  assert.doesNotMatch(asked.join(" "), /bishop|knight|hanging/i);
});
