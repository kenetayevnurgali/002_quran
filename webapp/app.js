(function () {
  const tg = window.Telegram && window.Telegram.WebApp;
  const Q = window.Quran;
  // Test phase only: owner's "Прослушал — тест" button. When the person closes the test, set to false
  // (listening must never be skipped: it is a key part of hifz).
  const TEST_LISTEN_BUTTON = false;
  const SURAH = Q.SURAHS[2]; // test scope: al-Baqarah only
  const root = document.getElementById("app");
  const audio = new Audio();
  let profile = null;
  let lang = "ru";
  let view = { name: "home", page: SURAH.firstPage, verses: [], selected: null };
  let playback = null; // { key, i, n }
  let progress = []; // [{page, status, step, known_before}]
  let lesson = null; // { page, verses, steps, index, count, peek, listened }
  let today = null; // daily plan from /api/today
  let homeNote = ""; // gentle message shown on the home screen
  let lastSave = null; // the latest progress save, still running or finished
  let todayVersion = 0; // grows when the daily plan changes, so an older server answer is dropped
  let review = null; // { page, kind, verses, count, peek }

  const t = (key, vars) => {
    let s = (window.I18N[lang] || window.I18N.ru)[key] || key;
    for (const k in vars || {}) s = s.split("{" + k + "}").join(vars[k]);
    return s;
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clampPage = (p) => Math.min(SURAH.lastPage, Math.max(SURAH.firstPage, p || SURAH.firstPage));

  // A request on a dead phone connection may never finish by itself, so it is cut off.
  // The limit is longer than the free server's wake-up time (up to a minute).
  const API_TIMEOUT_MS = 70000;

  async function api(method, path, body) {
    let res;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), API_TIMEOUT_MS);
    try {
      res = await fetch(window.APP_CONFIG.API_URL + path, {
        method,
        headers: { "Authorization": "tma " + tg.initData, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        signal: abort.signal,
      });
    } catch (e) {
      throw new Error("network: " + window.APP_CONFIG.API_URL + " (" + e.message + ")");
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new Error(method + " " + path + " → " + res.status + " " + (await res.text()).slice(0, 200));
    return res.json();
  }

  // The free server sleeps when idle and needs up to a minute to wake up, so the first call is retried.
  async function apiWithWake(method, path, body) {
    let lastError;
    for (let i = 0; i < 4; i++) {
      try { return await api(method, path, body); } catch (e) {
        lastError = e;
        if (!String(e.message).startsWith("network")) throw e;
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
    throw lastError;
  }

  // ---------- Home and settings ----------
  function renderHome(note) {
    document.documentElement.lang = lang;
    const reciterOptions = Object.entries(Q.RECITERS)
      .map(([id, r]) => `<option value="${id}" ${id === profile.reciter ? "selected" : ""}>${esc(r.name[lang])}</option>`)
      .join("");
    root.innerHTML = `${langBar()}
      <h1>${esc(t("greeting", { name: profile.first_name }))}</h1>
      <p class="principle">${esc(t("principle"))}</p>
      ${homeNote ? `<p class="gentle">${esc(homeNote)}</p>` : ""}
      <div id="daily">${dailyCards()}</div>
      ${lessonButton()}
      <button id="read" class="secondary">${esc(t("surahBaqarah"))}</button>
      ${surahContinueButton()}
      <button id="surahs" class="secondary">${esc(t("surahsJuz30"))}</button>
      <button id="mypages" class="secondary">${esc(t("myPages"))}</button>
      ${profile.is_admin ? `<button id="students" class="secondary">${esc(t("students"))}</button>` : ""}
      ${profile.is_admin ? `<button id="reset" class="secondary danger">${esc(t("resetProgress"))}</button>` : ""}
      <section class="card">
        <h2>${esc(t("settings"))}</h2>
        <label>${esc(t("reciter"))}<select id="reciter">${reciterOptions}</select></label>
        <label>${esc(t("startPage"))}
          <input id="start_page" type="number" min="${SURAH.firstPage}" max="${SURAH.lastPage}" inputmode="numeric" value="${profile.start_page || ""}">
          <span class="hint">${esc(t("startPageHint"))}</span>
        </label>
        <label>${esc(t("oldPerDay"))}
          <input id="old_per_day" type="number" min="0" max="60" inputmode="numeric" value="${profile.old_pages_per_day}">
        </label>
        <label>${esc(t("remindHour"))}
          <select id="remind_hour">${Array.from({ length: 24 }, (_, h) =>
            `<option value="${h}" ${h === profile.remind_hour ? "selected" : ""}>${String(h).padStart(2, "0")}:00</option>`).join("")}</select>
        </label>
        <label>${esc(t("theme"))}
          <select id="theme">
            ${["auto", "light", "dark"].map((v) => `<option value="${v}" ${v === theme ? "selected" : ""}>${esc(t("theme_" + v))}</option>`).join("")}
          </select>
        </label>
        <label class="check"><input id="reminders_on" type="checkbox" ${profile.reminders_on ? "checked" : ""}> ${esc(t("remindersOn"))}</label>
        <button id="save">${esc(t("save"))}</button>
        <p class="hint">${esc(t("yourId", { id: profile.id }))}</p>
        <p class="muted" id="note">${note ? esc(note) : ""}</p>
      </section>`;
    bindHome();
    document.getElementById("theme").onchange = (e) => { theme = e.target.value; localStorage.setItem("theme", theme); applyTheme(); };
    document.getElementById("save").onclick = save;
    const resetBtn = document.getElementById("reset");
    if (resetBtn) resetBtn.onclick = () => renderReset();
    document.getElementById("read").onclick = () => openPage(currentLessonPage() || clampPage(profile.start_page));
    const lb = document.getElementById("lesson");
    if (lb) lb.onclick = () => openLesson(currentLessonPage());
    document.getElementById("mypages").onclick = () => renderPages();
    document.getElementById("surahs").onclick = () => renderSurahs();
    const sc = document.getElementById("surah_continue");
    if (sc) sc.onclick = () => openLesson(parseInt(sc.dataset.unit, 10));
    const sb = document.getElementById("students");
    if (sb) sb.onclick = () => openStudents();
  }

  // ---------- Reset progress (owner only): everything, or one started page or surah ----------
  function renderReset(note) {
    stopAudio();
    view.name = "reset";
    tg.BackButton && tg.BackButton.show();
    const stateText = (p) => p.status !== "learned" ? t("stLearning", { step: p.step + 1 }) : p.known_before ? t("stKnown") : t("stLearned");
    // Pages being learned come first: these are the ones usually reset.
    const units = progress.slice().sort((a, b) => (a.status === "learned") - (b.status === "learned") || a.page - b.page);
    root.innerHTML = `${backBar()}
      <h1>${esc(t("resetProgress"))}</h1>
      <button id="reset_all" class="secondary danger">${esc(t("resetAll"))}</button>
      <h2 class="reset-one">${esc(t("resetOnePick"))}</h2>
      <p class="hint">${esc(t(units.length ? "resetOneHint" : "resetOneEmpty"))}</p>
      <div class="surahlist">${units.map((p) => `<button class="surahrow ${p.status === "learned" ? "learned" : "learning"}" data-reset="${p.page}">
        <span>${esc(unitTitle(p.page))}</span><span class="muted">${esc(stateText(p))}</span></button>`).join("")}</div>
      <p class="muted" id="note">${note ? esc(note) : ""}</p>`;
    document.getElementById("reset_all").onclick = () => confirmReset(t("resetAllAsk"), t("resetAllYes"), async () => {
      const r = await api("DELETE", "/api/progress");
      progress = [];
      return t("resetAllDone", { pages: r.pages || 0, reviews: r.reviews || 0, checkins: r.checkins || 0 });
    });
    root.querySelectorAll("[data-reset]").forEach((b) => {
      const unit = parseInt(b.dataset.reset, 10);
      // The page's mark and lesson steps go, so its lesson begins from step 1. Its review history stays.
      b.onclick = () => confirmReset(t("resetOneAsk", { name: unitTitle(unit) }), t("resetOneYes"), async () => {
        await api("DELETE", "/api/progress/" + unit);
        progress = progress.filter((p) => p.page !== unit);
        return t("resetOneDone", { name: unitTitle(unit) });
      });
    });
  }

  // Asks on its own screen; `run` does the reset and returns the message for the home screen.
  function confirmReset(question, yes, run) {
    root.innerHTML = `${backBar()}
      <p class="confirm">${esc(question)}</p>
      <div class="actions">
        <button id="reset_yes" class="danger">${esc(yes)}</button>
        <button id="reset_no" class="secondary">${esc(t("cancel"))}</button>
      </div>`;
    try { window.scrollTo(0, 0); } catch (e) { /* not in tests */ }
    document.getElementById("reset_no").onclick = () => renderReset();
    document.getElementById("reset_yes").onclick = async (e) => {
      e.target.disabled = true;
      // A lesson step still being saved must land first, or it would bring the page back after the reset.
      try { await lastSave; } catch (err) { /* saveStep reports it */ }
      try { homeNote = await run(); } catch (err) { renderReset(t("error")); return; }
      await goHome();
    };
  }

  // ---------- Back navigation ----------
  // Top row on every inner screen: back to home, and the Arabic text size (A− / A+).
  function backBar() {
    return `<div class="topbar">
      <button class="back" data-back="1">← ${esc(t("back"))}</button>
      <span class="fontctl">
        <button class="small secondary" data-font="-1" aria-label="${esc(t("fontSmaller"))}">A−</button>
        <button class="small secondary" data-font="1" aria-label="${esc(t("fontBigger"))}">A+</button>
      </span>
    </div>`;
  }

  // Colour theme, remembered on this device: auto (as in Telegram), light or dark.
  let theme = localStorage.getItem("theme") || "auto";
  function applyTheme() {
    const el = document.documentElement;
    if (theme === "auto") el.removeAttribute("data-theme");
    else el.setAttribute("data-theme", theme);
    const bg = getComputedStyle(el).getPropertyValue("--bg").trim();
    try {
      if (tg.setBackgroundColor && bg) tg.setBackgroundColor(theme === "auto" ? "bg_color" : bg);
      if (tg.setHeaderColor && bg) tg.setHeaderColor(theme === "auto" ? "bg_color" : bg);
    } catch (e) { /* older Telegram: colours inside the app still change */ }
  }

  // Arabic text size, remembered on this device.
  const FONT_STEPS = [0.85, 1, 1.15, 1.3, 1.5, 1.7, 1.9];
  let fontStep = Math.max(0, Math.min(FONT_STEPS.length - 1, parseInt(localStorage.getItem("fontStep") || "2", 10)));
  function applyFont() {
    document.documentElement.style.setProperty("--ar-scale", FONT_STEPS[fontStep]);
    fitMushaf();
  }

  async function goHome(note) {
    stopAudio();
    tg.BackButton && tg.BackButton.hide();
    view.name = "home";
    lesson = null;
    review = null;
    // Show the home screen at once; the daily plan is refreshed behind it (the free server can be slow).
    renderHome(note);
    await refreshToday();
  }

  root.addEventListener("click", (e) => {
    if (!e.target.closest) return;
    if (e.target.closest("[data-back]")) goHome();
    const l = e.target.closest(".langbar [data-lang]");
    if (l) setLanguage(l.dataset.lang);
    const f = e.target.closest("[data-font]");
    if (f) {
      fontStep = Math.max(0, Math.min(FONT_STEPS.length - 1, fontStep + parseInt(f.dataset.font, 10)));
      localStorage.setItem("fontStep", String(fontStep));
      applyFont();
    }
  });

  // ---------- Students (only for ids in ADMIN_IDS; the server checks it) ----------
  function pageRanges(pages) {
    const out = [];
    for (let i = 0; i < pages.length; i++) {
      let j = i;
      while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
      out.push(i === j ? String(pages[i]) : pages[i] + "–" + pages[j]);
      i = j;
    }
    return out.join(", ") || "—";
  }

  // "Page 9: step 12 of 48 · Расскажите аят 2:59 …" (the step text is rebuilt from the page's ayahs).
  async function positionText(item) {
    try {
      const verses = await Q.fetchUnit(item.page, null, window.localStorage);
      const steps = window.Method.buildSteps(verses, 5, { bySurah: Q.isSurahUnit(item.page) });
      const step = steps[Math.min(item.step, steps.length - 1)];
      return t("stuPosition", { page: unitTitle(item.page), i: item.step + 1, n: steps.length }) + " · " + stepText(step);
    } catch (e) {
      return t("stuPosition", { page: unitTitle(item.page), i: item.step + 1, n: "?" });
    }
  }

  async function openStudents() {
    stopAudio();
    view.name = "students";
    tg.BackButton && tg.BackButton.show();
    root.innerHTML = `${backBar()}<p class="muted">${esc(t("loading"))}</p>`;
    let rows;
    try { rows = await api("GET", "/api/admin/users"); } catch (e) {
      root.innerHTML = `${backBar()}<p class="muted">${esc(t("error"))}</p>`;
      return;
    }
    // Days since the student was last active (by calendar day, in the admin's local time).
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const lastDay = (u) => (u.last_active_date || (u.last_seen_at || "").slice(0, 10) || null);
    const daysAgo = (u) => {
      const d = lastDay(u);
      if (!d) return 9999;
      const [y, m, dd] = d.split("-").map(Number);
      return Math.max(0, Math.round((today - new Date(y, m - 1, dd)) / 86400000));
    };
    const agoText = (n) => (n >= 9999 ? t("stuNever") : n === 0 ? t("stuToday") : n === 1 ? t("stuYesterdayAgo") : t("stuDaysAgo", { n }));
    const agoClass = (n) => (n <= 1 ? "ok" : n <= 3 ? "warn" : "bad");
    const dm = (iso) => (iso ? iso.slice(8, 10) + "." + iso.slice(5, 7) : "—");
    const ratingName = { easy: t("rateEasy"), errors: t("rateErrors"), forgot: t("rateForgot") };
    rows = rows.slice().sort((a, b) => daysAgo(a) - daysAgo(b) || String(b.last_seen_at || "").localeCompare(String(a.last_seen_at || "")));
    const activeToday = rows.filter((u) => daysAgo(u) === 0).length;
    const activeWeek = rows.filter((u) => daysAgo(u) <= 6).length;
    const cards = await Promise.all(rows.map(async (u) => {
      const n = daysAgo(u);
      const positions = await Promise.all(u.learning.slice(0, 3).map(positionText));
      const pagesDone = u.learned_pages.filter((p) => !Q.isSurahUnit(p));
      const pagesKnown = u.known_pages.filter((p) => !Q.isSurahUnit(p));
      const surahs = u.learned_pages.concat(u.known_pages).filter(Q.isSurahUnit).sort((a, b) => a - b);
      const stat = (num, label) => `<div class="stu-stat"><b>${num}</b><span>${esc(label)}</span></div>`;
      const checkins = u.checkins.length
        ? `<ul class="stu-list">${u.checkins.map((c) => `<li><span class="stu-date">${esc(dm(c.day))}</span>${
          esc(t("stuYesterday"))}: <b>${esc(c.yesterday)}</b> · ${esc(t("stuOld"))}: <b>${esc(c.old)}</b></li>`).join("")}</ul>`
        : `<p class="muted">${esc(t("stuNone"))}</p>`;
      const reviews = u.reviews.length
        ? `<ul class="stu-list">${u.reviews.slice(0, 7).map((r) => `<li><span class="stu-date">${esc(dm(r.day))}</span>${
          esc(unitTitle(r.page))} · <span class="rate-${esc(r.rating)}">${esc(ratingName[r.rating] || r.rating)}</span></li>`).join("")}</ul>`
        : `<p class="muted">${esc(t("stuNone"))}</p>`;
      return `<details class="card stu">
        <summary>
          <div class="stu-head">
            <span class="stu-name">${esc(u.first_name || "—")}${u.username ? ` <span class="muted">@${esc(u.username)}</span>` : ""}</span>
            <span class="stu-ago ${agoClass(n)}">${esc(agoText(n))}</span>
          </div>
          <div class="stu-now">${positions.length ? esc(positions[0]) : `<span class="muted">${esc(t("stuNotLearning"))}</span>`}</div>
          <div class="stu-stats">${stat(pagesDone.length, t("stuStatLearned"))}${stat(pagesKnown.length, t("stuStatKnown"))}${stat(surahs.length, t("stuStatSurahs"))}${stat(u.reviews.length, t("stuStatReviews"))}</div>
          <div class="stu-more hint">${esc(t("stuMore"))}</div>
        </summary>
        <div class="stu-body">
          ${positions.length > 1 ? `<p><b>${esc(t("stuNow"))}</b><br>${positions.map(esc).join("<br>")}</p>` : ""}
          <p><b>${esc(t("stuLearned"))}</b> ${esc(pageRanges(pagesDone))}</p>
          <p><b>${esc(t("stuKnown"))}</b> ${esc(pageRanges(pagesKnown))}</p>
          <p><b>${esc(t("stuSurahs"))}</b> ${esc(surahs.map(unitShort).join(", ") || "—")}</p>
          <p><b>${esc(t("stuCheckins"))}</b></p>${checkins}
          <p><b>${esc(t("stuReviews"))}</b></p>${reviews}
          <p class="hint">${esc(t("stuSince", { since: dm(u.created_at) + "." + (u.created_at || "    ").slice(0, 4) }))}</p>
        </div>
      </details>`;
    }));
    root.innerHTML = `${backBar()}<h1>${esc(t("students"))} (${rows.length})</h1>
      <p class="hint">${esc(t("stuSummary", { today: activeToday, week: activeWeek }))}</p>${cards.join("")}`;
  }

  // ---------- Units: a mushaf page (al-Baqarah) or a whole short surah ----------
  const surahName = (n) => Q.SURAHS[n].name[lang];
  function unitTitle(id) {
    if (!Q.isSurahUnit(id)) return t("page", { n: id });
    const n = Q.surahOfUnit(id);
    return t("surahTitle", { n, name: surahName(n) });
  }
  function unitShort(id) {
    return Q.isSurahUnit(id) ? surahName(Q.surahOfUnit(id)) : String(id);
  }
  // Pages the free reading screen can move between: al-Baqarah, or the last pages (surahs 78–114).
  function pageBounds(page) {
    return page >= Q.SURAHS[78].firstPage ? [Q.SURAHS[78].firstPage, 604] : [SURAH.firstPage, SURAH.lastPage];
  }

  // ---------- Surahs: al-Baqarah and the short surahs 78–114, in the order the person chose ----------
  const SHORT_SURAHS = Object.keys(Q.SURAHS).map(Number).filter((n) => Q.SURAHS[n].bySurah).sort((a, b) => a - b);
  let surahOrder = localStorage.getItem("surahOrder") || "forward"; // "forward": 78 → 114, "backward": 114 → 78
  const orderedSurahs = () => (surahOrder === "backward" ? SHORT_SURAHS.slice().reverse() : SHORT_SURAHS);

  // The surah being learned now, or the next one not yet learned in the chosen order.
  function nextSurahUnit() {
    const learning = progress.find((p) => Q.isSurahUnit(p.page) && p.status === "learning");
    if (learning) return learning.page;
    const touched = progress.some((p) => Q.isSurahUnit(p.page));
    if (!touched) return null; // nothing started yet: the person starts from the Surahs list
    for (const n of orderedSurahs()) {
      const st = pageState(Q.SURAH_UNIT + n);
      if (!st || st.status !== "learned") return Q.SURAH_UNIT + n;
    }
    return null;
  }

  function surahContinueButton() {
    const unit = nextSurahUnit();
    if (!unit) return "";
    const st = pageState(unit);
    const label = st && st.status === "learning" ? t("continueSurah", { name: unitTitle(unit) }) : t("startSurah", { name: unitTitle(unit) });
    return `<button id="surah_continue" class="secondary" data-unit="${unit}">${esc(label)}</button>`;
  }

  function renderSurahs(selected, note) {
    stopAudio();
    view.name = "surahs";
    tg.BackButton && tg.BackButton.show();
    const stateText = (st) => !st ? t("stNew") : st.status === "learned" ? (st.known_before ? t("stKnown") : t("stLearned")) : t("stLearningShort");
    const rows = orderedSurahs().map((n) => {
      const id = Q.SURAH_UNIT + n;
      const st = pageState(id);
      const cls = !st ? "" : st.status === "learned" ? "learned" : "learning";
      return `<button class="surahrow ${cls} ${id === selected ? "picked" : ""}" data-unit="${id}">
        <span>${n}. ${esc(surahName(n))}</span><span class="muted">${esc(t("ayahsCount", { n: Q.SURAHS[n].ayahs }))} · ${esc(stateText(st))}</span></button>`;
    }).join("");
    const st = selected ? pageState(selected) : null;
    const actions = selected ? `
      <section class="card" id="surah_card">
        <h2>${esc(unitTitle(selected))}</h2>
        <div class="actions">
          <button id="su_learn">${esc(st && st.status === "learning" ? t("continueThis") : st && st.status === "learned" ? t("repeatLesson") : t("learnSurah"))}</button>
          ${!st || st.status !== "learned" ? `<button id="su_known" class="secondary">${esc(t("iKnowSurah"))}</button>` : ""}
          ${st ? `<button id="su_restart" class="secondary">${esc(t("restart"))}</button>` : ""}
          ${st ? `<button id="su_reset" class="secondary">${esc(t("resetMark"))}</button>` : ""}
          <button id="su_read" class="secondary">${esc(t("readThis"))}</button>
        </div>
      </section>` : "";
    root.innerHTML = `${backBar()}
      <h1>${esc(t("surahsJuz30"))}</h1>
      <label>${esc(t("surahOrder"))}
        <select id="su_order">
          <option value="forward" ${surahOrder === "forward" ? "selected" : ""}>${esc(t("orderForward"))}</option>
          <option value="backward" ${surahOrder === "backward" ? "selected" : ""}>${esc(t("orderBackward"))}</option>
        </select>
      </label>
      ${actions}
      <div class="surahlist">${rows}</div>
      <p class="muted" id="note">${note ? esc(note) : ""}</p>`;
    document.getElementById("su_order").onchange = (e) => { surahOrder = e.target.value; localStorage.setItem("surahOrder", surahOrder); renderSurahs(selected); };
    root.querySelectorAll(".surahrow[data-unit]").forEach((b) => { b.onclick = () => { renderSurahs(parseInt(b.dataset.unit, 10)); try { window.scrollTo(0, 0); } catch (e) { /* not in tests */ } }; });
    if (!selected) return;
    const fail = () => { document.getElementById("note").textContent = t("error"); };
    document.getElementById("su_learn").onclick = () => openLesson(selected);
    document.getElementById("su_read").onclick = () => openPage(Q.SURAHS[Q.surahOfUnit(selected)].firstPage);
    const known = document.getElementById("su_known");
    if (known) known.onclick = async () => {
      try {
        await api("PUT", "/api/progress/" + selected, { step: 0, status: "learned", known_before: true });
        progress = await api("GET", "/api/progress");
        renderSurahs(selected, t("saved"));
      } catch (e) { fail(); }
    };
    const restart = document.getElementById("su_restart");
    if (restart) restart.onclick = () => askRestart(restart, selected, () => openLesson(selected), fail);
    const reset = document.getElementById("su_reset");
    if (reset) reset.onclick = async () => {
      try {
        await api("DELETE", "/api/progress/" + selected);
        progress = await api("GET", "/api/progress");
        renderSurahs(selected, t("saved"));
      } catch (e) { fail(); }
    };
  }

  // "Start over": asks right in the card, then removes the page's (or surah's) mark and lesson steps
  // and opens its lesson from the first step. Review history is kept.
  function askRestart(button, unit, open, fail) {
    const box = button.closest(".actions");
    box.innerHTML = `<p class="confirm">${esc(t("restartAsk", { name: unitTitle(unit) }))}</p>
      <button id="restart_yes">${esc(t("restartYes"))}</button>
      <button id="restart_no" class="secondary">${esc(t("cancel"))}</button>`;
    document.getElementById("restart_no").onclick = () => (Q.isSurahUnit(unit) ? renderSurahs(unit) : renderPages(unit));
    document.getElementById("restart_yes").onclick = async () => {
      try {
        await api("DELETE", "/api/progress/" + unit);
        progress = progress.filter((p) => p.page !== unit);
        await open();
      } catch (e) { fail(); }
    };
  }

  // ---------- My pages: fix mistakes, pick any page ----------
  function renderPages(selected, note) {
    stopAudio();
    view.name = "pages";
    tg.BackButton && tg.BackButton.show();
    const buttons = [];
    for (let p = SURAH.firstPage; p <= SURAH.lastPage; p++) {
      const st = pageState(p);
      const cls = !st ? "" : st.status === "learned" ? "learned" : "learning";
      buttons.push(`<button class="pagebtn ${cls} ${p === selected ? "picked" : ""}" data-p="${p}">${p}</button>`);
    }
    const st = selected ? pageState(selected) : null;
    const state = !st ? t("stNew") : st.status === "learned" ? (st.known_before ? t("stKnown") : t("stLearned")) : t("stLearning", { step: st.step + 1 });
    root.innerHTML = `${backBar()}
      <h1>${esc(t("myPages"))}</h1>
      <p class="muted">${esc(t("myPagesHint"))}</p>
      <div class="pages mypages">${buttons.join("")}</div>
      <p class="hint"><span class="dot learned"></span> ${esc(t("stLearned"))} &nbsp; <span class="dot learning"></span> ${esc(t("stLearningShort"))}</p>
      ${selected ? `
      <section class="card">
        <h2>${esc(t("page", { n: selected }))}</h2>
        <p class="muted">${esc(state)}</p>
        <div class="actions">
          <button id="pg_learn">${esc(st && st.status === "learned" ? t("repeatLesson") : t("learnThis"))}</button>
          ${!st || st.status !== "learned" ? `<button id="pg_known" class="secondary">${esc(t("iKnowThis"))}</button>` : ""}
          ${st ? `<button id="pg_restart" class="secondary">${esc(t("restart"))}</button>` : ""}
          ${st ? `<button id="pg_reset" class="secondary">${esc(t("resetMark"))}</button>` : ""}
          <button id="pg_read" class="secondary">${esc(t("readThis"))}</button>
        </div>
      </section>` : ""}
      <section class="card">
        <h2>${esc(t("fixKnown"))}</h2>
        <button id="pg_onb" class="secondary">${esc(t("fixKnownBtn"))}</button>
      </section>
      <p class="muted" id="note">${note ? esc(note) : ""}</p>`;
    root.querySelectorAll(".pagebtn").forEach((b) => { b.onclick = () => renderPages(parseInt(b.dataset.p, 10)); });
    document.getElementById("pg_onb").onclick = () => renderOnboarding();
    if (!selected) return;
    const fail = () => { document.getElementById("note").textContent = t("error"); };
    document.getElementById("pg_learn").onclick = async () => {
      if (st && st.status === "learned") return openLesson(selected, undefined, true); // repetition: start page stays
      try {
        profile = await api("PATCH", "/api/me", { start_page: selected });
        openLesson(selected);
      } catch (e) { fail(); }
    };
    document.getElementById("pg_read").onclick = () => openPage(selected);
    const known = document.getElementById("pg_known");
    if (known) known.onclick = async () => {
      try {
        await api("PUT", "/api/progress/" + selected, { step: 0, status: "learned", known_before: true });
        progress = await api("GET", "/api/progress");
        renderPages(selected, t("saved"));
      } catch (e) { fail(); }
    };
    const restart = document.getElementById("pg_restart");
    if (restart) restart.onclick = () => askRestart(restart, selected, async () => {
      profile = await api("PATCH", "/api/me", { start_page: selected });
      openLesson(selected);
    }, fail);
    const reset = document.getElementById("pg_reset");
    if (reset) reset.onclick = async () => {
      try {
        await api("DELETE", "/api/progress/" + selected);
        progress = await api("GET", "/api/progress");
        renderPages(selected, t("saved"));
      } catch (e) { fail(); }
    };
  }

  // Language switch at the top of the home screen; saved in the profile (the bot uses it too).
  function langBar() {
    return `<div class="langbar" role="group" aria-label="${esc(t("language"))}">${[["kk", "Қазақша"], ["ru", "Русский"]]
      .map(([v, name]) => `<button class="small ${lang === v ? "on" : ""}" data-lang="${v}" aria-pressed="${lang === v}">${name}</button>`).join("")}</div>`;
  }

  async function setLanguage(v) {
    if (v === lang) return;
    lang = v;
    if (profile.start_page) renderHome(); else renderOnboarding();
    try { profile = await api("PATCH", "/api/me", { language: v }); } catch (e) { renderHome(t("saveError")); }
  }

  async function save() {
    const page = parseInt(document.getElementById("start_page").value, 10);
    const body = {
      language: lang,
      reciter: document.getElementById("reciter").value,
      remind_hour: parseInt(document.getElementById("remind_hour").value, 10),
      reminders_on: document.getElementById("reminders_on").checked,
    };
    const perDay = parseInt(document.getElementById("old_per_day").value, 10);
    if (perDay >= 0 && perDay <= 60) body.old_pages_per_day = perDay;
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

  // Loads a page's verses; text that does not match the mushaf font is shown with a generic Arabic font.
  async function loadVerses(page) {
    const verses = await Q.fetchUnit(page, null, window.localStorage);
    root.classList.toggle("plain", verses.some((v) => v.plain));
    return verses;
  }

  // ---------- Reading screen ----------
  async function openPage(page) {
    // A page of al-Baqarah opens as its lesson, right at the current step with its counter
    // (a learned page: the whole lesson again from the start, as a repetition).
    if (pageLessonMode(page)) return openLesson(page, undefined, true);
    stopAudio();
    view = { name: "page", page, verses: [], selected: null };
    tg.BackButton && tg.BackButton.show();
    root.innerHTML = `<p class="muted">${esc(t("loading"))}</p>`;
    try {
      view.verses = await loadVerses(page);
      renderPage();
    } catch (e) {
      root.innerHTML = `${backBar()}<p class="muted">${esc(t("textError"))}</p>`;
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
        return `<div class="${lineClass(l)}">${words}</div>`;
      })
      .join("");
    root.innerHTML = `${backBar()}
      <div class="pager">
        <button class="small" id="prev" ${view.page <= pageBounds(view.page)[0] ? "disabled" : ""}>${esc(t("pagePrev", { n: view.page - 1 }))}</button>
        <span>${esc(t("page", { n: view.page }))}</span>
        <button class="small" id="next" ${view.page >= pageBounds(view.page)[1] ? "disabled" : ""}>${esc(t("pageNext", { n: view.page + 1 }))}</button>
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

  // Lesson state of an al-Baqarah page: "start" (not begun), "continue" (in progress), "repeat" (learned:
  // the full lesson again from step 1, the page stays learned) or null (not al-Baqarah).
  function pageLessonMode(page) {
    if (page < SURAH.firstPage || page > SURAH.lastPage) return null;
    const st = pageState(page);
    if (st && st.status === "learned") return "repeat";
    return st && st.step > 0 ? "continue" : "start";
  }

  // Shrinks the font until every mushaf line fits the screen width without wrapping,
  // so the page keeps its 15 lines like a printed mushaf.
  // Mushaf lines are fitted to the screen width (shrinking the font if a line is too wide).
  // Above the default text size (A+), the font keeps growing and the lines wrap instead,
  // so A+ always makes the letters bigger; the page then scrolls.
  const DEFAULT_STEP = 2;
  function fitMushaf() {
    root.querySelectorAll(".mushaf").forEach((m) => {
      const fit = () => {
        m.classList.remove("wrap");
        const base = Math.min(fontStep, DEFAULT_STEP);
        let size = 26 * FONT_STEPS[base];
        m.style.fontSize = size + "px";
        const overflow = () => [...m.querySelectorAll(".line")].some((l) => l.scrollWidth > l.clientWidth + 1);
        while (size > 11 && overflow()) { size -= 0.5; m.style.fontSize = size + "px"; }
        if (fontStep > DEFAULT_STEP) {
          m.classList.add("wrap");
          m.style.fontSize = (size * FONT_STEPS[fontStep] / FONT_STEPS[DEFAULT_STEP]).toFixed(1) + "px";
        }
      };
      fit();
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
    });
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
        <h2>${esc(t("ayah", { key: keyLabel(verse.key) }))}</h2>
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

  // ---------- Audio of one ayah ----------
  // A reciter with whole-surah files: only the ayah's bytes are downloaded and played as a small file of their own,
  // so an ayah starts and ends exactly in the pauses. Kept in memory, because every ayah is heard many times.
  const CLIP_CACHE = 80;
  const clips = new Map(); // "reciter|key" -> { url } or { promise }
  const SILENCE = "data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";

  // The ayah's audio address if it can play right now, otherwise null (then use loadClip).
  function readySrc(key) {
    if (!Q.audioClip(key, profile.reciter)) return Q.audioUrl(key, profile.reciter);
    const c = clips.get(profile.reciter + "|" + key);
    return (c && c.url) || null;
  }

  function loadClip(key) {
    const reciter = profile.reciter;
    const id = reciter + "|" + key;
    const clip = Q.audioClip(key, reciter);
    if (!clip) return Promise.resolve(Q.audioUrl(key, reciter));
    const had = clips.get(id);
    if (had) {
      clips.delete(id); clips.set(id, had); // most recently used goes last
      return had.url ? Promise.resolve(had.url) : had.promise;
    }
    const promise = fetch(clip.url, { headers: { Range: `bytes=${clip.from}-${clip.to}` } })
      .then((r) => {
        if (r.status !== 206) throw new Error("no byte ranges: " + r.status); // never the whole surah
        return r.arrayBuffer();
      })
      .then((data) => {
        const url = URL.createObjectURL(new Blob([data], { type: "audio/mpeg" }));
        clips.set(id, { url });
        for (const [k, c] of clips) {
          if (clips.size <= CLIP_CACHE) break;
          if (!c.url || c.url === audio.src || k === id) continue;
          URL.revokeObjectURL(c.url);
          clips.delete(k);
        }
        return url;
      })
      // The site did not answer: the same reciter's ready file for this ayah.
      .catch(() => { clips.delete(id); return Q.audioUrl(key, reciter); });
    clips.set(id, { promise });
    return promise;
  }

  // iPhones allow sound only from a tap: playing silence in the tap keeps the right to play the ayah once it is loaded.
  function unlockAudio() {
    audio.onended = null;
    audio.onerror = null;
    audio.src = SILENCE;
    const p = audio.play();
    if (p) p.catch(() => {});
  }

  // Plays the whole ayah n times in a row (audio is never cut into parts).
  function playRepeated(key, n) {
    const mine = { key, i: 1, n };
    playback = mine;
    const src = readySrc(key);
    if (src) return startRepeated(src, n);
    unlockAudio();
    loadClip(key).then((url) => { if (playback === mine) startRepeated(url, n); });
    refreshPanel();
  }

  function startRepeated(src, n) {
    audio.src = src;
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

  function pauseLesson() {
    const pos = playback && playback.pos ? playback.pos() : 0;
    const loading = !!(playback && playback.loading);
    playback = null;
    audio.pause();
    lesson.paused = { i: pos, time: loading ? 0 : audio.currentTime || 0 };
    renderLesson();
  }

  function stopAudio(refresh) {
    playback = null;
    audio.pause();
    if (refresh) refreshPanel();
  }

  // ---------- Onboarding ----------
  // Last page of the "I already knew it" block (for prefilling the form).
  function knownUntil() {
    const known = progress.filter((p) => p.known_before && !Q.isSurahUnit(p.page)).map((p) => p.page);
    return known.length ? Math.max(...known) : (profile.start_page ? profile.start_page - 1 : 1);
  }

  function renderOnboarding() {
    document.documentElement.lang = lang;
    if (profile.start_page) { view.name = "onboarding"; tg.BackButton && tg.BackButton.show(); }
    root.innerHTML = `${profile.start_page ? backBar() : langBar()}
      <h1>${esc(t("greeting", { name: profile.first_name }))}</h1>
      <p class="principle">${esc(t("principle"))}</p>
      <section class="card">
        <h2>${esc(t("onbTitle"))}</h2>
        <p>${esc(t("onbText"))}</p>
        <label>${esc(t("onbKnown"))}
          <input id="known" type="number" min="1" max="${SURAH.lastPage}" inputmode="numeric" value="${knownUntil()}">
          <span class="hint">${esc(t("onbKnownHint"))}</span>
        </label>
        <button id="go">${esc(t("onbStart"))}</button>
        <p class="muted" id="note"></p>
      </section>`;
    document.getElementById("go").onclick = async () => {
      const last = Math.min(SURAH.lastPage, Math.max(1, parseInt(document.getElementById("known").value, 10) || 1));
      const known = [];
      for (let p = SURAH.firstPage; p <= last; p++) known.push(p);
      const start = Math.min(SURAH.lastPage, Math.max(SURAH.firstPage, last + 1));
      try {
        profile = await api("POST", "/api/onboarding", { known_pages: known, start_page: start });
        progress = await api("GET", "/api/progress");
        await goHome(t("saved"));
      } catch (e) {
        document.getElementById("note").textContent = t("error");
      }
    };
  }

  // ---------- Lesson (the "Five" method) ----------
  const pageState = (page) => progress.find((p) => p.page === page);

  // First page from the start page on that is not learned yet.
  function currentLessonPage() {
    for (let p = clampPage(profile.start_page); p <= SURAH.lastPage; p++) {
      const st = pageState(p);
      if (!st || st.status !== "learned") return p;
    }
    return null;
  }

  function lessonButton() {
    const page = currentLessonPage();
    if (!page) return `<p class="principle">${esc(t("allDone"))}</p>`;
    const st = pageState(page);
    const label = st && st.step > 0
      ? t("continueLesson", { page, step: st.step + 1 })
      : t("startLesson", { page });
    return `<button id="lesson">${esc(label)}</button>`;
  }

  // inPage: opened from "Сура аль-Бакара": the page screen itself, with page arrows, no instruction screens.
  async function openLesson(page, startAt, inPage) {
    if (!page) return;
    stopAudio();
    view.name = "lesson";
    tg.BackButton && tg.BackButton.show();
    root.innerHTML = `<p class="muted">${esc(t("loading"))}</p>`;
    try {
      const verses = await loadVerses(page);
      const steps = window.Method.buildSteps(verses, profile.repeats || 5, { bySurah: Q.isSurahUnit(page) });
      const st = pageState(page);
      // A learned page or surah: the whole lesson again from step 1 (counters at 0). It stays learned.
      const repeat = !!(st && st.status === "learned");
      const index = Math.min(startAt != null ? startAt : st && !repeat ? st.step : 0, steps.length - 1);
      // At the very start of a lesson, a screen first explains how the lesson works.
      lesson = { page, verses, steps, index, count: 0, peek: false, listened: false, heard: 0, intro: index === 0 && !inPage && !repeat, inPage: !!inPage, repeat };
      renderLesson();
    } catch (e) {
      root.innerHTML = `${backBar()}<p class="muted">${esc(t("textError"))}</p>`;
    }
  }

  // The basmala line is centred, as in the mushaf.
  const lineClass = (l) => (l.items.every((w) => Q.isBasmala(w.verseKey)) ? "line basmala" : "line");

  // The basmala ("S:0") is named, not numbered.
  const keyLabel = (key) => (Q.isBasmala(key) ? t("basmala") : key);

  function stepText(step) {
    const n = step.count;
    if (["page", "half", "segment", "surah"].includes(step.scope)) {
      return t(`st_${step.kind}_${step.scope}`, { h: step.half, p: step.page, n });
    }
    if (step.scope === "chain") return t("st_chain_" + step.kind, { from: keyLabel(step.from.key), key: keyLabel(step.to.key), n });
    const u = step.unit;
    const v = { p: u.part, pp: u.parts, key: keyLabel(u.key), n };
    if (step.kind === "listen") return t("st_listen_unit", v);
    return t((step.kind === "read" ? "st_read_" : "st_recite_") + (u.part ? "part" : "unit"), v);
  }

  function stepTextHtml(step) {
    if (["page", "half", "segment", "surah"].includes(step.scope)) {
      if (step.kind === "recite" && !lesson.peek) return `<div class="hidden-text">…</div>`;
      const keys = new Set(step.keys);
      const verses = lesson.verses.filter((v) => keys.has(v.key));
      const lines = Q.pageLines(verses)
        .map((l) => `<div class="${lineClass(l)}">${l.items.map((w) => `<span class="w ${w.end ? "end" : ""}">${esc(w.text)}</span>`).join(" ")}</div>`)
        .join("");
      return `<div class="mushaf" dir="rtl" lang="ar">${lines}</div>`;
    }
    const text = step.scope === "chain" ? step.text : step.unit.text;
    const hidden = step.kind === "recite" && !lesson.peek;
    if (hidden) return `<div class="hidden-text">…</div>`;
    // The basmala gets its own centred line, and ayah 1 starts on a new line below it, as in the mushaf.
    const basmala = step.scope === "chain" ? step.basmala : Q.isBasmala(step.unit.key) ? text : "";
    const rest = step.scope === "chain" ? text : Q.isBasmala(step.unit.key) ? "" : text;
    return `<div class="arabic" dir="rtl" lang="ar">${basmala ? `<div class="basmala-line">${esc(basmala)}</div>` : ""}${rest ? `<div>${esc(rest)}</div>` : ""}</div>`;
  }

  // Read/listen for the whole page, a half or the whole surah: the instruction comes on its own screen first.
  const BIG = ["page", "half", "segment", "surah"];
  const needsBrief = (step) => BIG.includes(step.scope) && (step.kind === "read" || step.kind === "listen");

  function renderIntro() {
    const items = t(Q.isSurahUnit(lesson.page) ? "introStepsSurah" : "introSteps").split("\n")
      .map((x) => `<li>${esc(x)}</li>`).join("");
    root.innerHTML = `${backBar()}
      <section class="card brief">
        <h2>${esc(t("introTitle"))}</h2>
        <p class="gentle" id="one_sitting">${esc(t("oneSitting"))}</p>
        <ol class="intro">${items}</ol>
        <p class="muted">${esc(t("introNote"))}</p>
        <div class="actions"><button id="intro_go">${esc(t("introGo"))}</button></div>
      </section>`;
    document.getElementById("intro_go").onclick = () => { lesson.intro = false; renderLesson(); };
  }

  function renderBrief(step) {
    const pct = Math.round((lesson.index / lesson.steps.length) * 100);
    root.innerHTML = `${backBar()}
      <div class="pager"><span>${esc(unitTitle(lesson.page))}</span>
        <span class="muted">${esc(t("stepOf", { i: lesson.index + 1, n: lesson.steps.length }))}</span></div>
      <div class="bar"><div style="width:${pct}%"></div></div>
      <section class="card brief center">
        <div class="brief-icon">${step.kind === "read" ? "📖" : "🎧"}</div>
        <p class="brief-text">${esc(stepText(step))}</p>
        <p class="muted">${esc(t(step.kind === "read" ? "briefRead" : "briefListen"))}</p>
        <div class="actions"><button id="brief_go">${esc(t("briefGo"))}</button></div>
      </section>`;
    document.getElementById("brief_go").onclick = () => { lesson.briefed = true; renderLesson(); };
  }

  function renderLesson(note) {
    if (lesson.intro) return renderIntro();
    const step = lesson.steps[lesson.index];
    if (needsBrief(step) && !lesson.briefed && !lesson.inPage) return renderBrief(step);
    const n = step.count;
    let actions = "";
    if (step.kind === "read" || step.kind === "recite") {
      const label = step.kind === "read" ? "readCount" : "recitedCount";
      actions = lesson.count < n
        ? `<button id="count">${esc(t(label, { k: lesson.count, n }))}</button>`
        : `<button id="next">${esc(t("next"))}</button>`;
      if (step.kind === "recite") {
        actions += `<button id="miss" class="secondary">${esc(t("mistake"))}</button>
          <button id="peek" class="secondary" ${lesson.peek || (lesson.hints || 0) >= hintBudget(step) ? "disabled" : ""}>${esc(t("hintFor", { s: hintSeconds(step), k: hintBudget(step) - (lesson.hints || 0) }))}</button>`;
      }
    } else if (step.kind === "listen") {
      const playing = playback && playback.lesson;
      actions = `${reciterSwitch()}<p class="counter">${esc(t("listenedCount", { k: lesson.heard || 0, n }))}</p>
        <button id="play">${esc(playing ? t("pause") : lesson.paused ? t("resume") : t("play") + " ×" + n)}</button>`;
      if (lesson.listened) actions += `<button id="next">${esc(t("next"))}</button>`;
    }
    // For testing (owner only, ADMIN_IDS): count one listening without playing, to move on quickly.
    if (TEST_LISTEN_BUTTON && profile.is_admin && step.kind === "listen" && !lesson.listened) {
      actions += `<button id="heard_test" class="secondary">${esc(t("heardTest", { k: lesson.heard || 0, n }))}</button>`;
    }
    const pct = Math.round((lesson.index / lesson.steps.length) * 100);
    const pg = lesson.page;
    const header = lesson.inPage
      ? `<div class="pager">
          <button class="small" id="pg_prev" ${pg <= SURAH.firstPage ? "disabled" : ""}>${esc(t("pagePrev", { n: pg - 1 }))}</button>
          <span>${esc(t("page", { n: pg }))}</span>
          <button class="small" id="pg_next" ${pg >= SURAH.lastPage ? "disabled" : ""}>${esc(t("pageNext", { n: pg + 1 }))}</button></div>`
      : `<div class="pager"><span>${esc(unitTitle(pg))}</span>
          <span class="muted">${esc(t("stepOf", { i: lesson.index + 1, n: lesson.steps.length }))}</span></div>`;
    root.innerHTML = `${backBar()}
      ${header}
      <div class="bar"><div style="width:${pct}%"></div></div>
      ${ayahPicker(step)}
      ${lesson.inPage && lesson.index === 0 ? `<p class="gentle" id="one_sitting">${esc(t("oneSitting"))}</p>` : ""}
      <p class="instruction">${esc(stepText(step))}</p>
      ${stepTextHtml(step)}
      <div class="actions sticky">${actions}
        <p class="muted center" id="status">${note ? esc(note) : ""}</p></div>`;
    fitMushaf();
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
    on("pg_prev", () => openPage(pg - 1));
    on("pg_next", () => openPage(pg + 1));
    if (step.kind === "listen" && !lesson.listened) loadClip(step.keys[0]); // ready before "Слушать" is pressed
    on("count", () => { lesson.count += 1; tg.HapticFeedback && tg.HapticFeedback.impactOccurred("light"); renderLesson(); });
    on("next", () => advance());
    // A hint, not reading: the text shows for a few seconds (hintSeconds), then hides again (can be pressed again).
    on("peek", () => {
      if ((lesson.hints || 0) >= hintBudget(step)) return;
      const at = lesson.index;
      lesson.hints = (lesson.hints || 0) + 1;
      lesson.peek = true;
      renderLesson();
      clearTimeout(lesson.peekTimer);
      lesson.peekTimer = setTimeout(() => {
        if (lesson && lesson.index === at && lesson.peek) { lesson.peek = false; renderLesson(); }
      }, hintSeconds(step) * 1000);
    });
    on("miss", () => {
      // Back to reading the same text again (this ayah, or this chain).
      const same = (s) => s.kind === "read" && s.scope === step.scope && s.keys.join() === step.keys.join() && s.index === step.index;
      let back = -1;
      for (let i = lesson.index - 1; i >= 0; i--) if (same(lesson.steps[i])) { back = i; break; }
      goTo(back >= 0 ? back : lesson.index);
    });
    // Pause keeps the place (which repetition and where in the ayah); pressing again goes on from there.
    on("play", () => (playback ? pauseLesson() : playLesson(step)));
    root.querySelectorAll("[data-reciter]").forEach((b) => { b.onclick = () => setLessonReciter(b.dataset.reciter, step); });
    on("heard_test", () => {
      if (playback) { playback = null; audio.pause(); }
      lesson.heard = Math.min(n, (lesson.heard || 0) + 1);
      lesson.paused = lesson.heard < n ? { i: lesson.heard * step.keys.length, time: 0 } : null; // "Слушать" goes on from the next repetition
      if (lesson.heard >= n) lesson.listened = true;
      renderLesson();
    });
    root.querySelectorAll(".ayahbtn").forEach((b) => {
      b.onclick = () => { const i = window.Method.firstStepOf(lesson.steps, b.dataset.key); if (i >= 0) goTo(i); };
    });
  }

  // Whom to listen to: chosen right on the listening step (and in settings).
  function reciterSwitch() {
    const current = Q.RECITERS[profile.reciter] ? profile.reciter : "ayyub";
    return `<div class="reciters" role="group" aria-label="${esc(t("reciter"))}">${Object.entries(Q.RECITERS)
      .map(([id, r]) => `<button class="choice ${id === current ? "on" : ""}" data-reciter="${id}" aria-pressed="${id === current}">${esc(r.name[lang])}</button>`).join("")}</div>`;
  }

  // Keeps the repetition count; the current ayah starts again in the new voice.
  function setLessonReciter(id, step) {
    if (id === profile.reciter) return;
    const wasPlaying = !!playback;
    if (wasPlaying) lesson.paused = { i: playback.pos(), time: 0 };
    else if (lesson.paused) lesson.paused.time = 0;
    playback = null;
    audio.pause();
    profile.reciter = id;
    if (wasPlaying) playLesson(step); else renderLesson();
    api("PATCH", "/api/me", { reciter: id }).catch(() => {
      const el = document.getElementById("status");
      if (el) el.textContent = t("saveError");
    });
  }

  // Row of the page's ayahs: shows which one is being learned and lets the person jump to any of them.
  function ayahPicker(step) {
    const current = step.scope === "unit" ? step.unit.key : step.scope === "chain" ? step.to.key : null;
    const chips = lesson.verses.map((v) =>
      `<button class="ayahbtn ${v.key === current ? "on" : ""}" data-key="${v.key}" aria-label="${esc(t("ayahN", { key: keyLabel(v.key) }))}">${v.number === 0 ? esc(t("basmalaShort")) : v.number}</button>`).join("");
    return `<p class="hint">${esc(t(Q.isSurahUnit(lesson.page) ? "pickAyahSurah" : "pickAyah"))}</p><div class="ayahs">${chips}</div>`;
  }

  // Hints for a from-memory step: 3 per ayah for all its repetitions together (a chain: 3 × its ayahs).
  function hintBudget(step) {
    return 3 * Math.max(1, step.keys.length);
  }

  // How long a hint stays: 4 s when the whole mushaf page is recited (in a big font the person has to
  // scroll down to the forgotten ayah), 2 s in all other steps (person, 2026-12-23).
  function hintSeconds(step) {
    return step.scope === "page" ? 4 : 2;
  }

  function goTo(index) {
    stopAudio();
    lesson.index = index;
    lesson.count = 0;
    lesson.hints = 0;
    lesson.peek = false;
    lesson.listened = false;
    lesson.heard = 0;
    lesson.paused = null;
    lesson.briefed = false;
    saveStep("learning");
    renderLesson();
  }

  async function saveStep(status) {
    if (lesson.repeat) return; // a repetition of a learned page does not change its progress
    const body = { step: lesson.index, status };
    const local = pageState(lesson.page);
    if (local) Object.assign(local, body);
    else progress.push({ page: lesson.page, known_before: false, ...body });
    try {
      lastSave = api("PUT", "/api/progress/" + lesson.page, body);
      await lastSave;
    } catch (e) {
      const el = document.getElementById("status");
      if (el) el.textContent = t("saveError");
    }
  }

  function advance() {
    if (lesson.index + 1 < lesson.steps.length) return goTo(lesson.index + 1);
    stopAudio();
    saveStep("learned");
    tg.HapticFeedback && tg.HapticFeedback.notificationOccurred("success");
    root.innerHTML = `${backBar()}
      <section class="card center">
        <h2>${esc(lesson.repeat ? t("repeatDone", { name: unitTitle(lesson.page) })
          : Q.isSurahUnit(lesson.page) ? t("surahLearned", { name: unitTitle(lesson.page) }) : t("pageLearned", { page: lesson.page }))}</h2>
        <button id="home">${esc(t("toHome"))}</button>
      </section>`;
    document.getElementById("home").onclick = () => goHome();
  }

  // Plays the step's ayahs in order, the whole sequence `count` times.
  function playLesson(step) {
    const queue = [];
    for (let r = 0; r < step.count; r++) for (const k of step.keys) queue.push(k);
    const resume = lesson.paused;
    lesson.paused = null;
    let i = resume ? resume.i : 0;
    const mine = { lesson: true, pos: () => i };
    playback = mine;
    const status = () => {
      const el = document.getElementById("status");
      if (el) el.textContent = t("playing", { i: Math.floor(i / step.keys.length) + 1, n: step.count });
      // Each full pass over the step's ayahs is one "listened" repetition.
      lesson.heard = Math.floor(i / step.keys.length);
      const c = root.querySelector(".counter");
      if (c) c.textContent = t("listenedCount", { k: lesson.heard, n: step.count });
    };
    const playNext = () => {
      if (!playback) return;
      if (i >= queue.length) {
        playback = null;
        lesson.listened = true;
        lesson.heard = step.count;
        renderLesson(t("done", { n: step.count }));
        return;
      }
      status();
      const src = readySrc(queue[i]);
      if (src) return start(src);
      mine.loading = true;
      unlockAudio();
      const at = i;
      loadClip(queue[i]).then((url) => { if (playback === mine && i === at) start(url); });
    };
    const start = (src) => {
      mine.loading = false;
      audio.onended = () => { i += 1; playNext(); };
      audio.onerror = onError;
      if (resume && i === resume.i && resume.time) {
        // Same ayah as before the pause: keep the loaded audio and its position.
        if (!audio.src || audio.src !== src) audio.src = src;
        try { audio.currentTime = resume.time; } catch (e) { /* not seekable yet */ }
      } else audio.src = src;
      audio.play().catch(onError);
      if (i + 1 < queue.length) loadClip(queue[i + 1]); // the next ayah starts without a wait
    };
    const onError = () => {
      if (playback !== mine) return; // paused or switched to another reciter while loading: not a failure
      playback = null; lesson.listened = true; renderLesson(t("error"));
    };
    renderLesson();
    playNext();
  }

  // ---------- Daily check-in and review ----------
  const BUCKETS = ["0", "1-5", "5-10", "10+"];
  let ciAnswers = { yesterday: null, old: null };

  function checkinCard() {
    if (!today || !today.checkin_needed) return "";
    const row = (q) => `<div class="choices" data-q="${q}">${BUCKETS.map((b) =>
      `<button class="choice ${ciAnswers[q] === b ? "on" : ""}" data-b="${b}">${b}</button>`).join("")}</div>`;
    return `
      <section class="card">
        <h2>${esc(t("ciTitle"))}</h2>
        <p>${esc(t("ciYesterday"))}</p>${row("yesterday")}
        <p>${esc(t("ciOld"))}</p>${row("old")}
        <button id="ci_send">${esc(t("ciSend"))}</button>
        <p class="muted" id="ci_note"></p>
      </section>`;
  }

  function reviewCard() {
    if (!today) return "";
    const items = today.fresh.concat(today.old);
    if (!items.length) return progress.some((p) => p.status === "learned") ? "" :
      `<section class="card"><h2>${esc(t("todayReview"))}</h2><p class="muted">${esc(t("nothingToReview"))}</p></section>`;
    const list = (arr, title) => arr.length ? `<p class="hint">${esc(title)}</p><div class="pages">${arr.map((i) =>
      `<button class="pagebtn ${i.done ? "done" : ""} ${i.strength === "weak" ? "weak" : ""}" data-page="${i.page}" data-kind="${i.kind}">${i.done ? "✓ " : ""}${esc(unitShort(i.page))}</button>`).join("")}</div>` : "";
    return `
      <section class="card">
        <h2>${esc(t("todayReview"))}</h2>
        ${reviewsUnsaved && pendingReviews().length ? `<p class="hint" id="rv_unsaved">${esc(t("reviewUnsaved"))}</p>` : ""}
        ${today.review_done ? `<p class="principle">${esc(t("reviewDone"))}</p>` : ""}
        ${list(today.fresh, t("fresh"))}
        ${list(today.old, t("old"))}
      </section>`;
  }

  // The part of the home screen that comes from the daily plan.
  function dailyCards() {
    const reviewFirst = today && !today.review_done && (today.fresh.length + today.old.length);
    return `${checkinCard()}
      ${reviewCard()}
      ${reviewFirst ? `<p class="hint">${esc(t("reviewFirstHint"))}</p>` : ""}`;
  }

  function bindHome() {
    root.querySelectorAll(".choices").forEach((row) => {
      row.querySelectorAll(".choice").forEach((b) => {
        b.onclick = () => { ciAnswers[row.dataset.q] = b.dataset.b; renderHome(); };
      });
    });
    const send = document.getElementById("ci_send");
    if (send) send.onclick = async () => {
      if (!ciAnswers.yesterday || !ciAnswers.old) { document.getElementById("ci_note").textContent = t("ciPick"); return; }
      try {
        const r = await api("POST", "/api/checkin", ciAnswers);
        todayVersion += 1;
        today.checkin_needed = false;
        homeNote = r.review_first ? t("reviewFirst") : "";
        renderHome();
      } catch (e) { document.getElementById("ci_note").textContent = t("error"); }
    };
    root.querySelectorAll(".pagebtn").forEach((b) => {
      b.onclick = () => openReview(parseInt(b.dataset.page, 10), b.dataset.kind);
    });
  }

  // Ratings not yet confirmed by the server. They are kept on the device, so a slow server,
  // a lost connection or closing the app does not lose them.
  let sendingReviews = null; // the running send, if any
  let reviewsUnsaved = false; // the last send failed: say so on the home screen
  const pendingKey = () => "pendingReviews:" + profile.id;

  function pendingReviews() {
    let list = [];
    try { list = JSON.parse(localStorage.getItem(pendingKey()) || "[]"); } catch (e) { /* broken value: start over */ }
    // The server counts a review for the day it arrives, so yesterday's rating must not close today's plan.
    return list.filter((r) => r.day === new Date().toDateString());
  }

  function setPendingReviews(list) {
    localStorage.setItem(pendingKey(), JSON.stringify(list));
  }

  function sendReviews() {
    if (!sendingReviews) sendingReviews = sendPending().finally(() => { sendingReviews = null; });
    return sendingReviews;
  }

  async function sendPending() {
    for (let list = pendingReviews(); list.length; list = pendingReviews()) {
      const r = list[0];
      try {
        await api("POST", "/api/review/" + r.page, { rating: r.rating, repeats: r.repeats });
      } catch (e) {
        // 404: the page's progress was reset meanwhile, there is nothing to rate any more.
        if (!String(e.message).includes(" → 404 ")) { reviewsUnsaved = true; return; }
      }
      setPendingReviews(pendingReviews().filter((x) => x.id !== r.id));
    }
    reviewsUnsaved = false;
  }

  // Shows the not yet saved ratings in the plan as done.
  function withPending(plan) {
    const rated = pendingReviews();
    const strength = { easy: "strong", errors: "medium", forgot: "weak" };
    const items = plan.fresh.concat(plan.old);
    items.forEach((i) => {
      const r = rated.find((x) => x.page === i.page);
      if (r) Object.assign(i, { done: true, strength: strength[r.rating] });
    });
    plan.review_done = items.every((i) => i.done);
    return plan;
  }

  function drawDaily() {
    const box = document.getElementById("daily");
    if (!box) return; // the person has already opened another screen
    box.innerHTML = dailyCards();
    bindHome();
  }

  async function loadToday() {
    todayVersion += 1;
    try { today = withPending(await api("GET", "/api/today")); } catch (e) { today = null; }
  }

  // Loads a fresh daily plan and redraws only its cards, so settings being edited on the home screen stay.
  // If the server does not answer, the previous plan stays.
  async function refreshToday() {
    const version = ++todayVersion;
    try { await lastSave; } catch (e) { /* saveStep reports it */ }
    await sendReviews();
    if (reviewsUnsaved) drawDaily();
    let fresh;
    try { fresh = await api("GET", "/api/today"); } catch (e) { return; }
    if (version !== todayVersion) return;
    today = withPending(fresh);
    drawDaily();
  }

  async function openReview(page, kind) {
    stopAudio();
    view.name = "review";
    tg.BackButton && tg.BackButton.show();
    root.innerHTML = `<p class="muted">${esc(t("loading"))}</p>`;
    try {
      const verses = await loadVerses(page);
      review = { page, kind, verses, count: 0, peek: false };
      renderReview();
    } catch (e) {
      root.innerHTML = `${backBar()}<p class="muted">${esc(t("textError"))}</p>`;
    }
  }

  function renderReview() {
    const n = profile.repeats || 5;
    const lines = Q.pageLines(review.verses)
      .map((l) => `<div class="${lineClass(l)}">${l.items.map((w) => `<span class="w ${w.end ? "end" : ""}">${esc(w.text)}</span>`).join(" ")}</div>`)
      .join("");
    const actions = review.count < n
      ? `<button id="rv_count">${esc(t("repeatedCount", { k: review.count, n }))}</button>`
      : `<h2 class="center">${esc(t("rateTitle"))}</h2>
         <button id="rate_easy">${esc(t("rateEasy"))}</button>
         <button id="rate_errors" class="secondary">${esc(t("rateErrors"))}</button>
         <button id="rate_forgot" class="secondary">${esc(t("rateForgot"))}</button>`;
    root.innerHTML = `${backBar()}
      <div class="pager"><span>${esc(unitTitle(review.page))}</span>
        <span class="muted">${esc(review.kind === "fresh" ? t("fresh") : t("old"))}</span></div>
      <p class="instruction">${esc(Q.isSurahUnit(review.page) ? t("rvInstructionSurah", { name: unitTitle(review.page), n }) : t("rvInstruction", { page: review.page, n }))}</p>
      ${review.peek ? `<div class="mushaf" dir="rtl" lang="ar">${lines}</div>` : `<div class="hidden-text">…</div>`}
      <button id="rv_peek" class="secondary">${esc(review.peek ? t("hideText") : t("showText"))}</button>
      <div class="actions sticky">${actions}</div>
      <p class="muted center" id="status"></p>`;
    fitMushaf();
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
    on("rv_peek", () => { review.peek = !review.peek; renderReview(); });
    on("rv_count", () => { review.count += 1; tg.HapticFeedback && tg.HapticFeedback.impactOccurred("light"); renderReview(); });
    // Home opens at once; the rating is saved behind it (the free server can be slow).
    const rate = (rating) => () => {
      const { page, count } = review;
      setPendingReviews(pendingReviews().filter((r) => r.page !== page)
        .concat({ id: Date.now() + ":" + page, page, rating, repeats: count, day: new Date().toDateString() }));
      if (today) withPending(today);
      homeNote = "";
      goHome();
    };
    on("rate_easy", rate("easy"));
    on("rate_errors", rate("errors"));
    on("rate_forgot", rate("forgot"));
  }

  // ---------- Start ----------
  async function start() {
    if (!tg || !tg.initData) {
      root.innerHTML = `<p class="muted">${esc(t("openInTelegram"))}</p>`;
      return;
    }
    tg.ready();
    tg.expand();
    applyFont();
    applyTheme();
    if (tg.BackButton) {
      tg.BackButton.onClick(() => goHome());
    }
    lang = (tg.initDataUnsafe.user && tg.initDataUnsafe.user.language_code || "").startsWith("kk") ? "kk" : "ru";
    root.innerHTML = `<p class="muted">${esc(t("loading"))}</p>`;
    try {
      // The free server sleeps after ~15 idle minutes and needs up to a minute to wake up: say so.
      const slow = setTimeout(() => {
        // While the free server wakes up: a hadith to reflect on, and a small "loading" line.
        root.innerHTML = `<section class="card hadith center">
          <div class="arabic" dir="rtl" lang="ar">خَيْرُكُمْ مَنْ تَعَلَّمَ الْقُرْآنَ وَعَلَّمَهُ</div>
          <p class="hadith-tr">${esc(t("hadithTr"))}</p>
          <p class="muted">${esc(t("hadithSrc"))}</p>
        </section>
        <p class="muted center loading">${esc(t("loading"))}</p>`;
      }, 3000);
      try {
        profile = await apiWithWake("POST", "/api/auth");
      } finally {
        clearTimeout(slow);
      }
      lang = profile.language;
      const tz = -new Date().getTimezoneOffset();
      if (tz !== profile.tz_offset_minutes) profile = await api("PATCH", "/api/me", { tz_offset_minutes: tz });
      const [p] = await Promise.all([api("GET", "/api/progress"), loadToday()]);
      progress = p;
      if (!profile.start_page) renderOnboarding();
      else {
        renderHome();
        if (pendingReviews().length) refreshToday(); // ratings left from the last visit
      }
    } catch (e) {
      root.innerHTML = `<p class="muted">${esc(t("error"))}</p>
        <p class="muted small">${esc(String(e.message || e))}</p>
        <button id="retry">${esc(t("retry"))}</button>`;
      document.getElementById("retry").onclick = start;
    }
  }

  // Wake the server as early as possible, while Telegram and the page are still starting.
  try { fetch(window.APP_CONFIG.API_URL + "/health").catch(() => {}); } catch (e) { /* ignore */ }
  start();
})();
