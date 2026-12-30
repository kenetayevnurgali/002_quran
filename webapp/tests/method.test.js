const test = require("node:test");
const assert = require("node:assert");
const M = require("../method.js");

const w = (text, line, end = false) => ({ text, line, end });
const verse = (n, lines) => ({ key: `2:${n}`, words: [...lines.map((l, i) => w(`w${n}_${i}`, l)), w(String(n), lines[lines.length - 1], true)] });

const page = [verse(1, [1]), verse(2, [1, 2]), verse(3, [8, 9]), verse(4, [14, 15])];

test("halves split by mushaf line and keep verses whole", () => {
  const [a, b] = M.halves(page);
  assert.deepStrictEqual(a.map((v) => v.key), ["2:1", "2:2", "2:3"]);
  assert.deepStrictEqual(b.map((v) => v.key), ["2:4"]);
});

test("the sister's order: page, then each half (ayahs, chain, recite the half), then the page", () => {
  const steps = M.buildSteps(page, 5);
  const k = steps.map((s) => `${s.kind}:${s.scope}`);
  assert.deepStrictEqual(k.slice(0, 4), ["read:page", "listen:page", "read:half", "listen:half"]);
  // ayah 1: read 10 → listen 5 → recite 5
  assert.deepStrictEqual(k.slice(4, 7), ["read:unit", "listen:unit", "recite:unit"]);
  assert.deepStrictEqual(steps[5].keys, ["2:1"], "listen plays only this ayah");
  assert.strictEqual(steps[6].count, 5, "a single ayah is recited 5 times");
  assert.strictEqual(steps[12].count, 5, "a chain is recited 5 times");
  // ayah 2, then the chain 1+2 the same way
  assert.deepStrictEqual(k.slice(7, 13), ["read:unit", "listen:unit", "recite:unit", "read:chain", "listen:chain", "recite:chain"]);
  assert.deepStrictEqual(steps[11].keys, ["2:1", "2:2"]);
  // ayah 3 + chain 1..3, then the half from memory
  assert.deepStrictEqual(k.slice(13, 20), ["read:unit", "listen:unit", "recite:unit", "read:chain", "listen:chain", "recite:chain", "recite:half"]);
  assert.deepStrictEqual(steps[19].keys, ["2:1", "2:2", "2:3"]);
  // second half: its own familiarization, ayah 4 (its chain starts again), recite the half, then the page
  assert.deepStrictEqual(k.slice(20), ["read:half", "listen:half", "read:unit", "listen:unit", "recite:unit", "recite:half",
    "read:page", "listen:page", "recite:page"]);
  assert.strictEqual(M.firstStepOf(steps, "2:4"), 22);
});

test("every reading step is ×10, listening ×5, reciting ×5 (ayah, part of a long one, chain, half, page, surah)", () => {
  const long = { key: "2:5", words: [
    w("a", 1), w("b ۚ", 2), w("c", 3), w("d ۖ", 4), w("e", 5), w("f", 5), w("g", 6), w("٥", 6, true)] };
  const steps = [...M.buildSteps(page), ...M.buildSteps([long]), ...M.buildSteps(page, 5, { bySurah: true })];
  const times = (s) => ({ read: 10, listen: 5, recite: 5 })[s.kind];
  for (const scope of ["page", "half", "unit", "chain", "surah"]) assert.ok(steps.some((s) => s.kind === "recite" && s.scope === scope), "recite " + scope);
  for (const scope of ["page", "half", "unit", "chain", "surah"]) assert.ok(steps.some((s) => s.kind === "read" && s.scope === scope), scope);
  assert.ok(steps.some((s) => s.kind === "read" && s.unit && s.unit.part), "a part of a long ayah");
  for (const s of steps) assert.strictEqual(s.count, times(s), `${s.kind}:${s.scope}`);
});

test("repeat count is configurable; reading is twice the listening", () => {
  const steps = M.buildSteps(page, 7);
  assert.ok(steps.filter((s) => s.kind === "read").every((s) => s.count === 14));
  assert.ok(steps.filter((s) => s.kind === "listen").every((s) => s.count === 7));
});

test("long ayah becomes several units of the same verse", () => {
  const long = { key: "2:282", words: [
    w("a", 1), w("b ۚ", 2), w("c", 3), w("d ۖ", 4), w("e", 5), w("f", 5), w("g", 6), w("٢٨٢", 6, true)] };
  const us = M.units([long]);
  assert.ok(us.length > 1);
  assert.ok(us.every((u) => u.key === "2:282" && u.parts === us.length));
  assert.deepStrictEqual(us.map((u) => u.part), us.map((_, i) => i + 1));
});

test("each ayah's text ends with its end-of-ayah sign, also inside a chain", () => {
  const steps = M.buildSteps(page, 5);
  const chain = steps.find((s) => s.scope === "chain");
  assert.strictEqual(steps.find((s) => s.scope === "unit").unit.text, "w1_0 1");
  assert.strictEqual(chain.text, "w1_0 1 w2_0 w2_1 2");
});

test("long ayah parts: read and recite each part, listen to the whole ayah once after the last part", () => {
  const long = { key: "2:282", words: [
    w("a", 1), w("b ۚ", 2), w("c", 3), w("d ۖ", 4), w("e", 5), w("f", 5), w("g", 6), w("٢٨٢", 6, true)] };
  const steps = M.buildSteps([long], 5).filter((s) => s.scope === "unit");
  assert.ok(M.units([long]).length > 1);
  const kinds = steps.map((s) => s.kind);
  assert.deepStrictEqual(kinds.slice(0, 2), ["read", "recite"]);
  assert.strictEqual(kinds.filter((x) => x === "listen").length, 1);
  assert.strictEqual(kinds[kinds.length - 1], "listen");
  assert.strictEqual(steps[steps.length - 1].unit.text, "a b ۚ c d ۖ e f g ٢٨٢");
});

test("short surahs: the surah is the unit; a long one is halved across pages, a short one is not", () => {
  const sv = (n, page, line) => ({ key: `78:${n}`, page, words: [w(`a${n}`, line), w(String(n), line, true)].map((x) => ({ ...x, page })) });
  const one = M.buildSteps([sv(1, 604, 3), sv(2, 604, 4)], 5, { bySurah: true }).map((s) => `${s.kind}:${s.scope}`);
  // even a very short surah starts with the whole surah: read ×10, listen ×5
  assert.deepStrictEqual(one.slice(0, 4), ["read:surah", "listen:surah", "read:unit", "listen:unit"]);
  assert.ok(!one.some((x) => x.endsWith(":half") || x.endsWith(":segment")));
  assert.deepStrictEqual(one.slice(-3), ["read:surah", "listen:surah", "recite:surah"]);
  // like an-Naba: from the middle of page 582 to the middle of page 583, split by its own middle, not by page
  const naba = [sv(1, 582, 3), sv(2, 582, 8), sv(3, 582, 14), sv(4, 583, 2), sv(5, 583, 6), sv(6, 583, 10)];
  const steps = M.buildSteps(naba, 5, { bySurah: true });
  const halvesKeys = steps.filter((s) => s.scope === "half" && s.kind === "read").map((s) => s.keys.join(","));
  assert.deepStrictEqual(halvesKeys, ["78:1,78:2,78:3", "78:4,78:5,78:6"]);
  assert.ok(!steps.some((s) => s.scope === "segment"));
  assert.deepStrictEqual(steps.slice(0, 2).map((s) => s.scope), ["surah", "surah"]);
});

test("halves: the first half ends with the ayah that ends on the 7th line or later", () => {
  const pv = (n, a, b) => ({ key: `2:${n}`, page: 5, words: [w(`a${n}`, a), w(`b${n}`, b), w(String(n), b, true)].map((x) => ({ ...x, page: 5 })) });
  // ayah 3 runs from line 5 to line 9, across the middle: it stays in the first half
  const vs = [pv(1, 1, 2), pv(2, 3, 4), pv(3, 5, 9), pv(4, 10, 12), pv(5, 13, 15)];
  assert.deepStrictEqual(M.halves(vs).map((h) => h.map((v) => v.key)), [["2:1", "2:2", "2:3"], ["2:4", "2:5"]]);
  // an ayah ending exactly on line 7 closes the first half
  const vs2 = [pv(1, 1, 3), pv(2, 4, 7), pv(3, 8, 11), pv(4, 12, 15)];
  assert.deepStrictEqual(M.halves(vs2).map((h) => h.length), [2, 2]);
});

test("an-Naba (real Madinah layout, 20 lines on pages 582–583) is halved after ayah 22", () => {
  const L = {1:[3,3],2:[3,3],3:[3,3],4:[4,4],5:[4,4],6:[4,4],7:[5,5],8:[5,5],9:[5,5],10:[6,6],11:[6,6],12:[6,7],13:[7,7],14:[7,8],15:[8,8],16:[8,9],17:[9,9],18:[9,10],19:[10,10],20:[10,11],21:[11,11],22:[11,12],23:[12,12],24:[12,12],25:[13,13],26:[13,13],27:[13,14],28:[14,14],29:[14,15],30:[15,15]};
  const P = {31:[1,1],32:[1,1],33:[1,1],34:[1,2],35:[2,2],36:[2,3],37:[3,4],38:[4,5],39:[5,6],40:[6,7]};
  const vs = [];
  for (let n = 1; n <= 40; n++) {
    const [page, [a, b]] = n <= 30 ? [582, L[n]] : [583, P[n]];
    vs.push({ key: `78:${n}`, page, words: [w("x", a), w("y", b), w(String(n), b, true)].map((x) => ({ ...x, page })) });
  }
  const [h1, h2] = M.halves(vs);
  assert.strictEqual(h1[h1.length - 1].key, "78:22");
  assert.strictEqual(h2[0].key, "78:23");
});

test("basmala is kept apart from ayah 1 in a chain (its own centred line, as in the mushaf)", () => {
  const Q = require("../quran.js");
  const verses = Q.withBasmala([
    { key: "114:1", page: 604, words: [{ text: "قُلۡ", line: 3, page: 604 }, { text: "١", line: 3, page: 604, end: true }] },
    { key: "114:2", page: 604, words: [{ text: "مَلِكِ", line: 3, page: 604 }, { text: "٢", line: 3, page: 604, end: true }] },
  ]);
  const chains = M.buildSteps(verses, 5).filter((s) => s.scope === "chain");
  assert.ok(chains.length > 0);
  assert.strictEqual(chains[0].basmala, Q.BASMALA.join(" "));
  assert.ok(!chains[0].text.includes("بِسۡمِ"));
  assert.ok(chains[0].text.startsWith("قُلۡ"));
});
