// Look studio: opens from the sparkle button. Choose a vibe, the desktop effects and the lyric look,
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
  const VIBE_FX = ["strength", "color", "auto", "on"]; // what a ready-made vibe sets
  const TUNED = ["custom", ...Object.keys(L.TUNING)]; // fine-tuning: saved looks remember this too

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
    edge: '<rect x="3" y="4" width="18" height="16" rx="4"/><path d="M7 15c2-3 3 1 5-1.5s3-3 5-1"/>',
    aurora: '<path d="M4 18V9c3-5 4 3 8-1s5-3 8-2v9M8 19v-7M12 17v-6M16 19v-8"/>',
    wave: '<path d="M2 12h2.5l2-5 3 11 3-14 3 13 2-5H22"/>',
    bars: '<path d="M5 20v-6M9.7 20V8M14.3 20V4M19 20v-9"/>',
    embers: '<path d="M12 21c-3.5 0-6-2.3-6-5.6C6 11 10.5 9.5 10 4c4 2 8 6 8 11.2 0 3.5-2.5 5.8-6 5.8zM12 21c-1.6-1-2.3-3.6 0-6 2.3 2.4 1.6 5 0 6z"/>',
    fireworks: '<path d="M12 9V3M12 21v-6M9 12H3M21 12h-6M9.9 9.9L6 6M18 18l-3.9-3.9M14.1 9.9L18 6M6 18l3.9-3.9"/>',
    shockwave: '<circle cx="12" cy="12" r="2"/><circle cx="12" cy="12" r="5.5"/><circle cx="12" cy="12" r="9"/>',
    ink: '<path d="M12 3c3.5 4.5 6 7.3 6 11a6 6 0 0 1-12 0c0-3.7 2.5-6.5 6-11zM9.5 14.5a2.6 2.6 0 0 0 2.5 2.6"/>',
    lightning: '<path d="M13.5 2.5L5 13.5h6L10 21.5l9-12h-6.3z"/>',
    warp: '<path d="M12 12L4 4M12 12l9-5M12 12l-9 5M12 12l7 8M12 5V2M12 22v-3M5 12H2M22 12h-3"/>',
    petals: '<circle cx="12" cy="12" r="2"/><path d="M12 10c-3-3-2-7 0-7s3 4 0 7zM14 12c3-3 7-2 7 0s-4 3-7 0zM12 14c3 3 2 7 0 7s-3-4 0-7zM10 12c-3 3-7 2-7 0s4-3 7 0z"/>',
    rain: '<path d="M8 3L5.5 10M14 3l-2.5 7M20 3l-2.5 7M10 13l-1.5 4M16 13l-1.5 4M4 20.5h4M12 20.5h7"/>',
    wash: '<path d="M4 8c2.7-2.6 5.3-2.6 8 0s5.3 2.6 8 0M4 13c2.7-2.6 5.3-2.6 8 0s5.3 2.6 8 0M4 18c2.7-2.6 5.3-2.6 8 0s5.3 2.6 8 0"/>',
    covers: '<path d="M4 4h9l-3 5 4 3-5 8H4zM17 4h3v6l-3.5-1.5zM17.5 13l2.5 1.5V20h-6z"/>',
    card: '<rect x="3" y="6" width="18" height="12" rx="3"/><path d="M7 11h7M7 14.5h4"/>',
    comets: '<circle cx="17" cy="7" r="2.6"/><path d="M14.5 9L4 19.5M13 5.5L5.5 10M18.5 11L14 18.5"/>',
    sparkles: '<path d="M9 4l1.5 4.5L15 10l-4.5 1.5L9 16l-1.5-4.5L3 10l4.5-1.5zM18 14v5M15.5 16.5h5M18.5 4v3M17 5.5h3"/>',
    bokeh: '<circle cx="8.5" cy="9" r="5"/><circle cx="17" cy="14.5" r="3.5"/><circle cx="9" cy="18.5" r="1.8"/><circle cx="17.5" cy="5.5" r="1.8"/>',
    smoke: '<path d="M9 21c-3-2.5-1-5 .5-6.5S11.5 11 9 9 8 4.5 11 3M15.5 21c-2-2-1-3.7.2-5s1.8-3-.2-4.6-1-3.7 1-5.2"/>',
    frames: '<rect x="3" y="4" width="18" height="16" rx="3"/><rect x="7" y="7.5" width="10" height="9" rx="2"/><path d="M10.5 12h3"/>',
    droplets: '<path d="M12 9.5c1.4 1.9 2.5 3.1 2.5 4.6a2.5 2.5 0 0 1-5 0c0-1.5 1.1-2.7 2.5-4.6zM5 8L3.5 6M8 5L7.5 2.7M16 5l.5-2.3M19 8l1.5-2M5.5 14H3M21 14h-2.5"/>',
    confetti: '<path d="M4 20l4.5-11 6.5 6.5zM14 4v2.5M19 9.5h-2.5M18.5 4.5L16 7M20 14.5l-1.5-.8M10 3.5L9.3 5.2"/>',
  };
  const I = {
    dice: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M9 9h.01M15 9h.01M12 12h.01M9 15h.01M15 15h.01" stroke-width="2.6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M7 7l10 10M17 7L7 17"/>',
    tick: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    move: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
    more: '<path d="M8 10l4 4 4-4"/>',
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
    put("fx", { ...getFx(), auto: false, ...only(look, [...VIBE_FX, ...TUNED].filter((k) => look[k] !== undefined)), vibe: id });
    replay();
  }

  // ---------- surprise me ----------
  // One frame, maybe one thing along the bottom and one or two in the air, so it never turns to mush.
  function surprise() {
    const on = [pick(["edge", "edge", "comets", "aurora", "wash"])];
    if (Math.random() < 0.7) on.push(pick(["wave", "bars", "smoke"]));
    const air = pick([["embers"], ["petals"], ["rain"], ["warp"], ["ink"], ["droplets"], ["bokeh", "sparkles"], ["sparkles", "shockwave"], ["droplets", "frames"], ["embers", "fireworks"], ["rain", "lightning"], ["warp", "shockwave"], ["ink", "shockwave"], ["petals", "aurora"], ["bokeh", "frames"], ["shockwave"]]);
    for (const id of air) if (!on.includes(id)) on.push(id);
    if (Math.random() < 0.6) on.push("covers");
    if (Math.random() < 0.4) on.push("confetti");
    on.push("card");
    const last = getFx();
    const color = pick(["album", "album", ...Object.keys(L.COLORS)].filter((c) => c === "album" || (c !== last.color && c !== "custom")));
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
    const star = ["petals", "rain", "lightning", "warp", "ink", "fireworks", "droplets", "smoke", "bokeh", "embers", "sparkles", "comets", "aurora", "bars", "wave", "frames", "shockwave", "wash", "edge"].find((id) => fx.on.includes(id));
    const color = (L.COLORS[fx.color] || L.COLORS.album).label;
    if (!star) return "My look";
    return fx.color === "album" || fx.color === "custom" ? `${L.EFFECTS[star].label} mix` : `${color} ${L.EFFECTS[star].label.toLowerCase()}`;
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
        on = [...mix.on, ...mix.loud, ...f.on.filter((id) => L.EFFECTS[id].group === "song")];
      } else on = Object.values(L.VIBES)[autoTurn % 9].on;
    }
    const colors = FX.resolveColors(f);
    const key = JSON.stringify([f, on, strength, colors]);
    if (key === shownFx) return;
    shownFx = key;
    fx.set({ ...f, on, strength });
    fx.colors(colors);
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
    if (S.art && cover.src && cover.complete && cover.naturalWidth) card.image = cover;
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
  const asGhost = (label, v) => ({ label, fx: { ...getFx(), ...only(v, [...VIBE_FX, ...TUNED].filter((k) => v[k] !== undefined)), auto: false }, lyrics: v.lyrics });

  // ---------- building blocks ----------
  const label = (text, extra) => h("div", { class: "st-label" }, h("span", {}, text), extra);
  function toggle(text, hint, onChange) {
    const el = h("button", { class: "st-switch", type: "button", role: "switch" }, h("span", { class: "st-switch-text" }, h("b", {}, text), h("small", {}, hint)), h("i", { "aria-hidden": "true" }));
    el.onclick = () => onChange(el.getAttribute("aria-checked") !== "true");
    return el;
  }
  const setToggle = (el, on) => { el.classList.toggle("on", on); el.setAttribute("aria-checked", String(on)); };
  // normal: where a double-click puts it back to
  function slider(name, min, max, onInput, normal) {
    const input = h("input", { type: "range", min, max, "aria-label": name });
    if (normal !== undefined) input.ondblclick = () => onInput(normal);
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
    put("savedLooks", [...list, { id, name, fx: only(f, [...VIBE_FX, ...TUNED]), lyrics: only(getLyrics(), VIBE_LYRICS) }]);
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
        const colors = FX.resolveColors(f);
        const icons = h("span", { class: "st-mini-icons", "aria-hidden": "true", svg: f.on.filter((id) => ICONS[id] && L.EFFECTS[id].group !== "song").slice(0, 3).map((id) => svg(ICONS[id])).join("") });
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
  const strength = slider("Strength", 0, 100, (v) => setFx({ strength: v }), 60);
  let customDot = null;
  const colors = choices("Colours", "st-colors", L.COLORS, (id) => setFx({ color: id }), (b, id, c) => {
    const dot = h("i", { "aria-hidden": "true" });
    if (c.list) dot.style.background = `linear-gradient(120deg, ${c.list.join(", ")})`;
    if (id === "custom") customDot = dot;
    b.prepend(dot);
  });
  // Your own three colours, shown once "Your own" is chosen.
  const pickers = ["First", "Second", "Third"].map((name, i) => h("input", { type: "color", "aria-label": `${name} colour`, oninput: (e) => {
    const list = [...getFx().custom];
    list[i] = e.target.value;
    setFx({ custom: list });
  } }));
  const pickerRow = h("div", { class: "st-pickers", role: "group", "aria-label": "Your own colours" }, ...pickers.map((p) => h("label", {}, p)));

  // Fine-tuning, folded away until it's wanted.
  const same100 = (o) => same(o, L.TUNING);
  const percent = (key, name, hint) => {
    const [min, max] = L.RANGES[key];
    const sl = slider(name, min, max, (v) => setFx({ [key]: v, vibe: getFx().vibe }), 100);
    return { key, set: (v) => sl.set(v, v + "%"), el: h("div", { class: "st-tune" }, h("span", {}, name, h("small", {}, hint)), sl.el) };
  };
  const tunes = [
    percent("beat", "Beat", "How hard it reacts"),
    percent("speed", "Speed", "How fast things move"),
    percent("reach", "Edge reach", "How far Liquid edge comes in"),
  ];
  // A little screen whose four sides switch on and off.
  const sideButtons = Object.keys(L.TUNING.sides).map((side) => {
    const b = h("button", { type: "button", class: "side-" + side, title: `Edge light ${{ top: "along the top", right: "on the right", bottom: "along the bottom", left: "on the left" }[side]}` });
    b.setAttribute("aria-label", b.title);
    b.onclick = () => setFx({ sides: { ...L.TUNING.sides, ...getFx().sides, [side]: !getFx().sides[side] }, vibe: getFx().vibe });
    return [side, b];
  });
  const quality = choices("Detail", "", { high: { label: "High" }, light: { label: "Light", hint: "Half the detail, for slower PCs" } }, (id) => put("fxQuality", id));
  const tuneReset = h("button", { type: "button", class: "st-pill", onclick: () => setFx({ ...structuredClone(L.TUNING), vibe: getFx().vibe }) }, "Reset");
  const tuneState = h("small", {});
  const tuneHead = h("button", { type: "button", class: "st-fold", "aria-expanded": "false", onclick: () => fold(tuneBox.hidden) }, h("span", {}, "Fine-tune"), tuneState, h("i", { "aria-hidden": "true", svg: svg(I.more) }));
  const tuneBox = h("div", { class: "st-tunes", hidden: true },
    ...tunes.map((t) => t.el),
    h("div", { class: "st-tune" }, h("span", {}, "Edge sides", h("small", {}, "Click a side")), h("div", { class: "st-sides", role: "group", "aria-label": "Edge sides" }, ...sideButtons.map(([, b]) => b))),
    h("div", { class: "st-tune" }, h("span", {}, "Detail", h("small", {}, "Light suits slower PCs")), quality.el),
    h("div", { class: "st-tune-foot" }, h("small", {}, "Double-click a slider to put it back."), tuneReset));
  function fold(open) {
    tuneBox.hidden = !open;
    tuneHead.setAttribute("aria-expanded", String(open));
    tuneHead.classList.toggle("open", open);
  }

  const fxTiles = new Map();
  const fxCount = h("small", {});
  const fxGrid = h("div", { class: "st-effect-groups" });
  for (const [group, title] of Object.entries(L.GROUPS)) {
    const grid = h("div", { class: "st-effects", role: "group", "aria-label": title });
    fxGrid.append(h("div", { class: "st-group" }, title), grid);
    for (const [id, e] of Object.entries(L.EFFECTS)) {
      if (e.group !== group) continue;
      const b = h("button", { type: "button", class: "st-effect-main" }, h("span", { class: "st-icon", svg: svg(ICONS[id]) }), h("span", { class: "st-effect-text" }, h("b", {}, e.label), h("small", {}, e.hint)));
      b.onclick = () => {
        const f = getFx();
        const on = !f.on.includes(id);
        // Keep the catalogue's order, so the same choices always give the same list.
        setFx({ auto: false, on: Object.keys(L.EFFECTS).filter((k) => (k === id ? on : f.on.includes(k))) });
        if (on) showOff(id);
      };
      // How much of it: a slim slider that shows while the effect is on.
      const [min, max] = L.RANGES.amt;
      const much = id === "covers" || id === "card" ? null : h("input", { type: "range", class: "st-amt", min, max, "aria-label": `How much ${e.label.toLowerCase()}` });
      const setMuch = (v) => {
        const { [id]: _old, ...amt } = getFx().amt;
        setFx({ amt: v === 100 ? amt : { ...amt, [id]: v }, vibe: getFx().vibe });
      };
      if (much) {
        much.oninput = () => setMuch(Number(much.value));
        much.ondblclick = () => setMuch(100);
      }
      const el = h("div", { class: "st-effect" }, b, much);
      let wait = null;
      el.addEventListener("pointerenter", () => (wait = setTimeout(() => showOff(id), 220)));
      el.addEventListener("pointerleave", () => clearTimeout(wait));
      el.addEventListener("pointerdown", () => clearTimeout(wait));
      fxTiles.set(id, { el, b, set(on, v) {
        press(b, on);
        el.classList.toggle("on", on);
        if (!much) return;
        if (Number(much.value) !== v) much.value = v;
        much.title = `${v}%`;
        much.setAttribute("aria-valuetext", much.title);
        much.style.setProperty("--fill", ((v - min) / (max - min)) * 100 + "%");
        much.tabIndex = on ? 0 : -1;
      } });
      grid.append(el);
    }
  }
  const effectsTab = [h("div", { class: "st-pair" }, fxSwitch, autoSwitch), label("Strength"), strength.el, label("Colours"), colors.el, pickerRow, tuneHead, tuneBox, label("Effects", fxCount), fxGrid];

  // ---------- tab 3: lyrics ----------
  const lySwitch = toggle("Lyrics on your desktop", "Shown over everything while a song plays", (on) => put("lyrics", on));
  const size = slider("Lyric size", ...L.LYRIC_SIZE, (v) => setLyrics({ size: v }), LYRIC_BASE.size);
  const fonts = choices("Font", "st-fonts", GP.LYRIC_FONTS, (id) => setLyrics({ font: id }), (b, id, f) => Object.assign(b.style, { fontFamily: f.css, fontStyle: f.slant || "" }));
  const styles = choices("Style", "", Object.fromEntries(Object.entries(GP.LYRIC_EFFECTS).map(([k, v]) => [k, { label: v }])), (id) => setLyrics({ effect: id }), (b, id) => b.firstChild.classList.add("sty-" + id));
  const modes = choices("Movement", "st-modes", L.LYRIC_MODES, (id) => setLyrics({ mode: id }), (b, id, m) => b.append(h("small", {}, m.hint)));
  const entrances = choices("Entrance", "", L.LYRIC_ENTRANCES, (id) => { setLyrics({ entrance: id }); replay(); });
  const places = choices("Place", "st-places", L.LYRIC_PLACES, (id) => {
    if (get("lyricsBox")) put("lyricsBox", null); // back from where they were dragged to
    setLyrics({ place: id });
  }, (b, id) => b.prepend(h("i", { class: "at-" + id, "aria-hidden": "true" })));
  // Anywhere: the lyrics on the desktop get handles, and stay where they're dropped.
  let moving = false;
  const moveText = h("span", {});
  const moveBtn = h("button", { type: "button", class: "st-choice st-anywhere", onclick: () => g.lyricsEdit(!moving) }, h("span", { class: "st-move", svg: svg(I.move) }), moveText);
  places.el.append(moveBtn);
  g.on("lyrics-edit", (on) => {
    moving = !!on;
    render();
  });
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
  const step = (name, ms) => h("button", { type: "button", class: "st-pill", onclick: () => nudge(ms) }, name);
  const timing = h("div", { class: "st-timing" }, step("Earlier", -100), delayText, step("Later", 100));
  const reset = h("button", { type: "button", class: "st-pill st-reset", onclick: () => { setLyrics({ ...LYRIC_BASE }); put("lyricsBox", null); put("lyricsDelay", 0); replay(); } }, "Back to the default lyrics");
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
    pickerRow.hidden = f.color !== "custom";
    pickers.forEach((p, i) => { if (p.value !== f.custom[i]) p.value = f.custom[i]; });
    customDot.style.background = `linear-gradient(120deg, ${f.custom.join(", ")})`;
    fxTiles.forEach((t, id) => t.set(f.on.includes(id), f.amt[id] || 100));
    tunes.forEach((t) => t.set(f[t.key]));
    sideButtons.forEach(([side, b]) => press(b, f.sides[side] !== false));
    quality.set(get("fxQuality") || "high");
    const tuned = !same100(only(f, Object.keys(L.TUNING)));
    tuneState.textContent = tuned ? "Changed" : "Beat, speed, edges, detail";
    tuneReset.disabled = !tuned;
    fxCount.textContent = f.auto ? "Auto VJ is choosing. Tap one to take over." : `${f.on.length} on`;

    setToggle(lySwitch, !!get("lyrics"));
    size.set(ly.size, String(ly.size));
    fonts.set(ly.font);
    styles.set(ly.effect);
    modes.set(ly.mode);
    entrances.set(ly.entrance);
    const box = !!get("lyricsBox");
    places.set(box ? "" : ly.place);
    press(moveBtn, box || moving);
    moveText.textContent = moving ? "Done" : "Drag it anywhere";
    swatchButtons.forEach((b, c) => press(b, c === ly.color));
    const known = swatchButtons.has(ly.color);
    customWrap.classList.toggle("on", !known);
    if (!known && custom.value !== ly.color) custom.value = ly.color;
    const d = get("lyricsDelay") || 0;
    delayText.textContent = d ? `${Math.abs(d) / 1000} s ${d > 0 ? "later" : "earlier"}` : "On time";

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
      if (moving) g.lyricsEdit(false);
      naming(false);
      if (root.contains(document.activeElement)) btn.focus();
    }
    run();
  });
  document.addEventListener("visibilitychange", () => {
    g.previewLyrics(isOpen() && !document.hidden); // no sample left behind when the player is hidden
    run();
  });
  new ResizeObserver(() => { if (raf) fitScreen(); }).observe(screenEl);
  for (const ev of ["settings", "colors", "art", "state"]) GP.on(ev, render);
})();
