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

test("steps follow the Five method order", () => {
  const steps = M.buildSteps(page, 5);
  const kinds = steps.map((s) => `${s.kind}:${s.scope}`);
  assert.deepStrictEqual(kinds.slice(0, 5), ["read:page", "read:half", "listen:half", "read:half", "listen:half"]);
  // first ayah: read, listen, recite (no chain yet)
  assert.deepStrictEqual(kinds.slice(5, 8), ["read:unit", "listen:unit", "recite:unit"]);
  // second ayah ends with a chain of ayahs 1..2
  assert.deepStrictEqual(kinds.slice(8, 12), ["read:unit", "listen:unit", "recite:unit", "chain:chain"]);
  const lastChain = steps[steps.length - 1];
  assert.strictEqual(lastChain.kind, "chain");
  assert.deepStrictEqual(lastChain.keys, ["2:1", "2:2", "2:3", "2:4"]);
  assert.strictEqual(steps.length, 5 + 4 * 3 + 3);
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
