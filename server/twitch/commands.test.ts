import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameView, StreamState } from "../../shared/types";
import { Cooldowns, evalText, HELP_TEXT, parseCommand, queueText, ratingText, recordText, runCommand, type Chatter, type CommandDeps } from "./commands";

const viewer: Chatter = { id: "1", login: "pawnstorm", displayName: "PawnStorm", privileged: false };
const mod: Chatter = { id: "2", login: "modder", displayName: "Modder", privileged: true };

function game(patch: Partial<GameView> = {}): GameView {
  return {
    id: "g",
    url: "https://lichess.org/g",
    fen: "startpos",
    trixieColor: "white",
    white: { name: "Trixie" },
    black: { name: "Opp" },
    turn: "white",
    moves: [],
    status: "started",
    clockAt: 0,
    ...patch,
  };
}

function state(patch: Partial<StreamState> = {}): StreamState {
  return {
    game: null,
    record: { wins: 1, losses: 2, draws: 0 },
    bot: { account: "Trixie_Tal" },
    viewerQueue: { entries: [], current: null, settings: { open: true } },
    ...patch,
  } as unknown as StreamState;
}

test("parseCommand: names, aliases and arguments", () => {
  assert.deepEqual(parseCommand("!Challenge   Foo  "), { name: "challenge", args: ["Foo"] });
  assert.deepEqual(parseCommand("!play foo"), { name: "challenge", args: ["foo"] });
  assert.deepEqual(parseCommand("!commands"), { name: "help", args: [] });
  assert.equal(parseCommand("!nope"), null);
  assert.equal(parseCommand("hi !help"), null);
  assert.equal(parseCommand("!"), null);
});

test("cooldowns: global gap, per-user gap, mods skip the per-user one", () => {
  const cd = new Cooldowns(3_000, 15_000);
  assert.equal(cd.take("eval", viewer, 0), true);
  assert.equal(cd.take("eval", mod, 1_000), false, "global cooldown");
  assert.equal(cd.take("eval", mod, 3_000), true);
  assert.equal(cd.take("eval", viewer, 7_000), false, "per-user cooldown");
  assert.equal(cd.take("eval", viewer, 15_000), true);
  assert.equal(cd.take("record", viewer, 15_000), true, "commands are separate");
  assert.equal(cd.take("eval", mod, 18_100), true, "mods only wait for the global gap");
});

test("eval text from White's score, mate, and no game", () => {
  assert.match(evalText(null), /No game/);
  assert.match(evalText(game({ evalCp: 135 })), /\+1\.35 \(White is better\)/);
  assert.match(evalText(game({ evalCp: -80 })), /-0\.80 \(Black is better\)/);
  assert.match(evalText(game({ evalCp: 12 })), /about level/);
  assert.match(evalText(game({ mate: -3 })), /mate in 3 for Black/);
  assert.match(evalText(game()), /hasn't looked/);
  assert.match(evalText(game({ status: "mate", evalCp: 50 })), /No game/);
});

test("record and rating text", () => {
  assert.equal(recordText(state()), "This stream: 1 win, 2 losses, 0 draws.");
  assert.equal(
    ratingText({ blitz: { rating: 1850, games: 10 }, rapid: { rating: 1900, prov: true, games: 3 }, bullet: { rating: 1500, games: 0 } }),
    "Trixie on Lichess: Blitz 1850 · Rapid 1900?",
  );
  assert.match(ratingText(null), /Couldn't reach/);
  assert.match(ratingText({}), /no rated games/);
});

test("queue text shows who's up and the first five", () => {
  assert.match(queueText(state()), /Nobody's waiting/);
  const entries = ["a", "b", "c", "d", "e", "f", "pawnstorm"].map((n, i) => ({ id: String(i), twitchUser: n, twitchName: n.toUpperCase(), lichessName: n, at: 0 }));
  const s = state({ viewerQueue: { entries, current: { ...entries[0], until: 0 }, settings: { open: true } } as unknown as StreamState["viewerQueue"] });
  const text = queueText(s, viewer);
  assert.match(text, /Up now: A \(a\)/);
  assert.match(text, /1\. A, 2\. B, 3\. C, 4\. D, 5\. E \(\+2 more\)/);
  assert.match(text, /you're #7/);
});

test("runCommand routes to the right answer", async () => {
  const calls: string[] = [];
  const deps: CommandDeps = {
    state: () => state({ game: game({ evalCp: 40 }) }),
    join: async (c, name) => (calls.push(`join ${c.login} ${name}`), "joined"),
    leave: (c) => (calls.push(`leave ${c.login}`), "left"),
    ratings: async () => ({ blitz: { rating: 1800, games: 5 } }),
  };
  assert.equal(await runCommand("challenge", ["Foo"], viewer, deps), "joined");
  assert.equal(await runCommand("leave", [], viewer, deps), "left");
  assert.deepEqual(calls, ["join pawnstorm Foo", "leave pawnstorm"]);
  assert.match((await runCommand("game", [], viewer, deps))!, /lichess\.org\/g/);
  assert.match((await runCommand("lichess", [], viewer, deps))!, /@\/Trixie_Tal/);
  assert.match((await runCommand("rating", [], viewer, deps))!, /Blitz 1800/);
  assert.match((await runCommand("help", [], viewer, deps))!, /!challenge/);
});

test("!eval: the Stockfish explainer's reply, else Patricia's number as before", async () => {
  const base: CommandDeps = {
    state: () => state({ game: game({ evalCp: 40 }) }),
    join: async () => "joined",
    leave: () => "left",
    ratings: async () => null,
  };
  const old = evalText(game({ evalCp: 40 }));
  assert.equal(await runCommand("eval", [], viewer, base), old);
  assert.equal(await runCommand("eval", [], viewer, { ...base, explain: async () => "Stockfish at Trixie's last turn (move 7): +0.3, about level." }), "Stockfish at Trixie's last turn (move 7): +0.3, about level.");
  assert.equal(await runCommand("eval", [], viewer, { ...base, explain: async () => null }), old);
  assert.equal(await runCommand("eval", [], viewer, { ...base, explain: () => Promise.reject(new Error("engine gone")) }), old);
});

test("!feedback: aliases, the whole message, and quiet when nobody takes it", async () => {
  assert.deepEqual(parseCommand("!feedback talk  more about openings"), { name: "feedback", args: ["talk", "more", "about", "openings"] });
  assert.equal(parseCommand("!suggest x")?.name, "feedback");
  assert.equal(parseCommand("!idea x")?.name, "feedback");
  assert.match(HELP_TEXT, /!feedback/);
  const base: CommandDeps = { state: () => state(), join: async () => "joined", leave: () => "left", ratings: async () => null };
  const got: string[] = [];
  const deps: CommandDeps = { ...base, feedback: (c, text) => (got.push(`${c.login}: ${text}`), "thanks") };
  assert.equal(await runCommand("feedback", ["talk", "more", "about", "openings"], viewer, deps), "thanks");
  assert.deepEqual(got, ["pawnstorm: talk more about openings"]);
  assert.equal(await runCommand("feedback", ["hi"], viewer, base), null);
});

test("cooldowns: !feedback has no chat-wide gap, only a short one per viewer", () => {
  const cd = new Cooldowns(3_000, 15_000);
  const other: Chatter = { id: "3", login: "other", displayName: "Other", privileged: false };
  assert.equal(cd.take("feedback", viewer, 0), true);
  assert.equal(cd.take("feedback", other, 100), true, "another viewer right after is still heard");
  assert.equal(cd.take("feedback", viewer, 2_000), false);
  assert.equal(cd.take("feedback", viewer, 5_000), true);
});
