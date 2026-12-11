# Chess engine

Put the Patricia binary here as `patricia.exe` (or set `PATRICIA_PATH` in `.env`).
Binaries in this folder are git-ignored.

Patricia source: https://github.com/Adam-Kulju/Patricia (you already have a clone in
`F:\Projects\GitHub\Patricia`). Either download a Windows release from its GitHub
Releases page, or build it with the makefile in that repo and copy the `.exe` here.

Check it works:

```
engine\patricia.exe
uci
isready
go movetime 1000
quit
```

## Stockfish (optional: move explanations)

Stockfish never plays here: it only explains moves on stream (blunder reactions and `!eval`).
Download Stockfish for Windows from https://stockfishchess.org/download/, unzip it and copy the
`.exe` here as `stockfish.exe` (or set `STOCKFISH_PATH` in `.env`). If it doesn't start on this
PC, try a more compatible build from the same page.

Check it the same way as Patricia (`engine\stockfish.exe`, then `uci`, `isready`,
`go movetime 1000`, `quit`), or play a sample game through the explainer: `pnpm explain`.
