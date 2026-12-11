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

## Stockfish (optional, for explanations)

Stockfish only explains the game in words (`!eval`, blunder explanations); Patricia still
plays every move. Download the Windows build from https://stockfishchess.org/download/ and
save the `.exe` here as `stockfish.exe` (or set `STOCKFISH_PATH` in `.env`). Without it,
the explainer is simply off.
