// Glass player window: track info, controls, seek bar and the small player.
// (deck.js has the covers, albums.js the artist's albums, halo.js the visualiser, search.js the song
// search, library.js the playlists, settings-view.js the settings)
(function () {
  const $ = (id) => document.getElementById(id);
  const S = GP.S;
  const g = window.glass;
  const root = document.documentElement;

  // ---------- colours ----------
  function applyColors() {
    const [c1, c2] = GP.palette();
    root.style.setProperty("--c1", c1);
    root.style.setProperty("--c2", c2);
    const [r, gr, b] = [1, 3, 5].map((i) => parseInt(c1.slice(i, i + 2), 16));
    root.style.setProperty("--on1", 0.3 * r + 0.59 * gr + 0.11 * b > 165 ? "#17101f" : "#ffffff"); // icon on the play button
    waveColor = c1;
    drawnAt = -1;
    drawProgress();
  }
  GP.on("colors", applyColors);
  GP.on("art", applyColors);

  // The background: the cover shrunk to a few pixels, stretched and drifting slowly. Two layers cross-fade.
  const drifts = document.querySelectorAll(".drift");
  let driftOn = 0;
  function drift() {
    if (!S.art) return;
    const uri = S.art.uri;
    const img = new Image();
    img.onload = () => {
      if (!S.art || S.art.uri !== uri) return;
      driftOn = 1 - driftOn;
      const ctx = drifts[driftOn].getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.filter = "saturate(1.5)";
      ctx.drawImage(img, 0, 0, 16, 16);
      drifts.forEach((c, i) => c.classList.toggle("on", i === driftOn));
    };
    img.src = S.art.dataUrl;
  }
  GP.on("art", () => {
    drift();
    if (S.art) $("miniImg").src = S.art.dataUrl;
    $("miniImg").style.visibility = S.art ? "" : "hidden";
  });

  // ---------- settings / title bar ----------
  function applySettings() {
    const st = S.settings || {};
    document.body.classList.toggle("clear", st.glass === "clear");
    if (!!st.mini !== document.body.classList.contains("mini")) {
      document.body.classList.toggle("mini", !!st.mini);
      if (st.mini) {
        GP.sheet(null);
        if (document.activeElement) document.activeElement.blur();
      }
      document.dispatchEvent(new CustomEvent("mini", { detail: !!st.mini }));
      drawnAt = -1;
      drawProgress();
    }
    $("lyricsBtn").classList.toggle("on", !!st.lyrics);
    $("glowBtn").classList.toggle("on", !!st.glow);
    $("pinBtn").classList.toggle("on", !!st.playerOnTop);
    const to = st.monitor === "other" ? "Move to the main monitor" : "Move to the other monitor";
    $("monitorBtn").title = to;
    $("monitorBtn").setAttribute("aria-label", to);
  }
  $("lyricsBtn").onclick = () => g.setSetting("lyrics", !S.settings.lyrics);
  $("glowBtn").onclick = () => g.setSetting("glow", !S.settings.glow);
  $("pinBtn").onclick = () => g.setSetting("playerOnTop", !S.settings.playerOnTop);
  // Moves the player, lyrics and effects together. Not shown while there's only one monitor.
  $("monitorBtn").onclick = () => g.setSetting("monitor", S.settings.monitor === "other" ? "main" : "other");
  const monitors = (n) => document.body.classList.toggle("one-monitor", !(n > 1));
  g.on("monitors", monitors);
  $("stageBtn").onclick = () => g.stage(true);
  $("minBtn").onclick = () => g.window("minimize");
  $("closeBtn").onclick = () => g.window("hide");
  $("miniHide").onclick = () => g.window("hide");
  $("miniBtn").onclick = $("miniBack").onclick = $("brand").ondblclick = () => g.window("mini");
  g.on("stage", (on) => $("stageBtn").classList.toggle("on", !!on));

  GP.on("connected", (c) => {
    $("offline").classList.toggle("show", !c);
    renderState();
  });

  // ---------- sheets (playlists, look studio): one at a time ----------
  GP.sheet = (id) => {
    if (document.body.classList.contains("mini")) id = null; // no room for one in the small player
    for (const el of document.querySelectorAll(".sheet")) el.classList.toggle("open", el.id === id);
    document.body.classList.toggle("sheet-open", !!id);
    document.dispatchEvent(new CustomEvent("sheet", { detail: id }));
  };
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented) GP.sheet(null);
  });
  g.on("open-sheet", (id) => ["look", "library", "settings"].includes(id) && GP.sheet(id));

  // ---------- a word at the bottom now and then ----------
  let toastTimer = null;
  GP.toast = (text, ms) => {
    clearTimeout(toastTimer);
    $("toast").textContent = text;
    $("toast").classList.add("show");
    toastTimer = setTimeout(() => $("toast").classList.remove("show"), ms || 4000);
  };
  // Things that are only known once: how many monitors, and whether settings were brought over.
  GP.on("settings", function once() {
    if (S.monitors !== undefined) monitors(S.monitors);
    delete S.monitors;
    if (S.welcome === "imported") setTimeout(() => GP.toast("Welcome. Your settings from the older Glass Player came along.", 7000), 1200);
    delete S.welcome;
  });

  // ---------- what the Spicetify extension adds ----------
  GP.on("caps", (c) => {
    document.body.classList.toggle("can-like", !!(c && c.like));
    document.body.classList.toggle("can-albums", !!(c && c.albums));
  });
  for (const id of ["likeBtn", "miniLike"]) $(id).onclick = () => {
    if (!S.state || !S.caps.like) return;
    S.state.liked = !S.state.liked; // shows at once; Spotify confirms it a moment later
    showLiked(true);
    g.cmd("like");
  };
  function showLiked(pop) {
    const on = !!(S.state && S.state.liked);
    for (const id of ["likeBtn", "miniLike"]) {
      const b = $(id);
      b.classList.toggle("on", on);
      b.classList.toggle("pop", !!pop && on);
      b.title = on ? "Unlike" : "Like";
      b.setAttribute("aria-pressed", String(on));
    }
  }

  // ---------- track info and controls ----------
  let shownUri = null;
  function renderState() {
    const st = S.state;
    const t = st && st.track;
    document.body.classList.toggle("nothing", !t);
    $("title").textContent = t ? t.name : "Nothing playing";
    $("artist").textContent = t ? t.artist : "Play something in Spotify";
    $("miniTitle").textContent = S.connected ? $("title").textContent : "Waiting for Spotify";
    $("miniArtist").textContent = S.connected ? $("artist").textContent : "Open Spotify and play a song";
    $("dur").textContent = GP.fmt(st ? st.duration : 0);
    if (t && t.uri !== shownUri) {
      shownUri = t.uri;
      hover = null;
      showTip();
      for (const id of ["title", "artist"]) {
        // starts the "new song" slide again
        $(id).classList.remove("fresh");
        void $(id).offsetWidth;
        $(id).classList.add("fresh");
      }
    }
    showLiked($("likeBtn").classList.contains("pop"));
    document.body.classList.toggle("playing", !!(st && st.playing));
    $("shuffleBtn").classList.toggle("on", !!(st && st.shuffle));
    const rep = (st && st.repeat) || 0;
    $("repeatBtn").classList.toggle("on", rep > 0);
    $("repeatOne").style.display = rep === 2 ? "inline" : "none";
    $("repeatBtn").title = ["Repeat: off", "Repeat: all", "Repeat: this song"][rep];
    drawnAt = -1;
    drawProgress();
    if (st && st.playing) startLoop();
  }
  GP.on("state", renderState);

  $("playBtn").onclick = $("miniPlay").onclick = $("miniArt").onclick = () => g.cmd("toggle");
  $("shuffleBtn").onclick = () => g.cmd("shuffle");
  $("repeatBtn").onclick = () => g.cmd("repeat");
  $("miniPrev").onclick = () => $("prevBtn").click();
  $("miniNext").onclick = () => $("nextBtn").click();

  // ---------- seek bar ----------
  // Drawn as a sound wave. The shape is made up from the song's name until you've heard a part;
  // then that part shows how loud it really was.
  const bar = $("bar");
  const cv = $("wave");
  const ctx = cv.getContext("2d");
  const SLOTS = 160;
  const shapes = new Map(); // uri -> { made, heard } (last few songs)
  let waveColor = "#ff4fa3";
  let dragRatio = null;
  let hover = null; // 0..1 while the mouse is over the bar
  let drawnAt = -1;
  let level = 0;

  function shape() {
    const uri = (S.state && S.state.track && S.state.track.uri) || "";
    let s = shapes.get(uri);
    if (s) return s;
    let h = 2166136261;
    for (const c of uri) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    const rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9), ((h ^ (h >>> 13)) >>> 0) / 4294967296);
    const a = rnd() * 6, b = rnd() * 6;
    s = { made: new Float32Array(SLOTS), heard: new Float32Array(SLOTS) };
    for (let i = 0; i < SLOTS; i++) {
      const t = i / SLOTS;
      const part = 0.5 + 0.2 * Math.sin(t * 19 + a) + 0.14 * Math.sin(t * 47 + b); // verses and choruses
      s.made[i] = Math.max(0.14, Math.min(1, part * (0.55 + 0.6 * rnd()) * Math.min(1, t * 14 + 0.25, (1 - t) * 12 + 0.2)));
    }
    shapes.set(uri, s);
    if (shapes.size > 12) shapes.delete(shapes.keys().next().value);
    return s;
  }
  g.on("audio", (a) => {
    level = a.level;
    if (!GP.playing() || !S.state.duration) return;
    const s = shape().heard;
    const i = Math.min(SLOTS - 1, Math.floor((GP.position() / S.state.duration) * SLOTS));
    const v = Math.max(0.12, Math.min(1, a.level * 0.75 + a.pulse * 0.25));
    s[i] = s[i] ? s[i] * 0.9 + v * 0.1 : v;
  });

  function sizeWave() {
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(bar.clientWidth * dpr);
    cv.height = Math.round(bar.clientHeight * dpr);
    drawnAt = -1;
    drawProgress();
  }
  new ResizeObserver(sizeWave).observe(bar);

  function drawWave(at) {
    const w = cv.width, h = cv.height;
    if (!w || !h) return;
    const s = shape();
    const dpr = window.devicePixelRatio || 1;
    const step = 5 * dpr, bw = 3 * dpr;
    const n = Math.floor((w + step - bw) / step);
    const left = (w - (n * step - (step - bw))) / 2;
    ctx.clearRect(0, 0, w, h);
    for (let pass = 0; pass < 3; pass++) {
      ctx.fillStyle = pass === 0 ? "rgba(255,255,255,0.3)" : pass === 1 ? "rgba(255,255,255,0.6)" : waveColor;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const which = t <= at ? 2 : hover !== null && t <= hover ? 1 : 0;
        if (which !== pass) continue;
        // Averages the slots under this bar.
        const a = Math.floor((i / n) * SLOTS), b = Math.max(a + 1, Math.floor(((i + 1) / n) * SLOTS));
        let v = 0;
        for (let k = a; k < b; k++) v += s.heard[k] || s.made[k];
        v /= b - a;
        if (GP.playing() && Math.abs(t - at) < 0.02) v = Math.max(v, level); // the part you're hearing moves
        const bh = Math.max(bw, v * h * 0.92);
        ctx.roundRect(left + i * step, (h - bh) / 2, bw, bh, bw / 2);
      }
      ctx.fill();
    }
  }

  function ratioAt(e) {
    const r = bar.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  }
  function showTip() {
    const on = hover !== null && S.state && S.state.duration;
    $("barTip").classList.toggle("show", !!on);
    if (!on) return;
    $("barTip").textContent = GP.fmt(hover * S.state.duration);
    $("barTip").style.left = hover * 100 + "%";
  }
  bar.addEventListener("pointerdown", (e) => {
    if (!S.state || !S.state.duration || e.button !== 0) return;
    bar.setPointerCapture(e.pointerId);
    bar.classList.add("dragging");
    dragRatio = ratioAt(e);
    redraw();
  });
  bar.addEventListener("pointermove", (e) => {
    hover = ratioAt(e);
    if (dragRatio !== null) dragRatio = hover;
    showTip();
    redraw();
  });
  bar.addEventListener("pointerleave", () => {
    hover = null;
    showTip();
    redraw();
  });
  function seekTo(ratio) {
    const ms = Math.round(ratio * S.state.duration);
    g.cmd("seek", ms);
    S.state.position = ms;
    S.state.ts = Date.now();
  }
  bar.addEventListener("pointerup", () => {
    if (dragRatio === null) return;
    seekTo(dragRatio);
    dragRatio = null;
    bar.classList.remove("dragging");
    redraw();
  });
  bar.addEventListener("pointercancel", () => {
    dragRatio = null;
    bar.classList.remove("dragging");
    redraw();
  });
  $("miniBar").addEventListener("click", (e) => {
    if (!S.state || !S.state.duration) return;
    const r = $("miniBar").getBoundingClientRect();
    seekTo(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
    redraw();
  });

  function redraw() {
    drawnAt = -1;
    drawProgress();
  }
  // About 12 pictures a second is plenty for a bar that takes minutes to fill.
  function drawProgress() {
    const now = performance.now();
    if (drawnAt >= 0 && now - drawnAt < 80) return;
    drawnAt = now;
    const st = S.state;
    const dur = (st && st.duration) || 0;
    const pos = dragRatio !== null ? dragRatio * dur : GP.position();
    const ratio = dur ? Math.min(1, pos / dur) : 0;
    if (document.body.classList.contains("mini")) {
      $("miniFill").style.transform = `scaleX(${ratio})`;
      $("miniTime").textContent = `${GP.fmt(pos)} / ${GP.fmt(dur)}`;
      return;
    }
    drawWave(ratio);
    $("knob").style.left = ratio * 100 + "%";
    $("cur").textContent = GP.fmt(pos);
  }

  // Only runs while the window is visible and music is playing.
  let looping = false;
  function frame() {
    drawProgress();
    if (!document.hidden && GP.playing()) requestAnimationFrame(frame);
    else {
      looping = false;
      level = 0;
      redraw();
    }
  }
  function startLoop() {
    if (!looping && !document.hidden) {
      looping = true;
      requestAnimationFrame(frame);
    }
  }
  document.addEventListener("visibilitychange", () => {
    document.body.classList.toggle("unseen", document.hidden);
    redraw();
    if (GP.playing()) startLoop();
  });

  GP.on("settings", applySettings);

  // Space toggles play. On a button you've gone to with Tab it presses that button, but not in the song
  // list: there Enter plays.
  let tabbed = false;
  document.addEventListener("keydown", (e) => e.key === "Tab" && (tabbed = true), true);
  document.addEventListener("pointerdown", () => (tabbed = false), true);
  document.addEventListener("keydown", (e) => {
    if (e.code === "Space" && e.target.tagName !== "INPUT" && !(tabbed && e.target.matches("button:not(.song)"))) {
      e.preventDefault();
      if (!e.repeat) g.cmd("toggle");
    }
  });
})();
