import { test } from "node:test";
import assert from "node:assert/strict";
import { mouthTimeline } from "./lipsync";
import {
  clipFileName,
  emotionAt,
  emotionFromTags,
  emotionTimeline,
  estimateScriptAlignment,
  faceFor,
  hasTags,
  lipSyncAlignment,
  stripTags,
  supportsAudioTags,
  tagSpans,
  pageAt,
  captionPages,
  captionPageAt,
  captionAt,
  CAPTION_LEAD_MS,
  CAPTION_HANG_MS,
  CAPTION_MIN_MS,
  CAPTION_GAP_MS,
  subtitlePages,
  voiceScript,
  nameWithSay,
  spokenName,
} from "./voice";

test("only v3/v4 models take audio tags", () => {
  assert.ok(supportsAudioTags("eleven_v4"));
  assert.ok(supportsAudioTags("eleven_v4_turbo"));
  assert.ok(supportsAudioTags("eleven_v3"));
  assert.ok(!supportsAudioTags("eleven_flash_v2_5"));
  assert.ok(!supportsAudioTags("eleven_multilingual_v2"));
});

test("tags come out of the subtitle, punctuation stays tidy", () => {
  assert.equal(stripTags("[excited] Sac sac sac! [whispers] he missed it [laughs]"), "Sac sac sac! he missed it");
  assert.equal(stripTags("Got you [laughs]!"), "Got you!");
  assert.equal(stripTags("[excited] Just type !challenge and your name [laughs] !"), "Just type !challenge and your name!");
  assert.equal(stripTags("No tags here."), "No tags here.");
  assert.equal(stripTags("[sighs]"), "");
  assert.ok(hasTags("a [b] c"));
  assert.ok(!hasTags("a b c"));
});

test("the emotion sets the opening tag unless the line has its own", () => {
  assert.equal(voiceScript("Nice try.", "smug", "eleven_v4"), "[mischievously] Nice try.");
  assert.equal(voiceScript("[shouts] NO!", "smug", "eleven_v4"), "[shouts] NO!");
  assert.equal(voiceScript("Hello  chat", "neutral", "eleven_v4"), "Hello chat");
  // Words later in the line keep their own tags.
  assert.equal(voiceScript("I win [laughs] again", "happy", "eleven_v3"), "[cheerfully] I win [laughs] again");
});

test("models without tag support get plain text", () => {
  assert.equal(voiceScript("[shouts] NO! [sighs] fine.", "angry", "eleven_flash_v2_5"), "NO! fine.");
});

/**
 * Real ElevenLabs timing (eleven_v4, Dec 2026) for
 * "[excited] Sac sac sac! [whispers] he didn't even see it coming [laughs]", cut to the parts
 * that matter: tags are timed too, and [laughs] runs 3840–4720 ms — that's the laugh.
 */
function realLine() {
  const parts: [string, number, number][] = [
    ["[excited]", 0, 133], [" ", 133, 160], ["Sac", 160, 400], [" ", 400, 480], ["sac!", 480, 1520], [" ", 1520, 1680],
    ["[whispers]", 1680, 1744], [" ", 1744, 1760], ["he", 1760, 1920], [" ", 1920, 2000], ["coming", 3240, 3520], [" ", 3520, 3840],
    ["[laughs]", 3840, 4720],
  ];
  const chars: string[] = [];
  const startsMs: number[] = [];
  const endsMs: number[] = [];
  for (const [text, s, e] of parts) {
    const cs = Array.from(text);
    cs.forEach((c, i) => {
      chars.push(c);
      startsMs.push(s + ((e - s) * i) / cs.length);
      endsMs.push(s + ((e - s) * (i + 1)) / cs.length);
    });
  }
  return { chars, startsMs, endsMs };
}

test("tags are found with their times", () => {
  assert.deepEqual(
    tagSpans(realLine()).map((t) => [t.word, Math.round(t.startMs), Math.round(t.endMs)]),
    [["excited", 0, 133], ["whispers", 1680, 1744], ["laughs", 3840, 4720]],
  );
});

test("the mouth skips silent tags but keeps moving through the laugh", () => {
  const lip = lipSyncAlignment(realLine());
  assert.ok(!lip.chars.includes("["));
  assert.equal(lip.chars.slice(0, 5).join(""), " Sac ");
  const laugh = lip.chars.map((c, i) => [c, lip.startsMs[i]] as const).filter(([, t]) => t >= 3840);
  // 880 ms of laughing on a 120 ms beat: open, closed, open… four times.
  assert.equal(laugh.filter(([c]) => c === "a").length, 4, "the mouth opens again and again while she laughs");
  const frames = mouthTimeline(lip);
  assert.ok(frames.some((f) => f.atMs > 4400 && f.shape === "wide"), "still laughing near the end");
  assert.equal(frames.at(-1)!.shape, "closed");
  assert.ok(frames.at(-1)!.atMs <= 4720, "closed by the time the audio ends");
});

test("her face follows the tags as they are spoken", () => {
  const frames = emotionTimeline(realLine(), "neutral");
  // [excited] at the very start sets the opening face; [whispers] changes nothing; [laughs] is happy too.
  assert.deepEqual(frames, [{ atMs: 0, emotion: "happy" }]);

  const chars = Array.from("Nice move. [sarcastic] Really. [sad] I lost.");
  const timed = { chars, startsMs: chars.map((_, i) => i * 100), endsMs: chars.map((_, i) => i * 100 + 100) };
  const mood = emotionTimeline(timed, "happy");
  assert.deepEqual(mood, [
    { atMs: 0, emotion: "happy" },
    { atMs: 1100, emotion: "smug" },
    { atMs: 3100, emotion: "sad" },
  ]);
  assert.equal(emotionAt(mood, 500), "happy");
  assert.equal(emotionAt(mood, 2000), "smug");
  assert.equal(emotionAt(mood, 9000), "sad");
});

test("lines without real timing: direction tags take no time, a laugh takes some", () => {
  const a = estimateScriptAlignment("[excited] Hi! [laughs]", 2000);
  const tags = tagSpans(a);
  assert.equal(tags[0].endMs - tags[0].startMs, 0);
  assert.ok(tags[1].endMs - tags[1].startMs > 500);
  assert.ok(Math.abs(a.endsMs.at(-1)! - 2000) < 1e-6);
  assert.ok(lipSyncAlignment(a).chars.includes("a"));
});

test("download names are readable and safe", () => {
  const name = clipFileName({ id: "3f1c2b4a-0000-4000-8000-000000000000", text: "Sac sac sac! Who's next?", createdAt: new Date(2026, 11, 10, 9).getTime() });
  assert.equal(name, "trixie_2026-12-10_sac-sac-sac-who-s-next.mp3");
  assert.equal(clipFileName({ id: "abcdef12-0000", text: "!!!", createdAt: new Date(2026, 0, 2).getTime() }), "trixie_2026-01-02_abcdef12.mp3");
});

test("a clip's face is guessed from its first tag that names a feeling", () => {
  assert.equal(emotionFromTags("[excited] Sac sac sac! [whispers] shh"), "happy");
  assert.equal(emotionFromTags("[whispers] shh [sarcastic] sure"), "smug");
  assert.equal(emotionFromTags("[Annoyed] stop"), "angry");
  assert.equal(emotionFromTags("[whispers] only delivery"), null);
  assert.equal(emotionFromTags("no tags"), null);
});

test("every emotion in the dialogue spec shows one of her 8 faces", () => {
  // docs/trixie_dialogue_and_behavior_spec.md: the recommended vocabulary plus every label its lines use.
  const spec: Record<string, string> = {
    happy: "happy", excited: "happy", amused: "happy", playful: "happy", laughing: "happy", cheerful: "happy",
    friendly: "happy", warm: "happy", encouraging: "happy", energetic: "happy", innocent: "happy",
    smug: "smug", confident: "smug", proud: "smug", teasing: "smug", sarcastic: "smug", mysterious: "smug",
    challenging: "smug", suspicious: "smug", "sweetly threatening": "smug",
    curious: "thinking", thoughtful: "thinking", confused: "thinking", serious: "thinking", determined: "thinking",
    warning: "thinking", whispering: "thinking",
    shocked: "shocked", surprised: "shocked", astonished: "shocked", dramatic: "shocked",
    sad: "sad", disappointed: "sad", sympathetic: "sad", whining: "sad",
    annoyed: "angry", frustrated: "angry",
    nervous: "scared", worried: "scared", anxious: "scared", panicked: "scared", rushed: "scared",
    embarrassed: "scared", awkward: "scared",
    calm: "neutral", instructive: "neutral", storytelling: "neutral", sleepy: "neutral",
  };
  for (const [label, face] of Object.entries(spec)) assert.equal(faceFor(label), face, label);
  assert.equal(faceFor("  Sweetly Threatening "), "smug");
  // Pure delivery tags keep whatever face she has.
  assert.equal(faceFor("whispers"), null);
  assert.equal(faceFor("pause"), null);
});

test("long lines page their subtitle a sentence or two at a time, in time with the voice", () => {
  // Short lines show whole, as always.
  const short = "[excited] Sac sac sac! [whispers] He didn't see it.";
  assert.deepEqual(subtitlePages(short, estimateScriptAlignment(short, 2_000)), [{ startMs: 0, text: "Sac sac sac! He didn't see it." }]);

  const story =
    "[cheerful] You know, there's something I really love about chess. It's such a simple-looking game, isn't it? " +
    "Just a board, 32 pieces, and 64 squares. That's all we need. [curious] But have you ever thought about how much " +
    "is actually happening on that little board? [amused chuckle] Hehehe. I know that feeling.";
  const timing = estimateScriptAlignment(story, 20_000);
  const pages = subtitlePages(story, timing);
  assert.ok(pages.length >= 3);
  assert.equal(pages[0].startMs, 0);
  for (const p of pages) {
    assert.ok(p.text.length <= 110, p.text);
    assert.ok(!p.text.includes("["), "tags never show");
  }
  // Pages end at sentence ends here, and together they are the whole line.
  assert.ok(pages.every((p) => /[.!?]$/.test(p.text)));
  assert.equal(pages.map((p) => p.text).join(" "), story.replace(/\[[^\]]+\] ?/g, "").trim());
  // Each page starts when its first word is spoken, in order.
  for (let i = 1; i < pages.length; i++) assert.ok(pages[i].startMs > pages[i - 1].startMs);
  const second = pages[1].text.split(" ")[0];
  assert.equal(pages[1].startMs, timing.startsMs[story.indexOf(second, story.indexOf(pages[0].text.split(" ").at(-1)!))]);
  assert.equal(pageAt(pages, 0), 0);
  assert.equal(pageAt(pages, pages[1].startMs), 1);
  assert.equal(pageAt(pages, 1e9), pages.length - 1);
});

test("names are said like a person would say them, and a jumble gets a fun nickname", () => {
  assert.equal(spokenName("Ana_Plays"), "Ana Plays");
  assert.equal(spokenName("xX_Slayer_Xx"), "Slayer");
  assert.equal(spokenName("xXSlayerXx"), "Slayer");
  assert.equal(spokenName("@chess.lover"), "chess lover");
  assert.equal(spokenName("Magnus1990"), "Magnus");
  assert.equal(spokenName("Magnus k7v9q"), "Magnus");
  for (const fine of ["KnightOwl", "Bob", "GM", "Xxenia", "Schwarzschild", "さくら", "Player42"]) assert.equal(spokenName(fine), fine);
  for (const jumble of ["k7v9qzx", "qwrtzpl", "user-8f3k2j9", "zxcvbnm"]) {
    assert.match(spokenName(jumble), /^(Agent|Captain|Professor|Detective|Commander) [A-Z]$/, jumble);
    assert.equal(spokenName(jumble), spokenName(jumble), "always the same nickname");
  }
  assert.match(spokenName("12345678"), /^(Secret Agent|Mystery Guest|Captain Keyboard Smash|Agent Password)$/);
});

test("prompts get a say-hint only when the spoken name is more than the name without symbols", () => {
  assert.equal(nameWithSay("KnightOwl"), "KnightOwl");
  assert.equal(nameWithSay("Ana_Plays"), "Ana_Plays");
  assert.equal(nameWithSay("xX_Slayer_Xx"), 'xX_Slayer_Xx (say: "Slayer")');
  assert.match(nameWithSay("k7v9qzx"), /^k7v9qzx \(say: "\w+ K"\)$/);
});

test("captionPages: whole words timed like her mouth, tags hidden, screens end at sentences", () => {
  const script = "[excited] Fork! Fork! Fork! [laughs] I can't believe you walked into that one, it was the oldest trick in the book.";
  const timing = estimateScriptAlignment(script, 6_000);
  const pages = captionPages(script, timing, 60, 15);
  assert.deepEqual(pages.map((p) => p.words.map((w) => w.text).join(" ")), [
    "Fork! Fork! Fork!",
    "I can't believe you walked into that one, it was the oldest",
    "trick in the book.",
  ]);
  const all = pages.flatMap((p) => p.words);
  // Words start later and later, after the opening tag.
  assert.ok(all[0].startMs > 0);
  for (let i = 1; i < all.length; i++) assert.ok(all[i].startMs >= all[i - 1].startMs);
  assert.equal(captionPageAt(pages, 0), -1);
  assert.equal(captionPageAt(pages, all[0].startMs), 0);
  assert.equal(captionPageAt(pages, pages[1].startMs), 1);
  assert.equal(captionPageAt(pages, 1e9), 2);
  assert.deepEqual(captionPages("", timing), []);
  for (const p of pages) assert.ok(p.endMs > p.words.at(-1)!.startMs);
});

test("captionAt: a lead-in, hang time, a minimum time up, and a blank beat in pauses", () => {
  const w = (text: string, startMs: number) => ({ text, startMs });
  const pages = [
    { startMs: 1_000, endMs: 1_300, words: [w("Yes.", 1_000)] },
    // Runs straight on from the next one.
    { startMs: 3_000, endMs: 4_000, words: [w("Look", 3_000), w("at", 3_400), w("this.", 3_600)] },
    { startMs: 4_050, endMs: 5_000, words: [w("Wow.", 4_050)] },
  ];
  assert.equal(captionAt(pages, 1_000 - CAPTION_LEAD_MS - 1), null, "nothing before the lead-in");
  assert.deepEqual(captionAt(pages, 1_000 - CAPTION_LEAD_MS), { page: 0, spoken: 1 }, "shows just before she speaks");
  // "Yes." is short: it stays up the minimum time, past its hang time.
  assert.deepEqual(captionAt(pages, 1_000 - CAPTION_LEAD_MS + CAPTION_MIN_MS - 1), { page: 0, spoken: 1 });
  assert.equal(captionAt(pages, Math.max(1_300 + CAPTION_HANG_MS, 1_000 - CAPTION_LEAD_MS + CAPTION_MIN_MS)), null, "then a blank in the pause");
  // Only the words she has (almost) started; never a preview.
  assert.deepEqual(captionAt(pages, 3_000), { page: 1, spoken: 1 });
  assert.deepEqual(captionAt(pages, 3_400 - CAPTION_LEAD_MS), { page: 1, spoken: 2 });
  // No pause: the next screen takes over at its lead-in, with no blank.
  assert.deepEqual(captionAt(pages, 4_050 - CAPTION_LEAD_MS - 1), { page: 1, spoken: 3 });
  assert.deepEqual(captionAt(pages, 4_050 - CAPTION_LEAD_MS), { page: 2, spoken: 1 });
  // The last screen hangs after she finishes, then clears.
  assert.deepEqual(captionAt(pages, 5_000 + CAPTION_HANG_MS - 1), { page: 2, spoken: 1 });
  assert.equal(captionAt(pages, 5_000 + CAPTION_HANG_MS), null);
  assert.ok(CAPTION_GAP_MS >= 100 && CAPTION_GAP_MS <= 200);
});
