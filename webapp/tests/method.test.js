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

test("each ayah: read, recite, listen; then the chain the same way; half and page come last", () => {
  const steps = M.buildSteps(page, 5);
  const kinds = steps.map((s) => `${s.kind}:${s.scope}`);
  assert.deepStrictEqual(kinds.slice(0, 3), ["read:unit", "recite:unit", "listen:unit"]);
  assert.deepStrictEqual(steps[2].keys, ["2:1"], "listen plays only this ayah");
  assert.deepStrictEqual(kinds.slice(3, 9), ["read:unit", "recite:unit", "listen:unit", "read:chain", "recite:chain", "listen:chain"]);
  assert.deepStrictEqual(steps[8].keys, ["2:1", "2:2"], "chain listen plays both ayahs");
  assert.deepStrictEqual(kinds.slice(9, 17), ["read:unit", "recite:unit", "listen:unit", "read:chain", "recite:chain", "listen:chain", "read:half", "listen:half"]);
  // second half: ayah 4, then the chain still grows from the page's first ayah (1..4)
  assert.deepStrictEqual(kinds.slice(17), ["read:unit", "recite:unit", "listen:unit", "read:chain", "recite:chain", "listen:chain", "read:half", "listen:half", "read:page", "listen:page"]);
  assert.deepStrictEqual(steps[22].keys, ["2:1", "2:2", "2:3", "2:4"]);
  assert.strictEqual(M.firstStepOf(steps, "2:4"), 17);
});

test("repeat count is configurable for every step", () => {
  const steps = M.buildSteps(page, 7);
  assert.ok(steps.every((s) => s.count === 7), "recite from memory is also N times");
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
  assert.strictEqual(steps[0].unit.text, "w1_0 1");
  assert.strictEqual(chain.text, "w1_0 1 w2_0 w2_1 2");
});

test("long ayah parts: read and recite each part, listen to the whole ayah once after the last part", () => {
  const long = { key: "2:282", words: [
    w("a", 1), w("b ۚ", 2), w("c", 3), w("d ۖ", 4), w("e", 5), w("f", 5), w("g", 6), w("٢٨٢", 6, true)] };
  const steps = M.buildSteps([long], 5);
  const kinds = steps.filter((s) => s.scope === "unit").map((s) => s.kind);
  const parts = M.units([long]).length;
  assert.ok(parts > 1);
  assert.strictEqual(kinds.filter((k) => k === "listen").length, 1);
  const listen = steps.find((s) => s.scope === "unit" && s.kind === "listen");
  assert.strictEqual(listen.unit.text, "a b ۚ c d ۖ e f g ٢٨٢");
  assert.ok(steps.every((s) => s.count === 5));
});

test("short surah across two pages: chain per page, then each page part, then the whole surah", () => {
  const sv = (n, page) => ({ key: `79:${n}`, page, words: [w(`a${n}`, n), w(String(n), n, true)] });
  const surah = [sv(1, 583), sv(2, 583), sv(3, 584), sv(4, 584)];
  const steps = M.buildSteps(surah, 5, { bySurah: true });
  const kinds = steps.map((s) => `${s.kind}:${s.scope}`);
  const chains = steps.filter((s) => s.scope === "chain" && s.kind === "read").map((s) => s.keys.join(","));
  assert.deepStrictEqual(chains, ["79:1,79:2", "79:3,79:4"], "the chain starts again on the new page");
  assert.deepStrictEqual(kinds.slice(-4), ["read:segment", "listen:segment", "read:surah", "listen:surah"]);
  // a surah on one page has no page-part steps
  const one = M.buildSteps([sv(1, 604), sv(2, 604)], 5, { bySurah: true }).map((s) => s.scope);
  assert.ok(!one.includes("segment"));
  assert.deepStrictEqual(one.slice(-2), ["surah", "surah"]);
});
