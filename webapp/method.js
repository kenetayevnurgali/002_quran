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
  //  recite – say it from memory `count` times (text hidden; "mistake" goes back to reading)
  //  listen – listen to the reciter `count` times (whole ayahs, in order)
  //
  // Order (from the reel, confirmed by the person): for each new ayah: read ×N, recite from memory ×N,
  // listen ×N. Then the chain with all previous ayahs of the page: read together ×N, recite together ×N,
  // listen to them together ×N. Only then the next ayah. When a half is done: read the half ×N and
  // listen to it ×N. After both halves: the whole page, read ×N and listen ×N.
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

  // opts.bySurah: the verses are a whole surah (short surahs). Then the groups are the surah's parts on
  // each mushaf page (the chain grows from the first ayah of that page), and the last steps are the whole surah.
  function buildSteps(verses, count = 5, opts = {}) {
    const steps = [];
    const bySurah = !!opts.bySurah;
    const hs = bySurah ? byPage(verses) : halves(verses);
    let index = 0;
    let learned = []; // units learned so far on this page: the chain always grows from the page's first ayah
    hs.forEach((half, h) => {
      if (bySurah) learned = [];
      const us = units(half);
      us.forEach((u) => {
        const unit = { key: u.key, part: u.part, parts: u.parts, text: Q.partText(u.words) };
        if (u.parts > 1) {
          // Part of a long ayah: read and recite only; the audio is the whole ayah, so it is
          // listened to once all its parts are done.
          for (const kind of ["read", "recite"]) steps.push({ kind, scope: "unit", unit, index, keys: [u.key], count });
          if (u.part === u.parts) {
            const whole = { key: u.key, part: 0, parts: 1, text: u.fullText };
            steps.push({ kind: "listen", scope: "unit", unit: whole, index, keys: [u.key], count });
          }
        } else {
          for (const kind of ["read", "recite", "listen"]) steps.push({ kind, scope: "unit", unit, index, keys: [u.key], count });
        }
        learned.push(u);
        if (learned.length > 1) {
          const upTo = learned.slice();
          const chain = {
            scope: "chain", index, count,
            keys: [...new Set(upTo.map((x) => x.key))],
            text: upTo.map((x) => Q.partText(x.words)).join(" "),
            from: upTo[0], to: u,
          };
          for (const kind of ["read", "recite", "listen"]) steps.push({ kind, ...chain });
        }
        index += 1;
      });
      if (hs.length > 1) {
        const keys = half.map((v) => v.key);
        const scope = bySurah ? "segment" : "half";
        steps.push({ kind: "read", scope, half: h + 1, page: half[0].page, keys, count });
        steps.push({ kind: "listen", scope, half: h + 1, page: half[0].page, keys, count });
      }
    });
    const allKeys = verses.map((v) => v.key);
    const scope = bySurah ? "surah" : "page";
    steps.push({ kind: "read", scope, keys: allKeys, count });
    steps.push({ kind: "listen", scope, keys: allKeys, count });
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
