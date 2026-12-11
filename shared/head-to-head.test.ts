import { test } from "node:test";
import assert from "node:assert/strict";
import { headToHead } from "./head-to-head";
import type { GameView, SessionGame } from "./types";

const game = (patch: Partial<GameView> = {}) =>
  ({
    id: "now",
    trixieColor: "black",
    white: { name: "KnightOwl" },
    black: { name: "Trixie_Tal" },
    ...patch,
  }) as GameView;

const played = (id: string, opponent: string, result: SessionGame["result"]): SessionGame => ({ id, opponent, result, how: "", at: 0 });

test("headToHead: lifetime from Lichess, this stream from the results", () => {
  const session = [played("b", "knightowl", "loss"), played("x", "Someone", "win"), played("a", "KnightOwl", "win")];
  const h = headToHead(game({ opponentInfo: { vsTrixie: { wins: 4, draws: 1, losses: 2 } } }), session);
  assert.deepEqual(h, { opponent: "KnightOwl", lifetime: { wins: 4, draws: 1, losses: 2 }, stream: { wins: 1, draws: 0, losses: 1 } });
});

test("headToHead: the game on the board joins the lifetime count once it's over", () => {
  const g = game({ opponentInfo: { vsTrixie: { wins: 0, draws: 0, losses: 0 } } });
  assert.deepEqual(headToHead(g, [])?.lifetime, { wins: 0, draws: 0, losses: 0 });
  assert.deepEqual(headToHead(g, [played("now", "KnightOwl", "draw")]), {
    opponent: "KnightOwl",
    lifetime: { wins: 0, draws: 1, losses: 0 },
    stream: { wins: 0, draws: 1, losses: 0 },
  });
});

test("headToHead: unknown lifetime, no game, anonymous", () => {
  assert.deepEqual(headToHead(game(), []), { opponent: "KnightOwl", stream: { wins: 0, draws: 0, losses: 0 } });
  assert.equal(headToHead(null, []), null);
  assert.equal(headToHead(game({ white: { name: "Anonymous" } }), []), null);
});
