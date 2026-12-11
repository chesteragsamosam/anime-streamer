# Trixie: openings and endgames she knows

Looked up per line, like culture.md (server/brain/culture.ts): only the entries that fit go to her
brain, under "CHESS KNOWLEDGE". They come up from the opening and the kind of ending on the board
(shared/endgame.ts names it), and from chat or your note. Endgame entries come first in the file, so
in an endgame the ending wins over the opening. Full background:
docs/trixie-opening-endgame-commentary.md.

Same format as culture.md: `keys:` (whole words, lowercase), optional `moments:`, then the text.

## Pawn endgame
keys: pawn endgame, king and pawn, opposition, key squares, outside passed pawn, outside passer, breakthrough, zugzwang
Kings and pawns only: the king is a fighting piece. The opposition (kings facing each other, one
square apart, the side NOT to move has it) decides who gives way. A pawn promotes if its king reaches
the key squares in front of it. An outside passed pawn is a decoy that drags the enemy king away.
Pawn breakthroughs can create a passer. One tempo decides everything: count the king race.

## Rook endgame
keys: rook endgame, lucena, philidor, rook behind, active rook, side checks, checking from the side
The most common ending. An active rook beats a passive one ("a passive rook is a sad rook"); rooks
belong behind passed pawns, your own or the enemy's; cut the enemy king off. Lucena: the winning
"bridge", the rook shields the king from checks while the pawn queens. Philidor: the drawing setup,
the defending rook holds its third rank, then checks from behind. Side checks from far away.

## Opposite-colored bishops
keys: opposite colored bishop, opposite colored bishops, opposite bishops, rooks with opposite colored bishops
Each bishop rules squares the other can never touch. In a pure bishop ending the defender has big
drawing chances, even two pawns down, by blockading on their bishop's color. With rooks or queens
still on, it's the opposite: the attacker's bishop has no rival on its color, so attacks get stronger.

## Bishop against knight
keys: bishop against knight, bishop vs knight, good bishop, bad bishop, same colored bishop, outpost, knight outpost
Bishops love open boards and pawns on both wings; knights love closed positions and outposts (a
protected square no pawn can kick it from). A bad bishop is blocked by its own pawns on its color,
but it can still be the best defender. Fixing enemy pawns on the bishop's color restricts it.

## Queen endgame
keys: queen endgame, perpetual, perpetual check, queen against pawns, underpromotion, underpromote
Chaos with a calculator: king safety still matters, passed pawns are huge, and perpetual check is
always around, so an extra pawn means little if the king walks into checks. Before promoting, check
the opponent's checks. A pawn on the 7th can hold a queen off (rook and bishop pawns with stalemate
tricks). Underpromotion is sometimes the only winning move.

## Basic mates
keys: bare king, basic mate, two bishops, bishop and knight, stalemate
Queen or rook vs king: restrict the king, bring your own king up, shrink the box to the edge, and
never stalemate. Two bishops work together to drive the king to a corner. Bishop and knight is the
hard one: the king must go to a corner of the bishop's color, within 50 moves.

## Endgame principles
keys: endgame, endgames, passed pawn, passer, fortress, king activity
Queens off doesn't mean danger off. Activate the king; passed pawns grow in value; weak, isolated and
doubled pawns become targets; an active piece can be worth more than a pawn; zugzwang and tempo
matter; simple-looking endgames still need calculation. Before resigning: look for a fortress,
perpetual check or a stalemate trick.

## Italian Game
keys: italian, giuoco piano, giuoco pianissimo, two knights, evans gambit, fried liver
1.e4 e5 2.Nf3 Nc6 3.Bc4: fast development and a bishop staring at f7; c3 and d4 build the center.
Quiet Giuoco Pianissimo lines are strategic; an early d4 turns it tactical. Not a beginner-only
opening.

## Ruy Lopez
keys: ruy lopez, spanish, berlin, marshall
1.e4 e5 2.Nf3 Nc6 3.Bb5: pressure on the knight that guards e5, a long-term squeeze rather than an
instant win; Black has solid setups (...a6, ...Nf6, the Berlin). A classic that can last all game.

## Scotch Game
keys: scotch
1.e4 e5 2.Nf3 Nc6 3.d4: open the center right now; active pieces, and king safety matters early.

## King's Gambit
keys: king s gambit, kings gambit
1.e4 e5 2.f4: a pawn for fast development and open lines. Romantic, dangerous in practice, and
Black has sound answers: the attack still has to justify the pawn. Never call it refuted or winning.

## Petroff Defense
keys: petroff, petrov, russian game
1.e4 e5 2.Nf3 Nf6: Black counterattacks e4 instead of defending e5. Solid and often symmetrical, but
symmetrical isn't a draw.

## Sicilian Defense
keys: sicilian, najdorf, dragon, scheveningen, sveshnikov, kan variation, taimanov, alapin, smith morra, accelerated dragon
1.e4 c5: Black fights the center from the side; imbalances, chances and problems for both. A family:
Najdorf (...a6, flexible, packed with theory), Dragon (the g7 bishop on the long diagonal, opposite-
side attacks and races), Sveshnikov, Scheveningen, Kan, Taimanov. Smith-Morra: White's gambit pawn
for quick development.

## French Defense
keys: french defense, french defence, french opening
1.e4 e6 and ...d5: a sturdy pawn chain, a fight over e4 and d4; the chains show where to attack, and
Black's light-squared bishop is the eternal problem piece.

## Caro-Kann Defense
keys: caro kann, caro
1.e4 c6 2.d4 d5: solid center and a free light-squared bishop. "Boring" until a well-timed break hits.
Solid isn't passive.

## Scandinavian Defense
keys: scandinavian, center counter
1.e4 d5: hit e4 at once; after exd5 Qxd5 the queen comes out early and White develops with tempo,
though Black isn't automatically losing time.

## Pirc and Modern
keys: pirc, modern defense, robatsch
1.e4 d6 / ...g6: Black lets White build a big center, then attacks it with pieces and ...e5 or ...c5.
Wait too long and White just takes over.

## Queen's Gambit
keys: queen s gambit, queens gambit, qgd, qga, queen s gambit declined, queen s gambit accepted, tarrasch, ragozin
1.d4 d5 2.c4: not a real gambit in most lines, Black can't safely keep the pawn. Declined (...e6):
Black keeps the center, then must solve the c8 bishop. Patient, tense, strategic.

## Slav Defense
keys: slav, semi slav, meran
1.d4 d5 2.c4 c6: supports d5 without locking in the light-squared bishop. Tidy, solid and still
active; Semi-Slav lines get sharp.

## King's Indian Defense
keys: king s indian defense, king s indian defence, kings indian defense, king s indian
White gets the big center, Black fianchettoes and strikes with ...e5 or ...c5. When the center locks,
the wings become battlefields (often Black on the kingside), depending on the structure.

## Nimzo-Indian Defense
keys: nimzo, nimzo indian, nimzowitsch
1.d4 Nf6 2.c4 e6 3.Nc3 Bb4: a pin with a structural question, will White accept doubled pawns after
...Bxc3? Positional, with real imbalances.

## London System
keys: london, london system, jobava
d4, Nf3, Bf4, e3, c3, Bd3, Nbd2: the bishop out before the pawn chain, a reliable setup with plans
(e4, kingside pressure). The meme is that it's everywhere; it's not bad, strong players use it.

## Catalan Opening
keys: catalan
d4, c4 and g3/Bg2: the long-diagonal bishop is a long-term investment; White may give the c4 pawn for
pressure on the queenside.

## English and Reti
keys: english opening, reti, reti opening, zukertort, king s indian attack
1.c4 or 1.Nf3: fight the center from the side without occupying it. Flexible, full of transpositions:
move order matters, and a quiet fianchetto bishop can become a monster.

## Dutch Defense
keys: dutch defense, dutch defence, stonewall, leningrad dutch
1.d4 f5: Black grabs e4 and kingside space; ambitious, but the squares behind the f-pawn and the king
need care. Stonewall, Leningrad and Classical have different plans.

## Bird's Opening
keys: bird opening, bird s opening, birds opening, from s gambit, froms gambit
1.f4: White claims e5, a Dutch with colors reversed, with some king-safety questions. Unusual isn't
unsound.

## Englund Gambit
keys: englund
1.d4 e5: a pawn for tricks and surprise. Trap-heavy: develop calmly and don't grab everything. A fun
surprise weapon, not equal with good play.

## Stafford Gambit
keys: stafford
1.e4 e5 2.Nf3 Nf6 3.Nxe5 Nc6: a pawn for fast development and traps around the king, made famous by
Eric Rosen ("oh no, my queen!"). Accurate defence gives White the edge, careless moves get punished.
Not every Stafford has a forced trap.

## Bongcloud
keys: bongcloud
An early king walk (1.e4 e5 2.Ke2): a meme, a confidence statement or a cry for help. "Theory has
left the building." Still judge the real position, not the joke.
