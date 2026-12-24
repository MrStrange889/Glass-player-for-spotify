// The artist's albums and singles as a row of covers, in place of the song deck. Only with the
// Spicetify extension: Windows' media controls know nothing about albums.
(function () {
  const S = GP.S;
  const g = window.glass;
  const $ = (id) => document.getElementById(id);
  const flow = $("albums");
  const caption = $("albumCaption");
  let list = []; // [{ uri, name, year, image, el }]
  let at = 0; // the one in front
  let shownFor = ""; // the album it was last turned to
  let starting = null;

  const can = () => !!(S.caps && S.caps.albums);
  const isOpen = () => can() && !!S.settings.albumsView;

  function show() {
    const on = isOpen();
    if (document.body.classList.contains("albums-open") !== on) {
      document.body.classList.toggle("albums-open", on);
      if (on) toPlaying();
    }
    const b = $("albumsBtn");
    b.classList.toggle("on", on);
    b.title = on ? "Back to the songs" : "More by this artist";
    b.setAttribute("aria-label", on ? "Back to the songs" : "Show the artist's albums");
    layout();
  }

  function build() {
    list = (S.albums || []).map((a, i) => {
      const el = document.createElement("div");
      el.className = "flow-item";
      el.setAttribute("role", "button");
      el.setAttribute("aria-label", a.year ? `${a.name}, ${a.year}` : a.name);
      const face = document.createElement("div");
      face.className = "face";
      el.append(face);
      if (a.image) GP.pictures.into(face, { image: a.image });
      el.onclick = () => (i === at ? play() : turn(i));
      return { ...a, el };
    });
    flow.replaceChildren(...list.map((a) => a.el));
    at = 0;
    shownFor = "";
    toPlaying();
  }

  const playing = () => {
    const name = S.state && S.state.track && S.state.track.album;
    return name ? list.findIndex((a) => a.name === name) : -1;
  };
  // Turns to the album the song is from, once for each album.
  function toPlaying() {
    const name = (S.state && S.state.track && S.state.track.album) || "";
    const i = playing();
    if (i >= 0 && name !== shownFor) {
      shownFor = name;
      at = i;
    }
    layout();
  }
  function turn(i) {
    at = Math.max(0, Math.min(list.length - 1, i));
    layout();
  }
  function play() {
    const a = list[at];
    if (!a) return;
    starting = a;
    a.el.classList.add("starting");
    g.playAlbum(a.uri);
  }
  g.on("played", (m) => {
    if (!starting) return;
    starting.el.classList.remove("starting");
    starting = null;
    if (!m.ok) GP.toast(m.error || "Spotify didn't start it.");
  });

  function layout() {
    if (!flow.clientHeight) return;
    const size = Math.round(Math.max(96, Math.min(flow.clientHeight - 60, flow.clientWidth * 0.56, 340)));
    flow.style.setProperty("--size", size + "px");
    const now = playing();
    list.forEach((a, i) => {
      const off = i - at, abs = Math.abs(off), dir = Math.sign(off);
      const { el } = a;
      const x = off ? dir * (size * 0.6 + (abs - 1) * size * 0.34) : 0;
      el.style.transform = `translateX(${x}px) translateZ(${off ? -120 - abs * 34 : 40}px) rotateY(${-dir * 50}deg)`;
      el.style.zIndex = String(100 - abs);
      el.style.opacity = String(abs > 4 ? 0 : 1 - abs * 0.14);
      el.style.filter = off ? `brightness(${Math.max(0.4, 0.8 - abs * 0.1)})` : "none";
      el.style.pointerEvents = abs > 4 ? "none" : "auto";
      el.classList.toggle("center", !off);
      el.classList.toggle("playing-album", i === now);
    });
    const a = list[at];
    caption.textContent = a ? (a.year ? `${a.name}  \u00b7  ${a.year}` : a.name) : "";
  }

  $("albumsBtn").onclick = () => g.setSetting("albumsView", !S.settings.albumsView);
  GP.on("albums", build);
  GP.on("caps", show);
  GP.on("settings", show);
  GP.on("state", toPlaying);
  new ResizeObserver(layout).observe(flow);

  let wheelAt = 0;
  flow.addEventListener("wheel", (e) => {
    e.preventDefault();
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(d) < 4 || Date.now() - wheelAt < 90) return;
    wheelAt = Date.now();
    turn(at + (d > 0 ? 1 : -1));
  }, { passive: false });
  document.addEventListener("keydown", (e) => {
    const { classList } = document.body;
    if (!classList.contains("albums-open") || classList.contains("sheet-open") || classList.contains("mini") || e.target.tagName === "INPUT") return;
    if (e.key === "ArrowRight") turn(at + 1);
    else if (e.key === "ArrowLeft") turn(at - 1);
    else if (e.key === "Enter" && e.target.tagName !== "BUTTON") play();
    else return;
    e.preventDefault();
  });
})();
