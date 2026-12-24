// The living part of the player: a ring of sound around the cover, the beat pulse, and the record
// that slides out from behind the cover. Draws from the "audio" channel; stops when nothing plays
// or nobody can see it.
(function () {
  const S = GP.S;
  const g = window.glass;
  const $ = (id) => document.getElementById(id);
  const flow = $("flow");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");

  const canvas = document.createElement("canvas");
  canvas.className = "halo";
  const ctx = canvas.getContext("2d");
  const mini = $("miniWave");
  const mctx = mini.getContext("2d");

  const record = document.createElement("div");
  record.className = "record";
  record.innerHTML = '<div class="disc"><img alt="" draggable="false" /></div><div class="sheen"></div>';
  const label = record.querySelector("img");
  const disc = record.querySelector(".disc");
  const drifts = document.querySelectorAll(".drift");
  let turned = 0; // ms the record has been spinning
  let drifted = -1e9;
  function spin(dt) {
    if (calm.matches || !GP.playing()) return;
    turned += dt;
    if (vinyl()) disc.style.rotate = ((turned / 3600) % 1) * 360 + "deg";
    $("playBtn").style.setProperty("--turn", ((turned / 5000) % 1) * 360 + "deg");
    // The background moves so slowly that 15 times a second is plenty.
    if (turned - drifted < 66) return;
    drifted = turned;
    drifts.forEach((c, i) => {
      if (!c.classList.contains("on")) return;
      const t = turned / (i ? 18500 : 14600) + i * 2;
      c.style.transform = `rotate(${(14 * Math.sin(t)).toFixed(3)}deg) scale(${(1.1 + 0.08 * Math.sin(t * 0.7 + 1)).toFixed(4)}) translate(${(5 * Math.sin(t * 0.9)).toFixed(3)}%, ${(-4.5 * Math.sin(t * 1.1 + 0.6)).toFixed(3)}%)`;
    });
  }
  flow.append(canvas, record);

  // ---------- record ----------
  const vinyl = () => S.settings.vinyl !== false;
  function showRecord() {
    flow.classList.toggle("record-out", vinyl() && GP.playing());
    $("vinylBtn").classList.toggle("on", vinyl());
    $("vinylBtn").title = vinyl() ? "Hide the record" : "Show the record";
  }
  $("vinylBtn").onclick = () => g.setSetting("vinyl", !vinyl());
  GP.on("settings", showRecord);
  GP.on("art", () => {
    if (S.art) label.src = S.art.dataUrl;
    record.classList.toggle("bare", !S.art);
  });

  // ---------- the path around the cover ----------
  const N = 132; // points around, starting at the bottom middle
  const BINS = 48;
  const px = new Float32Array(N), py = new Float32Array(N), nx = new Float32Array(N), ny = new Float32Array(N);
  const slot = new Float32Array(N); // which part of the sound each point shows (same left and right)
  const val = new Float32Array(N); // eased heights
  const bins = new Float32Array(BINS); // what we're drawing
  const rings = [{ t: 1 }, { t: 1 }, { t: 1 }]; // light that spreads out on a beat
  let W = 0, H = 0, dpr = 1, reach = 26, half = 100, cx = 0, cy = 0, radius = 16;
  let paint = "#fff", mainColor = "#ff4fa3";

  // A point at distance d along a rounded square, going anticlockwise from the bottom middle.
  function around(d, out) {
    const s = half - radius; // straight half-length
    const arc = (Math.PI / 2) * radius;
    const parts = [s, arc, 2 * s, arc, 2 * s, arc, 2 * s, arc, s];
    let k = 0;
    while (k < 8 && d > parts[k]) d -= parts[k++];
    // direction the side faces: bottom, right, top, left
    const side = Math.ceil(k / 2) % 4;
    const turn = k % 2 ? ((k - 1) / 2) * (Math.PI / 2) + d / radius : side * (Math.PI / 2);
    const ax = Math.sin(turn), ay = Math.cos(turn); // outward
    if (k % 2) {
      const c = (k - 1) / 2;
      const mx = c === 0 || c === 1 ? s : -s, my = c === 0 || c === 3 ? s : -s;
      out[0] = mx + ax * radius;
      out[1] = my + ay * radius;
    } else {
      const along = k === 0 ? d : d - s;
      out[0] = ax * half + ay * along;
      out[1] = ay * half - ax * along;
    }
    out[2] = ax;
    out[3] = ay;
  }

  function measure() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    if (document.body.classList.contains("mini")) {
      mini.width = Math.round(mini.clientWidth * dpr);
      mini.height = Math.round(mini.clientHeight * dpr);
      return;
    }
    W = flow.clientWidth;
    H = flow.clientHeight;
    if (!W || !H || !GP.deck) return;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const size = GP.deck.size();
    const near = 900 / (900 - 40); // the centre card stands a little closer
    half = (size / 2) * near + 5;
    radius = 20;
    cx = W / 2;
    cy = H / 2 - 3 * near;
    reach = Math.max(14, Math.min(52, cy - half - 2));
    const total = 8 * (half - radius) + 2 * Math.PI * radius;
    const out = [0, 0, 0, 0];
    for (let i = 0; i < N; i++) {
      around((i / N) * total, out);
      px[i] = out[0];
      py[i] = out[1];
      nx[i] = out[2];
      ny[i] = out[3];
      const t = i / N;
      slot[i] = Math.pow(1 - Math.abs(1 - 2 * t), 0.9) * (BINS - 1); // deep sounds below, high ones on top
    }
    color();
    draw(0);
  }

  function color() {
    const [c1, c2] = GP.palette();
    mainColor = c1;
    if (!W) return;
    const light = (hex) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.72 + 255 * 0.28).toString(16).padStart(2, "0")).join("");
    const first = light(c1), second = light(c2);
    const grad = ctx.createConicGradient(-Math.PI / 2, 0, 0);
    for (const [at, c] of [[0, second], [0.25, first], [0.5, second], [0.75, first], [1, second]]) grad.addColorStop(at, c);
    paint = grad;
  }

  // ---------- sound ----------
  let audio = null, audioAt = 0, pulse = 0, level = 0;
  g.on("audio", (a) => {
    audio = a;
    audioAt = performance.now();
    if (a.beat && running && GP.playing() && !calm.matches) {
      const r = rings[0].t >= rings[1].t && rings[0].t >= rings[2].t ? rings[0] : rings[1].t >= rings[2].t ? rings[1] : rings[2];
      r.t = 0;
      r.big = a.drop ? 1.6 : 0.6 + a.bass * 0.5;
    }
  });

  function ease(dt, now) {
    const live = audio && now - audioAt < 600;
    const on = GP.playing();
    const up = 1 - Math.exp(-dt / 28), down = 1 - Math.exp(-dt / 130);
    for (let i = 0; i < BINS; i++) {
      // Without sound it breathes gently.
      const want = !on ? 0 : live ? audio.bins[i] || 0 : 0.16 + 0.1 * Math.sin(now / 900 + i * 0.35) + 0.05 * Math.sin(now / 430 - i * 0.6);
      bins[i] += (want - bins[i]) * (want > bins[i] ? up : down);
    }
    const p = on && live ? audio.pulse : 0;
    pulse += (p - pulse) * (p > pulse ? 0.6 : down);
    level += ((on && live ? audio.level : on ? 0.25 : 0) - level) * down;
    for (const r of rings) if (r.t < 1) r.t = Math.min(1, r.t + dt / 620);
  }

  // ---------- drawing ----------
  function outline(offset, k) {
    // A smooth closed line through points pushed out from the cover.
    ctx.beginPath();
    let lx = px[N - 1] + nx[N - 1] * (offset + val[N - 1] * k), ly = py[N - 1] + ny[N - 1] * (offset + val[N - 1] * k);
    let x = px[0] + nx[0] * (offset + val[0] * k), y = py[0] + ny[0] * (offset + val[0] * k);
    ctx.moveTo((lx + x) / 2, (ly + y) / 2);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const x2 = px[j] + nx[j] * (offset + val[j] * k), y2 = py[j] + ny[j] * (offset + val[j] * k);
      ctx.quadraticCurveTo(x, y, (x + x2) / 2, (y + y2) / 2);
      x = x2;
      y = y2;
    }
    ctx.closePath();
  }

  function draw(now) {
    if (!W) return;
    const soft = calm.matches ? 0.5 : 1;
    for (let i = 0; i < N; i++) {
      const s = slot[i], a = Math.floor(s), f = s - a;
      const v = bins[a] * (1 - f) + bins[Math.min(BINS - 1, a + 1)] * f;
      val[i] = v * soft;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.setTransform(dpr, 0, 0, dpr, cx * dpr, cy * dpr);
    ctx.fillStyle = ctx.strokeStyle = paint;
    // soft body of light
    ctx.globalAlpha = 0.16 + level * 0.1;
    outline(5, reach * 1.1);
    ctx.fill();
    ctx.globalAlpha = 0.2 + level * 0.1;
    outline(1, reach * 0.8);
    ctx.fill();
    // bars
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(2, (half * 8) / N / 2.6);
    ctx.globalAlpha = 0.95;
    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      const len = 1 + val[i] * reach;
      ctx.moveTo(px[i] + nx[i] * 3, py[i] + ny[i] * 3);
      ctx.lineTo(px[i] + nx[i] * (3 + len), py[i] + ny[i] * (3 + len));
    }
    ctx.stroke();
    // rings on the beat
    for (const r of rings) {
      if (r.t >= 1) continue;
      const out = 6 + (1 - (1 - r.t) * (1 - r.t)) * reach * 1.7 * r.big;
      ctx.globalAlpha = (1 - r.t) * (1 - r.t) * 0.55;
      ctx.lineWidth = 0.6 + 2.4 * (1 - r.t);
      ctx.beginPath();
      ctx.roundRect(-half - out, -half - out, 2 * (half + out), 2 * (half + out), radius + out);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function drawMini() {
    const w = mini.width, h = mini.height;
    if (!w) return;
    mctx.clearRect(0, 0, w, h);
    mctx.fillStyle = mainColor;
    mctx.globalAlpha = 0.34;
    const step = w / BINS;
    mctx.beginPath();
    for (let i = 0; i < BINS; i++) {
      const bh = Math.max(2 * dpr, bins[i] * h * 0.95);
      mctx.roundRect(i * step + step * 0.18, h - bh, step * 0.64, bh, [step * 0.3, step * 0.3, 0, 0]);
    }
    mctx.fill();
  }

  let running = false, last = 0, beaten = null;
  function pulseCover(scale) {
    const c = GP.deck && GP.deck.center();
    const face = c && c.face;
    if (beaten && beaten !== face) beaten.style.scale = "";
    beaten = face;
    if (face) face.style.scale = scale === 1 ? "" : scale.toFixed(4);
  }
  const seen = () => !document.hidden && !document.body.classList.contains("sheet-open");

  const sunk = () => level < 0.004 && pulse < 0.004 && bins[0] < 0.004 && bins[20] < 0.004 && rings.every((r) => r.t >= 1);

  function frame(now) {
    if (!seen()) return stop();
    if (now - last < 15.5) return requestAnimationFrame(frame); // 60 a second at most
    const dt = Math.min(80, now - last);
    last = now;
    ease(dt, now);
    if (document.body.classList.contains("mini")) drawMini();
    else {
      draw(now);
      spin(dt);
      const k = calm.matches ? 0 : pulse;
      pulseCover(1 + k * 0.028);
      $("brandDot").style.transform = `scale(${1 + k * 0.6})`;
      $("playGlow").style.opacity = 0.35 + k * 0.5;
    }
    // Paused: let it sink, then stop.
    if (!GP.playing() && sunk()) return stop();
    requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    pulseCover(1);
  }
  function start() {
    if (running || !seen()) return;
    running = true;
    last = performance.now();
    requestAnimationFrame(frame);
  }

  GP.on("state", () => {
    showRecord();
    if (GP.playing()) start();
  });
  for (const ev of ["visibilitychange", "sheet"]) document.addEventListener(ev, () => (GP.playing() || !sunk()) && start()); // it may have been paused meanwhile
  document.addEventListener("deck-size", measure);
  document.addEventListener("mini", () => {
    measure();
    if (GP.playing()) start();
  });
  new ResizeObserver(measure).observe($("mini"));
  const recolor = () => {
    color();
    if (!running) draw(0);
  };
  GP.on("colors", recolor);
  GP.on("art", recolor);
})();
