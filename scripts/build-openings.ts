/**
 * Builds server/lichess/opening-book.json from Lichess's official opening names,
 * https://github.com/lichess-org/chess-openings (public domain, CC0): the list lichess.org
 * itself uses to name the opening of a game.
 *
 *   npm run openings              # downloads a.tsv … e.tsv from GitHub
 *   npm run openings -- <folder>  # or reads them from a folder
 *
 * Each row is "eco, name, pgn". Like Lichess, we key each opening by the position its moves
 * reach (EPD: the FEN without the move counters), so a game that transposes still gets the name.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Chess } from "chess.js";

const SOURCE = "https://github.com/lichess-org/chess-openings";
const RAW = "https://raw.githubusercontent.com/lichess-org/chess-openings/master";
const OUT = resolve(process.cwd(), "server/lichess/opening-book.json");

async function tsv(file: string, dir: string | undefined): Promise<string> {
  if (dir) return readFileSync(resolve(dir, file), "utf8");
  const res = await fetch(`${RAW}/${file}`);
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.text();
}

async function main() {
  const dir = process.argv[2];
  const positions: Record<string, [string, string]> = {};
  let maxPly = 0;
  for (const letter of "abcde") {
    const rows = (await tsv(`${letter}.tsv`, dir)).trim().split(/\r?\n/).slice(1);
    for (const row of rows) {
      const [eco, name, pgn] = row.split("\t");
      if (!eco || !name || !pgn) throw new Error(`${letter}.tsv: bad row "${row}"`);
      const chess = new Chess();
      chess.loadPgn(pgn);
      maxPly = Math.max(maxPly, chess.history().length);
      const epd = chess.fen().split(" ").slice(0, 4).join(" ");
      if (positions[epd]) throw new Error(`Two openings reach the same position: ${positions[epd][1]} / ${name}`);
      positions[epd] = [eco, name];
    }
  }
  writeFileSync(OUT, JSON.stringify({ source: SOURCE, maxPly, positions }) + "\n");
  console.log(`${Object.keys(positions).length} openings, up to ${maxPly} plies → ${OUT}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
