import { test } from "node:test";
import assert from "node:assert/strict";
import { NEON_COMMANDS } from "../../shared/neon-commands";
import { parseCommand } from "./commands";

test("The neon footer advertises supported commands without repeating actions", () => {
  const parsed = NEON_COMMANDS.map(([command]) => parseCommand(command)?.name);
  assert.ok(parsed.every(Boolean));
  assert.equal(new Set(parsed).size, NEON_COMMANDS.length);
});
