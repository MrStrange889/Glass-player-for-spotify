// Volume sliders of the full and the small player. They change Spotify only: its own row in the
// Windows volume mixer or, with the extension, Spotify's own slider.
(function () {
  const g = window.glass;
  const $ = (id) => document.getElementById(id);
  const sliders = [$("volume"), $("miniVolume")];
  const mutes = [$("muteBtn"), $("miniMute")];
  let value = 100;
  let ready = false;
  let muted = false;
  let before = 50; // the volume to go back to when it was turned down to nothing
  let want = null; // newest value not sent yet
  let busy = null; // waiting for the last one to be applied

  function draw() {
    const v = muted ? 0 : value;
    for (const s of sliders) {
      if (Number(s.value) !== v) s.value = v;
      s.style.setProperty("--fill", v + "%");
      s.disabled = !ready;
      s.title = ready ? "Spotify volume" : "Play something in Spotify first";
    }
    $("volumeText").textContent = v;
    for (const b of mutes) {
      b.classList.toggle("muted", v === 0);
      b.title = v === 0 ? "Unmute" : "Mute";
      b.disabled = !ready;
    }
  }
  function push() {
    if (busy || want === null) return;
    g.cmd("volume", want);
    want = null;
    busy = setTimeout(done, 1500);
  }
  function done() {
    clearTimeout(busy);
    busy = null;
    push();
  }
  function set(v) {
    if (!ready) return;
    muted = false; // moving the slider unmutes
    want = value = Math.max(0, Math.min(100, Math.round(v)));
    if (value) before = value;
    draw();
    push();
  }
  const nudge = (by) => set((muted ? 0 : value) + by);

  for (const s of sliders) {
    s.oninput = () => set(Number(s.value));
    s.onpointerup = () => s.blur(); // so Space and the arrow keys go to the player again
  }
  for (const b of mutes) b.onclick = () => (value === 0 ? set(before) : g.cmd("mute", muted ? 0 : 1));
  for (const el of [sliders[0].parentElement, document.querySelector(".controls"), $("miniControls")]) {
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (e.deltaY) nudge(e.deltaY < 0 ? 4 : -4);
    }, { passive: false });
  }

  // Up and down arrows change the volume, M mutes.
  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || !ready || document.body.classList.contains("sheet-open")) return;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      nudge(e.key === "ArrowUp" ? 5 : -5);
    } else if (e.key.toLowerCase() === "m" && !e.ctrlKey && !e.altKey && !e.repeat) mutes[0].click();
  });

  g.on("volume", (m) => {
    done();
    ready = !!m && m.value >= 0;
    if (ready && want === null && !busy) {
      value = m.value;
      if (value) before = value;
      muted = !!m.muted;
    }
    draw();
  });
  draw();
  g.cmd("getvolume");
})();
