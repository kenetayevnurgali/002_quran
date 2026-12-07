// Quran text, page layout, splitting of long ayahs and audio URLs.
// Works in the browser (window.Quran) and in Node for tests (module.exports).
(function (root) {
  // Test scope: one surah, one reciter. Extend these tables to add more.
  const SURAHS = { 2: { firstPage: 2, lastPage: 49, ayahs: 286, name: { ru: "аль-Бакара", kk: "әл-Бақара" } } };
  const RECITERS = {
    ayyub: { folder: "Muhammad_Ayyoub_128kbps", name: { ru: "Мухаммад Аюб", kk: "Мұхаммад Аюб" } },
  };
  const API = "https://api.quran.com/api/v4";
  const AUDIO = "https://everyayah.com/data";

  // Waqf marks where a stop is allowed: ۖ (sala), ۗ (qala), ۘ (lazim), ۚ (jaiz).
  // ۙ (la: do not stop) and ۛ (mu'anaqa: paired) are not used as split points.
  const STOP_MARKS = /[ۖۗۘۚ]/;

  const pad3 = (n) => String(n).padStart(3, "0");

  function audioUrl(verseKey, reciter) {
    const r = RECITERS[reciter] || RECITERS.ayyub;
    const [s, a] = verseKey.split(":").map(Number);
    return `${AUDIO}/${r.folder}/${pad3(s)}${pad3(a)}.mp3`;
  }

  // API verse -> { key, number, plain, words: [{text, line, end}] }
  // The text must match the KFGQPC Hafs font (other Unicode spellings show dotted circles), so the words come from:
  // 1) the bundled KFGQPC Hafs v22 text (data/baqarah-hafs-v22.json), when its word count matches the API;
  // 2) the API's text_qpc_hafs; 3) text_uthmani as a last resort, marked plain (shown with a generic Arabic font).
  function normalizeVerse(v, localText) {
    const apiWords = v.words.filter((w) => w.char_type_name !== "end");
    const local = localText && localText[v.verse_key] ? localText[v.verse_key].split(/\s+/).filter(Boolean) : null;
    const useLocal = local && local.length === apiWords.length;
    let plain = false;
    let k = 0;
    const words = v.words.map((w) => {
      const end = w.char_type_name === "end";
      let text;
      if (end) text = arabicDigits(v.verse_number); // the mushaf font draws these digits as the ayah-end sign
      else if (useLocal) text = local[k++];
      else if (w.text_qpc_hafs) text = w.text_qpc_hafs;
      else { text = w.text_uthmani; if (!end) plain = true; }
      return { text, line: w.line_number, end };
    });
    return { key: v.verse_key, number: v.verse_number, plain, words };
  }

  function arabicDigits(n) {
    return String(n).replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[d]);
  }

  // Bundled KFGQPC text (browser only); null when unavailable.
  let localTextPromise = null;
  function loadLocalText(fetchImpl) {
    if (!localTextPromise) {
      localTextPromise = (fetchImpl || fetch)("data/baqarah-hafs-v22.json")
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    }
    return localTextPromise;
  }

  // Groups a page's words into mushaf lines: [{ line, items: [{verseKey, text, end}] }]
  function pageLines(verses) {
    const lines = new Map();
    for (const v of verses) {
      for (const w of v.words) {
        if (!lines.has(w.line)) lines.set(w.line, []);
        lines.get(w.line).push({ verseKey: v.key, text: w.text, end: w.end });
      }
    }
    return [...lines.keys()].sort((a, b) => a - b).map((line) => ({ line, items: lines.get(line) }));
  }

  function lineCount(words) {
    return new Set(words.map((w) => w.line)).size;
  }

  // Splits an ayah longer than `maxWholeLines` lines into parts of about `targetLines` lines, cutting only after
  // a word that carries an allowed waqf mark. Short ayahs stay whole.
  function splitVerse(verse, targetLines = 2, maxWholeLines = 4) {
    const words = verse.words.filter((w) => !w.end);
    if (lineCount(words) <= maxWholeLines) return [words];
    const parts = [];
    let current = [];
    for (let i = 0; i < words.length; i++) {
      current.push(words[i]);
      const isLast = i === words.length - 1;
      const canStop = STOP_MARKS.test(words[i].text);
      if (!isLast && canStop && lineCount(current) >= targetLines) {
        parts.push(current);
        current = [];
      }
    }
    if (current.length) {
      // A very short tail joins the previous part rather than standing alone.
      if (parts.length && current.length < 3) parts[parts.length - 1] = parts[parts.length - 1].concat(current);
      else parts.push(current);
    }
    return parts;
  }

  function partText(words) {
    return words.map((w) => w.text).join(" ");
  }

  async function fetchPage(page, fetchImpl, storage, localText) {
    const cacheKey = `quran:page:${page}:v4`;
    const cached = storage && storage.getItem(cacheKey);
    if (cached) return JSON.parse(cached);
    const url = `${API}/verses/by_page/${page}?words=true&word_fields=text_uthmani,text_qpc_hafs,line_number&per_page=50`;
    const res = await (fetchImpl || fetch)(url);
    if (!res.ok) throw new Error("quran api " + res.status);
    const data = await res.json();
    if (localText === undefined && typeof window !== "undefined") localText = await loadLocalText(fetchImpl);
    const verses = data.verses.map((v) => normalizeVerse(v, localText));
    if (storage) {
      try { storage.setItem(cacheKey, JSON.stringify(verses)); } catch (e) { /* storage full: skip cache */ }
    }
    return verses;
  }

  const api = { SURAHS, RECITERS, STOP_MARKS, audioUrl, normalizeVerse, pageLines, splitVerse, partText, fetchPage };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Quran = api;
})(typeof window !== "undefined" ? window : globalThis);
