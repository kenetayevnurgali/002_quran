const test = require("node:test");
const assert = require("node:assert");
const Q = require("../quran.js");

const w = (text, line, end = false) => ({ text, line, end });

test("audio url for Muhammad Ayyub", () => {
  assert.strictEqual(Q.audioUrl("2:255", "ayyub"), "https://everyayah.com/data/Muhammad_Ayyoub_128kbps/002255.mp3");
  assert.strictEqual(Q.audioUrl("2:1", "unknown"), "https://everyayah.com/data/Muhammad_Ayyoub_128kbps/002001.mp3");
});

test("audio url for Maher al-Muaiqly, basmala included", () => {
  assert.strictEqual(Q.audioUrl("2:255", "muaiqly"), "https://everyayah.com/data/MaherAlMuaiqly128kbps/002255.mp3");
  assert.strictEqual(Q.audioUrl("114:0", "muaiqly"), "https://everyayah.com/data/MaherAlMuaiqly128kbps/001001.mp3");
});

test("short ayah stays whole", () => {
  const v = { key: "2:1", words: [w("الٓمٓ", 2), w("١", 2, true)] };
  const parts = Q.splitVerse(v);
  assert.strictEqual(parts.length, 1);
  assert.strictEqual(Q.partText(parts[0]), "الٓمٓ");
});

test("long ayah splits only after an allowed waqf mark", () => {
  const words = [
    w("a", 1), w("b ۚ", 1), w("c", 2), w("d ۙ", 2), w("e", 3), w("f ۖ", 3),
    w("g", 4), w("h", 4), w("i ۗ", 5), w("j", 5), w("k", 6), w("l", 6), w("m", 6), w("٢٥٥", 6, true),
  ];
  const parts = Q.splitVerse({ key: "2:255", words });
  assert.deepStrictEqual(parts.map(Q.partText), ["a b ۚ c d ۙ e f ۖ", "g h i ۗ", "j k l m"]);
  // never split after ۙ (do not stop)
  for (const p of parts.slice(0, -1)) assert.match(p[p.length - 1].text, Q.STOP_MARKS);
});

test("no stop marks means no split", () => {
  const words = [w("a", 1), w("b", 2), w("c", 3), w("d", 4)];
  assert.strictEqual(Q.splitVerse({ key: "x", words }).length, 1);
});

test("tiny tail joins previous part", () => {
  const words = [w("a", 1), w("b", 1), w("c ۚ", 2), w("d", 3), w("e", 3)];
  const parts = Q.splitVerse({ key: "x", words });
  assert.strictEqual(parts.length, 1);
});

test("page lines group words by mushaf line", () => {
  const verses = [
    { key: "2:1", words: [w("الٓمٓ", 2), w("١", 2, true)] },
    { key: "2:2", words: [w("ذَٰلِكَ", 2), w("ٱلْكِتَـٰبُ", 3), w("٢", 3, true)] },
  ];
  const lines = Q.pageLines(verses);
  assert.deepStrictEqual(lines.map((l) => l.line), [2, 3]);
  assert.strictEqual(lines[0].items.length, 3);
  assert.strictEqual(lines[1].items[0].verseKey, "2:2");
});

test("fetchPage normalizes and caches", async () => {
  let calls = 0;
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) || null, setItem: (k, v) => store.set(k, v) };
  const fakeFetch = async () => {
    calls++;
    return { ok: true, json: async () => ({ verses: [{ verse_key: "2:1", verse_number: 1, words: [
      { text_uthmani: "الٓمٓ", line_number: 2, char_type_name: "word" },
      { text_uthmani: "١", line_number: 2, char_type_name: "end" }] }] }) };
  };
  const a = await Q.fetchPage(2, fakeFetch, storage);
  const b = await Q.fetchPage(2, fakeFetch, storage);
  assert.strictEqual(calls, 1);
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a[0].words[1].end, true);
});

test("mushaf-font text: bundled KFGQPC text wins, then text_qpc_hafs, else plain", () => {
  const Q = require("../quran.js");
  const api = { verse_key: "2:58", verse_number: 58, words: [
    { text_uthmani: "وَإِذْ", text_qpc_hafs: "وَإِذۡ", line_number: 1, char_type_name: "word" },
    { text_uthmani: "قُلْنَا", line_number: 1, char_type_name: "word" },
    { text_uthmani: "٥٨", text_qpc_hafs: "٥٨", line_number: 1, char_type_name: "end" },
  ] };
  const local = Q.normalizeVerse(api, { "2:58": "وَإِذۡ قُلۡنَا" });
  assert.deepStrictEqual(local.words.map((w) => w.text), ["وَإِذۡ", "قُلۡنَا", "٥٨"]);
  assert.strictEqual(local.plain, false);
  const mismatch = Q.normalizeVerse(api, { "2:58": "one two three" });
  assert.deepStrictEqual(mismatch.words.map((w) => w.text), ["وَإِذۡ", "قُلْنَا", "٥٨"]);
  assert.strictEqual(mismatch.plain, true);
});

test("an ayah of up to 4 mushaf lines stays whole (like 2:60)", () => {
  const words = [w("a", 1), w("b ۖ", 1), w("c", 2), w("d ۚ", 2), w("e", 3), w("f ۖ", 3), w("g", 4), w("h", 4)];
  assert.strictEqual(Q.splitVerse({ key: "2:60", words }).length, 1);
  assert.ok(Q.splitVerse({ key: "x", words: words.concat([w("i", 5), w("j", 5), w("k", 5)]) }).length > 1);
});

test("basmala before ayah 1 of a surah (not al-Fatiha, not at-Tawba), on the line above it; audio is 001001", () => {
  const v = (key, line) => ({ key, number: +key.split(":")[1], page: 2, words: [{ text: "x", line, page: 2, end: false }] });
  const out = Q.withBasmala([v("2:1", 3), v("2:2", 3)]);
  assert.deepStrictEqual(out.map((x) => x.key), ["2:0", "2:1", "2:2"]);
  assert.strictEqual(out[0].words[0].line, 2);
  assert.strictEqual(out[0].words.map((w) => w.text).join(" "), "بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ");
  assert.deepStrictEqual(Q.withBasmala([v("9:1", 3)]).map((x) => x.key), ["9:1"]);
  assert.deepStrictEqual(Q.withBasmala([v("1:1", 3)]).map((x) => x.key), ["1:1"]);
  assert.deepStrictEqual(Q.withBasmala([v("2:5", 3)]).map((x) => x.key), ["2:5"]);
  assert.deepStrictEqual(Q.withBasmala(out).map((x) => x.key), ["2:0", "2:1", "2:2"], "no double basmala");
  assert.strictEqual(Q.audioUrl("114:0", "ayyub"), "https://everyayah.com/data/Muhammad_Ayyoub_128kbps/001001.mp3");
});

test("Maher's slow recording: every ayah in scope has its own piece, in order, without overlaps", () => {
  assert.strictEqual(Q.audioClip("2:255", "ayyub"), null);
  assert.strictEqual(Q.audioClip("2:287", "muaiqly"), null);
  assert.match(Q.audioClip("2:255", "muaiqly").url, /\/r3\/002\.mp3$/);
  for (const [s, { ayahs }] of Object.entries(Q.SURAHS)) {
    let end = 0;
    for (let a = 0; a <= ayahs; a++) { // 0 is the basmala
      const c = Q.audioClip(`${s}:${a}`, "muaiqly");
      assert.ok(c && Number.isInteger(c.from) && c.from >= end && c.to - c.from > 12000, `${s}:${a}`);
      end = c.to;
    }
  }
});

test("Idris Abkar: every ayah in scope has its own piece, in order; one clear basmala for all surahs", () => {
  assert.match(Q.audioClip("2:255", "abkar").url, /\/idrees-abkar\/r1\/002\.mp3$/);
  assert.strictEqual(Q.audioClip("2:287", "abkar"), null);
  assert.strictEqual(Q.audioClip("3:0", "abkar"), null);
  for (const [s, { ayahs }] of Object.entries(Q.SURAHS)) {
    assert.deepStrictEqual(Q.audioClip(`${s}:0`, "abkar"), Q.audioClip("79:0", "abkar"));
    let end = 0;
    for (let a = 1; a <= ayahs; a++) {
      const c = Q.audioClip(`${s}:${a}`, "abkar");
      assert.ok(c && Number.isInteger(c.from) && c.from >= end && c.to - c.from > 12000, `${s}:${a}`);
      end = c.to;
    }
  }
});
