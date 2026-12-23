// Look studio: opens from "Aa". Choose a vibe, the desktop effects and the lyric look,
// with a small screen at the top that runs the real effects engine.
(function () {
  const S = GP.S;
  const g = window.glass;
  const L = window.LOOKS;
  const root = document.getElementById("look");
  const btn = document.getElementById("lookBtn");
  const MAX_SAVED = 12;
  const SWATCHES = { "#ffffff": "White", "#ffe066": "Yellow", "#ff9f43": "Orange", "#ff5c7a": "Red", "#ff7ad9": "Pink", "#b388ff": "Purple", "#5cc8ff": "Blue", "#4be3b0": "Green" };
  const LYRIC_BASE = { ...GP.LYRIC_DEFAULTS, ...L.LYRIC_EXTRAS };
  const VIBE_LYRICS = ["font", "effect", "color", "mode", "entrance"]; // what a vibe sets: never size or place

  // ---------- small helpers ----------
  // Text always goes in as text; "svg" is only ever used with the drawings below.
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === "class") el.className = v;
      else if (k === "svg") el.innerHTML = v;
      else if (k.startsWith("on") || k in el) el[k] = v;
      else el.setAttribute(k, v);
    }
    el.append(...kids.filter((x) => x !== null && x !== undefined));
    return el;
  }
  const svg = (inner) => `<svg viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const only = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
  const press = (el, on) => { el.classList.toggle("on", on); el.setAttribute("aria-pressed", String(on)); };

  const ICONS = {
    edge: '<rect x="3" y="4" width="18" height="16" rx="4"/><path d="M7 15c2-3 3 1 5-1.500s3-3 5-1"/>',
    aurora: '<path d="M4 18V9c3-5 4 3 8-1s5-3 8-2v9M8 19v-7M12 17v-6M16 19v-8"/>',
    wave: '<path d="M2 12h2.500l2-5 3 11 3-14 3 13 2-5H22"/>',
    bars: '<path d="M5 20v-6M9.700 20V8M14.300 20V4M19 20v-9"/>',
    embers: '<path d="M12 21c-3.500 0-6-2.300-6-5.600C6 11 10.500 9.500 10 4c4 2 8 6 8 11.200 0 3.500-2.500 5.800-6 5.800zM12 21c-1.600-1-2.300-3.600 0-6 2.300 2.400 1.600 5 0 6z"/>',
    fireworks: '<path d="M12 9V3M12 21v-6M9 12H3M21 12h-6M9.900 9.900L6 6M18 18l-3.900-3.900M14.100 9.900L18 6M6 18l3.900-3.900"/>',
    shockwave: '<circle cx="12" cy="12" r="2"/><circle cx="12" cy="12" r="5.500"/><circle cx="12" cy="12" r="9"/>',
    ink: '<path d="M12 3c3.500 4.500 6 7.300 6 11a6 6 0 0 1-12 0c0-3.700 2.500-6.500 6-11zM9.500 14.500a2.600 2.600 0 0 0 2.500 2.600"/>',
    lightning: '<path d="M13.500 2.500L5 13.500h6L10 21.500l9-12h-6.300z"/>',
    warp: '<path d="M12 12L4 4M12 12l9-5M12 12l-9 5M12 12l7 8M12 5V2M12 22v-3M5 12H2M22 12h-3"/>',
    petals: '<circle cx="12" cy="12" r="2"/><path d="M12 10c-3-3-2-7 0-7s3 4 0 7zM14 12c3-3 7-2 7 0s-4 3-7 0zM12 14c3 3 2 7 0 7s-3-4 0-7zM10 12c-3 3-7 2-7 0s4-3 7 0z"/>',
    rain: '<path d="M8 3L5.500 10M14 3l-2.500 7M20 3l-2.500 7M10 13l-1.500 4M16 13l-1.500 4M4 20.500h4M12 20.500h7"/>',
    wash: '<path d="M4 8c2.700-2.600 5.300-2.600 8 0s5.300 2.600 8 0M4 13c2.700-2.600 5.300-2.600 8 0s5.300 2.600 8 0M4 18c2.700-2.600 5.300-2.600 8 0s5.300 2.600 8 0"/>',
    covers: '<path d="M4 4h9l-3 5 4 3-5 8H4zM17 4h3v6l-3.500-1.500zM17.500 13l2.500 1.500V20h-6z"/>',
    card: '<rect x="3" y="6" width="18" height="12" rx="3"/><path d="M7 11h7M7 14.500h4"/>',
  };
  const I = {
    dice: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M9 9h.01M15 9h.01M12 12h.01M9 15h.01M15 15h.01" stroke-width="2.600"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M7 7l10 10M17 7L7 17"/>',
    tick: '<path d="M5 12.500l4.500 4.500L19 7.500"/>',
  };

  // ---------- settings: what you're changing wins until the app has caught up ----------
  const mine = {}; // key -> value not yet confirmed by a "settings" event
  const dirty = new Set();
  let sendTimer = null;
  let settleTimer = null;
  let dragging = false;

  const get = (key) => (key in mine ? mine[key] : S.settings[key]);
  const getFx = () => ({ ...L.FX_DEFAULTS, ...get("fx") });
  const getLyrics = () => ({ ...LYRIC_BASE, ...get("lyricsStyle") });
  const getSaved = () => (Array.isArray(get("savedLooks")) ? get("savedLooks") : []);

  function put(key, value) {
    mine[key] = value;
    dirty.add(key);
    clearTimeout(settleTimer);
    settleTimer = null;
    if (!sendTimer) sendTimer = setTimeout(send, 60);
    render();
  }
  function send() {
    clearTimeout(sendTimer);
    sendTimer = null;
    for (const key of dirty) g.setSetting(key, mine[key]);
    dirty.clear();
    settle();
  }
  // Late echoes of older values are ignored until things have been quiet for a moment.
  function settle() {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      settleTimer = null;
      if (dragging || sendTimer) return;
      for (const key of Object.keys(mine)) delete mine[key];
      render();
    }, 350);
  }
  root.addEventListener("pointerdown", (e) => { if (e.target.type === "range") dragging = true; });
  for (const ev of ["pointerup", "pointercancel", "blur"]) window.addEventListener(ev, () => {
    if (!dragging) return;
    dragging = false;
    if (!sendTimer) settle();
  });

  const setFx = (change) => put("fx", { ...getFx(), vibe: "custom", ...change });
  function setLyrics(change) {
    const before = getLyrics();
    const next = { ...before, ...change };
    put("lyricsStyle", next);
    // Size and place aren't part of a vibe, so changing them keeps its name.
    if (VIBE_LYRICS.some((k) => next[k] !== before[k]) && getFx().vibe !== "custom") setFx({});
  }

  function useLook(id, look) {
    ghost = null;
    put("lyricsStyle", { ...getLyrics(), ...only({ ...LYRIC_BASE, ...look.lyrics }, VIBE_LYRICS) });
    put("fx", { vibe: id, strength: look.strength, color: look.color, auto: !!look.auto, on: [...look.on] });
    replay();
  }

  // ---------- surprise me ----------
  // One frame, maybe one thing along the bottom and one or two in the air, so it never turns to mush.
  function surprise() {
    const on = [pick(["edge", "edge", "aurora", "wash"])];
    if (Math.random() < 0.7) on.push(pick(["wave", "bars"]));
    const air = pick([["embers"], ["petals"], ["rain"], ["warp"], ["ink"], ["embers", "fireworks"], ["rain", "lightning"], ["warp", "shockwave"], ["ink", "shockwave"], ["petals", "aurora"], ["shockwave"]]);
    for (const id of air) if (!on.includes(id)) on.push(id);
    if (Math.random() < 0.75) on.push("covers");
    on.push("card");
    const last = getFx();
    const color = pick(["album", "album", ...Object.keys(L.COLORS)].filter((c) => c === "album" || c !== last.color));
    const list = L.COLORS[color].list;
    const effect = pick(["glow", "glow", "neon", "neon", "outline", "shadow"]);
    const tint = effect === "neon" ? (list ? pick(list) : "album") : Math.random() < 0.7 ? "#ffffff" : "album";
    useLook("surprise", {
      strength: 45 + Math.floor(Math.random() * 8) * 5,
      color, on,
      lyrics: { effect, color: tint, font: pick(["modern", "modern", "condensed", "poster", "classic", "handwritten"]), mode: pick(["sweep", "flow", "bounce"]), entrance: pick(Object.keys(L.LYRIC_ENTRANCES)) },
    });
  }
  // A name to start from when saving, such as "Sunset petals".
  function suggestName() {
    const fx = getFx();
    const star = ["petals", "rain", "lightning", "warp", "ink", "fireworks", "embers", "aurora", "bars", "wave", "shockwave", "wash", "edge"].find((id) => fx.on.includes(id));
    const color = (L.COLORS[fx.color] || L.COLORS.album).label;
    if (!star) return "My look";
    return fx.color === "album" ? `${L.EFFECTS[star].label} mix` : `${color} ${L.EFFECTS[star].label.toLowerCase()}`;
  }

  // ---------- the little screen ----------
  let canvas = h("canvas", { "aria-hidden": "true" });
  const lyBox = h("div", { class: "st-line", "aria-hidden": "true" });
  const nowName = h("span", { class: "st-now" });
  const offNote = h("span", { class: "st-offnote" }, "Effects are off on your desktop");
  const screenEl = h("div", { class: "st-screen", role: "img", "aria-label": "Preview of your look" }, h("div", { class: "st-wall" }), canvas, h("div", { class: "st-ly" }, lyBox), offNote, nowName);

  let fx = null;
  let fxFailed = false;
  let raf = 0;
  let ghost = null; // a look being hovered: shown on the little screen only
  let live = null;
  let liveAt = 0;
  let shownFx = "";
  let retireTimer = null;
  let autoTurn = 0;

  g.on("audio", (a) => {
    if (!raf) return;
    if (live && live.beat) a = { ...a, beat: true }; // keep a beat that hasn't been drawn yet
    live = { ...a };
    liveAt = performance.now();
  });

  function fitScreen() {
    const w = screenEl.clientWidth, hh = screenEl.clientHeight;
    if (!w || !hh) return;
    zoom = w / 1080; // drawn like a real 1080 px wide screen, then shrunk
    if (hh < w) zoom = w / 1240;
    if (fx) fx.resize(w / zoom, hh / zoom, zoom * Math.min(2, devicePixelRatio || 1));
    styleLyric();
  }
  let zoom = 0.4;

  function startFx() {
    if (fx || fxFailed || !window.FX) return;
    try {
      fx = FX.create(canvas, { maxFps: 60 });
    } catch (e) {
      fx = null;
    }
    fxFailed = !fx;
    shownFx = "";
    screenEl.classList.toggle("no-fx", fxFailed);
  }
  function stopFx() {
    if (!fx) return;
    try { fx.destroy(); } catch (e) { /* already gone */ }
    fx = null;
    const fresh = canvas.cloneNode(false); // a used canvas can't be started again
    canvas.replaceWith(fresh);
    canvas = fresh;
  }

  function paintFx() {
    if (!fx) return;
    const f = ghost ? ghost.fx : getFx();
    let { on, strength } = f;
    if (f.auto && !ghost) {
      // The mix Auto VJ picks for this song; with nothing playing it walks through a few.
      const track = S.state && S.state.track;
      if (FX.autoMix) {
        const mix = FX.autoMix(track ? track.uri : "demo" + autoTurn);
        on = [...mix.on, ...mix.loud, ...f.on.filter((id) => id === "covers" || id === "card")];
      } else on = Object.values(L.VIBES)[autoTurn % 9].on;
    }
    const colors = resolve(f.color);
    const key = JSON.stringify([on, strength, colors]);
    if (key === shownFx) return;
    shownFx = key;
    fx.set({ on, strength });
    fx.colors(colors);
  }
  function resolve(color) {
    const own = L.COLORS[color] && L.COLORS[color].list;
    if (window.FX && FX.resolveColors) return FX.resolveColors(color);
    return own || GP.palette();
  }

  let lastAuto = 0;
  let lastFrame = 0;
  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (t - lastFrame < 13.5) return; // 60 a second is plenty on fast monitors
    lastFrame = t;
    if (fx) {
      if (t - lastAuto > 7000) {
        lastAuto = t;
        autoTurn++;
        if (getFx().auto) paintFx();
      }
      const fresh = live && t - liveAt < 250;
      const a = fresh ? live : FX.simulate(t);
      fx.frame(a, t);
      if (fresh) live.beat = live.drop = false; // each beat counts once
      tickLyric(a, t);
    } else tickLyric(null, t);
  }
  function run() {
    const want = isOpen() && !document.hidden;
    root.classList.toggle("live", want);
    if (want && !raf) {
      clearTimeout(retireTimer);
      retireTimer = null;
      startFx();
      fitScreen();
      paintFx();
      raf = requestAnimationFrame(frame);
    } else if (!want && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
      live = null;
      // Give the graphics memory back if the studio stays closed.
      retireTimer = setTimeout(stopFx, 20000);
    }
  }

  function showOff(id) {
    if (!fx || !raf) return;
    fx.trigger("effect", { id, ...songCard() });
  }

  // Title, artist and cover for the cover burst and the song intro.
  const cover = new Image();
  function songCard() {
    const t = S.state && S.state.track;
    const card = t ? { title: t.name, artist: t.artist } : {};
    if (cover.src && cover.complete && cover.naturalWidth) card.image = cover;
    return card;
  }
  let introFor = null;
  cover.onload = () => {
    const uri = S.state && S.state.track && S.state.track.uri;
    if (fx && raf && introFor && uri !== introFor) fx.trigger("song", songCard());
    introFor = uri;
  };
  const loadCover = () => { if (S.art && S.art.dataUrl) cover.src = S.art.dataUrl; };
  GP.on("art", loadCover);
  loadCover(); // the first one may have arrived before this file ran

  // ---------- the lyric on the little screen ----------
  // The real line when a song is being sung, otherwise a few samples going round.
  const SAMPLES = ["Your lyrics look like this", "Sing it like you mean it", "All the lights are dancing"];
  const SAMPLE_MS = 3600;
  const lyLine = GP.lyricLine ? GP.lyricLine(lyBox) : null;
  let shownLine = null;
  let lyStyle = "";
  let sampleAt = 0;
  let again = false;

  // Plays the line's entrance again, so you can see what you chose.
  function replay() { again = true; }

  function styleLyric() {
    const style = ghost ? { ...getLyrics(), ...only({ ...LYRIC_BASE, ...ghost.lyrics }, VIBE_LYRICS) } : getLyrics();
    const scale = Math.max(0.4, zoom * 1.15);
    const room = screenEl.clientHeight * 0.68;
    const key = JSON.stringify([style, scale, room, GP.palette()]);
    if (key === lyStyle) return;
    lyStyle = key;
    screenEl.dataset.place = style.place;
    if (lyLine) lyLine.style(style, scale, { maxHeight: room });
    else GP.applyLyricStyle(lyBox, style, scale);
  }
  function tickLyric(audio, t) {
    const real = GP.playing() && GP.lyrics ? GP.lyrics.current() : null;
    const sung = real && !real.gap && real.text ? real : null;
    if (!sung && t - sampleAt > SAMPLE_MS * SAMPLES.length) sampleAt = t;
    const n = Math.floor((t - sampleAt) / SAMPLE_MS);
    const now = sung || SAMPLES[n];
    let at = sung ? GP.position() - sung.start : (t - sampleAt) % SAMPLE_MS;
    if (now !== shownLine || again) {
      if (again && !sung) {
        sampleAt = t - n * SAMPLE_MS; // start this sample over
        at = 0;
      }
      if (lyLine) lyLine.show(sung ? sung.text : now, { duration: sung ? sung.end - sung.start : SAMPLE_MS, elapsed: Math.max(0, at), replace: again || !shownLine });
      else lyBox.replaceChildren(h("div", { class: "line cur" }, sung ? sung.text : now));
      shownLine = now;
      again = false;
    }
    if (!lyLine) return;
    lyLine.beat(audio ? audio.pulse : 0);
    lyLine.tick(t, at);
  }

  // ---------- hovering a card shows it on the little screen first ----------
  let hoverTimer = null;
  function peek(look) {
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      if (same(ghost, look)) return;
      ghost = look;
      paintFx();
      styleLyric();
      replay();
      renderName();
    }, look ? 160 : 90);
  }
  const peekable = (el, make) => {
    el.addEventListener("pointerenter", () => peek(make()));
    el.addEventListener("pointerleave", () => peek(null));
  };
  const asGhost = (label, v) => ({ label, fx: { strength: v.strength, color: v.color, on: v.on, auto: false }, lyrics: v.lyrics });

  // ---------- building blocks ----------
  const label = (text, extra) => h("div", { class: "st-label" }, h("span", {}, text), extra);
  function toggle(text, hint, onChange) {
    const el = h("button", { class: "st-switch", type: "button", role: "switch" }, h("span", { class: "st-switch-text" }, h("b", {}, text), h("small", {}, hint)), h("i", { "aria-hidden": "true" }));
    el.onclick = () => onChange(el.getAttribute("aria-checked") !== "true");
    return el;
  }
  const setToggle = (el, on) => { el.classList.toggle("on", on); el.setAttribute("aria-checked", String(on)); };
  function slider(name, min, max, onInput) {
    const input = h("input", { type: "range", min, max, "aria-label": name });
    const out = h("b", { class: "st-num" });
    input.oninput = () => onInput(Number(input.value));
    return { el: h("div", { class: "st-slide" }, input, out), set(v, text) {
      if (Number(input.value) !== v) input.value = v;
      out.textContent = text;
      input.setAttribute("aria-valuetext", text);
      input.style.setProperty("--fill", ((v - min) / (max - min)) * 100 + "%");
    } };
  }
  // A row of buttons where one is chosen.
  function choices(name, cls, items, onPick, decorate) {
    const el = h("div", { class: "st-choices " + cls, role: "group", "aria-label": name });
    const buttons = new Map();
    for (const [id, item] of Object.entries(items)) {
      const b = h("button", { type: "button", class: "st-choice", title: item.hint || "" }, h("span", {}, item.label));
      if (decorate) decorate(b, id, item);
      b.onclick = () => onPick(id);
      buttons.set(id, b);
      el.append(b);
    }
    return { el, set: (id) => buttons.forEach((b, k) => press(b, k === id)) };
  }

  // ---------- tab 1: vibes ----------
  const art = (id) => h("span", { class: "st-art art-" + id, "aria-hidden": "true" }, h("i"), h("i"), h("i"));
  const vibeCards = new Map();
  const vibeGrid = h("div", { class: "st-vibes" });
  const surpriseBtn = h("button", { type: "button", class: "st-card st-surprise", onclick: surprise }, art("surprise"),
    h("span", { class: "st-dice", svg: svg(I.dice) }), h("span", { class: "st-card-name" }, h("b", {}, "Surprise me"), h("small", {}, "A fresh mix every time")));
  vibeGrid.append(surpriseBtn);
  for (const [id, v] of Object.entries(L.VIBES)) {
    const el = h("button", { type: "button", class: "st-card" }, art(id), h("span", { class: "st-card-name" }, h("b", {}, v.label)), h("span", { class: "st-tick", svg: svg(I.tick) }));
    el.onclick = () => useLook(id, v);
    peekable(el, () => asGhost(v.label, v));
    vibeCards.set(id, el);
    vibeGrid.append(el);
  }

  const savedGrid = h("div", { class: "st-vibes" });
  const savedCount = h("small", {});
  const saveBtn = h("button", { type: "button", class: "st-pill" }, h("span", { svg: svg(I.plus) }), "Save this look");
  const nameInput = h("input", { type: "text", maxLength: 24, autocomplete: "off", spellcheck: false, "aria-label": "Name for this look" });
  const saveForm = h("form", { class: "st-save" }, nameInput, h("button", { type: "submit", class: "st-pill main" }, "Save"), h("button", { type: "button", class: "st-pill", onclick: () => naming(false) }, "Cancel"));
  const note = h("div", { class: "st-note", role: "status" });
  let noteTimer = null;

  function naming(on) {
    saveForm.classList.toggle("open", on);
    saveBtn.hidden = on;
    if (on) {
      nameInput.value = suggestName().slice(0, 24);
      nameInput.focus();
      nameInput.select();
      saveForm.scrollIntoView({ block: "nearest" });
    } else if (saveForm.contains(document.activeElement)) saveBtn.focus();
  }
  function say(text, undo) {
    clearTimeout(noteTimer);
    note.replaceChildren(h("span", {}, text));
    if (undo) note.append(h("button", { type: "button", class: "st-pill", onclick: () => { undo(); say("Back again"); } }, "Undo"));
    note.classList.add("show");
    noteTimer = setTimeout(() => { note.classList.remove("show"); note.replaceChildren(); }, undo ? 7000 : 2500);
  }
  saveBtn.onclick = () => naming(true);
  saveForm.onsubmit = (e) => {
    e.preventDefault();
    const list = getSaved();
    if (list.length >= MAX_SAVED) return;
    const base = nameInput.value.trim() || suggestName();
    let name = base;
    for (let n = 2; list.some((l) => l.name.toLowerCase() === name.toLowerCase()); n++) name = `${base} ${n}`;
    const f = getFx();
    const id = Date.now().toString(36);
    put("savedLooks", [...list, { id, name, fx: only(f, ["strength", "color", "auto", "on"]), lyrics: only(getLyrics(), VIBE_LYRICS) }]);
    put("fx", { ...f, vibe: "saved:" + id });
    naming(false);
    say(`Saved “${name}”`);
  };
  nameInput.onkeydown = (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault(); // only closes the name box, not the studio
    e.stopPropagation();
    naming(false);
  };

  let savedKey = "";
  function renderSaved(vibe) {
    const list = getSaved();
    const key = JSON.stringify(list) + GP.palette();
    if (key !== savedKey) {
      savedKey = key;
      savedGrid.replaceChildren(...list.map((look) => {
        const f = { ...L.FX_DEFAULTS, ...look.fx };
        const v = { ...f, lyrics: look.lyrics };
        const colors = (L.COLORS[f.color] && L.COLORS[f.color].list) || GP.palette();
        const icons = h("span", { class: "st-mini-icons", "aria-hidden": "true", svg: f.on.filter((id) => ICONS[id] && id !== "card" && id !== "covers").slice(0, 3).map((id) => svg(ICONS[id])).join("") });
        const pic = art("saved");
        pic.style.setProperty("--g", `linear-gradient(125deg, ${[...colors, colors[0]].join(", ")})`);
        const open = h("button", { type: "button", class: "st-card", onclick: () => useLook("saved:" + look.id, v) }, pic, icons, h("span", { class: "st-card-name" }, h("b", {}, look.name)), h("span", { class: "st-tick", svg: svg(I.tick) }));
        open.dataset.id = look.id;
        peekable(open, () => asGhost(look.name, v));
        const del = h("button", { type: "button", class: "st-del", title: "Delete", "aria-label": `Delete ${look.name}`, svg: svg(I.x) });
        del.onclick = () => {
          const at = getSaved().findIndex((l) => l.id === look.id);
          peek(null);
          put("savedLooks", getSaved().filter((l) => l.id !== look.id));
          if (getFx().vibe === "saved:" + look.id) setFx({});
          saveBtn.focus({ preventScroll: true });
          say(`Deleted “${look.name}”`, () => {
            const now = getSaved().slice();
            now.splice(at, 0, look);
            put("savedLooks", now.slice(0, MAX_SAVED));
          });
        };
        return h("div", { class: "st-saved" }, open, del);
      }));
    }
    for (const el of savedGrid.querySelectorAll("[data-id]")) press(el, vibe === "saved:" + el.dataset.id);
    const full = list.length >= MAX_SAVED;
    saveBtn.disabled = full;
    savedCount.textContent = full ? "That's all 12. Delete one to save another." : list.length ? `${list.length} of ${MAX_SAVED}` : "Like what you see? Keep it.";
  }

  const vibesTab = [vibeGrid, h("div", { class: "st-label st-saved-head" }, h("span", {}, "Your looks"), savedCount, saveBtn), saveForm, savedGrid];

  // ---------- tab 2: effects ----------
  const fxSwitch = toggle("On your desktop", "Turn all effects on or off", (on) => put("glow", on));
  const autoSwitch = toggle("Auto VJ", "A new mix for every song", (on) => setFx({ auto: on, vibe: getFx().vibe }));
  const strength = slider("Strength", 0, 100, (v) => setFx({ strength: v }));
  const colors = choices("Colours", "st-colors", L.COLORS, (id) => setFx({ color: id }), (b, id, c) => {
    const dot = h("i", { "aria-hidden": "true" });
    if (c.list) dot.style.background = `linear-gradient(120deg, ${c.list.join(", ")})`;
    b.prepend(dot);
  });
  const fxTiles = new Map();
  const fxGrid = h("div", { class: "st-effects", role: "group", "aria-label": "Effects" });
  const fxCount = h("small", {});
  for (const [id, e] of Object.entries(L.EFFECTS)) {
    const b = h("button", { type: "button", class: "st-effect" }, h("span", { class: "st-icon", svg: svg(ICONS[id] || ICONS.shockwave) }), h("span", { class: "st-effect-text" }, h("b", {}, e.label), h("small", {}, e.hint)));
    b.onclick = () => {
      const f = getFx();
      const on = !f.on.includes(id);
      // Keep the catalogue's order, so the same choices always give the same list.
      setFx({ auto: false, on: Object.keys(L.EFFECTS).filter((k) => (k === id ? on : f.on.includes(k))) });
      if (on) showOff(id);
    };
    let wait = null;
    b.addEventListener("pointerenter", () => (wait = setTimeout(() => showOff(id), 220)));
    b.addEventListener("pointerleave", () => clearTimeout(wait));
    b.addEventListener("click", () => clearTimeout(wait));
    fxTiles.set(id, b);
    fxGrid.append(b);
  }
  const effectsTab = [h("div", { class: "st-pair" }, fxSwitch, autoSwitch), label("Strength"), strength.el, label("Colours"), colors.el, label("Effects", fxCount), fxGrid];

  // ---------- tab 3: lyrics ----------
  const lySwitch = toggle("Lyrics on your desktop", "Shown over everything while a song plays", (on) => put("lyrics", on));
  const size = slider("Lyric size", 22, 96, (v) => setLyrics({ size: v }));
  const fonts = choices("Font", "st-fonts", GP.LYRIC_FONTS, (id) => setLyrics({ font: id }), (b, id, f) => (b.style.fontFamily = f.css));
  const styles = choices("Style", "", Object.fromEntries(Object.entries(GP.LYRIC_EFFECTS).map(([k, v]) => [k, { label: v }])), (id) => setLyrics({ effect: id }), (b, id) => b.firstChild.classList.add("sty-" + id));
  const modes = choices("Movement", "st-modes", L.LYRIC_MODES, (id) => setLyrics({ mode: id }), (b, id, m) => b.append(h("small", {}, m.hint)));
  const entrances = choices("Entrance", "", L.LYRIC_ENTRANCES, (id) => { setLyrics({ entrance: id }); replay(); });
  const places = choices("Place", "st-places", L.LYRIC_PLACES, (id) => setLyrics({ place: id }), (b, id) => b.prepend(h("i", { class: "at-" + id, "aria-hidden": "true" })));
  const swatchBox = h("div", { class: "swatches", role: "group", "aria-label": "Lyric colour" });
  const swatchButtons = new Map();
  for (const [color, name] of [["album", "Match the album cover"], ...Object.entries(SWATCHES)]) {
    const b = h("button", { type: "button", class: "swatch" + (color === "album" ? " album" : ""), title: name, "aria-label": name, onclick: () => setLyrics({ color }) });
    if (color !== "album") b.style.background = color;
    swatchButtons.set(color, b);
    swatchBox.append(b);
  }
  const custom = h("input", { type: "color", "aria-label": "Any other colour", oninput: (e) => setLyrics({ color: e.target.value }) });
  const customWrap = h("label", { class: "swatch custom", title: "Any other colour" }, custom);
  swatchBox.append(customWrap);

  const delayText = h("b", { class: "st-delay", role: "status" });
  const nudge = (ms) => put("lyricsDelay", Math.max(-5000, Math.min(5000, (get("lyricsDelay") || 0) + ms)));
  const timing = h("div", { class: "st-timing" }, h("button", { type: "button", class: "st-pill", onclick: () => nudge(-250) }, "Earlier"), delayText, h("button", { type: "button", class: "st-pill", onclick: () => nudge(250) }, "Later"));
  const reset = h("button", { type: "button", class: "st-pill st-reset", onclick: () => { setLyrics({ ...LYRIC_BASE }); put("lyricsDelay", 0); replay(); } }, "Back to the default lyrics");
  const lyricsTab = [lySwitch, label("Size"), size.el, label("Font"), fonts.el, label("Style"), styles.el, label("Colour"), swatchBox, label("Movement"), modes.el, label("Entrance"), entrances.el, label("Place on screen"), places.el, label("Timing"), timing, reset];

  // ---------- tabs ----------
  const TABS = { vibes: ["Vibes", vibesTab], effects: ["Effects", effectsTab], lyrics: ["Lyrics", lyricsTab] };
  const tabBar = h("div", { class: "st-tabs", role: "tablist", "aria-label": "Look studio" });
  const panels = h("div", { class: "st-panels" });
  let tab = "vibes";
  for (const [id, [name, kids]] of Object.entries(TABS)) {
    tabBar.append(h("button", { type: "button", role: "tab", id: "stTab-" + id, "aria-controls": "stPanel-" + id, onclick: () => openTab(id) }, name));
    panels.append(h("div", { class: "st-panel", role: "tabpanel", id: "stPanel-" + id, "aria-labelledby": "stTab-" + id }, ...kids));
  }
  function openTab(id, focus) {
    tab = id;
    peek(null);
    for (const k of Object.keys(TABS)) {
      const t = tabBar.querySelector("#stTab-" + k), on = k === id;
      t.classList.toggle("on", on);
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
      panels.querySelector("#stPanel-" + k).hidden = !on;
    }
  }
  tabBar.onkeydown = (e) => {
    const ids = Object.keys(TABS), at = ids.indexOf(tab);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: ids.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    openTab(ids[(to + ids.length) % ids.length], true);
  };
  // Keys used in here shouldn't also play, skip or change the volume. Escape still closes the studio.
  root.addEventListener("keydown", (e) => { if (e.key !== "Escape" && e.key !== "Tab") e.stopPropagation(); });

  root.append(h("div", { class: "st-stage" }, screenEl), h("div", { class: "st-side" }, tabBar, panels, note));
  openTab("vibes");

  // ---------- showing the current choices ----------
  function lookName() {
    const f = getFx();
    if (f.auto) return "Auto VJ";
    if (L.VIBES[f.vibe]) return L.VIBES[f.vibe].label;
    if (f.vibe === "surprise") return "Surprise mix";
    const saved = getSaved().find((l) => "saved:" + l.id === f.vibe);
    return saved ? saved.name : "Custom";
  }
  function renderName() {
    nowName.textContent = ghost ? `Try: ${ghost.label}` : lookName();
    nowName.classList.toggle("trying", !!ghost);
  }
  function render() {
    if (!isOpen()) return;
    const f = getFx(), ly = getLyrics();
    renderName();
    offNote.classList.toggle("show", !get("glow"));
    vibeCards.forEach((el, id) => press(el, !f.auto && f.vibe === id));
    press(surpriseBtn, !f.auto && f.vibe === "surprise");
    surpriseBtn.removeAttribute("aria-pressed"); // it's an action, not a switch
    renderSaved(f.vibe);

    setToggle(fxSwitch, !!get("glow"));
    setToggle(autoSwitch, !!f.auto);
    strength.set(f.strength, String(f.strength));
    colors.set(f.color);
    fxGrid.classList.toggle("auto", !!f.auto);
    fxTiles.forEach((b, id) => press(b, f.on.includes(id)));
    fxCount.textContent = f.auto ? "Auto VJ is choosing. Tap one to take over." : `${f.on.length} on`;

    setToggle(lySwitch, !!get("lyrics"));
    size.set(ly.size, String(ly.size));
    fonts.set(ly.font);
    styles.set(ly.effect);
    modes.set(ly.mode);
    entrances.set(ly.entrance);
    places.set(ly.place);
    swatchButtons.forEach((b, c) => press(b, c === ly.color));
    const known = swatchButtons.has(ly.color);
    customWrap.classList.toggle("on", !known);
    if (!known && custom.value !== ly.color) custom.value = ly.color;
    const d = get("lyricsDelay") || 0;
    delayText.textContent = d ? `${Math.abs(d) / 1000}s ${d > 0 ? "later" : "earlier"}` : "Normal";

    paintFx();
    styleLyric();
  }

  // ---------- opening and closing ----------
  const isOpen = () => root.classList.contains("open");
  btn.title = "Look studio";
  btn.setAttribute("aria-label", "Look studio: effects and lyrics");
  btn.onclick = (e) => {
    const opening = !isOpen();
    GP.sheet(opening ? "look" : null);
    if (opening && e.detail === 0) openTab(tab, true); // opened with the keyboard
  };
  document.addEventListener("sheet", (e) => {
    const on = e.detail === "look";
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-expanded", String(on));
    g.previewLyrics(on); // shows a sample on the desktop while no song is being sung
    if (on) render();
    else {
      clearTimeout(hoverTimer);
      ghost = null;
      dragging = false;
      if (sendTimer) send();
      naming(false);
      if (root.contains(document.activeElement)) btn.focus();
    }
    run();
  });
  document.addEventListener("visibilitychange", run);
  new ResizeObserver(() => { if (raf) fitScreen(); }).observe(screenEl);
  for (const ev of ["settings", "colors", "art", "state"]) GP.on(ev, render);
})();
