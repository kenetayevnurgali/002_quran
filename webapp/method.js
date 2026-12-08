// The "Five" method (the sister's order) as an ordered list of lesson steps for one mushaf page or short surah.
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
      // The last part ends with the ayah-end sign and number, so readers see where the ayah ends.
      const endWord = v.words.find((w) => w.end);
      if (endWord) parts[parts.length - 1] = parts[parts.length - 1].concat([endWord]);
      const fullText = parts.map((p) => Q.partText(p)).join(" ");
      parts.forEach((words, i) => out.push({ key: v.key, part: parts.length > 1 ? i + 1 : 0, parts: parts.length, words, fullText }));
    }
    return out;
  }

  // Step kinds:
  //  read   – read the shown text aloud `count` times, looking at it
  //  listen – listen to the reciter `count` times (whole ayahs, in order)
  //  recite – say it from memory (once; text hidden, short hints allowed; "mistake" goes back to reading)
  //
  // Order (the sister's method, agreed with the person on 2026-12-08), for one mushaf page:
  //  1. whole page: read ×N, listen ×N
  //  2. each half: read ×N, listen ×N; then ayah by ayah: read ×N → listen ×N → recite once,
  //     then the chain from the half's first ayah the same way; at the end recite the whole half once
  //  3. whole page: read ×N, listen ×N, recite once
  // A long ayah's parts: read ×N → recite once each; the whole ayah is listened to ×N after its last part.

  // How many mushaf lines the text spans (summed over pages).
  function lineCount(verses) {
    const byPg = new Map();
    for (const v of verses) for (const w of v.words) {
      const k = w.page || 0;
      const [lo, hi] = byPg.get(k) || [w.line, w.line];
      byPg.set(k, [Math.min(lo, w.line), Math.max(hi, w.line)]);
    }
    let n = 0;
    for (const [lo, hi] of byPg.values()) n += hi - lo + 1;
    return n;
  }

  // Halves are used when the text is long enough to need them (a full page has 15 lines).
  const SPLIT_FROM_LINES = 8;

  function familiarize(steps, scope, keys, count, extra) {
    steps.push({ kind: "read", scope, keys, count, ...extra });
    steps.push({ kind: "listen", scope, keys, count, ...extra });
  }

  // Ayah by ayah with a growing chain; `state.index` numbers the units for the ayah picker.
  function learnAyahs(steps, verses, count, state) {
    const learned = [];
    for (const u of units(verses)) {
      const index = state.index++;
      const unit = { key: u.key, part: u.part, parts: u.parts, text: Q.partText(u.words) };
      steps.push({ kind: "read", scope: "unit", unit, index, keys: [u.key], count });
      if (u.parts > 1) {
        steps.push({ kind: "recite", scope: "unit", unit, index, keys: [u.key], count: 1 });
        if (u.part === u.parts) {
          const whole = { key: u.key, part: 0, parts: 1, text: u.fullText };
          steps.push({ kind: "listen", scope: "unit", unit: whole, index, keys: [u.key], count });
        }
      } else {
        steps.push({ kind: "listen", scope: "unit", unit, index, keys: [u.key], count });
        steps.push({ kind: "recite", scope: "unit", unit, index, keys: [u.key], count: 1 });
      }
      learned.push(u);
      if (learned.length > 1) {
        const upTo = learned.slice();
        const chain = {
          scope: "chain", index,
          keys: [...new Set(upTo.map((x) => x.key))],
          text: upTo.map((x) => Q.partText(x.words)).join(" "),
          from: upTo[0], to: u,
        };
        steps.push({ kind: "read", ...chain, count });
        steps.push({ kind: "listen", ...chain, count });
        steps.push({ kind: "recite", ...chain, count: 1 });
      }
    }
  }

  // One page of text (a mushaf page, or a surah's part on one page): familiarize, halves, join.
  function pagePlan(steps, verses, count, state, scope, extra) {
    const keys = verses.map((v) => v.key);
    familiarize(steps, scope, keys, count, extra);
    const hs = lineCount(verses) >= SPLIT_FROM_LINES ? halves(verses) : [verses];
    if (hs.length > 1) {
      hs.forEach((half, h) => {
        const hk = half.map((v) => v.key);
        familiarize(steps, "half", hk, count, { half: h + 1 });
        learnAyahs(steps, half, count, state);
        steps.push({ kind: "recite", scope: "half", half: h + 1, keys: hk, count: 1 });
      });
    } else {
      learnAyahs(steps, verses, count, state);
    }
    return keys;
  }

  // Splits a surah by mushaf page (the part of the surah on each page).
  function byPage(verses) {
    const groups = [];
    for (const v of verses) {
      const last = groups[groups.length - 1];
      if (last && last[0].page === v.page) last.push(v);
      else groups.push([v]);
    }
    return groups;
  }

  // opts.bySurah: the verses are a whole short surah. A surah on one page is planned like a page; a surah
  // on two pages gets the page plan for each of its page parts, then the whole surah at the end.
  function buildSteps(verses, count = 5, opts = {}) {
    const steps = [];
    const state = { index: 0 };
    let scope = "page";
    if (opts.bySurah) {
      scope = "surah";
      const parts = byPage(verses);
      if (parts.length > 1) {
        parts.forEach((part) => {
          const keys = pagePlan(steps, part, count, state, "segment", { page: part[0].page });
          steps.push({ kind: "read", scope: "segment", page: part[0].page, keys, count });
          steps.push({ kind: "listen", scope: "segment", page: part[0].page, keys, count });
          steps.push({ kind: "recite", scope: "segment", page: part[0].page, keys, count: 1 });
        });
        const all = verses.map((v) => v.key);
        familiarize(steps, "surah", all, count, {});
        steps.push({ kind: "recite", scope: "surah", keys: all, count: 1 });
        return steps;
      }
    }
    const keys = pagePlan(steps, verses, count, state, scope, {});
    familiarize(steps, scope, keys, count, {});
    steps.push({ kind: "recite", scope, keys, count: 1 });
    return steps;
  }

  // Index of the first step of the given ayah (for the ayah picker).
  function firstStepOf(steps, key) {
    return steps.findIndex((s) => s.scope === "unit" && s.kind === "read" && s.unit.key === key);
  }

  const api = { halves, byPage, units, buildSteps, firstStepOf };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Method = api;
})(typeof window !== "undefined" ? window : globalThis);
