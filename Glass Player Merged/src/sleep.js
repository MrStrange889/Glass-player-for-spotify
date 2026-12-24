// Sleep timer: pauses the music after a while, or when this song ends.
(function () {
  const g = window.glass;
  const $ = (id) => document.getElementById(id);
  let sleep = null;
  function draw() {
    $("sleepBtn").classList.toggle("on", !!sleep);
    $("sleepOff").style.display = sleep ? "" : "none";
    $("sleepBtn").title = !sleep ? "Sleep timer" : sleep.song ? "Pausing after this song" : `Pausing in ${Math.max(1, Math.ceil((sleep.at - Date.now()) / 60000))} min`;
  }
  const open = (on) => $("sleepMenu").classList.toggle("open", on);
  $("sleepBtn").onclick = () => {
    draw();
    open(!$("sleepMenu").classList.contains("open"));
  };
  $("sleepBtn").onpointerenter = draw;
  for (const b of $("sleepMenu").querySelectorAll("[data-sleep]")) b.onclick = () => {
    g.sleep(b.dataset.sleep);
    open(false);
  };
  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest("#sleepMenu, #sleepBtn")) open(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") open(false);
  });
  g.on("sleep", (s) => {
    sleep = s;
    draw();
  });
  draw();
})();
