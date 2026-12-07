(function () {
  const tg = window.Telegram && window.Telegram.WebApp;
  const Q = window.Quran;
  const SURAH = Q.SURAHS[2]; // test scope: al-Baqarah only
  const root = document.getElementById("app");
  const audio = new Audio();
  let profile = null;
  let lang = "ru";
  let view = { name: "home", page: SURAH.firstPage, verses: [], selected: null };
  let playback = null; // { key, i, n }

  const t = (key, vars) => {
    let s = (window.I18N[lang] || window.I18N.ru)[key] || key;
    for (const k in vars || {}) s = s.split("{" + k + "}").join(vars[k]);
    return s;
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clampPage = (p) => Math.min(SURAH.lastPage, Math.max(SURAH.firstPage, p || SURAH.firstPage));

  async function api(method, path, body) {
    const res = await fetch(window.APP_CONFIG.API_URL + path, {
      method,
      headers: { "Authorization": "tma " + tg.initData, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(res.status + " " + (await res.text()));
    return res.json();
  }

  // ---------- Home and settings ----------
  function renderHome(note) {
    document.documentElement.lang = lang;
    const reciterOptions = Object.entries(Q.RECITERS)
      .map(([id, r]) => `<option value="${id}" ${id === profile.reciter ? "selected" : ""}>${esc(r.name[lang])}</option>`)
      .join("");
    root.innerHTML = `
      <h1>${esc(t("greeting", { name: profile.first_name }))}</h1>
      <p class="principle">${esc(t("principle"))}</p>
      <button id="read">${esc(t("read"))} · ${esc(t("surah", { name: SURAH.name[lang] }))}</button>
      <section class="card">
        <h2>${esc(t("settings"))}</h2>
        <label>${esc(t("language"))}
          <select id="language">
            <option value="kk" ${lang === "kk" ? "selected" : ""}>Қазақша</option>
            <option value="ru" ${lang === "ru" ? "selected" : ""}>Русский</option>
          </select>
        </label>
        <label>${esc(t("reciter"))}<select id="reciter">${reciterOptions}</select></label>
        <label>${esc(t("startPage"))}
          <input id="start_page" type="number" min="${SURAH.firstPage}" max="${SURAH.lastPage}" inputmode="numeric" value="${profile.start_page || ""}">
          <span class="hint">${esc(t("startPageHint"))}</span>
        </label>
        <button id="save">${esc(t("save"))}</button>
        <p class="muted" id="note">${note ? esc(note) : ""}</p>
      </section>`;
    document.getElementById("language").onchange = (e) => { lang = e.target.value; save(); };
    document.getElementById("save").onclick = save;
    document.getElementById("read").onclick = () => openPage(clampPage(profile.start_page));
  }

  async function save() {
    const page = parseInt(document.getElementById("start_page").value, 10);
    const body = { language: lang, reciter: document.getElementById("reciter").value };
    if (page >= SURAH.firstPage && page <= SURAH.lastPage) body.start_page = page;
    try {
      profile = await api("PATCH", "/api/me", body);
      lang = profile.language;
      renderHome(t("saved"));
      tg.HapticFeedback && tg.HapticFeedback.notificationOccurred("success");
    } catch (e) {
      renderHome(t("error"));
    }
  }

  // ---------- Reading screen ----------
  async function openPage(page) {
    stopAudio();
    view = { name: "page", page, verses: [], selected: null };
    tg.BackButton && tg.BackButton.show();
    root.innerHTML = `<p class="muted">${esc(t("loading"))}</p>`;
    try {
      view.verses = await Q.fetchPage(page, null, window.localStorage);
      renderPage();
    } catch (e) {
      root.innerHTML = `<p class="muted">${esc(t("textError"))}</p>`;
    }
  }

  function renderPage() {
    const lines = Q.pageLines(view.verses)
      .map((l) => {
        const words = l.items
          .map((w) => {
            const cls = (w.end ? "end " : "") + (w.verseKey === view.selected ? "sel" : "");
            return `<span class="w ${cls}" data-key="${w.verseKey}">${esc(w.text)}</span>`;
          })
          .join(" ");
        return `<div class="line">${words}</div>`;
      })
      .join("");
    root.innerHTML = `
      <div class="pager">
        <button class="small" id="prev" ${view.page <= SURAH.firstPage ? "disabled" : ""}>${esc(t("prev"))}</button>
        <span>${esc(t("page", { n: view.page }))}</span>
        <button class="small" id="next" ${view.page >= SURAH.lastPage ? "disabled" : ""}>${esc(t("next"))}</button>
      </div>
      <div class="mushaf" dir="rtl" lang="ar">${lines}</div>
      <div id="panel">${renderPanel()}</div>`;
    fitMushaf();
    document.getElementById("prev").onclick = () => openPage(view.page - 1);
    document.getElementById("next").onclick = () => openPage(view.page + 1);
    root.querySelectorAll(".mushaf .w").forEach((el) => {
      el.onclick = () => { view.selected = el.dataset.key; stopAudio(); renderPage(); };
    });
    bindPanel();
  }

  // Shrinks the font until every mushaf line fits the screen width without wrapping,
  // so the page keeps its 15 lines like a printed mushaf.
  function fitMushaf() {
    const m = root.querySelector(".mushaf");
    if (!m) return;
    const fit = () => {
      let size = 24;
      m.style.fontSize = size + "px";
      const overflow = () => [...m.querySelectorAll(".line")].some((l) => l.scrollWidth > l.clientWidth + 1);
      while (size > 11 && overflow()) { size -= 0.5; m.style.fontSize = size + "px"; }
    };
    fit();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
  }

  function renderPanel() {
    if (!view.selected) return `<p class="muted center">${esc(t("tapAyah"))}</p>`;
    const verse = view.verses.find((v) => v.key === view.selected);
    const parts = Q.splitVerse(verse);
    const n = profile.repeats || 5;
    const partsHtml = parts
      .map((p, i) => `
        <div class="part">
          ${parts.length > 1 ? `<div class="hint">${esc(t("part", { i: i + 1, n: parts.length }))}</div>` : ""}
          <div class="arabic" dir="rtl" lang="ar">${esc(Q.partText(p))}</div>
        </div>`)
      .join("");
    const playing = playback && playback.key === verse.key;
    const status = playing ? t("playing", { i: playback.i, n: playback.n }) : "";
    return `
      <section class="card">
        <h2>${esc(t("ayah", { key: verse.key }))}</h2>
        ${partsHtml}
        <button id="listen">${esc(playing ? t("stop") : t("listen", { n }))}</button>
        <p class="muted center" id="status">${esc(status)}</p>
      </section>`;
  }

  function bindPanel() {
    const btn = document.getElementById("listen");
    if (btn) btn.onclick = () => (playback ? stopAudio(true) : playRepeated(view.selected, profile.repeats || 5));
  }

  function refreshPanel(statusText) {
    const panel = document.getElementById("panel");
    if (!panel) return;
    panel.innerHTML = renderPanel();
    bindPanel();
    if (statusText) document.getElementById("status").textContent = statusText;
  }

  // Plays the whole ayah n times in a row (audio is never cut into parts).
  function playRepeated(key, n) {
    playback = { key, i: 1, n };
    audio.src = Q.audioUrl(key, profile.reciter);
    audio.onended = () => {
      if (!playback) return;
      if (playback.i >= playback.n) {
        playback = null;
        refreshPanel(t("done", { n }));
        tg.HapticFeedback && tg.HapticFeedback.notificationOccurred("success");
        return;
      }
      playback.i += 1;
      audio.currentTime = 0;
      audio.play();
      refreshPanel();
    };
    audio.onerror = () => { playback = null; refreshPanel(t("error")); };
    audio.play().catch(() => { playback = null; refreshPanel(t("error")); });
    refreshPanel();
  }

  function stopAudio(refresh) {
    playback = null;
    audio.pause();
    if (refresh) refreshPanel();
  }

  // ---------- Start ----------
  async function start() {
    if (!tg || !tg.initData) {
      root.innerHTML = `<p class="muted">${esc(t("openInTelegram"))}</p>`;
      return;
    }
    tg.ready();
    tg.expand();
    if (tg.BackButton) {
      tg.BackButton.onClick(() => { stopAudio(); tg.BackButton.hide(); view.name = "home"; renderHome(); });
    }
    lang = (tg.initDataUnsafe.user && tg.initDataUnsafe.user.language_code || "").startsWith("kk") ? "kk" : "ru";
    root.innerHTML = `<p class="muted">${esc(t("loading"))}</p>`;
    try {
      profile = await api("POST", "/api/auth");
      lang = profile.language;
      renderHome();
    } catch (e) {
      root.innerHTML = `<p class="muted">${esc(t("error"))}</p>`;
    }
  }

  start();
})();
