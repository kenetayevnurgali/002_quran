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
  // ayah 1: read 5 → listen 5 → recite once
  assert.deepStrictEqual(k.slice(4, 7), ["read:unit", "listen:unit", "recite:unit"]);
  assert.deepStrictEqual(steps[5].keys, ["2:1"], "listen plays only this ayah");
  assert.strictEqual(steps[6].count, 1, "recite once");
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

test("repeat count is configurable; reciting from memory is once", () => {
  const steps = M.buildSteps(page, 7);
  assert.ok(steps.filter((s) => s.kind !== "recite").every((s) => s.count === 7));
  assert.ok(steps.filter((s) => s.kind === "recite").every((s) => s.count === 1));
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

test("short surahs: one page is planned like a page without halves; two pages get a plan per page, then the surah", () => {
  const sv = (n, page) => ({ key: `79:${n}`, page, words: [w(`a${n}`, n), w(String(n), n, true)] });
  const one = M.buildSteps([sv(1, 604), sv(2, 604)], 5, { bySurah: true }).map((s) => `${s.kind}:${s.scope}`);
  assert.deepStrictEqual(one.slice(0, 2), ["read:surah", "listen:surah"]);
  assert.ok(!one.some((x) => x.endsWith(":half") || x.endsWith(":segment")));
  assert.deepStrictEqual(one.slice(-3), ["read:surah", "listen:surah", "recite:surah"]);
  const two = M.buildSteps([sv(1, 583), sv(2, 583), sv(3, 584), sv(4, 584)], 5, { bySurah: true });
  const k = two.map((s) => `${s.kind}:${s.scope}`);
  const chains = two.filter((s) => s.scope === "chain" && s.kind === "read").map((s) => s.keys.join(","));
  assert.deepStrictEqual(chains, ["79:1,79:2", "79:3,79:4"], "the chain starts again on the new page");
  assert.deepStrictEqual(k.slice(0, 2), ["read:segment", "listen:segment"]);
  assert.deepStrictEqual(k.slice(-6), ["read:segment", "listen:segment", "recite:segment", "read:surah", "listen:surah", "recite:surah"]);
});
