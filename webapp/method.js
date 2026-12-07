// The "Five" method as an ordered list of lesson steps for one mushaf page.
// Works in the browser (window.Method) and in Node for tests.
(function (root) {
  const Q = typeof module !== "undefined" && module.exports ? require("./quran.js") : root.Quran;

  // Splits the page's verses into two halves by mushaf line, keeping each verse whole.
  function halves(verses) {
    if (verses.length < 2) return [verses];
    const lines = verses.flatMap((v) => v.words.map((w) => w.line));
    const mid = (Math.min(...lines) + Math.max(...lines)) / 2;
    const first = verses.filter((v) => v.words[0].line <= mid);
    const second = verses.filter((v) => v.words[0].line > mid);
    if (!first.length || !second.length) {
      const cut = Math.ceil(verses.length / 2);
      return [verses.slice(0, cut), verses.slice(cut)];
    }
    return [first, second];
  }

  // A unit is what is memorized at once: a whole ayah, or one part of a long ayah.
  function units(verses) {
    const out = [];
    for (const v of verses) {
      const parts = Q.splitVerse(v);
      parts.forEach((words, i) => out.push({ key: v.key, part: parts.length > 1 ? i + 1 : 0, parts: parts.length, words }));
    }
    return out;
  }

  // Step kinds:
  //  read   – read the shown text aloud `count` times
  //  listen – listen to the reciter `count` times (whole ayahs, in order)
  //  recite – say it from memory, then press "got it" or "mistake"
  //  chain  – recite all units learned so far together, `count` times
  function buildSteps(verses, count = 5) {
    const steps = [];
    const allKeys = verses.map((v) => v.key);
    steps.push({ kind: "read", scope: "page", keys: allKeys, count });
    halves(verses).forEach((half, i) => {
      const keys = half.map((v) => v.key);
      steps.push({ kind: "read", scope: "half", half: i + 1, keys, count });
      steps.push({ kind: "listen", scope: "half", half: i + 1, keys, count });
    });
    const us = units(verses);
    us.forEach((u, i) => {
      const unit = { key: u.key, part: u.part, parts: u.parts, text: Q.partText(u.words) };
      steps.push({ kind: "read", scope: "unit", unit, index: i, keys: [u.key], count });
      steps.push({ kind: "listen", scope: "unit", unit, index: i, keys: [u.key], count });
      steps.push({ kind: "recite", scope: "unit", unit, index: i, keys: [u.key], count: 1 });
      if (i > 0) {
        const upTo = us.slice(0, i + 1);
        steps.push({
          kind: "chain", scope: "chain", index: i, count,
          keys: [...new Set(upTo.map((x) => x.key))],
          text: upTo.map((x) => Q.partText(x.words)).join(" "),
          from: upTo[0], to: u,
        });
      }
    });
    return steps;
  }

  const api = { halves, units, buildSteps };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Method = api;
})(typeof window !== "undefined" ? window : globalThis);
