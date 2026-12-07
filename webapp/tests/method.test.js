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

test("steps start with one ayah; half and page come only after their ayahs", () => {
  const steps = M.buildSteps(page, 5);
  const kinds = steps.map((s) => `${s.kind}:${s.scope}`);
  // first ayah alone: read, listen, recite
  assert.deepStrictEqual(kinds.slice(0, 3), ["read:unit", "listen:unit", "recite:unit"]);
  assert.deepStrictEqual(steps[0].keys, ["2:1"]);
  assert.deepStrictEqual(steps[1].keys, ["2:1"], "listen plays only this ayah");
  // second ayah ends with a chain 1..2
  assert.deepStrictEqual(kinds.slice(3, 7), ["read:unit", "listen:unit", "recite:unit", "chain:chain"]);
  // third ayah + chain, then first half read and listen
  assert.deepStrictEqual(kinds.slice(7, 13), ["read:unit", "listen:unit", "recite:unit", "chain:chain", "read:half", "listen:half"]);
  assert.deepStrictEqual(steps[11].keys, ["2:1", "2:2", "2:3"]);
  // second half: ayah 4 (no chain: first of its half), half, then whole page
  assert.deepStrictEqual(kinds.slice(13), ["read:unit", "listen:unit", "recite:unit", "read:half", "listen:half", "read:page", "listen:page"]);
  assert.strictEqual(M.firstStepOf(steps, "2:4"), 13);
});

test("repeat count is configurable, recite is once", () => {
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
