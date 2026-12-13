import { test } from "node:test";
import assert from "node:assert/strict";
import { DIALOGUE, DIALOGUE_GROUPS, dialogueFace, dialogueLine, dialogueScript, isTwitchFollowLine, lineClip } from "./dialogue";
import { pawnieWords } from "./pawnie";
import { faceFor, stripTags } from "./voice";

test("every line of the spec, the laughter library, the move comments and the long talks is in, once", () => {
  // Plus 30 follow-and-subscribe lines in one group, two 10-line sacrifice groups, and
  // 131 lines about what a move did (captures, threats, forks, checks…) in 16 groups, and
  // 48 tactic lines (knight and royal forks, skewers, pins, double and discovered checks) in 6.
  // And 20 in-game musings (thinking out loud) in 5 situations.
  // And 29 after-the-game paragraphs in 11 endings.
  // And 110 short "how she feels" lines, one group per in-game feeling.
  // And 50 between-games lines in 7 groups.
  // And 28 growing-the-channel lines (subscribe after a win, members invite, a question for chat) in 3.
  // And 28 quick-button lines (introduce herself, ask for challengers, say goodbye) in 3.
  // And 16 favorite-opening lines (the Smith-Morra and the Alien Gambit) in 2.
  // And 28 start-of-game lines (greeting the opponent, naming the opening) in 4.
  assert.equal(DIALOGUE.length, 225 + 110 + 82 + 23 + 23 + 30 + 20 + 131 + 48 + 20 + 29 + 110 + 50 + 28 + 28 + 16 + 28);
  assert.equal(DIALOGUE_GROUPS.length, 25 + 11 + 11 + 4 + 5 + 1 + 2 + 16 + 6 + 5 + 11 + 11 + 7 + 3 + 3 + 2 + 4);
  assert.equal(new Set(DIALOGUE.map((l) => l.id)).size, DIALOGUE.length);
});

test("quick-button lines have a trigger, so she never says them on her own", () => {
  const quick = DIALOGUE_GROUPS.filter((g) => g.section === "quick");
  assert.deepEqual(quick.map((g) => g.id), ["intro", "challenge_me", "outro"]);
  for (const g of quick) for (const l of g.lines) assert.match(l.trigger ?? "", /^quick_/, l.id);
  // Asking for challengers names the chat command that works on Twitch and YouTube.
  for (const l of DIALOGUE.filter((x) => x.group === "challenge_me")) assert.match(l.text, /!challenge/, l.id);
});

test("the follow-and-subscribe lines cover her moods, not only the cheerful one", () => {
  const promo = DIALOGUE.filter((l) => l.group === "promo");
  assert.equal(promo.length, 30);
  assert.equal(dialogueLine("promo_001")?.category, "audience");
  const faces = new Set(promo.map(dialogueFace));
  for (const face of ["happy", "smug", "sad", "angry", "shocked", "scared", "thinking", "neutral"] as const) {
    assert.ok(faces.has(face), `no ${face} line`);
  }
});

test("ids follow the spec's numbering", () => {
  assert.equal(dialogueLine("funny_001")?.text, "Chess is a game of intelligence. That's why I sometimes wonder what I'm doing here.");
  assert.equal(dialogueLine("advanced_100")?.emotion, "warm");
  assert.equal(dialogueLine("winning_001")?.trigger, "position_winning");
  assert.equal(dialogueLine("winning_001")?.priority, 60);
  // The last game-end line starts the next game, the rest are for a finished game.
  assert.equal(dialogueLine("game_end_010")?.trigger, "new_game");
  assert.equal(dialogueLine("game_end_001")?.trigger, "game_finished");
});

test("every emotion shows one of her faces and is never spoken", () => {
  for (const line of DIALOGUE) {
    assert.ok(faceFor(line.emotion), `${line.id}: no face for "${line.emotion}"`);
    assert.ok(!/[[\]`]/.test(line.text), `${line.id}: markup in the spoken text`);
    assert.equal(stripTags(dialogueScript(line)), line.text, `${line.id}: the subtitle must be exactly the words`);
  }
  assert.equal(dialogueScript(dialogueLine("cute_090")!), "[sweetly threatening] I'm cute, not harmless. There's a difference.");
  assert.equal(dialogueFace(dialogueLine("cute_090")!), "smug");
});

test("critical game events outrank idle chatter", () => {
  const prio = (id: string) => dialogueLine(id)!.priority;
  assert.ok(prio("check_001") > prio("trixie_blunder_001"));
  assert.ok(prio("trixie_blunder_001") > prio("winning_001"));
  assert.ok(prio("winning_001") > prio("opening_001"));
  assert.ok(prio("opening_001") > prio("funny_001"));
});

test("laughs are one category, and never follow each other", () => {
  const laughs = DIALOGUE.filter((l) => l.category === "laughter");
  assert.equal(laughs.length, 110);
  assert.ok(laughs.every((l) => l.id.startsWith("laugh_") || l.id.startsWith("vocal_")));
  assert.ok(laughs.filter((l) => l.id.startsWith("laugh_")).every((l) => l.cooldownGroup === "laughter"));
  assert.equal(dialogueLine("laugh_tiny_001")?.duration, "tiny");
  assert.equal(dialogueLine("laugh_long_040")?.duration, "long");
  assert.equal(dialogueLine("vocal_110")?.text, "Heh.");
  // The longest tag survives whole: tags may run to 60 characters.
  const long = dialogueLine("laugh_special_093")!;
  assert.equal(stripTags(dialogueScript(long)), "Heh... hehehe... AHAHAHAHA!");
});

test("compound laugh tags pick the face their mood word names", () => {
  const cases: [string, string][] = [
    ["tiny giggle", "happy"],
    ["can't stop laughing", "happy"],
    ["surprised laugh", "happy"], // a laugh beats plain surprise
    ["dramatic evil laugh", "smug"],
    ["evil giggle turning into laughter", "smug"],
    ["sarcastic laugh followed by a sigh", "smug"],
    ["nervous laugh turning into panic", "scared"],
    ["forced laugh", "scared"],
    ["sleepy snicker", "neutral"],
    ["yawning laugh", "neutral"],
    ["disappointed sigh", "sad"],
    ["annoyed sigh", "angry"],
    ["relieved sigh", "happy"],
    ["impressed", "shocked"],
    ["surprised", "shocked"],
  ];
  for (const [tag, face] of cases) assert.equal(faceFor(tag), face, tag);
  assert.equal(faceFor("whispers"), null);
});

test("a line's clip: imported files count, other voices don't", () => {
  const line = dialogueLine("funny_005")!;
  const clip = (over: Partial<{ id: string; lineId: string; script: string; voiceId: string; modelId: string }>) => ({
    id: "x", script: "something else", voiceId: "kurumin", modelId: "eleven_v4", ...over,
  });
  // An import tagged with the line plays, even though its text differs and it has no voice.
  const imported = clip({ id: "imp", lineId: line.id, script: "[smug] Chess players don't have trust issues!", voiceId: "", modelId: "imported" });
  assert.equal(lineClip(line, [imported], "kurumin")?.id, "imp");
  // So does an import with exactly the line's text.
  assert.equal(lineClip(line, [clip({ id: "imp2", script: dialogueScript(line), voiceId: "", modelId: "imported" })], "kurumin")?.id, "imp2");
  // A clip made in another ElevenLabs voice doesn't.
  assert.equal(lineClip(line, [clip({ id: "other", lineId: line.id, voiceId: "someone" })], "kurumin"), undefined);
  // A clip made from the line beats one that only shares its text; the newest (first) wins.
  const byText = clip({ id: "text", script: dialogueScript(line) });
  const byLine = clip({ id: "line", lineId: line.id });
  assert.equal(lineClip(line, [byText, byLine], "kurumin")?.id, "line");
  assert.equal(lineClip(line, [clip({ id: "new", lineId: line.id }), clip({ id: "old", lineId: line.id })], "kurumin")?.id, "new");
});

test("long talks keep their emotion tags all the way through", () => {
  const stories = DIALOGUE.filter((l) => l.category === "long_form");
  assert.equal(stories.length, 23);
  const tal = dialogueLine("talk_personal_002")!;
  assert.equal(tal.title, "Why Mikhail Tal is my favorite grandmaster");
  assert.equal(tal.emotion, "excited");
  // Sent as written: the story's own tags, not one emotion stuck on the front.
  assert.ok(tal.script?.startsWith("[excited] Okay, okay, we need to talk about someone very important."));
  assert.ok(tal.script?.includes("[dramatic pause] Mikhail Tal! [happy giggle] Ehehehe!"));
  assert.equal(dialogueScript(tal), tal.script);
  assert.ok(!tal.text.includes("["), "the subtitle has no tags");
  // Every tag in every story and in-game musing shows a face or is pure timing.
  const musings = DIALOGUE.filter((l) => l.category === "musing");
  assert.equal(musings.length, 20);
  const endings = DIALOGUE.filter((l) => l.id.startsWith("end_"));
  assert.equal(endings.length, 29);
  for (const l of [...stories, ...musings, ...endings]) {
    // An ending is a paragraph too, a little shorter: the next game is waiting.
    if (l.id.startsWith("end_")) assert.ok(l.text.split(" ").length >= 65, `${l.id} is only ${l.text.split(" ").length} words`);
    // A musing is a real paragraph: long enough to fill a quiet stretch of the game.
    if (l.category === "musing") assert.ok(l.text.split(" ").length >= 90, `${l.id} is only ${l.text.split(" ").length} words`);
    for (const m of l.script!.matchAll(/\[([^\]]+)\]/g)) {
      assert.ok(faceFor(m[1]) || /pause|whisper|softly/.test(m[1]) || m[1] === "small giggle", `${l.id}: [${m[1]}]`);
    }
  }
  assert.equal(faceFor("dramatic pause"), null);
  assert.equal(faceFor("dramatic sigh"), "smug");
  assert.equal(faceFor("conversational"), "neutral");
  // Short transitions are lines of their own.
  assert.equal(dialogueLine("transition_back_001")?.text, "I'm back! Well, technically I never left.");
  assert.equal(DIALOGUE.filter((l) => l.category === "transition").length, 23);
});

test("a saved intro with the retired nickname gives way to the current recording", () => {
  const line = dialogueLine("intro_001")!;
  const stale = { lineId: line.id, script: "[cheerful] Welcome, my darlings!", voiceId: "v", modelId: "m" };
  const current = { ...stale, script: dialogueScript(line) };
  assert.equal(lineClip(line, [stale], "v"), undefined);
  assert.equal(lineClip(line, [stale, current], "v"), current);

  for (const [id, badText] of [
    ["intro_006", "[warm] Hello and welcome! I'm Trixie, and you're Little Trixlings now."],
    ["grow_sub_008", "[warm] Thank you for watching that game with me, Trixlings."],
  ] as const) {
    const target = dialogueLine(id)!;
    const staleTrixling = { lineId: target.id, script: badText, voiceId: "v", modelId: "m" };
    const fresh = { lineId: target.id, script: dialogueScript(target), voiceId: "v", modelId: "m" };
    assert.equal(lineClip(target, [staleTrixling], "v"), undefined, id);
    assert.equal(lineClip(target, [staleTrixling, fresh], "v"), fresh, id);
  }
});

test("isTwitchFollowLine identifies Twitch follow promos and outros", () => {
  for (const id of ["promo_001", "promo_007", "promo_030", "outro_003"]) {
    assert.equal(isTwitchFollowLine(dialogueLine(id)!), true, id);
  }
  for (const id of ["promo_015", "promo_016", "promo_026", "promo_027", "grow_sub_001", "outro_001"]) {
    assert.equal(isTwitchFollowLine(dialogueLine(id)!), false, id);
  }
});

test("the pawnie script and subtitle agree and a stale recording cannot override them", () => {
  const line = dialogueLine("move_pawn_002")!;
  assert.match(line.text, /^Pawnie forward/);
  const current = { lineId: line.id, script: dialogueScript(line), voiceId: "v", modelId: "m" };
  const stale = { ...current, script: current.script.replace("Pawnie", "Pawn") };
  assert.equal(lineClip(line, [stale], "v"), undefined);
  assert.equal(lineClip(line, [stale, current], "v"), current);
});

test("nickname is word-bounded and idempotent", () => {
  const raw = "Pawns! A pawn's move. PawnStorm, @Pawn, pawn_king, centipawns, exd5, e8=Q, pawnie, pawnies.";
  const result = "Pawnies! A pawnie's move. PawnStorm, @Pawn, pawn_king, centipawns, exd5, e8=Q, pawnie, pawnies.";
  assert.equal(pawnieWords(raw), result);
  assert.equal(pawnieWords(result), result);
  assert.equal(pawnieWords("My pawns attack in the Four Pawns Attack."), "My pawnies attack in the Four Pawns Attack.");
});
