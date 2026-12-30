// The "Five" method (the sister's order) as an ordered list of lesson steps for one mushaf page or short surah.
// Works in the browser (window.Method) and in Node for tests.
(function (root) {
  const Q = typeof module !== "undefined" && module.exports ? require("./quran.js") : root.Quran;

  // Splits the text into two halves, keeping each verse whole: the first half ends with the ayah that
  // ends on the middle line of the text or later (on a full 15-line page: the 7th line); a long ayah
  // crossing the middle stays in the first half. A surah can cross pages (an-Naba: 20 lines on pages
  // 582–583, so its middle is its 10th line), so a line's position counts the page too (15 lines a page).
  const pos = (w) => (w.page || 0) * 15 + w.line;
  function halves(verses) {
    if (verses.length < 2) return [verses];
    const HALF_LINES = Math.max(1, Math.floor(lineCount(verses) / 2));
    const start = Math.min(...verses.flatMap((v) => v.words.map(pos)));
    const lastLine = (v) => Math.max(...v.words.map(pos));
    let cut = verses.findIndex((v) => lastLine(v) >= start + HALF_LINES - 1) + 1;
    if (cut <= 0 || cut >= verses.length) cut = Math.ceil(verses.length / 2);
    return [verses.slice(0, cut), verses.slice(cut)];
  }

  // A unit is what is memorized at once: a whole ayah, or one part of a long ayah.
  function units(verses) {
    const out = [];
    for (const v of verses) {
      const parts = Q.splitVerse(v, 3, 4); // parts of about 3–4 lines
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
  //  recite – say it from memory (a single ayah ×N, everything longer once; text hidden, short hints allowed; "mistake" goes back to reading)
  //
  // Order (the sister's method, agreed with the person on 2026-12-08), for one mushaf page:
  //  1. whole page: read ×N, listen ×N
  //  2. each half: read ×N, listen ×N; then ayah by ayah: read ×N → listen ×N → recite ×N,
  //     then the chain from the half's first ayah: read ×N, listen ×N, recite once; at the end recite the whole half once
  //  3. whole page: read ×N, listen ×N, recite once
  // A long ayah's parts: read ×N → recite ×N each; the whole ayah is listened to ×N after its last part.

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

  // Halves are used when the text is long enough to need them (7 lines or more; a full page has 15).
  const SPLIT_FROM_LINES = 7; // person, 2026-12-08: under 7 lines no halves, 7+ lines two halves

  // Reading is repeated twice as often as listening: 10 and 5 by default (person, 2026-12-23).
  const readTimes = (count) => count * 2;

  function familiarize(steps, scope, keys, count, extra) {
    steps.push({ kind: "read", scope, keys, count: readTimes(count), ...extra });
    steps.push({ kind: "listen", scope, keys, count, ...extra });
  }

  // Ayah by ayah with a growing chain; `state.index` numbers the units for the ayah picker.
  function learnAyahs(steps, verses, count, state) {
    const learned = [];
    for (const u of units(verses)) {
      const index = state.index++;
      const unit = { key: u.key, part: u.part, parts: u.parts, text: Q.partText(u.words) };
      steps.push({ kind: "read", scope: "unit", unit, index, keys: [u.key], count: readTimes(count) });
      if (u.parts > 1) {
        steps.push({ kind: "recite", scope: "unit", unit, index, keys: [u.key], count });
        if (u.part === u.parts) {
          const whole = { key: u.key, part: 0, parts: 1, text: u.fullText };
          steps.push({ kind: "listen", scope: "unit", unit: whole, index, keys: [u.key], count });
        }
      } else {
        steps.push({ kind: "listen", scope: "unit", unit, index, keys: [u.key], count });
        steps.push({ kind: "recite", scope: "unit", unit, index, keys: [u.key], count });
      }
      learned.push(u);
      if (learned.length > 1) {
        const upTo = learned.slice();
        const chain = {
          scope: "chain", index,
          keys: [...new Set(upTo.map((x) => x.key))],
          // The basmala is on its own line above ayah 1, as in the mushaf: kept apart from the ayahs' text.
          basmala: upTo.filter((x) => Q.isBasmala(x.key)).map((x) => Q.partText(x.words)).join(" "),
          text: upTo.filter((x) => !Q.isBasmala(x.key)).map((x) => Q.partText(x.words)).join(" "),
          from: upTo[0], to: u,
        };
        steps.push({ kind: "read", ...chain, count: readTimes(count) });
        steps.push({ kind: "listen", ...chain, count });
        steps.push({ kind: "recite", ...chain, count: 1 });
      }
    }
  }

  // One page of text (a mushaf page, or a surah's part on one page): familiarize, halves, join.
  function pagePlan(steps, verses, count, state, scope, extra) {
    const keys = verses.map((v) => v.key);
    // Every page and every surah, even a very short one, starts with reading it whole ×2N and listening ×N.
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

  // opts.bySurah: the verses are a whole short surah (78–114). The surah is the unit, never the mushaf page
  // (those pages mix the end of one surah and the start of the next): the surah is planned like a page,
  // and a surah of about 8 lines or more is split into two halves of its own.
  // count: how many times to listen; reading is readTimes(count). A single ayah (or a part of a long one)
  // is also recited from memory `count` times (person, 2026-12-30); chains, halves and the whole page once.
  function buildSteps(verses, count = 5, opts = {}) {
    const steps = [];
    const state = { index: 0 };
    const scope = opts.bySurah ? "surah" : "page";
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
