// The stage: a full-screen music show. Follows the song and the sound, picks the scene
// (stage-scenes.js draws it), and shows the lyrics, the song and the controls on top.
(function () {
  const S = GP.S, g = window.glass, body = document.body;
  const $ = (id) => document.getElementById(id);
  const calmMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const SCENES = window.StageGL ? StageGL.SCENES : [];
  const isScene = (id) => SCENES.some((s) => s.id === id);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const opt = (key, fallback) => (S.settings && S.settings[key] !== undefined && S.settings[key] !== null ? S.settings[key] : fallback);

  // ---------- picture ----------
  let gl = null;
  try { gl = window.StageGL ? StageGL.create($("show")) : null; } catch (e) { console.warn("Stage: " + e.message); }
  // If the graphics card resets, show the plain picture until it's back, without the scene that may have upset it.
  let losses = 0;
  const bad = new Set();
  if (gl) {
    gl.onLost = () => {
      losses++;
      if (scene && performance.now() - sceneSince < 5000) bad.add(scene);
      body.classList.add("starting", "no-gl");
    };
    gl.onBack = () => {
      if (losses > 4) return;
      body.classList.remove("no-gl");
      if (bad.has(scene)) nextAuto(true); else showScene(scene, true);
    };
  }
  body.classList.toggle("no-gl", !gl);

  let auto = true, scene = null, sceneSince = 0, bag = [], loaded = false;
  function showScene(id, now) {
    if (!gl || !isScene(id)) return;
    scene = id;
    sceneSince = performance.now();
    gl.setScene(id, now);
    markScene();
  }
  // Auto goes through all the scenes in a shuffled order before any comes back.
  function nextAuto(now) {
    if (!bag.length) {
      bag = SCENES.map((s) => s.id);
      for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
    }
    let id = bag.pop();
    if (id === scene) id = bag.length ? bag.pop() : SCENES[(SCENES.findIndex((s) => s.id === id) + 1) % SCENES.length].id;
    if (gl && (gl.failed(id) || bad.has(id)) && bag.length) return nextAuto(now);
    showScene(id, now);
  }
  function choose(id, tell) {
    auto = id === "auto";
    if (auto) nextAuto(); else showScene(id);
    g.setSetting("stageScene", id);
    markScene();
    if (tell) toast(auto ? "Auto" : SCENES.find((s) => s.id === id).label);
  }

  // ---------- sound ----------
  // What the picture follows: everything glides, so nothing jumps even though sound arrives 30 times a second.
  const a = { time: 0, travel: 0, level: 0, bass: 0, mid: 0, treble: 0, kick: 0, drop: 0, motion: 1, bins: new Float32Array(48) };
  const quiet = { level: 0, bass: 0, mid: 0, treble: 0, pulse: 0, beat: false, drop: false, bins: new Array(48).fill(0), wave: new Array(96).fill(0) };
  const soft = { ...quiet, bins: new Array(48).fill(0), wave: new Array(96).fill(0) };
  const forFx = {};
  let raw = null, rawAt = -1e9, beatNow = false, dropNow = false, kickEnv = 0, dropEnv = 0, lastDrop = -1e9, lastBeat = -1e9, rush = 0, life = 0;
  function sound(f) {
    if (!f || !f.bins) return;
    raw = f; rawAt = performance.now();
    if (f.beat) beatNow = true;
    if (f.drop) dropNow = true;
  }
  // No sound data (the PC wouldn't share it): a slow swell so the show still breathes.
  function breathe(t) {
    const s = 0.5 + 0.5 * Math.sin(t * 0.7);
    soft.level = 0.35 + 0.15 * s; soft.bass = 0.25 + 0.2 * s; soft.mid = 0.3 + 0.1 * Math.sin(t * 0.9 + 1); soft.treble = 0.25 + 0.1 * Math.sin(t * 1.3);
    for (let i = 0; i < 48; i++) soft.bins[i] = 0.3 + 0.18 * Math.sin(t * 0.8 + i * 0.35) + 0.12 * Math.sin(t * 1.3 - i * 0.6);
    for (let i = 0; i < 96; i++) soft.wave[i] = Math.sin(i * 0.2 + t * 2) * 0.2 * Math.sin((i / 95) * Math.PI);
    return soft;
  }
  const glide = (v, to, up, down, dt) => v + (to - v) * (1 - Math.exp(-dt * (to > v ? up : down)));
  function follow(now, dt) {
    const playing = GP.playing(), live = now - rawAt < 700;
    const f = !playing ? quiet : live ? raw : breathe(now / 1000);
    life = glide(life, playing ? 1 : 0, 1.6, 1.1, dt);
    // Beats faster than three a second blend together instead of flickering.
    if (beatNow) { rush = now - lastBeat < 340 ? Math.min(1, rush + 0.35) : Math.max(0, rush - 0.35); lastBeat = now; }
    const ease = 1 - 0.65 * rush;
    if (beatNow && playing) kickEnv = Math.max(kickEnv, (0.55 + 0.45 * clamp(f.pulse || 0, 0, 1)) * ease);
    if (dropNow && playing && now - lastDrop > 6000) {
      lastDrop = now; dropEnv = 1;
      if (auto && loaded && now - sceneSince > 25000) nextAuto();
    }
    kickEnv *= Math.exp(-dt * 4.2);
    dropEnv = Math.max(0, dropEnv - dt / 4.5);
    a.kick = glide(a.kick, kickEnv, 20, 14, dt);
    a.drop = glide(a.drop, dropEnv * dropEnv * (3 - 2 * dropEnv), 3.2, 3.2, dt);
    a.level = glide(a.level, f.level, 8, 3, dt);
    a.bass = glide(a.bass, f.bass, 18 * ease, 5.5 * ease, dt);
    a.mid = glide(a.mid, f.mid, 14, 6, dt);
    a.treble = glide(a.treble, f.treble, 14, 6, dt);
    for (let i = 0; i < 48; i++) a.bins[i] = glide(a.bins[i], clamp(f.bins[i] || 0, 0, 1), 20 * ease, 5.5 * ease, dt);
    // loud or quiet part of the song, for Auto VJ; it has to last a little before it counts
    const l = a.level > (lively ? 0.3 : 0.42); livelyFor = l === lively ? 0 : livelyFor + dt;
    if (livelyFor > 2.5) { lively = l; livelyFor = 0; setFx(); }
    a.motion = calmMotion.matches ? 0.25 : 1;
    const pace = calmMotion.matches ? 0.35 : 1;
    // Paused, the scene drifts slowly instead of freezing.
    a.time += dt * (0.22 + 0.78 * life) * (calmMotion.matches ? 0.6 : 1);
    a.travel += dt * pace * (0.1 + life * (0.45 + 0.9 * a.level + 0.8 * a.bass) + 1.2 * a.drop);
    return f;
  }

  // ---------- effects on top ----------
  let fx = null, fxTried = false, fxRest = 0, fxKey = "", fxColors = "";
  // The stage has its own title, and its picture fills the screen already, so light around the frame would only box it in.
  const SKIP = ["card", "edge", "comets", "frames", "wash"], EASE = 0.6;
  let lively = true, livelyFor = 0;
  function fxOptions() {
    const L = window.LOOKS || { FX_DEFAULTS: { on: [], strength: 60, color: "album" } };
    return { ...L.FX_DEFAULTS, ...(S.settings && S.settings.fx) };
  }
  function setFx() {
    const on = opt("stageFx", true);
    body.classList.toggle("no-fx", !on);
    $("fxBtn").classList.toggle("on", on);
    if (on && !fxTried && window.FX) {
      fxTried = true;
      try { fx = FX.create($("fx"), { scale: 0.75, maxFps: 60 }); if (fx) fx.resize(innerWidth, innerHeight, devicePixelRatio || 1); } catch (e) { fx = null; }
    }
    if (!fx) return;
    const o = fxOptions();
    let ids = o.on;
    if (o.auto && FX.autoMix) { const m = FX.autoMix(song); ids = lively ? m.on.concat(m.loud) : m.on; } // Auto VJ
    ids = on ? ids.filter((id) => !SKIP.includes(id)) : [];
    const key = JSON.stringify([ids, o]);
    try {
      fx.quality(S.settings && S.settings.fxQuality);
      if (key !== fxKey) { fxKey = key; fx.set({ ...o, on: ids, strength: o.strength * EASE }); }
      const list = FX.resolveColors(o), c = list.join();
      if (c !== fxColors) { fxColors = c; fx.colors(list); }
    } catch (e) { fxFailed(e); }
  }
  function fxFailed(e) { console.warn("Stage effects: " + (e && e.message)); fx = null; $("fx").style.display = "none"; }

  // ---------- colours and cover ----------
  const lin = (v) => Math.pow(v, 2.2);
  function hsl(r, g, b) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
    const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l];
  }
  function light(h, s, l) {
    const k = (n) => { const q = (n + h / 30 + 120) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(q - 3, 9 - q, 1)); };
    return [lin(k(0)), lin(k(8)), lin(k(4))];
  }
  const parse = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  let hues = null; // strongest hues of the cover: [[hue, weight]...], or [] for a black and white one
  function readHues(ctx) {
    const px = ctx.getImageData(0, 0, 32, 32).data, w = new Float32Array(36);
    let all = 0;
    for (let i = 0; i < px.length; i += 4) {
      const max = Math.max(px[i], px[i + 1], px[i + 2]), c = max - Math.min(px[i], px[i + 1], px[i + 2]);
      if (c < 28) continue;
      const v = (c / 255) * (0.3 + max / 255); w[Math.floor(hsl(px[i] / 255, px[i + 1] / 255, px[i + 2] / 255)[0] / 10) % 36] += v; all += v;
    }
    if (all < 6) return [];
    return [...w].map((v, i) => [i * 10 + 5, v + 0.5 * (w[(i + 1) % 36] + w[(i + 35) % 36])]).sort((x, y) => y[1] - x[1]);
  }
  const apart = (x, y) => Math.abs(((x - y + 540) % 360) - 180);
  function colours() {
    const [main, second] = GP.palette();
    body.style.setProperty("--c1", main); body.style.setProperty("--c2", second);
    const m = hsl(...parse(main)), n = hsl(...parse(second));
    let list;
    if ((hues && !hues.length) || (!hues && m[1] < 0.15)) list = [light(212, 0.22, 0.66), light(225, 0.3, 0.42), light(32, 0.35, 0.66)]; // silver, for black and white covers
    else {
      const h1 = m[0], found = (hues || []).filter((x) => x[1] > hues[0][1] * 0.12).map((x) => x[0]);
      const h2 = found.find((h) => apart(h, h1) > 34) ?? (n[1] > 0.3 && apart(n[0], h1) > 25 ? n[0] : (h1 + 318) % 360);
      // The third colour is the spark: another hue of the cover, or whichever of cyan, amber and rose stands out most.
      const far = (h) => Math.min(apart(h, h1), apart(h, h2)) + (h === 195 ? 15 : 0);
      const h3 = found.find((h) => apart(h, h1) > 50 && apart(h, h2) > 50) ?? [195, 38, 335].sort((x, y) => far(y) - far(x))[0];
      const s = clamp(m[1], 0.68, 0.86);
      list = [light(h1, s, 0.56), light(h2, s * 0.95, 0.54), light(h3, 0.8, 0.6)];
    }
    if (gl) gl.colors(list);
    setFx();
    lyricLook();
  }
  const square = document.createElement("canvas"); square.width = square.height = 512;
  const sq = square.getContext("2d", { willReadFrequently: false });
  const tiny = document.createElement("canvas"); tiny.width = tiny.height = 32;
  const ti = tiny.getContext("2d", { willReadFrequently: true });
  let artUrl = null, artFor = null, drawn = false;
  // A drawn stand-in, so every scene has something to show without a cover.
  function noCover() {
    const [c1, c2] = GP.palette(), gr = sq.createLinearGradient(0, 0, 512, 512);
    gr.addColorStop(0, c1); gr.addColorStop(1, c2); sq.fillStyle = gr; sq.fillRect(0, 0, 512, 512);
    sq.strokeStyle = "rgba(255,255,255,.85)"; sq.fillStyle = "rgba(255,255,255,.85)"; sq.lineWidth = 22; sq.lineCap = sq.lineJoin = "round";
    sq.beginPath(); sq.moveTo(214, 338); sq.lineTo(214, 176); sq.lineTo(346, 148); sq.lineTo(346, 310); sq.stroke();
    for (const [x, y] of [[180, 340], [312, 312]]) { sq.beginPath(); sq.ellipse(x, y, 42, 33, -0.3, 0, 7); sq.fill(); }
    if (gl) gl.cover(square);
  }
  // Cover burst and confetti, once for each song.
  function songShow(img) {
    const uri = S.art && S.art.uri;
    if (artFor === uri) return;
    const first = artFor === null; artFor = uri;
    const t = S.state && S.state.track;
    if (fx && !first && GP.playing()) try { fx.trigger("song", { image: img, title: t ? t.name : "", artist: t ? t.artist : "" }); } catch (e) { fxFailed(e); }
  }
  function art() {
    const url = S.art && S.art.dataUrl;
    // The next song of the same album: the picture is there already. (If it's still loading, onload does the rest.)
    if (url === artUrl && url) return void ($("cover").src === url && songShow($("cover")));
    if (!url && artUrl === null && drawn) return;
    drawn = true;
    artUrl = url || null;
    $("cover").classList.toggle("on", !!url);
    if (!url) { hues = null; $("plainCover").removeAttribute("src"); noCover(); colours(); return; }
    const img = new Image();
    img.onload = () => {
      if (artUrl !== url) return;
      const w = img.naturalWidth || 300, h = img.naturalHeight || 300, s = Math.min(w, h);
      sq.imageSmoothingQuality = "high"; sq.fillStyle = "#000"; sq.fillRect(0, 0, 512, 512);
      sq.drawImage(img, (w - s) / 2, (h - s) / 2, s, s, 0, 0, 512, 512);
      ti.drawImage(square, 0, 0, 32, 32); hues = readHues(ti);
      if (gl) gl.cover(square);
      $("cover").src = $("plainCover").src = url;
      colours();
      songShow(img);
    };
    img.onerror = () => { if (artUrl === url) { hues = null; $("cover").classList.remove("on"); noCover(); colours(); } };
    img.src = url;
  }

  // ---------- song ----------
  let song = null, introTimer = 0, barAt = -1, secs = -1;
  function intro(t) {
    clearTimeout(introTimer);
    const n = t.name.length;
    $("introTitle").textContent = t.name; $("introArtist").textContent = t.artist || "";
    $("intro").style.setProperty("--big", n < 14 ? 150 : n < 28 ? 120 : n < 50 ? 92 : 70);
    body.classList.remove("in-intro"); void body.offsetWidth; body.classList.add("in-intro");
    introTimer = setTimeout(() => body.classList.remove("in-intro"), 3600);
  }
  function state() {
    const st = S.state, t = st && st.track, playing = GP.playing();
    body.classList.toggle("paused", !playing);
    body.classList.toggle("nothing", !t);
    const uri = t ? t.uri || t.name : null;
    if (uri !== song || !t) {
      const had = song; song = uri;
      $("title").textContent = t ? t.name : "Nothing playing";
      $("artist").textContent = t ? t.artist || "" : "Press play in Spotify and the show starts";
      secs = barAt = -1; shown = null; if (line) line.clear();
      if (t && playing) intro(t); else { clearTimeout(introTimer); body.classList.remove("in-intro"); }
      if (had && t && auto && loaded) nextAuto();
      setFx();
    }
    $("end").textContent = GP.fmt(st && st.duration);
    wake();
  }
  function progress() {
    const st = S.state; if (!st) return;
    const p = GP.position(), at = st.duration ? Math.round((p / st.duration) * 2000) : 0, s = Math.floor(p / 1000);
    if (at !== barAt) { barAt = at; $("bar").style.transform = `scaleX(${at / 2000})`; }
    if (s !== secs) { secs = s; $("now").textContent = GP.fmt(p); }
  }

  // ---------- lyrics ----------
  const lyr = $("lyr"), line = GP.lyricLine ? GP.lyricLine($("cur")) : null;
  let shown = null;
  function lyricLook() {
    const style = S.settings && S.settings.lyricsStyle;
    // Big on a stage: about twice the desktop size, growing with the screen.
    const scale = (Math.min(innerWidth, innerHeight) / 1080) * (innerWidth > innerHeight ? 1.5 : 1.9);
    const s = GP.applyLyricStyle(lyr, style, scale) || { place: style && style.place };
    lyr.classList.toggle("top", s.place === "top"); lyr.classList.toggle("middle", s.place === "middle");
    if (line) line.style(style, scale, { maxHeight: innerHeight * 0.36 });
  }
  function place(el, text) { el.textContent = text || ""; el.classList.remove("move"); void el.offsetWidth; el.classList.add("move"); }
  function lyrics(t) {
    const on = opt("stageLyrics", true) && !body.classList.contains("bare") && !body.classList.contains("in-intro");
    const now = on && line && GP.lyrics ? GP.lyrics.current() : null, real = now && now.end !== Infinity ? now : null;
    lyr.classList.toggle("hidden", !real);
    if (!real) return;
    const at = GP.position() - real.start;
    if (real !== shown) {
      const fresh = !shown; shown = real;
      place($("prev"), real.prev); place($("next"), real.next);
      line.show(real.text, { duration: real.end - real.start, elapsed: Math.max(0, at), replace: fresh });
    }
    line.beat(calmMotion.matches ? 0 : a.kick);
    line.tick(t, at);
  }

  // ---------- controls ----------
  const buttons = {};
  function button(id, label, key) {
    const b = document.createElement("button"), k = document.createElement("b"); k.textContent = key;
    b.append(k, label); b.onclick = () => choose(id); $("scenes").append((buttons[id] = b));
  }
  button("auto", "Auto", "0"); SCENES.forEach((s, i) => button(s.id, s.label, i + 1));
  function markScene() {
    for (const id in buttons) {
      const on = auto ? id === "auto" : id === scene;
      buttons[id].classList.toggle("on", on); buttons[id].classList.toggle("live", auto && id === scene); buttons[id].setAttribute("aria-pressed", on);
    }
  }
  function markLyrics() { const on = opt("stageLyrics", true); body.classList.toggle("no-lyrics", !on); $("lyricsBtn").classList.toggle("on", on); $("lyricsBtn").setAttribute("aria-pressed", on); }
  let toastTimer = 0;
  function toast(text) { clearTimeout(toastTimer); $("toast").textContent = text; $("toast").classList.add("on"); toastTimer = setTimeout(() => $("toast").classList.remove("on"), 1500); }
  const set = (key, value) => { S.settings = { ...S.settings, [key]: value }; g.setSetting(key, value); };
  function flipLyrics(tell) { const on = !opt("stageLyrics", true); set("stageLyrics", on); shown = null; markLyrics(); if (tell) toast(on ? "Lyrics on" : "Lyrics off"); }
  function flipFx(tell) { const on = !opt("stageFx", true); set("stageFx", on); setFx(); if (tell) toast(on ? "Effects on" : "Effects off"); }
  $("lyricsBtn").onclick = () => flipLyrics(); $("fxBtn").onclick = () => flipFx();
  $("prevBtn").onclick = () => g.cmd("prevsong"); $("nextBtn").onclick = () => g.cmd("next"); $("playBtn").onclick = () => g.cmd("toggle");
  $("exitBtn").onclick = () => g.stage(false);

  let hideTimer = 0, mx = null, my = null; // where the mouse was; below zero on a monitor to the left
  function sleepControls() {
    if ($("deck").matches(":hover") || $("exitBtn").matches(":hover")) return void (hideTimer = setTimeout(sleepControls, 2500));
    body.classList.remove("awake"); body.classList.add("idle");
    if (document.activeElement && document.activeElement !== body) document.activeElement.blur();
  }
  function wakeControls() {
    clearTimeout(hideTimer);
    body.classList.remove("idle");
    if (!body.classList.contains("bare")) { if (!body.classList.contains("awake")) body.style.setProperty("--deck", $("deck").offsetHeight + "px"); body.classList.add("awake"); }
    hideTimer = setTimeout(sleepControls, 2500);
  }
  hideTimer = setTimeout(sleepControls, 2500); // the pointer goes away even if the mouse is never touched
  addEventListener("mousemove", (e) => { const first = mx === null; if (!first && Math.abs(e.screenX - mx) + Math.abs(e.screenY - my) < 3) return; mx = e.screenX; my = e.screenY; if (!first) wakeControls(); });
  addEventListener("mousedown", wakeControls);
  addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const k = e.key;
    if (k === "Tab") return wakeControls();
    if (k === "Enter" && e.target.tagName === "BUTTON") return;
    if (e.repeat) { if (k === " ") e.preventDefault(); return; }
    if (k === "Escape") g.stage(false);
    else if (k === " ") g.cmd("toggle");
    else if (k === "ArrowLeft") g.cmd("prevsong");
    else if (k === "ArrowRight") g.cmd("next");
    else if (k === "0") choose("auto", true);
    else if (k >= "1" && k <= "9") { const s = SCENES[k - 1]; if (s) choose(s.id, true); }
    else if (/^l$/i.test(k)) flipLyrics(true);
    else if (/^e$/i.test(k)) flipFx(true);
    else if (/^h$/i.test(k)) { const bare = body.classList.toggle("bare"); shown = null; if (bare) { body.classList.remove("awake"); body.classList.add("idle"); } toast(bare ? "Press H to bring it back" : "Welcome back"); }
    else return;
    e.preventDefault();
  });

  // ---------- the loop ----------
  let raf = 0, last = 0, due = 0;
  function frame(t) {
    raf = requestAnimationFrame(frame);
    // At most 60 pictures a second, and half that once a paused scene has settled.
    const step = GP.playing() || life > 0.03 || (gl && gl.busy) ? 1000 / 60 : 1000 / 30;
    if (t < due - 1.5) return;
    due = Math.max(due + step, t - step + 1);
    const dt = clamp((t - last) / 1000, 0.001, 0.1); last = t;
    const f = follow(t, dt);
    if (gl && !gl.lost) { if (gl.frame(a, dt)) body.classList.remove("starting"); else if (scene && gl.failed(scene)) nextAuto(); }
    else body.style.setProperty("--k", (a.kick * 0.7 + a.bass * 0.3).toFixed(3));
    if (fx && !body.classList.contains("no-fx")) {
      // Let what's in the air fade out after a pause, then rest.
      fxRest = GP.playing() ? 0 : fxRest + dt;
      if (fxRest < 4) try { Object.assign(forFx, f); forFx.beat = beatNow && f !== quiet; forFx.drop = dropNow && f !== quiet; fx.frame(forFx, t); } catch (e) { fxFailed(e); }
      else if (fxRest < 1e6) { fxRest = 1e6; try { fx.clear(); } catch (e) { fxFailed(e); } }
    }
    beatNow = dropNow = false;
    lyrics(t); progress();
  }
  function wake() { if (!raf && !document.hidden) { last = due = performance.now(); raf = requestAnimationFrame(frame); } }
  document.addEventListener("visibilitychange", () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else wake(); });

  let sizeTimer = 0;
  function size() {
    const d = devicePixelRatio || 1;
    if (gl) gl.resize(innerWidth * d, innerHeight * d);
    if (fx) try { fx.resize(innerWidth, innerHeight, d); } catch (e) { fxFailed(e); }
    lyricLook();
  }
  addEventListener("resize", () => { clearTimeout(sizeTimer); sizeTimer = setTimeout(size, 80); });

  // The saved scene comes with the first settings; the others get ready quietly afterwards.
  function settings() {
    if (!loaded && S.settings) {
      loaded = true;
      const saved = opt("stageScene", "auto"); auto = !isScene(saved);
      if (auto) nextAuto(); else showScene(saved);
      let i = 0; const more = setInterval(() => { if (!gl || i >= SCENES.length) return clearInterval(more); if (!gl.busy && gl.scene) gl.prepare(SCENES[i++].id); }, 500);
    }
    markLyrics(); setFx(); lyricLook();
  }
  GP.on("settings", settings);
  GP.on("state", state); GP.on("art", art); GP.on("colors", colours);
  GP.on("lyrics", () => { shown = null; if (line) line.clear(); });
  g.on("audio", sound);
  size(); wake();
  // The song may already be here: common.js can get its answer before this file has loaded.
  if (S.settings && Object.keys(S.settings).length) settings();
  if (S.state) state();
  art(); colours();
  window.STAGE = { gl, a, choose, get fx() { return fx; }, sound, wakeControls };
})();
