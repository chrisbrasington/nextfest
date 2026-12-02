// Demo Journal browser. Reads site/data.json (written by core/site.py).
//
// State: one festival (or "all"), one game in its list, one screenshot.
// Hover or arrow keys pick the game, ←/→ or the filmstrip pick the shot,
// [ / ] switch festivals, Enter opens the lightbox. The selection lives in
// ?m=<festival>&g=<anchor> so a view can be linked.
(function () {
  const $ = s => document.querySelector(s);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const ui = {
    months: $(".months"),
    details: $(".details"),
    list: $(".games"),
    search: $(".search"),
    sort: $(".sort"),
    stage: $(".stage"),
    thumb: $(".shot--thumb"),
    full: $(".shot--full"),
    empty: $(".stage-empty"),
    emptyTitle: $(".stage-empty-title"),
    counter: $(".counter"),
    strip: $(".strip"),
    dEvent: $(".d-event"),
    dTitle: $(".d-title"),
    dMeta: $(".d-meta"),
    dDesc: $(".d-desc"),
    dFeedback: $(".d-feedback"),
    dLinks: $(".d-links"),
    awards: $(".awards-link"),
    backdrop: [...document.querySelectorAll(".backdrop img")],
  };

  const SORTS = [
    { label: "Most played", fn: (a, b) => b.minutes - a.minutes || a.title.localeCompare(b.title) },
    { label: "A–Z", fn: (a, b) => a.title.localeCompare(b.title) },
    { label: "As logged", fn: (a, b) => a.order - b.order },
  ];

  const state = {
    events: [],
    tabs: [],          // [{ id, label, games, event|null }]
    tab: 0,
    sort: 0,
    query: "",
    view: [],          // games currently listed
    gi: 0,             // index into view
    si: 0,             // screenshot index
  };

  // Hover only selects after the pointer really moves, so rows scrolling
  // under a still mouse (keyboard navigation) don't steal the selection.
  let pointerMoved = false;
  addEventListener("pointermove", () => { pointerMoved = true; }, { passive: true });
  const canHover = matchMedia("(hover: hover)");

  // Scroll only the given container. Element.scrollIntoView also scrolls
  // every ancestor (even overflow:hidden ones), which nudges whole panes.
  function reveal(box, node, { x = false, center = false, pad = 6 } = {}) {
    const b = box.getBoundingClientRect(), r = node.getBoundingClientRect();
    const [lo, hi, size, prop] = x ? ["left", "right", "width", "scrollLeft"] : ["top", "bottom", "height", "scrollTop"];
    if (center) box[prop] += r[lo] + r[size] / 2 - (b[lo] + b[size] / 2);
    else if (r[lo] < b[lo] + pad) box[prop] += r[lo] - b[lo] - pad;
    else if (r[hi] > b[hi] - pad) box[prop] += r[hi] - b[hi] + pad;
  }

  // ---- formatting --------------------------------------------------------
  const fmtHours = m => !m ? "—" : (m / 60 >= 10 ? Math.round(m / 60) : (m / 60).toFixed(1));
  const fmtMin = m => !m ? "" : m < 60 ? m + " min" : Math.floor(m / 60) + " hr" + (m % 60 ? " " + (m % 60) + " min" : "");
  const verdictOf = v => (v || "").replace(/:thumbsup:/g, "👍").replace(/:thumbsdown:/g, "👎");
  // List rows show one glyph; the details panel keeps the full verdict.
  const verdictIcon = v => {
    const t = verdictOf(v);
    if (t.includes("👎")) return "👎";
    if (t.includes("👍")) return "👍";
    const seg = window.Intl && Intl.Segmenter ? [...new Intl.Segmenter().segment(t.trim())] : [];
    return seg.length ? seg[0].segment : [...t.trim()][0] || "";
  };
  const buyClass = g => g.wants ? "yes" : /^no/i.test(g.buy) ? "no" : "";

  // ---- data --------------------------------------------------------------
  function buildTabs(events) {
    let order = 0;
    events.forEach(ev => ev.games.forEach(g => { g.event = ev; g.order = order++; }));
    const all = { id: "all", label: "All", games: events.flatMap(e => e.games), event: null };
    return [all, ...events.map(ev => ({ id: ev.id, label: ev.short, games: ev.games, event: ev }))];
  }

  function computeView() {
    const tab = state.tabs[state.tab];
    const q = state.query.trim().toLowerCase();
    let games = tab.games;
    if (q) games = games.filter(g => (g.title + " " + g.tags + " " + g.event.label).toLowerCase().includes(q));
    state.view = [...games].sort(SORTS[state.sort].fn);
  }

  // ---- stats -------------------------------------------------------------
  const tweens = new Map();
  function setNumber(node, value, decimals) {
    const from = parseFloat(node.dataset.v) || 0;
    node.dataset.v = value;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || isNaN(value)) {
      node.textContent = isNaN(value) ? "—" : value.toFixed(decimals);
      return;
    }
    cancelAnimationFrame(tweens.get(node));
    const start = performance.now();
    const step = now => {
      const t = Math.min(1, (now - start) / 380);
      const v = from + (value - from) * (1 - Math.pow(1 - t, 3));
      node.textContent = v.toFixed(decimals);
      if (t < 1) tweens.set(node, requestAnimationFrame(step));
    };
    tweens.set(node, requestAnimationFrame(step));
  }

  function renderStats() {
    const games = state.tabs[state.tab].games;
    const timed = games.filter(g => g.minutes);
    const minutes = timed.reduce((s, g) => s + g.minutes, 0);
    const hours = minutes / 60;
    const stat = k => document.querySelector(`[data-stat="${k}"]`);
    setNumber(stat("games"), games.length, 0);
    setNumber(stat("hours"), minutes ? hours : NaN, hours >= 10 ? 0 : 1);
    setNumber(stat("avg"), timed.length ? minutes / timed.length : NaN, 0);
    setNumber(stat("wants"), games.filter(g => g.wants).length, 0);
    setNumber(stat("shots"), games.reduce((s, g) => s + g.shots.length, 0), 0);
    const top = timed.reduce((a, g) => (!a || g.minutes > a.minutes ? g : a), null);
    stat("top").textContent = top ? top.title : "—";
    stat("topl").textContent = top ? "most played · " + fmtMin(top.minutes) : "most played";
  }

  // ---- month tabs --------------------------------------------------------
  function renderTabs() {
    ui.months.textContent = "";
    state.tabs.forEach((t, i) => {
      const b = el("button", "month", t.label);
      b.type = "button";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(i === state.tab));
      b.addEventListener("click", () => selectTab(i));
      ui.months.append(b);
    });
  }

  function selectTab(i, keepGame) {
    if (!keepGame) picked = false;
    state.tab = (i + state.tabs.length) % state.tabs.length;
    [...ui.months.children].forEach((b, j) => b.setAttribute("aria-selected", String(j === state.tab)));
    reveal(ui.months, ui.months.children[state.tab], { x: true });
    const tab = state.tabs[state.tab];
    ui.awards.hidden = !(tab.event && tab.event.awards);
    if (tab.event && tab.event.awards) ui.awards.href = "view.html?md=" + tab.event.awards;
    renderStats();
    computeView();
    renderList();
    let gi = 0;
    if (keepGame) {
      const at = state.view.indexOf(keepGame);
      if (at >= 0) gi = at;
    }
    selectGame(gi, { force: true });
    recolor();
    ui.list.scrollTop = 0;
    if (gi) reveal(ui.list, ui.list.children[gi], { center: true });
  }

  // ---- game list ---------------------------------------------------------
  function renderList() {
    ui.list.textContent = "";
    if (!state.view.length) {
      ui.list.append(el("li", "empty", state.query ? "No games match." : "Nothing logged yet."));
      return;
    }
    const peak = Math.max(1, ...state.view.map(g => g.minutes));
    const showEvent = state.tabs[state.tab].id === "all";
    const frag = document.createDocumentFragment();
    state.view.forEach((g, i) => {
      const li = el("li");
      const b = el("button", "game");
      const v = verdictOf(g.verdict);
      if (v.includes("👎")) b.classList.add("is-no");
      else if (g.wants || v.includes("👍")) b.classList.add("is-yes");
      else if (/^no/i.test(g.buy)) b.classList.add("is-no");
      b.type = "button";
      if (g.shots.length) {
        const im = el("img", "g-thumb");
        im.loading = "lazy";
        im.alt = "";
        im.src = g.shots[0][0];
        b.append(im);
      } else {
        b.append(el("span", "g-thumb none", "—"));
      }
      const main = el("span", "g-main");
      main.append(el("span", "g-title", g.title));
      const tags = g.tags.replace(/#/g, " ").split(/[,\s]+/).filter(Boolean).join(", ");
      const sub = [fmtMin(g.minutes), showEvent ? g.event.short : "", tags].filter(Boolean).join(" · ");
      main.append(el("span", "g-sub", sub || " "));
      b.append(main);
      const side = el("span", "g-side");
      if (g.verdict) {
        const v = el("span", "g-verdict", verdictIcon(g.verdict));
        v.title = verdictOf(g.verdict);
        side.append(v);
      }
      b.append(side);
      if (g.minutes) {
        const m = el("span", "g-meter");
        m.style.setProperty("--w", (g.minutes / peak).toFixed(3));
        b.append(m);
      }
      let timer;
      b.addEventListener("pointerenter", () => {
        if (!canHover.matches || !pointerMoved) return;
        clearTimeout(timer);
        timer = setTimeout(() => chooseGame(i), 70);
      });
      b.addEventListener("pointerleave", () => clearTimeout(timer));
      b.addEventListener("click", () => {
        chooseGame(i);
        if (!canHover.matches) ui.stage.scrollIntoView({ behavior: "smooth", block: "start" });
      });
      b.addEventListener("focus", () => chooseGame(i));
      li.append(b);
      frag.append(li);
    });
    ui.list.append(frag);
  }

  function chooseGame(i) {
    picked = true;
    selectGame(i);
    recolor();
  }

  function selectGame(i, { force = false, shot = 0 } = {}) {
    if (!state.view.length) { renderEmptyPreview(); return; }
    i = Math.max(0, Math.min(state.view.length - 1, i));
    if (i === state.gi && !force) return;
    const prev = ui.list.children[state.gi];
    if (prev && prev.firstChild) prev.firstChild.removeAttribute("aria-current");
    state.gi = i;
    state.si = shot;
    const row = ui.list.children[i].firstChild;
    row.setAttribute("aria-current", "true");
    reveal(ui.list, row);
    renderDetails();
    renderStrip();
    showShot();
    writeUrl();
  }

  // ---- preview -----------------------------------------------------------
  let shotToken = 0;
  let backdropOn = 0;
  const accentCache = new Map();

  function showShot() {
    const g = state.view[state.gi];
    const shots = g.shots;
    const token = ++shotToken;
    ui.full.classList.remove("ready");
    if (!shots.length) {
      ui.thumb.removeAttribute("src");
      ui.full.removeAttribute("src");
      ui.empty.hidden = false;
      ui.emptyTitle.textContent = g.title;
      ui.counter.textContent = "";
      return;
    }
    ui.empty.hidden = true;
    const [thumb, full] = shots[state.si];
    ui.thumb.src = thumb;
    ui.thumb.alt = g.title;
    ui.counter.textContent = shots.length > 1 ? `${state.si + 1} / ${shots.length}` : "";
    const im = new Image();
    im.onload = () => {
      if (token !== shotToken) return;
      ui.full.src = full;
      ui.full.alt = g.title + " screenshot";
      ui.full.classList.add("ready");
    };
    im.src = full;
    // Warm the next shot.
    if (shots[state.si + 1]) new Image().src = shots[state.si + 1][1];
    [...ui.strip.children].forEach((b, j) => b.setAttribute("aria-current", String(j === state.si)));
    const cur = ui.strip.children[state.si];
    if (cur) reveal(ui.strip, cur, { x: true });
    setBackdrop(thumb);
  }

  function setBackdrop(src) {
    const next = ui.backdrop[1 - backdropOn];
    if (ui.backdrop[backdropOn].getAttribute("src") === src) return;
    next.onload = () => {
      ui.backdrop[backdropOn].classList.remove("on");
      next.classList.add("on");
      backdropOn = 1 - backdropOn;
      applyAccent(next);
    };
    next.src = src;
  }

  function recolor() {
    const on = ui.backdrop[backdropOn];
    if (on.complete && on.naturalWidth) applyAccent(on);
  }

  // Tint the accent from the screenshot: average colour, then pinned to a
  // lightness that reads on the current theme.
  function applyAccent(img) {
    const src = img.getAttribute("src");
    let hs = accentCache.get(src);
    if (!hs) {
      try {
        const c = document.createElement("canvas");
        c.width = 24; c.height = 14;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const d = ctx.getImageData(0, 0, c.width, c.height).data;
        // Weight saturated pixels so grey UI chrome doesn't win.
        let r = 0, g = 0, b = 0, w = 0;
        for (let i = 0; i < d.length; i += 4) {
          const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
          const k = 0.05 + (mx - mn) / 255;
          r += d[i] * k; g += d[i + 1] * k; b += d[i + 2] * k; w += k;
        }
        hs = rgbToHs(r / w, g / w, b / w);
      } catch (e) { hs = null; }
      accentCache.set(src, hs);
    }
    if (!hs) return;
    tint(hs);
    const dark = getComputedStyle(document.documentElement).getPropertyValue("--accent-ink").trim() !== "#fff";
    const sat = Math.max(55, Math.min(85, hs.s + 25));
    document.documentElement.style.setProperty("--accent", `hsl(${hs.h} ${sat}% ${dark ? 66 : 34}%)`);
  }

  // Window colour follows the screenshot. The first tint snaps into place
  // (the UI fades in with it) so a direct link never fades from a default.
  function tint(hs) {
    const root = document.documentElement;
    const first = !root.hasAttribute("data-tinted");
    if (first) root.classList.add("snap");
    if (hs) {
      root.style.setProperty("--hue", hs.h);
      root.style.setProperty("--sat", hs.s);
    }
    root.dataset.tinted = "";
    root.classList.remove("boot");
    if (first) requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("snap")));
  }
  // Games with no screenshots (or a slow network) still show the UI.
  setTimeout(() => tint(null), 1500);

  function rgbToHs(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn) return { h: 200, s: 0 };
    const d = mx - mn;
    const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: Math.round(h * 60), s: Math.round(s * 100) };
  }

  function renderStrip() {
    const g = state.view[state.gi];
    ui.strip.textContent = "";
    if (g.shots.length < 2) return;
    g.shots.forEach(([thumb], j) => {
      const b = el("button");
      b.type = "button";
      b.setAttribute("aria-label", `Screenshot ${j + 1}`);
      b.dataset.n = j + 1;
      const im = el("img");
      im.loading = "lazy";
      im.alt = "";
      im.src = thumb;
      b.append(im);
      b.addEventListener("pointerenter", () => { if (canHover.matches && pointerMoved) selectShot(j); });
      // Touch screens: a tap just swaps the big shot (tap that to zoom).
      b.addEventListener("click", () => { selectShot(j); if (canHover.matches) openLightbox(); });
      ui.strip.append(b);
    });
  }

  function selectShot(j) {
    const g = state.view[state.gi];
    if (!g || !g.shots.length) return;
    j = (j + g.shots.length) % g.shots.length;
    if (j === state.si && ui.thumb.getAttribute("src")) return;
    state.si = j;
    showShot();
  }

  function renderDetails() {
    const g = state.view[state.gi];
    const ev = g.event;
    ui.dEvent.textContent = ev.label;
    ui.dTitle.textContent = g.title;
    ui.stage.dataset.edge = `${ev.label}  \u25B8  ${g.title}`;

    ui.dMeta.textContent = "";
    const chip = (text, cls) => ui.dMeta.append(el("span", "chip" + (cls ? " " + cls : ""), text));
    if (g.minutes) chip("⏱ " + fmtMin(g.minutes));
    else if (g.time) chip("⏱ " + g.time);
    if (g.buy) chip((g.wants ? "✓ " : "") + "Buy: " + g.buy, buyClass(g));
    g.tags.split(/[,#]/).map(t => t.trim()).filter(Boolean).slice(0, 5).forEach(t => chip(t));

    ui.dDesc.hidden = !g.description;
    ui.dDesc.innerHTML = g.description ? marked.parseInline(g.description) : "";

    ui.dFeedback.classList.toggle("none", !g.feedback);
    if (g.feedback) {
      ui.dFeedback.innerHTML = marked.parse(g.feedback);
      if (g.verdict) ui.dFeedback.prepend(el("span", "verdict", verdictOf(g.verdict)));
    } else {
      ui.dFeedback.textContent = "No notes for this one.";
    }

    ui.dLinks.textContent = "";
    if (g.steam) {
      const a = el("a", "primary", "Steam page ↗");
      a.href = g.steam; a.target = "_blank"; a.rel = "noopener";
      ui.dLinks.append(a);
    }
    const share = el("button", "copy-link", "🔗 Copy link");
    share.type = "button";
    share.addEventListener("click", () => {
      picked = true;
      const url = pageUrl(g);
      url.search = "";
      const done = ok => {
        share.textContent = ok ? "✓ Copied" : url.href;
        setTimeout(() => { share.textContent = "🔗 Copy link"; }, 1800);
      };
      (navigator.clipboard ? navigator.clipboard.writeText(url.href) : Promise.reject())
        .then(() => done(true), () => done(false));
      writeUrl();
    });
    ui.dLinks.append(share);
    document.querySelector(".d-body").scrollTop = 0;
  }

  function renderEmptyPreview() {
    ui.thumb.removeAttribute("src");
    ui.full.removeAttribute("src");
    ui.empty.hidden = false;
    ui.emptyTitle.textContent = state.query ? "No match" : "";
    ui.counter.textContent = "";
    ui.strip.textContent = "";
    ui.dEvent.textContent = "";
    ui.dTitle.textContent = "";
    ui.dMeta.textContent = "";
    ui.dDesc.hidden = true;
    ui.dFeedback.textContent = "";
    ui.dLinks.textContent = "";
  }

  function openLightbox() {
    const g = state.view[state.gi];
    if (!g || !g.shots.length) return;
    Lightbox.open(g.shots.map(([, full]) => ({ src: full, caption: g.title })), state.si, {
      onChange: j => { if (j !== state.si) { state.si = j; showShot(); } },
    });
  }

  // ---- screensaver -------------------------------------------------------
  // S: full screen, random game order (from the current list, skipping games
  // without screenshots), each game's shots in turn. ←/→ step through shots;
  // any other key, a click or a real mouse move ends it and leaves that game and shot selected.
  const SAVER_SHOT_MS = 6000;   // time on each screenshot
  const SAVER_MAX_SHOTS = 6;    // shots shown per game before moving on
  const saver = { on: false, box: null, imgs: [], cap: null, deck: [], history: [], game: null, si: 0, layer: 0, timer: 0, token: 0, since: 0 };

  function saverBuild() {
    const box = el("div", "saver");
    box.hidden = true;
    box.setAttribute("aria-hidden", "true");
    saver.imgs = [el("img", "saver-img"), el("img", "saver-img")];
    saver.imgs.forEach(im => { im.alt = ""; box.append(im); });
    saver.cap = el("div", "saver-cap");
    saver.cap.append(el("span", "saver-title"), el("span", "saver-event"));
    box.append(saver.cap);
    document.body.append(box);
    saver.box = box;
    box.addEventListener("click", stopScreensaver);
    box.addEventListener("mousemove", e => {
      // Entering full screen fires stray moves; ignore the first second.
      if (Date.now() - saver.since > 1000 && Math.abs(e.movementX) + Math.abs(e.movementY) > 4) stopScreensaver();
    });
    // Capture phase + stopImmediatePropagation: the key that ends the
    // screensaver shouldn't also act on the page (S would restart it).
    addEventListener("keydown", e => {
      if (!saver.on) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // ←/→ (and A/D, H/L) step through shots, crossing into the next or
      // previous game; every other key exits.
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (["ArrowRight", "d", "l"].includes(k)) saverStep(1);
      else if (["ArrowLeft", "a", "h"].includes(k)) saverStep(-1);
      else stopScreensaver();
    }, true);
    document.addEventListener("fullscreenchange", () => { if (saver.on && !document.fullscreenElement) stopScreensaver(); });
  }

  function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  function saverNextGame() {
    if (!saver.deck.length) {
      saver.deck = shuffle(state.view.filter(g => g.shots.length));
      // Don't show the same game twice in a row across reshuffles.
      if (saver.deck.length > 1 && saver.deck[saver.deck.length - 1] === saver.game) saver.deck.unshift(saver.deck.pop());
    }
    if (saver.game) saver.history.push(saver.game);
    saver.game = saver.deck.pop();
    saver.si = 0;
  }

  const saverShots = g => Math.min(g.shots.length, SAVER_MAX_SHOTS);

  function saverStep(dir) {
    if (dir > 0) {
      if (++saver.si >= saverShots(saver.game)) saverNextGame();
    } else if (saver.si > 0) {
      saver.si--;
    } else if (saver.history.length) {
      saver.deck.push(saver.game);          // comes back up next
      saver.game = saver.history.pop();
      saver.si = saverShots(saver.game) - 1;
    } else return;
    saverShow();                            // also restarts the timer
  }

  function saverShow() {
    const g = saver.game;
    const src = g.shots[saver.si][1];
    const token = ++saver.token;
    clearTimeout(saver.timer);
    // The back layer still holds the shot from two steps ago (and may still
    // be fading out after a quick ←/→). Hide it instantly, load the new shot
    // into it, and fade it in only once it's decoded, so the old one never
    // shows through.
    const back = saver.imgs[1 - saver.layer];
    back.style.transition = "none";
    back.classList.remove("on");
    void back.offsetWidth;
    back.style.transition = "";
    back.src = src;
    const ready = back.decode ? back.decode() : Promise.resolve();
    ready.catch(() => {}).then(() => {
      if (token !== saver.token || !saver.on) return;
      const front = saver.imgs[saver.layer];
      saver.layer = 1 - saver.layer;
      back.classList.add("on");
      front.classList.remove("on");
      saver.cap.firstChild.textContent = g.title;
      saver.cap.lastChild.textContent = g.event.label;
      // Warm the following image while this one is up.
      if (saver.si + 1 < saverShots(g)) new Image().src = g.shots[saver.si + 1][1];
      saver.timer = setTimeout(() => saverStep(1), SAVER_SHOT_MS);
    });
  }

  function startScreensaver() {
    if (saver.on || !state.view.some(g => g.shots.length)) return;
    if (!saver.box) saverBuild();
    saver.on = true;
    saver.since = Date.now();
    saver.deck = [];
    saver.history = [];
    saver.game = null;
    saverNextGame();
    saver.box.hidden = false;
    document.documentElement.classList.add("lb-open");
    const fs = saver.box.requestFullscreen && saver.box.requestFullscreen();
    if (fs && fs.catch) fs.catch(() => {});   // no full screen? the overlay still covers the window
    saverShow();
  }

  function stopScreensaver() {
    if (!saver.on) return;
    saver.on = false;
    clearTimeout(saver.timer);
    saver.token++;
    saver.box.hidden = true;
    saver.imgs.forEach(im => { im.classList.remove("on"); im.removeAttribute("src"); });
    document.documentElement.classList.remove("lb-open");
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    // Land on whatever was on screen.
    const gi = state.view.indexOf(saver.game);
    if (gi >= 0) {
      picked = true;
      selectGame(gi, { force: true, shot: saver.si });
      recolor();
      reveal(ui.list, ui.list.children[gi], { center: true });
    }
  }

  // Footer hint (added here so the generated pages don't need rebuilding).
  const keysHint = $(".keys");
  if (keysHint) {
    const span = el("span");
    span.append(el("kbd", null, "S"), " screensaver");
    keysHint.append(span);
  }

  // ---- URL ---------------------------------------------------------------
  // Every festival and game has a real page (fest/<event>/<game>/) with its
  // own link-preview tags, so the address bar always holds a shareable link.
  const ROOT = document.baseURI;     // pinned to the site root by index.html
  let picked = false;                // a game was chosen, not just defaulted

  function pageUrl(g) {
    const tab = state.tabs[state.tab];
    if (g && picked) {
      const u = new URL(`fest/${g.event.slug}/${g.slug}/`, ROOT);
      if (tab.id === "all") u.search = "?all";
      return u;
    }
    return new URL(tab.event ? `fest/${tab.event.slug}/` : "./", ROOT);
  }

  let urlTimer;
  function writeUrl() {
    clearTimeout(urlTimer);
    urlTimer = setTimeout(() => {
      const url = pageUrl(state.view[state.gi]);
      if (url.href === location.href) return;
      try { history.replaceState(null, "", url); } catch (e) { /* file:// */ }
    }, 200);
  }

  function readUrl() {
    // Page attributes (share pages), or the older ?m=&g= query links.
    const p = new URLSearchParams(location.search);
    const attrs = document.documentElement.dataset;
    const eventId = attrs.event || p.get("e") || p.get("m");
    const gameKey = attrs.game || p.get("g");
    const wantAll = p.has("all") || (!attrs.event && !p.get("m"));
    let ti = state.tabs.findIndex(t => t.id === (wantAll ? "all" : eventId));
    if (ti < 0) ti = 0;
    const game = gameKey && state.tabs[ti].games.find(g =>
      (g.slug === gameKey || g.anchor === gameKey) && (!eventId || g.event.id === eventId));
    if (game) picked = true;
    return { ti, game };
  }

  // ---- input -------------------------------------------------------------
  addEventListener("keydown", e => {
    if (window.Lightbox && Lightbox.isOpen()) return;
    if (saver.on) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const inSearch = document.activeElement === ui.search;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

    if (inSearch) {
      if (key === "Escape") { ui.search.value = ""; onSearch(); ui.search.blur(); e.preventDefault(); }
      else if (key === "ArrowDown") { e.preventDefault(); chooseGame(state.gi + 1); }
      else if (key === "ArrowUp") { e.preventDefault(); chooseGame(state.gi - 1); }
      else if (key === "Enter") { e.preventDefault(); ui.search.blur(); }
      return;
    }
    if (document.activeElement && document.activeElement.tagName === "INPUT") return;

    const act = {
      ArrowDown: () => chooseGame(state.gi + 1), j: () => chooseGame(state.gi + 1),
      s: startScreensaver,
      ArrowUp: () => chooseGame(state.gi - 1), w: () => chooseGame(state.gi - 1), k: () => chooseGame(state.gi - 1),
      Home: () => chooseGame(0), End: () => chooseGame(state.view.length - 1),
      PageDown: () => chooseGame(state.gi + 8), PageUp: () => chooseGame(state.gi - 8),
      ArrowRight: () => selectShot(state.si + 1), d: () => selectShot(state.si + 1), l: () => selectShot(state.si + 1),
      ArrowLeft: () => selectShot(state.si - 1), a: () => selectShot(state.si - 1), h: () => selectShot(state.si - 1),
      "]": () => selectTab(state.tab + 1), e: () => selectTab(state.tab + 1),
      "[": () => selectTab(state.tab - 1), q: () => selectTab(state.tab - 1),
      Enter: openLightbox, " ": openLightbox, f: openLightbox,
      "/": () => ui.search.focus(),
    }[key];
    if (!act) return;
    // Let Enter/Space activate a focused tab or link normally.
    if ((key === "Enter" || key === " ") && document.activeElement.matches("a, .month, .sort, .strip button")) return;
    e.preventDefault();
    pointerMoved = false;
    act();
  });

  // Wheel over the big screenshot flips through the shots.
  let wheelAt = 0;
  ui.stage.addEventListener("wheel", e => {
    const g = state.view[state.gi];
    if (!g || g.shots.length < 2) return;
    e.preventDefault();
    const now = Date.now();
    if (now - wheelAt < 220 || Math.abs(e.deltaY) + Math.abs(e.deltaX) < 8) return;
    wheelAt = now;
    selectShot(state.si + ((e.deltaY || e.deltaX) > 0 ? 1 : -1));
  }, { passive: false });
  ui.stage.addEventListener("click", e => {
    if (swiped) { swiped = false; e.preventDefault(); return; }
    openLightbox();
  });

  // Touch: swipe the big screenshot for the next/previous shot, swipe the
  // game card for the next/previous game. Vertical drags still scroll.
  let swiped = false;
  function onSwipe(node, fn) {
    let x0 = 0, y0 = 0, t0 = 0, on = false;
    node.addEventListener("touchstart", e => {
      if (e.touches.length !== 1) { on = false; return; }
      on = true;
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now();
    }, { passive: true });
    node.addEventListener("touchend", e => {
      if (!on) return;
      on = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - x0, dy = t.clientY - y0;
      if (Date.now() - t0 > 700 || Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      swiped = true;
      setTimeout(() => { swiped = false; }, 400);
      fn(dx < 0 ? 1 : -1);
    }, { passive: true });
  }
  onSwipe(ui.stage, dir => selectShot(state.si + dir));
  onSwipe(ui.details, dir => {
    const before = state.gi;
    chooseGame(state.gi + dir);
    if (state.gi === before) return;
    ui.details.classList.remove("nudge-next", "nudge-prev");
    void ui.details.offsetWidth;
    ui.details.classList.add(dir > 0 ? "nudge-next" : "nudge-prev");
  });

  function onSearch() {
    state.query = ui.search.value;
    const current = state.view[state.gi];
    computeView();
    renderList();
    const at = state.view.indexOf(current);
    selectGame(at >= 0 ? at : 0, { force: true });
  }
  ui.search.addEventListener("input", onSearch);

  ui.sort.addEventListener("click", () => {
    state.sort = (state.sort + 1) % SORTS.length;
    ui.sort.textContent = SORTS[state.sort].label;
    const current = state.view[state.gi];
    computeView();
    renderList();
    selectGame(Math.max(0, state.view.indexOf(current)), { force: true });
  });

  // ---- boot --------------------------------------------------------------
  fetch("site/data.json")
    .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(data => {
      state.events = data.events;
      state.tabs = buildTabs(data.events);
      renderTabs();
      const { ti, game } = readUrl();
      selectTab(ti, game);
    })
    .catch(err => {
      ui.list.append(el("li", "empty", "Couldn’t load site/data.json. Serve the folder over HTTP (python -m http.server)."));
      console.error(err);
    });
})();
