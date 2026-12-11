/**
 * Upgrades the Lichess account behind LICHESS_TOKEN to a BOT account.
 *
 *   pnpm lichess:upgrade
 *
 * This is PERMANENT. Lichess only allows it for accounts that have never
 * played a game, and a bot account can never go back to a normal account.
 */
import { config as loadEnv } from "dotenv";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

loadEnv({ path: [".env.local", ".env"], quiet: true });

const token = process.env.LICHESS_TOKEN?.trim();
if (!token) {
  console.error("LICHESS_TOKEN is not set in .env (needs the bot:play scope).");
  process.exit(1);
}

const headers = { Authorization: `Bearer ${token}` };

const res = await fetch("https://lichess.org/api/account", { headers });
if (!res.ok) {
  console.error(`Could not read the account (${res.status}). Check the token.`);
  process.exit(1);
}
const account = (await res.json()) as { username: string; title?: string; count?: { all?: number } };
const games = account.count?.all ?? 0;

console.log(`Account: ${account.username}${account.title ? ` (${account.title})` : ""}`);
console.log(`Games played: ${games}`);

if (account.title === "BOT") {
  console.log("Already a bot account. Nothing to do.");
  process.exit(0);
}
if (games > 0) {
  console.error(
    "\nLichess only upgrades accounts that have never played a game.\n" +
      "Create a fresh account for Trixie, make a token for it, and run this again.",
  );
  process.exit(1);
}

const rl = createInterface({ input: stdin, output: stdout });
const answer = await rl.question(
  `\nThis permanently turns "${account.username}" into a BOT account. It cannot be undone.\n` +
    `Type the username to confirm: `,
);
rl.close();

if (answer.trim().toLowerCase() !== account.username.toLowerCase()) {
  console.log("Cancelled.");
  process.exit(0);
}

const up = await fetch("https://lichess.org/api/bot/account/upgrade", { method: "POST", headers });
if (!up.ok) {
  console.error(`Upgrade failed (${up.status}): ${await up.text()}`);
  process.exit(1);
}
console.log(`Done. ${account.username} is now a Lichess BOT.`);
