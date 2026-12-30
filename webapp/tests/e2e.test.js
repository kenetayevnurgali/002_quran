const test = require("node:test");
const assert = require("node:assert");
const { JSDOM } = require("jsdom");
const fs = require("fs");
const dir = require("path").join(__dirname, "..");
const src = (f) => fs.readFileSync(dir + "/" + f, "utf8");

const w = (text, line, type = "word") => ({ text_uthmani: text, line_number: line, char_type_name: type });
const page8 = { verses: [
  { verse_key: "2:49", verse_number: 49, words: [w("وَإِذْ", 1), w("نَجَّيْنَـٰكُم ۚ", 2), w("٤٩", 2, "end")] },
  { verse_key: "2:50", verse_number: 50, words: [w("وَإِذْ", 9), w("فَرَقْنَا", 9), w("٥٠", 9, "end")] },
]};

const calls = [];
const ranges = []; // byte ranges asked from the whole-surah files
let audioSiteDown = false;
let offline = false; // every request fails
let slowServer = null; // a promise: the server answers nothing until it resolves
let server = { profile: { id: 1, first_name: "Нургали", language: "ru", reciter: "ayyub", repeats: 2, start_page: null,
  old_pages_per_day: 2, remind_hour: 20, tz_offset_minutes: 300, reminders_on: true }, progress: [], reviews: [], checkins: [] };
const todayPlan = () => {
  const learned = server.progress.filter((p) => p.status === "learned");
  const old = learned.slice(0, 2).map((p) => ({ page: p.page, kind: "old", strength: "medium",
    done: server.reviews.some((r) => r.page === p.page) }));
  return { date: "2026-12-10", checkin_needed: learned.length > 0 && server.checkins.length === 0,
    review_done: old.every((i) => i.done), fresh: [], old };
};
async function fakeFetch(url, opts = {}) {
  const method = opts.method || "GET";
  calls.push(method + " " + url.replace("https://api.test", ""));
  const body = opts.body ? JSON.parse(opts.body) : null;
  if (slowServer) await slowServer;
  if (offline) throw new Error("Failed to fetch");
  const ok = (j) => ({ ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) });
  if (url.includes("api.quran.com")) return ok(page8);
  if (url.includes("cdn.mp3quran.net")) {
    if (audioSiteDown) throw new Error("network");
    ranges.push(opts.headers.Range);
    return { ok: true, status: 206, arrayBuffer: async () => new win.ArrayBuffer(8) };
  }
  if (url.endsWith("/api/auth")) return ok(server.profile);
  if (url.endsWith("/api/progress") && method === "GET") return ok(server.progress);
  if (url.endsWith("/api/me") && method === "PATCH") { Object.assign(server.profile, body); return ok(server.profile); }
  if (url.endsWith("/api/today")) return ok(todayPlan());
  if (url.endsWith("/api/admin/users")) return ok([{ id: 5, first_name: "Друг", username: "drug", created_at: "2026-12-07T10:00:00Z",
    last_seen_at: "2026-12-07T12:00:00Z", last_active_date: "2026-12-07", start_page: 8, known_pages: [2, 3, 4, 5, 7],
    learned_pages: [], learning: [{ page: 8, step: 1 }], checkins: [{ day: "2026-12-07", yesterday: "1-5", old: "0" }], reviews: [] }]);
  if (url.endsWith("/api/checkin")) { server.checkins.push(body); return ok({ ok: true, review_first: body.yesterday === "0" || body.old === "0" }); }
  const rv = url.match(/\/api\/review\/(\d+)$/);
  if (rv) { server.reviews.push({ page: +rv[1], ...body }); return ok({ page: +rv[1], strength: "strong" }); }
  if (url.endsWith("/api/onboarding")) {
    server.profile.start_page = body.start_page;
    server.progress = body.known_pages.map((p) => ({ page: p, status: "learned", step: 0, known_before: true }));
    return ok(server.profile);
  }
  if (url.endsWith("/api/progress") && method === "DELETE") { server.progress = []; return ok({ ok: true }); }
  const m = url.match(/\/api\/progress\/(\d+)$/);
  if (m && method === "DELETE") { server.progress = server.progress.filter((p) => p.page !== +m[1]); return ok({ ok: true }); }
  if (m) {
    const page = +m[1]; let row = server.progress.find((p) => p.page === page);
    if (!row) { row = { page, known_before: false }; server.progress.push(row); }
    Object.assign(row, body); return ok(row);
  }
  throw new Error("unexpected " + url);
}

const dom = new JSDOM(src("index.html").replace(/<script[^>]*src="[^"]*"><\/script>/g, "").replace(/<link[^>]*>/g, ""), { runScripts: "outside-only", url: "https://app.test/" });
const win = dom.window;
win.fetch = fakeFetch;
let blobs = 0;
win.URL.createObjectURL = () => "blob:" + ++blobs;
win.URL.revokeObjectURL = () => {};
win.APP_CONFIG = { API_URL: "https://api.test" };
const played = [];
win.Audio = class { play() { played.push(this.src); setTimeout(() => this.onended && this.onended(), 0); return Promise.resolve(); } pause() {} };
win.Telegram = { WebApp: { initData: "x", initDataUnsafe: { user: { language_code: "ru" } }, ready() {}, expand() {},
  BackButton: { show() {}, hide() {}, onClick() {} }, HapticFeedback: { impactOccurred() {}, notificationOccurred() {} } } };
for (const f of ["i18n.js", "maher-slow.js", "abkar.js", "quran.js", "method.js", "app.js"]) win.eval(src(f));

const tick = () => new Promise((r) => setTimeout(r, 5));
const $ = (id) => win.document.getElementById(id);
const text = () => win.document.getElementById("app").textContent.replace(/\s+/g, " ").trim();
// Instruction screens (lesson intro, "read/listen 5 times" before page or half text) are passed by tapping through.
const briefs = { intro: 0, brief: 0 };
const skipBriefs = async () => {
  for (let k = 0; k < 3; k++) {
    const b = $("intro_go") || $("brief_go");
    if (!b) return;
    if (b.id === "intro_go") assert.match($("one_sitting").textContent, /за один присест/, "intro starts with the one-sitting reminder");
    briefs[b.id === "intro_go" ? "intro" : "brief"] += 1;
    b.click(); await tick();
  }
};
const click = async (id) => { await skipBriefs(); if (!$(id)) throw new Error("no #" + id + " in: " + text().slice(0, 200)); $(id).click(); await tick(); await tick(); await skipBriefs(); };

test("onboarding, full lesson with a mistake, page saved as learned", async () => {
  await tick(); await tick();
  assert.ok(text().includes("С чего начнём?"));
  $("known").value = "7"; await click("go");
  assert.strictEqual(server.profile.start_page, 8);
  assert.match(text(), /Учить страницу 8/);
  await click("lesson");
  const steps = [];
  let missed = false;
  for (let guard = 0; guard < 100; guard++) {
    const ins = win.document.querySelector(".instruction");
    if (!ins) break;
    steps.push(ins.textContent);
    const last = steps[steps.length - 1];
    if ($("miss") && !missed && last.startsWith("Расскажите аят 2:50")) { missed = true; await click("miss"); }
    else if ($("count")) { while ($("count")) await click("count"); await click("next"); }
    else if ($("play")) { await click("play"); for (let k = 0; k < 20 && !$("next"); k++) await tick(); await click("next"); }
  }
  // page (read, listen) → half 1 (read, listen) → 2:49 (read, listen, recite) → recite half 1 → half 2 … → page (read, listen, recite)
  assert.match(steps[0], /Прочитайте всю страницу/);
  assert.match(steps[1], /всю страницу/);
  assert.match(steps[2], /1-ю половину/);
  assert.strictEqual(steps[4], "Прочитайте аят 2:49 вслух 4 раз.");
  assert.match(steps[5], /Послушайте аят 2:49/);
  assert.match(steps[6], /Расскажите аят 2:49 наизусть, не глядя, 2 раз/);
  assert.match(steps[7], /Расскажите 1-ю половину страницы наизусть, не глядя, 2 раз/);
  assert.strictEqual(steps.length, 20); // 17 steps + read, listen and recite of 2:50 again after the mistake
  assert.match(steps[steps.length - 1], /Расскажите всю страницу наизусть, не глядя, 2 раз/);
  // listening to the page plays both ayahs; listening to 2:49 alone plays only it
  const u49 = "https://everyayah.com/data/Muhammad_Ayyoub_128kbps/002049.mp3";
  assert.deepStrictEqual(played.slice(0, 4), [u49, u49.replace("049", "050"), u49, u49.replace("049", "050")]);
  assert.deepStrictEqual(played.slice(6, 8), [u49, u49]);
  assert.match(text(), /Страница 8 выучена/);
  assert.strictEqual(played[0], "https://everyayah.com/data/Muhammad_Ayyoub_128kbps/002049.mp3");
  const row = server.progress.find((p) => p.page === 8);
  assert.strictEqual(row.status, "learned");
});

test("check-in before the lesson, then review an old page", async () => {
  assert.ok(briefs.intro >= 1, "lesson intro screen shown");
  assert.ok(briefs.brief >= 4, "separate instruction screens for page and halves");
  // From the "page learned" screen: home opens at once, even while the server is still silent.
  let wake;
  slowServer = new Promise((r) => { wake = r; });
  $("home").click();
  assert.ok($("mypages"), "home screen without waiting for the server");
  $("start_page").value = "33"; // a setting being edited
  slowServer = null; wake(); await tick(); await tick();
  assert.strictEqual($("start_page").value, "33", "the daily plan arriving later keeps the edited setting");
  assert.match(text(), /Перед уроком/);
  const pick = (q, b) => win.document.querySelector(`.choices[data-q="${q}"] .choice[data-b="${b}"]`).click();
  await click("ci_send");
  assert.match(text(), /Выберите ответ/);
  pick("yesterday", "0"); await tick(); pick("old", "5-10"); await tick();
  await click("ci_send");
  assert.deepStrictEqual(server.checkins[0], { yesterday: "0", old: "5-10" });
  assert.match(text(), /важно выучить навсегда/);
  assert.match(text(), /Сначала повторение/);
  const pageBtn = () => win.document.querySelector('.pagebtn[data-page="2"]');
  pageBtn().click(); await tick(); await tick();
  assert.match(text(), /Повторите страницу 2 наизусть 2 раз/);
  assert.ok(!win.document.querySelector(".mushaf"), "text hidden until asked");
  await click("rv_peek");
  assert.ok(win.document.querySelector(".mushaf"));
  await click("rv_count"); await click("rv_count");
  await click("rate_errors");
  assert.deepStrictEqual(server.reviews[0], { page: 2, rating: "errors", repeats: 2 });
  assert.match(pageBtn().textContent, /✓/);
});

test("rating a review: home opens at once with a silent server; without a connection the rating is kept and sent later", async () => {
  const pageBtn = () => win.document.querySelector('.pagebtn[data-page="2"]');
  const repeatPage = async () => {
    pageBtn().click(); await tick(); await tick();
    await click("rv_count"); await click("rv_count");
  };
  for (const rating of ["easy", "errors", "forgot"]) {
    server.reviews = [];
    await repeatPage();
    let wake;
    slowServer = new Promise((r) => { wake = r; });
    $("rate_" + rating).click();
    assert.ok($("mypages"), rating + ": home without waiting for the server");
    assert.match(pageBtn().textContent, /✓/);
    slowServer = null; wake(); await tick(); await tick();
    assert.deepStrictEqual(server.reviews, [{ page: 2, rating, repeats: 2 }]);
    assert.ok(!$("rv_unsaved"));
  }
  server.reviews = [];
  await repeatPage();
  offline = true;
  await click("rate_errors"); await tick();
  assert.ok($("rv_unsaved"), "says that the rating is not sent yet");
  assert.match(pageBtn().textContent, /✓/);
  assert.strictEqual(server.reviews.length, 0);
  offline = false;
  await click("mypages");
  win.document.querySelector("[data-back]").click(); await tick(); await tick();
  assert.deepStrictEqual(server.reviews, [{ page: 2, rating: "errors", repeats: 2 }], "sent once when home opens again");
  assert.ok(!$("rv_unsaved"));
});

test("my pages: fix the known pages, mark and unmark a page, go back, change text size", async () => {
  await click("mypages");
  assert.match(text(), /Мои страницы/);
  win.document.querySelector('[data-back]').click(); await tick(); await tick();
  assert.ok($("mypages"), "back returns home");
  await click("mypages");
  await click("pg_onb");
  assert.strictEqual($("known").value, "7");
  $("known").value = "8"; await click("go");
  assert.strictEqual(server.profile.start_page, 9);
  assert.match(text(), /Учить страницу 9/);
  await click("mypages");
  win.document.querySelector('.mypages [data-p="12"]').click(); await tick();
  await click("pg_known");
  assert.ok(server.progress.some((p) => p.page === 12 && p.known_before));
  await click("pg_reset");
  assert.ok(!server.progress.some((p) => p.page === 12));
  win.document.querySelector('[data-font="1"]').click(); await tick();
  // theme setting lives on the home screen
  win.document.querySelector('[data-back]').click(); await tick(); await tick();
  const th = $("theme"); th.value = "dark"; th.dispatchEvent(new win.Event("change")); await tick();
  assert.strictEqual(win.document.documentElement.getAttribute("data-theme"), "dark");
  assert.strictEqual(win.localStorage.getItem("theme"), "dark");
  th.value = "auto"; th.dispatchEvent(new win.Event("change")); await tick();
  assert.ok(!win.document.documentElement.hasAttribute("data-theme"));
  await click("mypages");
  win.document.querySelector('.mypages [data-p="12"]').click(); await tick();
  assert.strictEqual(win.localStorage.getItem("fontStep"), "3");
  await click("pg_learn");
  assert.strictEqual(server.profile.start_page, 12);
  assert.ok(win.document.querySelector(".instruction"), "lesson for page 12 opened");
  assert.match(win.document.querySelector(".instruction").textContent, /всю страницу/, "the lesson starts with the whole page");
  assert.strictEqual(win.document.querySelectorAll(".ayahbtn").length, 2);
  win.document.querySelector('.ayahbtn[data-key="2:50"]').click(); await tick();
  assert.match(win.document.querySelector(".instruction").textContent, /аят 2:50/);
  assert.ok(!win.document.querySelector(".mushaf"), "an ayah step shows only that ayah");
  assert.ok(win.document.querySelector('.ayahbtn.on[data-key="2:50"]'));
});

test("students screen for the admin", async () => {
  server.profile.is_admin = true;
  win.document.querySelector('[data-back]') && win.document.querySelector('[data-back]').click();
  await tick(); await tick();
  await click("students");
  for (let k = 0; k < 10 && !text().includes("Друг"); k++) await tick();
  assert.match(text(), /Ученики \(1\)/);
  assert.match(text(), /@drug/);
  assert.match(text(), /2–5, 7/);
  assert.match(text(), /Страница 8, шаг 2 из 17 · Прослушайте всю страницу/);
  assert.match(text(), /1-5/);
  assert.ok(win.document.querySelector("details.stu .stu-ago"), "each student is a compact card with a last-active badge");
  assert.match(text(), /стр\. знал/);
});

test("short surahs: list in either order, learn an-Nas as one unit, continue from home", async () => {
  win.document.querySelector('[data-back]') && win.document.querySelector('[data-back]').click();
  await tick(); await tick();
  await click("surahs");
  assert.match(text(), /Суры 30-го джуза/);
  assert.ok(!/аль-Бакара/.test(text()), "al-Baqarah is not in the juz 30 list");
  const rows = () => [...win.document.querySelectorAll(".surahrow[data-unit]")].map((b) => b.dataset.unit);
  assert.strictEqual(rows()[0], "1078");
  const sel = $("su_order"); sel.value = "backward"; sel.dispatchEvent(new win.Event("change")); await tick();
  assert.strictEqual(rows()[0], "1114");
  assert.strictEqual(rows().length, 37);
  win.document.querySelector('.surahrow[data-unit="1114"]').click(); await tick();
  assert.match(text(), /Сура 114 ан-Нас/);
  await click("su_learn");
  assert.match(text(), /Сура 114 ан-Нас/);
  while ($("count")) await click("count");
  await click("next");
  assert.ok(calls.some((c) => c.startsWith("PUT /api/progress/1114")));
  win.document.querySelector('[data-back]').click(); await tick(); await tick();
  assert.match($("surah_continue").textContent, /Продолжить: Сура 114 ан-Нас/);
});

test("hint in a from-memory step shows the text for 4 seconds only", async () => {
  await click("surah_continue");
  win.document.querySelector('.ayahbtn[data-key="2:49"]').click(); await tick();
  while ($("count")) await click("count");
  await click("next");
  await click("play"); for (let k = 0; k < 20 && !$("next"); k++) await tick();
  await click("next");
  assert.match(win.document.querySelector(".instruction").textContent, /наизусть/);
  assert.ok(win.document.querySelector(".hidden-text"));
  assert.match($("peek").textContent, /Подсказка на 4 секунды/);
  await click("peek");
  assert.ok(!win.document.querySelector(".hidden-text") && win.document.querySelector(".arabic"));
  await new Promise((r) => setTimeout(r, 4100));
  assert.ok(win.document.querySelector(".hidden-text"), "text hidden again");
  assert.match($("peek").textContent, /осталось 2/);
  for (let k = 0; k < 2; k++) { await click("peek"); await new Promise((r) => setTimeout(r, 4050)); }
  assert.ok($("peek").disabled, "only 3 hints per ayah");
  await click("count");
  assert.ok($("peek").disabled, "the next repetition shares the same 3 hints");
});

test("language switch at the top of the home screen", async () => {
  win.document.querySelector('[data-back]') && win.document.querySelector('[data-back]').click();
  await tick(); await tick();
  win.document.querySelector('.langbar [data-lang="kk"]').click(); await tick(); await tick();
  assert.strictEqual(server.profile.language, "kk");
  assert.match(text(), /Менің беттерім/);
  assert.match(text(), /30-пара сүрелері/);
  win.document.querySelector('.langbar [data-lang="ru"]').click(); await tick(); await tick();
  assert.match(text(), /Мои страницы/);
});

test("start a page over (asks first), and reset all progress from settings", async () => {
  server.progress.push({ page: 12, status: "learned", step: 0, known_before: false });
  await click("mypages");
  win.document.querySelector('.mypages [data-p="12"]').click(); await tick();
  await click("pg_restart");
  assert.match(text(), /Начать «Страница 12» заново\?|заново\?/);
  await click("restart_no");
  assert.ok(server.progress.some((p) => p.page === 12), "cancel keeps the page");
  const introBefore = briefs.intro;
  await click("pg_restart");
  await click("restart_yes");
  assert.ok(!server.progress.some((p) => p.page === 12 && p.status === "learned"), "mark removed");
  assert.ok(briefs.intro > introBefore, "lesson starts from the very beginning (intro screen)");
  assert.match(win.document.querySelector(".instruction").textContent, /всю страницу/);
  win.document.querySelector('[data-back]').click(); await tick(); await tick();
  assert.ok(server.progress.length > 0);
  // One chosen page: back to step 1, the other pages stay.
  server.progress.push({ page: 10, status: "learning", step: 6, known_before: false });
  await click("mypages"); // any screen and back: the home list is drawn from the app's own copy
  win.document.querySelector('.mypages [data-p="11"]').click(); await tick();
  await click("pg_known");
  win.document.querySelector('[data-back]').click(); await tick(); await tick();
  const row = (p) => win.document.querySelector(`[data-reset="${p}"]`);
  await click("reset");
  assert.match(row(10).textContent, /Страница 10/);
  row(10).click(); await tick();
  assert.match(text(), /Сбросить «Страница 10»\?/);
  await click("reset_no");
  assert.ok(row(10) && server.progress.some((p) => p.page === 10), "cancel keeps the page and returns to the list");
  row(10).click(); await tick();
  await click("reset_yes"); await tick();
  assert.ok(!server.progress.some((p) => p.page === 10), "page 10 is not started any more");
  assert.ok(server.progress.some((p) => p.page === 11), "other pages stay");
  assert.match(text(), /Сброшено: Страница 10/);
  await click("reset");
  assert.ok(!row(10) && row(11));
  await click("reset_all");
  await click("reset_no");
  assert.ok(server.progress.length > 0, "cancel keeps everything");
  await click("reset_all");
  await click("reset_yes"); await tick();
  assert.deepStrictEqual(server.progress, []);
  assert.match(text(), /Весь прогресс сброшен/);
});

test("Сура аль-Бакара: the page screen is the lesson itself, with the current step's counter (read, then listen)", async () => {
  await click("read");
  assert.ok(!$("intro_go") && !$("brief_go"), "no separate instruction screens");
  assert.ok($("pg_prev") && $("pg_next"), "page arrows");
  assert.match(win.document.querySelector(".instruction").textContent, /Прочитайте всю страницу/);
  assert.match($("one_sitting").textContent, /за один присест/, "one-sitting reminder on the first step");
  assert.match($("count").textContent, /Прочитал \(0\/4\)/);
  while ($("count")) { $("count").click(); await tick(); }
  $("next").click(); await tick(); await tick();
  assert.ok(!$("one_sitting"), "reminder only on the first step");
  assert.match(win.document.querySelector(".instruction").textContent, /Прослушайте всю страницу/);
  assert.ok($("play"));
  // Back home and in again: the page opens at the same step, with its counter (no "continue, step 2" button).
  win.document.querySelector("[data-back]").click(); await tick(); await tick();
  $("read").click(); await tick(); await tick();
  assert.match(win.document.querySelector(".instruction").textContent, /Прослушайте всю страницу/);
  assert.match(text(), /Прослушано 0 из 2|0 \/ 2|0\/2/);
});

test("listening: pause keeps the place (no restart); owner sees a test-only skip button", async () => {
  const wasAdmin = server.profile.is_admin;
  server.profile.is_admin = false;
  // We are on the page's listening step (previous test). Pause right after the start, then go on.
  const before = played.length;
  $("play").click(); $("play").click(); await tick();
  assert.match($("play").textContent, /Продолжить/);
  $("play").click();
  for (let k = 0; k < 30 && !$("next"); k++) await tick();
  assert.ok($("next"), "listening finished");
  // 1 start + resume of the same ayah + the other 3 (2 ayahs × 2 repetitions): not started over.
  assert.strictEqual(played.length - before, 5);
  assert.strictEqual(played[before], played[before + 1], "resumes the paused ayah");
  assert.ok(!$("heard_test"), "no test button for a normal user");
  server.profile.is_admin = true;
  await click("next"); // half 1: read
  while ($("count")) await click("count");
  await click("next"); // half 1: listen
  assert.match($("heard_test").textContent, /Прослушал \(0\/2\)/);
  const n0 = played.length;
  $("heard_test").click(); await tick();
  assert.ok(!$("next"));
  $("heard_test").click(); await tick();
  assert.ok($("next") && !$("heard_test"), "after 2 test taps the step is done");
  assert.strictEqual(played.length, n0, "nothing played");
  server.profile.is_admin = wasAdmin;
});

test("a learned page opens with the full lesson again (counter at 0) and stays learned", async () => {
  win.document.querySelector("[data-back]") && win.document.querySelector("[data-back]").click(); await tick(); await tick();
  await click("mypages");
  win.document.querySelector('.mypages [data-p="11"]').click(); await tick();
  await click("pg_known"); // marks page 11 as learned
  assert.match($("pg_learn").textContent, /Повторить урок/);
  const putsBefore = calls.filter((c) => c.startsWith("PUT")).length;
  await click("pg_learn");
  assert.ok($("pg_prev") && $("pg_next"), "page screen with arrows");
  assert.match(win.document.querySelector(".instruction").textContent, /Прочитайте всю страницу/);
  assert.match($("one_sitting").textContent, /за один присест/, "one-sitting reminder on the first step");
  assert.match($("count").textContent, /Прочитал \(0\/4\)/);
  while ($("count")) { $("count").click(); await tick(); }
  $("next").click(); await tick(); await tick();
  assert.ok(!$("one_sitting"), "reminder only on the first step");
  assert.match(win.document.querySelector(".instruction").textContent, /Прослушайте всю страницу/);
  const row = server.progress.find((p) => p.page === 11);
  assert.strictEqual(row.status, "learned", "still learned");
  assert.strictEqual(calls.filter((c) => c.startsWith("PUT")).length, putsBefore, "repetition saves nothing");
  // Arrows from a neighbouring page back to the learned page: the lesson again, from the start.
  $("pg_prev").click(); await tick(); await tick();
  $("pg_next").click(); await tick(); await tick();
  assert.match($("count").textContent, /Прочитал \(0\/4\)/);
});

test("reciting the whole page: a hint stays for 4 seconds, as in every step", async () => {
  win.document.querySelector("[data-back]") && win.document.querySelector("[data-back]").click(); await tick(); await tick();
  // Page 13 is at its last step (a step past the end opens the last one): recite the whole page.
  server.progress.push({ page: 13, status: "learning", step: 999, known_before: false });
  await click("mypages");
  win.document.querySelector('.mypages [data-p="13"]').click(); await tick();
  await click("pg_learn");
  assert.match(win.document.querySelector(".instruction").textContent, /Расскажите всю страницу наизусть/);
  assert.match($("peek").textContent, /Подсказка на 4 секунды/);
  await click("peek");
  await new Promise((r) => setTimeout(r, 3500));
  assert.ok(win.document.querySelector(".mushaf") && !win.document.querySelector(".hidden-text"), "still shown after 3.5 s");
  await new Promise((r) => setTimeout(r, 700));
  assert.ok(win.document.querySelector(".hidden-text"), "hidden after 4 s");
});

test("listening step: choose the reciter on the spot; the count is kept and the choice is saved", async () => {
  win.document.querySelector("[data-back]").click(); await tick(); await tick();
  await click("mypages");
  win.document.querySelector('.mypages [data-p="11"]').click(); await tick();
  await click("pg_learn");
  while ($("count")) await click("count");
  await click("next"); // listen to the page: 2 ayahs × 2
  const chip = (id) => win.document.querySelector(`[data-reciter="${id}"]`);
  const heard = (from) => played.slice(from).filter((u) => !u.startsWith("data:")); // without the silent unlock
  assert.strictEqual(chip("ayyub").getAttribute("aria-pressed"), "true");
  assert.match(chip("muaiqly").textContent, /Махир аль-Муайкли/);
  const n0 = played.length;
  $("play").click(); // first ayah in Ayyub's voice, switched at once while it plays
  chip("muaiqly").click();
  assert.match($("play").textContent, /Пауза/, "goes on playing");
  for (let k = 0; k < 30 && !$("next"); k++) await tick();
  assert.ok($("next"), "listening finished");
  const urls = heard(n0);
  assert.match(urls[0], /Muhammad_Ayyoub_128kbps\/002049/);
  assert.strictEqual(urls.length, 5, "the repetition count is kept");
  assert.ok(urls.slice(1).every((u) => u.startsWith("blob:")), "Maher: pieces of the slow recording");
  assert.deepStrictEqual([urls[3], urls[4]], [urls[1], urls[2]], "2:49, 2:50, 2:49, 2:50");
  const want = ["2:49", "2:50"].map((k) => { const c = win.Quran.audioClip(k, "muaiqly"); return `bytes=${c.from}-${c.to}`; });
  assert.deepStrictEqual(ranges, want, "each ayah is downloaded once, and only its own bytes");
  assert.strictEqual(server.profile.reciter, "muaiqly", "saved in the profile");
});

test("slow recording: pausing while it loads keeps the place; if its site is down, the ready file plays", async () => {
  audioSiteDown = true;
  await click("next"); // half 1: read
  while ($("count")) await click("count");
  await click("next"); // half 1: listen to 2:49, already in memory
  const step = win.document.querySelector(".instruction").textContent;
  assert.match(step, /1-ю половину/);
  win.document.querySelector('.ayahbtn[data-key="2:50"]').click(); await tick();
  while ($("count")) await click("count");
  await click("next"); // listen to 2:50
  $("play").click(); $("play").click(); await tick();
  assert.match($("play").textContent, /Продолжить|Слушать/);
  assert.ok(!$("next"), "a pause does not finish the step");
  $("play").click();
  for (let k = 0; k < 30 && !$("next"); k++) await tick();
  assert.ok($("next"));
  audioSiteDown = false;
  const abkar = win.document.querySelector('[data-reciter="abkar"]');
  assert.match(abkar.textContent, /Идрис Абкар/);
  abkar.click(); await tick();
  assert.strictEqual(server.profile.reciter, "abkar");
  win.document.querySelector('[data-reciter="ayyub"]').click(); await tick();
  assert.strictEqual(server.profile.reciter, "ayyub");
  assert.ok($("next"), "switching after listening does not undo the step");
});
