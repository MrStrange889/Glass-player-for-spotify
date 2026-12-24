// Desktop lyrics: the line before, the animated current line, and the line after.
(function () {
  const S = GP.S;
  const $ = (id) => document.getElementById(id);
  const stage = $("stage"),
    prev = $("prev"),
    cur = $("cur"),
    next = $("next"),
    edit = $("edit");
  const line = GP.lyricLine(cur);
  const FRAME = 1000 / 60;

  let shown = null; // what is on screen now
  let preview = false; // sample lines while you're choosing a style
  let editing = false; // being moved by hand
  let awake = true; // false while main.js has hidden this window
  let raf = 0,
    rest = 0,
    last = 0;

  // Sample lines go round so you see the entrance and the movement again and again.
  const SAMPLES = ["Your lyrics look like this", "Every word lights up", "Turn it up and sing along"].map((text, i, all) => ({
    text,
    prev: all[(i + 2) % 3],
    next: all[(i + 1) % 3],
    gap: false,
    start: i * 3200,
    end: (i + 1) * 3200,
  }));
  const sampleTime = () => Date.now() % 9600;

  function what() {
    if (S.settings && S.settings.lyrics === false && !preview && !editing) return null;
    const real = GP.playing() ? GP.lyrics.current() : null;
    if (real && real.end !== Infinity) return real;
    return preview || editing ? SAMPLES[Math.floor(sampleTime() / 3200)] : null;
  }

  function place(el, text) {
    el.textContent = text;
    el.classList.remove("move");
    void el.offsetWidth;
    el.classList.add("move");
  }

  function change(now, elapsed) {
    const replace = !shown;
    shown = now;
    place(prev, now.prev);
    place(next, now.next);
    line.show(now.text, { duration: now.end - now.start, elapsed: Math.max(0, elapsed), replace });
    arrange();
    // The old line flies to where the previous line sits.
    const out = cur.querySelector(".lyl-out");
    if (out) {
      const from = out.offsetTop + out.offsetHeight / 2 + cur.offsetTop;
      cur.style.setProperty("--ly-exit-y", prev.offsetTop + prev.offsetHeight / 2 - from + "px");
    }
  }

  // Keeps the soft shade behind the text, whatever its height.
  function arrange() {
    const top = prev.offsetTop,
      bottom = next.offsetTop + next.offsetHeight;
    stage.style.setProperty("--shade-y", (top + bottom) / 2 + "px");
    stage.style.setProperty("--shade-h", ((bottom - top) * 1.3) / 100);
    const text = cur.querySelector(".lyl:not(.lyl-out)");
    const wide = Math.max(prev.offsetWidth, next.offsetWidth, text ? text.offsetWidth : 0);
    stage.style.setProperty("--shade-w", Math.min(innerWidth, wide * 1.35 + 160) / 1000);
  }

  function stop() {
    cancelAnimationFrame(raf);
    clearTimeout(rest);
    raf = rest = 0;
  }

  function frame(t) {
    raf = 0;
    if (t - last < FRAME - 3) {
      raf = requestAnimationFrame(frame);
      return;
    }
    last = t;
    const now = awake ? what() : null;
    stage.classList.toggle("hidden", !now);
    if (!now) {
      // Nothing to sing: look again now and then while the song plays, and stop when it's paused.
      if (shown && !GP.playing()) shown = null;
      if (awake && GP.playing() && GP.lyrics.lines()) rest = setTimeout(wake, 250);
      return;
    }
    const sample = SAMPLES.includes(now);
    const at = (sample ? sampleTime() : GP.position()) - now.start;
    if (now !== shown) change(now, at);
    if (sample) line.beat(Math.exp(-(Date.now() % 500) / 170) * 0.9);
    line.tick(t, at);
    if (line.busy()) raf = requestAnimationFrame(frame);
    else rest = setTimeout(wake, Math.max(8, Math.min(100, now.end - now.start - at)));
  }

  function wake() {
    stop();
    raf = requestAnimationFrame(frame);
  }

  function sit(place, align) {
    stage.classList.toggle("top", place === "top");
    stage.classList.toggle("middle", place === "middle");
    stage.classList.toggle("left", align === "left");
    stage.classList.toggle("right", align === "right");
  }

  function look() {
    GP.applyLyricStyle(edit, S.settings && S.settings.lyricsStyle);
    const s = GP.applyLyricStyle(stage, S.settings && S.settings.lyricsStyle);
    const box = S.settings && S.settings.lyricsBox;
    sit(box ? "middle" : s.place, box ? box.align : "center");
    const small = s.size * 0.59 * 1.35;
    line.style(s, 1, { maxHeight: Math.max(60, innerHeight - 76 - small * 2) });
    arrange();
  }

  GP.on("settings", () => {
    look();
    wake();
  });
  GP.on("state", wake);
  GP.on("lyrics", () => {
    shown = null;
    line.clear();
    wake();
  });
  GP.on("colors", look);
  GP.on("art", look);
  addEventListener("resize", look);
  window.glass.on("lyrics-preview", (on) => {
    preview = !!on;
    wake();
  });

  // ---------- moving them by hand ----------
  const g = window.glass;
  let drag = null; // "move", "left" or "right"
  g.on("lyrics-edit", (on) => {
    editing = !!on;
    drag = null;
    document.body.classList.toggle("editing", editing);
    edit.classList.remove("snapped");
    wake();
  });
  g.on("lyrics-box", (b) => {
    sit("middle", b.align);
    edit.classList.toggle("snapped", !!b.snapped);
  });
  edit.addEventListener("pointerdown", (e) => {
    if (e.button || e.target.closest("#tools")) return;
    edit.setPointerCapture(e.pointerId);
    drag = e.target.dataset.kind || "move";
    g.lyricsMove("start", e.screenX, e.screenY);
  });
  edit.addEventListener("pointermove", () => drag && g.lyricsMove(drag));
  const drop = () => {
    if (!drag) return;
    drag = null;
    edit.classList.remove("snapped");
    g.lyricsMove("end");
  };
  edit.addEventListener("pointerup", drop);
  edit.addEventListener("pointercancel", drop);
  function resize(by) {
    const style = GP.lyricStyle(S.settings.lyricsStyle);
    const [lo, hi] = LOOKS.LYRIC_SIZE;
    style.size = Math.min(hi, Math.max(lo, style.size + by));
    S.settings.lyricsStyle = style; // so quick scrolling adds up
    g.setSetting("lyricsStyle", style);
    look();
  }
  edit.addEventListener("wheel", (e) => e.deltaY && resize(e.deltaY < 0 ? 2 : -2), { passive: true });
  $("smaller").onclick = () => resize(-4);
  $("bigger").onclick = () => resize(4);
  $("resetBox").onclick = () => g.lyricsMove("reset");
  $("doneBox").onclick = () => g.lyricsEdit(false);

  // Sent when this window is hidden or shown (full-screen game, stage), so it can rest.
  window.glass.on("glow-active", (on) => {
    awake = !!on;
    wake();
  });

  // The first state may have arrived before this script ran.
  look();
  wake();
})();
