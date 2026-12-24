// 3D song deck: the songs you've heard sit to the left, the current one faces you, and the
// next one waits on the right. Drag, scroll, use the arrow keys or click a side card to move.
(function () {
  const S = GP.S;
  const g = window.glass;
  const flow = document.getElementById("flow");
  const caption = document.getElementById("flowCaption");
  const MAX = 14;

  let deck = []; // [{ uri, el, img, face }]
  let at = -1; // which card is playing
  let lean = 0; // how far the deck is pulled: -1 = fully towards the next song, 1 = the previous
  let asked = null; // "next" / "prev" while waiting for Spotify to change song
  let askedTimer = null;
  let size = 240;

  function makeCard(cls) {
    const el = document.createElement("div");
    el.className = "flow-item " + (cls || "");
    flow.appendChild(el);
    return el;
  }

  const ICON = '<svg viewBox="0 0 24 24" class="fill"><path d="M15 5h2v14h-2zM4 5v14l10-7z" /></svg>';
  const ghostNext = makeCard("ghost");
  ghostNext.innerHTML = ICON;
  const ghostPrev = makeCard("ghost flip");
  ghostPrev.innerHTML = ICON;

  function newCard(uri, off) {
    const el = makeCard("waiting");
    const img = document.createElement("img");
    img.alt = "";
    img.draggable = false;
    // The face tilts and pulses on its own, so the card's place in the deck isn't disturbed.
    const face = document.createElement("div");
    face.className = "face";
    const glare = document.createElement("div");
    glare.className = "glare";
    face.append(img, glare);
    el.appendChild(face);
    place(el, off);
    void el.offsetWidth; // start from the side so it swings in
    return { uri, el, img, face };
  }

  function place(el, off) {
    const abs = Math.abs(off);
    const side = Math.max(-1, Math.min(1, off));
    const x = side * size * 0.8 + (off - side) * size * 0.38;
    const z = 40 - Math.min(1, abs) * 170 - Math.max(0, abs - 1) * 60;
    el.style.transform = `translateX(${x}px) translateZ(${z}px) rotateY(${-side * 58}deg)`;
    el.style.zIndex = String(100 - Math.round(abs * 10));
    el.style.opacity = String(abs > 3 ? 0 : 1 - abs * 0.2);
    el.style.filter = abs < 0.05 ? "none" : `brightness(${1 - Math.min(abs, 3) * 0.18})`;
    el.style.pointerEvents = abs > 1.5 ? "none" : "auto";
    el.classList.toggle("center", abs < 0.5);
  }

  function layout() {
    deck.forEach((c, i) => place(c.el, i - at + lean));
    place(ghostNext, deck.length - at + lean);
    place(ghostPrev, -1 - at + lean);
    ghostNext.style.visibility = at === deck.length - 1 ? "visible" : "hidden";
    ghostPrev.style.visibility = at === 0 ? "visible" : "hidden";
    flow.classList.toggle("moving", Math.abs(lean) > 0.04);
  }

  // ---------- song changes ----------
  function onState() {
    const t = S.state && S.state.track;
    caption.textContent = (t && t.album) || "\u00a0";
    if (!t) return layout();
    const cur = deck[at];
    if (cur && cur.uri === t.uri) return;
    const back = asked === "prev";
    if (deck[at - 1] && deck[at - 1].uri === t.uri && back) at -= 1;
    else if (deck[at + 1] && deck[at + 1].uri === t.uri && !back) at += 1;
    else if (back && at >= 0) {
      deck.splice(at, 0, newCard(t.uri, -1.6));
    } else {
      deck.splice(at + 1).forEach((c) => c.el.remove());
      deck.push(newCard(t.uri, at < 0 ? 0 : 1.6));
      at = deck.length - 1;
    }
    while (deck.length > MAX) {
      if (at > MAX / 2) {
        deck.shift().el.remove();
        at -= 1;
      } else deck.pop().el.remove();
    }
    settle();
    onArt();
  }

  function onArt() {
    const c = deck[at];
    if (!c || !S.art || S.art.uri !== c.uri) return;
    c.img.src = S.art.dataUrl;
    c.el.classList.remove("waiting");
  }

  function settle() {
    asked = null;
    clearTimeout(askedTimer);
    lean = 0;
    layout();
  }

  // dir: 1 = next song, -1 = previous song
  function go(dir) {
    if (!S.state || !S.connected) return settle();
    asked = dir > 0 ? "next" : "prev";
    lean = dir > 0 ? -0.45 : 0.45; // lean that way until Spotify answers
    layout();
    g.cmd(dir > 0 ? "next" : "prevsong");
    clearTimeout(askedTimer);
    askedTimer = setTimeout(settle, 2500);
  }

  // For the visualiser and the record (halo.js).
  GP.deck = { center: () => deck[at] || null, size: () => size };

  GP.on("state", onState);
  GP.on("art", onArt);
  for (const [id, dir] of [["nextBtn", 1], ["prevBtn", -1]]) document.getElementById(id).onclick = () => go(dir);

  // ---------- drag ----------
  let drag = null;
  flow.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    drag = { x: e.clientX, moved: false, id: e.pointerId };
  });
  flow.addEventListener("pointermove", (e) => {
    if (drag && !(e.buttons & 1)) endDrag(e); // let go outside the deck
    if (drag) {
      const dx = e.clientX - drag.x;
      if (!drag.moved && Math.abs(dx) > 6) {
        drag.moved = true;
        flow.setPointerCapture(drag.id);
        flow.classList.add("dragging");
      }
      if (drag.moved) {
        lean = Math.max(-1, Math.min(1, dx / (flow.clientWidth * 0.55)));
        layout();
      }
      return;
    }
    // The current cover tilts gently towards the mouse.
    const r = flow.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    flow.style.setProperty("--tiltY", (x - 0.5) * 22 + "deg");
    flow.style.setProperty("--tiltX", (0.5 - y) * 16 + "deg");
    flow.style.setProperty("--gx", x * 100 + "%");
    flow.style.setProperty("--gy", y * 100 + "%");
    flow.classList.add("lit");
  });
  flow.addEventListener("pointerleave", () => {
    flow.style.setProperty("--tiltX", "0deg");
    flow.style.setProperty("--tiltY", "0deg");
    flow.classList.remove("lit");
  });
  function endDrag(e) {
    if (!drag) return;
    const d = drag;
    drag = null;
    flow.classList.remove("dragging");
    if (d.moved) {
      if (e.type === "pointerup" && Math.abs(lean) > 0.28) go(lean < 0 ? 1 : -1);
      else settle();
      return;
    }
    if (e.type !== "pointerup") return;
    const card = e.target.closest(".flow-item");
    if (!card) return;
    if (deck[at] && card === deck[at].el) g.cmd("toggle");
    else if (card === ghostNext || (deck[at + 1] && card === deck[at + 1].el)) go(1);
    else if (card === ghostPrev || (deck[at - 1] && card === deck[at - 1].el)) go(-1);
  }
  flow.addEventListener("pointerup", endDrag);
  flow.addEventListener("pointercancel", endDrag);

  // ---------- wheel and keys ----------
  let wheelAt = 0;
  flow.addEventListener("wheel", (e) => {
    e.preventDefault();
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    // One song per flick, however many wheel events it sends.
    if (Math.abs(d) < 4 || asked || Date.now() - wheelAt < 700) return;
    wheelAt = Date.now();
    go(d > 0 ? 1 : -1);
  }, { passive: false });
  document.addEventListener("keydown", (e) => {
    const { classList } = document.body;
    const albums = classList.contains("albums-open") && !classList.contains("mini"); // they use the arrows themselves
    if (e.target.tagName === "INPUT" || classList.contains("sheet-open") || albums || e.repeat) return;
    if (e.key === "ArrowRight") go(1);
    else if (e.key === "ArrowLeft") go(-1);
  });

  new ResizeObserver(() => {
    if (!flow.clientHeight) return; // small player
    // Leaves room around the cover for the visualiser.
    size = Math.round(Math.max(96, Math.min(flow.clientHeight - 92, flow.clientWidth * 0.56, 380)));
    flow.style.setProperty("--size", size + "px");
    layout();
    document.dispatchEvent(new CustomEvent("deck-size"));
  }).observe(flow);
})();
