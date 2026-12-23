// Volume slider: changes Spotify's own row in the Windows volume mixer, nothing else.
(function () {
  const g = window.glass;
  const $ = (id) => document.getElementById(id);
  const slider = $("volume");
  let muted = false;
  let want = null; // newest value not sent yet
  let busy = null; // waiting for the last one to be applied

  function draw() {
    const v = muted ? 0 : Number(slider.value);
    slider.style.setProperty("--fill", v + "%");
    $("volumeText").textContent = v;
    $("muteBtn").classList.toggle("muted", v === 0);
    $("muteBtn").title = muted ? "Unmute" : "Mute";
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
  slider.oninput = () => {
    muted = false; // moving the slider unmutes
    want = Number(slider.value);
    draw();
    push();
  };
  $("muteBtn").onclick = () => g.cmd("mute", muted ? 0 : 1);
  slider.parentElement.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (slider.disabled) return;
    slider.value = Number(slider.value) + (e.deltaY < 0 ? 4 : -4);
    slider.oninput();
  }, { passive: false });

  // Up and down arrows change the volume, M mutes.
  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || slider.disabled || document.body.classList.contains("sheet-open")) return;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      slider.value = Number(slider.value) + (e.key === "ArrowUp" ? 5 : -5);
      slider.oninput();
    } else if (e.key.toLowerCase() === "m" && !e.ctrlKey && !e.repeat) $("muteBtn").click();
  });

  g.on("volume", (m) => {
    done();
    const ready = m.value >= 0;
    slider.disabled = $("muteBtn").disabled = !ready;
    slider.title = ready ? "Spotify volume" : "Play something in Spotify first";
    if (ready && want === null && !busy) {
      slider.value = m.value;
      muted = !!m.muted;
    }
    draw();
  });
  draw();
  g.cmd("getvolume");
})();
