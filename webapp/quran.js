// Quran text, page layout, splitting of long ayahs and audio URLs.
// Works in the browser (window.Quran) and in Node for tests (module.exports).
(function (root) {
  // Test scope: al-Baqarah (learned page by page) and surahs 78–114 (learned surah by surah), reciters in RECITERS.
  const SURAHS = { 2: { firstPage: 2, lastPage: 49, ayahs: 286, name: { ru: "аль-Бакара", kk: "әл-Бақара" } } };
  // [number, ayahs, first mushaf page, Russian name, Kazakh name]
  const SHORT = [
    [78, 40, 582, "ан-Наба", "Нәбә"], [79, 46, 583, "ан-Назиат", "Нәзиғат"], [80, 42, 585, "Абаса", "Абаса"],
    [81, 29, 586, "ат-Таквир", "Тәкуир"], [82, 19, 587, "аль-Инфитар", "Инфитар"], [83, 36, 587, "аль-Мутаффифин", "Мұтаффифин"],
    [84, 25, 589, "аль-Иншикак", "Иншиқақ"], [85, 22, 590, "аль-Бурудж", "Бұруж"], [86, 17, 591, "ат-Тарик", "Тарық"],
    [87, 19, 591, "аль-Аля", "Ағла"], [88, 26, 592, "аль-Гашия", "Ғашия"], [89, 30, 593, "аль-Фаджр", "Фәжр"],
    [90, 20, 594, "аль-Балад", "Бәләд"], [91, 15, 595, "аш-Шамс", "Шәмс"], [92, 21, 595, "аль-Лайль", "Ләйл"],
    [93, 11, 596, "ад-Духа", "Духа"], [94, 8, 596, "аш-Шарх", "Шарх"], [95, 8, 597, "ат-Тин", "Тин"],
    [96, 19, 597, "аль-Аляк", "Ғалақ"], [97, 5, 598, "аль-Кадр", "Қадр"], [98, 8, 598, "аль-Баййина", "Бәййина"],
    [99, 8, 599, "аз-Зальзаля", "Зілзала"], [100, 11, 599, "аль-Адийат", "Адият"], [101, 11, 600, "аль-Кариа", "Қариға"],
    [102, 8, 600, "ат-Такасур", "Тәкәсур"], [103, 3, 601, "аль-Аср", "Аср"], [104, 9, 601, "аль-Хумаза", "Һұмаза"],
    [105, 5, 601, "аль-Филь", "Піл"], [106, 4, 602, "Курайш", "Құрайыш"], [107, 7, 602, "аль-Маун", "Мағұн"],
    [108, 3, 602, "аль-Каусар", "Кәусар"], [109, 6, 603, "аль-Кафирун", "Кәфирун"], [110, 3, 603, "ан-Наср", "Нәср"],
    [111, 5, 603, "аль-Масад", "Мәсәд"], [112, 4, 604, "аль-Ихлас", "Ихлас"], [113, 5, 604, "аль-Фаляк", "Фәлақ"],
    [114, 6, 604, "ан-Нас", "Нас"],
  ];
  for (const [n, ayahs, firstPage, ru, kk] of SHORT) SURAHS[n] = { ayahs, firstPage, name: { ru, kk }, bySurah: true };
  // Surahs learned as a whole are stored as progress "units" 1000 + surah number (pages are 1–604).
  const SURAH_UNIT = 1000;
  const isSurahUnit = (id) => id > SURAH_UNIT;
  const surahOfUnit = (id) => id - SURAH_UNIT;
  const SLOW = typeof require === "function" ? require("./maher-slow.js") : root.MaherSlow;
  const ABKAR = typeof require === "function" ? require("./abkar.js") : root.AbkarClips;
  // clips: ayahs are cut out of whole-surah files (audioClip); folder: a ready file per ayah (audioUrl), also the fallback.
  const RECITERS = {
    ayyub: { folder: "Muhammad_Ayyoub_128kbps", name: { ru: "Мухаммад Аюб", kk: "Мұхаммад Аюб" } },
    muaiqly: { folder: "MaherAlMuaiqly128kbps", clips: SLOW, name: { ru: "Махир аль-Муайкли", kk: "Маһир әл-Муайқли" } },
    // He has no file-per-ayah set: if the clips' site is down, the lesson goes on in Muhammad Ayyub's voice.
    abkar: { folder: "Muhammad_Ayyoub_128kbps", clips: ABKAR, name: { ru: "Идрис Абкар", kk: "Ыдырыс Абкар" } },
  };
  const API = "https://api.quran.com/api/v4";
  const AUDIO = "https://everyayah.com/data";

  // Waqf marks where a stop is allowed: ۖ (sala), ۗ (qala), ۘ (lazim), ۚ (jaiz).
  // ۙ (la: do not stop) and ۛ (mu'anaqa: paired) are not used as split points.
  const STOP_MARKS = /[ۖۗۘۚ]/;

  const pad3 = (n) => String(n).padStart(3, "0");

  function audioUrl(verseKey, reciter) {
    const r = RECITERS[reciter] || RECITERS.ayyub;
    let [s, a] = verseKey.split(":").map(Number);
    if (a === 0) [s, a] = [1, 1]; // basmala: the reciter's al-Fatiha 1:1 (everyayah has no separate file per surah)
    return `${AUDIO}/${r.folder}/${pad3(s)}${pad3(a)}.mp3`;
  }

  // The piece of a whole-surah file that holds one ayah: { url, from, to } (bytes, inclusive), or null when the
  // reciter has a file per ayah. The basmala ("S:0") is the one recited at the start of that surah,
  // or of the surah named in clips.basmala.
  function audioClip(verseKey, reciter) {
    const c = RECITERS[reciter] && RECITERS[reciter].clips;
    let [s, a] = verseKey.split(":").map(Number);
    if (a === 0 && c && c.basmala && c.surahs[s]) s = c.basmala;
    const cut = c && c.surahs[s];
    if (!cut || cut[2 + 2 * a] === undefined) return null;
    const at = (ms) => cut[0] + ms * c.bytesPerMs;
    return { url: `${c.base}${pad3(s)}.mp3`, from: at(cut[1 + 2 * a]), to: at(cut[2 + 2 * a]) - 1 };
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
      return { text, line: w.line_number, page: w.page_number || v.page_number || 0, end };
    });
    return { key: v.verse_key, number: v.verse_number, page: v.page_number || (v.words[0] && v.words[0].page_number) || 0, plain, words };
  }

  function arabicDigits(n) {
    return String(n).replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[d]);
  }

  // Bundled KFGQPC text (browser only); null when unavailable.
  let localTextPromise = null;
  function loadLocalText(fetchImpl) {
    if (!localTextPromise) {
      localTextPromise = (fetchImpl || fetch)("data/hafs-v22.json")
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
        const key = (w.page || 0) * 100 + w.line; // a surah can cross pages: keep each page's lines apart
        if (!lines.has(key)) lines.set(key, []);
        lines.get(key).push({ verseKey: v.key, text: w.text, end: w.end });
      }
    }
    return [...lines.keys()].sort((a, b) => a - b).map((key) => ({ line: key % 100, page: Math.floor(key / 100), items: lines.get(key) }));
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
    const cacheKey = `quran:page:${page}:v5`;
    const cached = storage && storage.getItem(cacheKey);
    if (cached) return JSON.parse(cached);
    const url = `${API}/verses/by_page/${page}?words=true&word_fields=text_uthmani,text_qpc_hafs,line_number,page_number&per_page=50`;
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

  async function fetchSurah(n, fetchImpl, storage, localText) {
    const cacheKey = `quran:surah:${n}:v1`;
    const cached = storage && storage.getItem(cacheKey);
    if (cached) return JSON.parse(cached);
    const url = `${API}/verses/by_chapter/${n}?words=true&word_fields=text_uthmani,text_qpc_hafs,line_number,page_number&per_page=50`;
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

  // Basmala at the start of every surah except al-Fatiha (there it is ayah 1) and at-Tawba (none), as in the mushaf:
  // its own line right before ayah 1, learned like an ayah. Key "S:0", shown without an ayah number.
  const BASMALA = ["بِسۡمِ", "ٱللَّهِ", "ٱلرَّحۡمَٰنِ", "ٱلرَّحِيمِ"];
  const isBasmala = (key) => /:0$/.test(key);
  function withBasmala(verses) {
    const out = [];
    for (const v of verses) {
      const [s, a] = v.key.split(":").map(Number);
      if (a === 1 && s !== 1 && s !== 9 && !verses.some((x) => x.key === s + ":0")) {
        const first = v.words[0] || { line: 1, page: v.page };
        const line = first.line - 1, page = first.page;
        out.push({ key: s + ":0", number: 0, page: v.page, plain: false, basmala: true,
          words: BASMALA.map((text) => ({ text, line, page, end: false })) });
      }
      out.push(v);
    }
    return out;
  }

  // A progress unit is a mushaf page (al-Baqarah) or a whole surah (1000 + number).
  function fetchUnit(id, fetchImpl, storage, localText) {
    const p = isSurahUnit(id) ? fetchSurah(surahOfUnit(id), fetchImpl, storage, localText) : fetchPage(id, fetchImpl, storage, localText);
    return p.then(withBasmala);
  }

  const api = { BASMALA, isBasmala, withBasmala, SURAHS, SURAH_UNIT, isSurahUnit, surahOfUnit, fetchSurah, fetchUnit, RECITERS, STOP_MARKS, audioUrl, audioClip, normalizeVerse, pageLines, splitVerse, partText, fetchPage };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Quran = api;
})(typeof window !== "undefined" ? window : globalThis);
