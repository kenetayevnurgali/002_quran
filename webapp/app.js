(function () {
  const tg = window.Telegram && window.Telegram.WebApp;
  const root = document.getElementById("app");
  let profile = null;
  let lang = "ru";

  const t = (key, vars) => {
    let s = (window.I18N[lang] || window.I18N.ru)[key] || key;
    for (const k in vars || {}) s = s.replace("{" + k + "}", vars[k]);
    return s;
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  async function api(method, path, body) {
    const res = await fetch(window.APP_CONFIG.API_URL + path, {
      method,
      headers: { "Authorization": "tma " + tg.initData, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(res.status + " " + (await res.text()));
    return res.json();
  }

  function render(note) {
    document.documentElement.lang = lang;
    const reciterOptions = Object.entries(window.RECITERS)
      .map(([id, n]) => `<option value="${id}" ${id === profile.reciter ? "selected" : ""}>${esc(n[lang])}</option>`)
      .join("");
    root.innerHTML = `
      <h1>${esc(t("greeting", { name: profile.first_name }))}</h1>
      <p class="principle">${esc(t("principle"))}</p>
      <p class="muted">${esc(t("comingSoon"))}</p>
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
          <input id="start_page" type="number" min="1" max="604" inputmode="numeric" value="${profile.start_page || ""}">
        </label>
        <button id="save">${esc(t("save"))}</button>
        <p class="muted" id="note">${note ? esc(note) : ""}</p>
      </section>`;
    document.getElementById("language").onchange = (e) => { lang = e.target.value; save(); };
    document.getElementById("save").onclick = save;
  }

  async function save() {
    const page = parseInt(document.getElementById("start_page").value, 10);
    const body = { language: lang, reciter: document.getElementById("reciter").value };
    if (page >= 1 && page <= 604) body.start_page = page;
    try {
      profile = await api("PATCH", "/api/me", body);
      lang = profile.language;
      render(t("saved"));
      tg.HapticFeedback && tg.HapticFeedback.notificationOccurred("success");
    } catch (e) {
      render(t("error"));
    }
  }

  async function start() {
    if (!tg || !tg.initData) {
      root.innerHTML = `<p class="muted">${esc(t("openInTelegram"))}</p>`;
      return;
    }
    tg.ready();
    tg.expand();
    lang = (tg.initDataUnsafe.user && tg.initDataUnsafe.user.language_code || "").startsWith("kk") ? "kk" : "ru";
    root.innerHTML = `<p class="muted">${esc(t("loading"))}</p>`;
    try {
      profile = await api("POST", "/api/auth");
      lang = profile.language;
      render();
    } catch (e) {
      root.innerHTML = `<p class="muted">${esc(t("error"))}</p>`;
    }
  }

  start();
})();
