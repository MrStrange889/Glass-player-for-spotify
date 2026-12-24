// Listens to the music, draws the desktop effects with it, passes the sound on to the
// player and the stage, and keeps the tray cover icon beating.
(function () {
  const S = GP.S;
  const canvas = document.getElementById("fx");
  const plain = document.getElementById("plain");
  let active = false; // effects window shown (setting on, no full-screen app)
  let wanted = false; // the player or the stage is drawing with the sound

  let fx = null;
  try {
    fx = FX.create(canvas, { maxFps: 60 });
  } catch (e) {
    console.error("effects:", e.message);
  }
  if (!fx) {
    canvas.hidden = true;
    plain.hidden = false;
  }

  // ---------- sound: what the system is playing right now ----------
  const BINS = 48;
  const POINTS = 96;
  const FFT = 2048;
  const sound = { ctx: null, an: null, stream: null, failed: false, opening: false };
  const db = new Float32Array(FFT / 2);
  const samples = new Float32Array(FFT);
  const zeros = (n) => new Array(n).fill(0);
  // The one audio frame, filled in again each time.
  const F = { level: 0, bass: 0, mid: 0, treble: 0, pulse: 0, beat: false, drop: false, bins: zeros(BINS), wave: zeros(POINTS) };

  // Opens a listener. When there's one already it's only let go once the new one is ready, so
  // nothing stands still in between.
  async function openSound() {
    if (sound.opening) return;
    sound.opening = true;
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      stream.getVideoTracks().forEach((t) => t.stop());
      const track = stream.getAudioTracks()[0];
      if (!track) throw new Error("no audio track");
      const ctx = new AudioContext();
      const an = ctx.createAnalyser();
      an.fftSize = FFT;
      an.smoothingTimeConstant = 0; // smoothing is done below, by time
      ctx.createMediaStreamSource(stream).connect(an);
      closeSound();
      Object.assign(sound, { ctx, an, stream, failed: false });
      bands = makeBands(ctx.sampleRate);
      // Changing speakers or headphones can end it: listen again.
      track.onended = () => {
        if (sound.stream !== stream) return;
        closeSound();
        setTimeout(update, 1500);
      };
    } catch (e) {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      closeSound(); // a new one is only opened when the old one is gone or has gone deaf
      sound.failed = true; // gentle breathing until the next try
    }
    sound.opening = false;
    watch.sum = -1;
    watch.since = performance.now();
    update();
  }
  function closeSound() {
    const { ctx, stream } = sound;
    sound.ctx = sound.an = sound.stream = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (ctx) ctx.close().catch(() => {});
  }

  // A listener can go dead without any error, mostly after a long pause: from then on it hears
  // nothing, or the same moment over and over. So while a song plays, sound that doesn't change at
  // all for a while means a new listener. It waits longer after each try, so a silent or muted song
  // doesn't keep opening new ones.
  const FIRST_WAIT = 1500;
  const watch = { sum: -1, since: 0, wait: FIRST_WAIT };
  function checkHearing(sum) {
    const now = performance.now();
    if (sum !== watch.sum) {
      if (sum > 0) watch.wait = FIRST_WAIT;
      watch.sum = sum;
      watch.since = now;
    } else if (!sound.opening && now - watch.since > watch.wait) {
      watch.wait = Math.min(30000, watch.wait * 2);
      watch.since = now;
      openSound();
    }
  }

  // 48 bands, evenly spaced to the ear from 40 Hz to 14 kHz: [first, last, lift in dB, place between two]
  let bands = null;
  function makeBands(rate) {
    const hz = rate / FFT;
    return Array.from({ length: BINS }, (_, i) => {
      const lo = 40 * Math.pow(350, i / BINS) / hz, hi = 40 * Math.pow(350, (i + 1) / BINS) / hz;
      return { lo, hi, narrow: hi - lo < 1.5, lift: Math.max(0, Math.log2(((lo + hi) / 2) * hz / 100)) * 3.2 };
    });
  }

  const B = new Float32Array(BINS); // 0..1 before smoothing
  const M = { top: -40, bassAvg: 0, dev: 0.05, pulse: 0, lastBeat: 0, ref: 0, fast: 0, calm: 0, calmEnd: -1e9, lastDrop: -1e9, armed: -1e9, prev: 0, waveTop: 0.1, time: 0 };

  function follow(from, to, dt, up, down) {
    return from + (to - from) * (1 - Math.exp(-dt / (to > from ? up : down)));
  }
  const mean = (a, b) => {
    let s = 0;
    for (let i = a; i < b; i++) s += B[i];
    return s / (b - a);
  };

  // Fills in F from the sound. Safe to call at any rate.
  function listen(now) {
    const dt = Math.min(0.2, Math.max(0.001, (now - M.time) / 1000));
    if (now - M.time < 4) return F;
    M.time = now;
    if (!sound.an || sound.ctx.state !== "running") {
      if (GP.playing() && !sound.opening) checkHearing(-2);
      return breathe(now, dt);
    }
    sound.an.getFloatFrequencyData(db);
    sound.an.getFloatTimeDomainData(samples);
    let all = 0;
    for (let i = 0; i < FFT; i += 8) all += Math.abs(samples[i]);
    checkHearing(all);

    // Loudness of each band. The loudest one sets the scale, so quiet volume looks just as alive.
    let top = -120;
    for (let i = 0; i < BINS; i++) {
      const b = bands[i];
      let v = -120;
      if (b.narrow) {
        const x = (b.lo + b.hi) / 2, k = Math.floor(x);
        const l = db[k], r = db[k + 1];
        v = l + (r - l) * (x - k);
      } else for (let k = Math.floor(b.lo); k <= b.hi && k < db.length; k++) if (db[k] > v) v = db[k];
      v = v > -120 ? v + b.lift : -120;
      B[i] = v;
      if (v > top) top = v;
    }
    M.top = Math.max(-78, follow(M.top, top, dt, 0.12, 7));
    const quiet = top < -88;
    for (let i = 0; i < BINS; i++) {
      const v = quiet ? 0 : Math.min(1, Math.max(0, (B[i] - (M.top - 44)) / 44));
      B[i] = v * v * (1.5 - 0.5 * v); // makes the peaks stand out
      F.bins[i] = Math.round(follow(F.bins[i], B[i], dt, 0.018, 0.13) * 1000) / 1000;
    }
    const bass = mean(0, 12), mid = mean(12, 32), treble = mean(32, 48);
    F.bass = follow(F.bass, Math.min(1, bass * 1.25), dt, 0.02, 0.12);
    F.mid = follow(F.mid, Math.min(1, mid * 1.5), dt, 0.03, 0.14);
    F.treble = follow(F.treble, Math.min(1, treble * 1.7), dt, 0.02, 0.1);
    F.level = follow(F.level, Math.min(1, (bass * 0.45 + mid * 0.35 + treble * 0.2) * 1.55), dt, 0.12, 0.35);

    // A beat is a jump in the low end above its recent average.
    const kick = mean(0, 9), rise = kick - M.prev, jump = kick - M.bassAvg;
    F.beat = !quiet && rise > 0.015 && jump > Math.max(0.07, M.dev * 1.35) && now - M.lastBeat > 230;
    if (F.beat) {
      M.lastBeat = now;
      M.pulse = Math.min(1, 0.55 + jump * 1.6);
    } else M.pulse *= Math.exp(-dt / 0.13);
    F.pulse = M.pulse;
    M.prev = kick;
    M.dev = follow(M.dev, Math.abs(jump), dt, 0.5, 0.5);
    M.bassAvg = follow(M.bassAvg, kick, dt, 0.35, 0.35);

    // A drop: the bass comes back with a bang after a calmer stretch.
    let sum = 0;
    for (let i = 0; i < FFT; i += 4) sum += samples[i] * samples[i];
    const power = Math.sqrt(sum / (FFT / 4)) * (0.25 + kick);
    M.fast = follow(M.fast, power, dt, 0.09, 0.35);
    M.ref = Math.max(1e-4, follow(M.ref, M.fast, dt, 1.2, 28));
    if (M.fast < M.ref * 0.52) {
      M.calm += dt;
      M.calmEnd = now;
    } else if (now - M.calmEnd > 900) M.calm = 0;
    if (F.beat && M.calm > 2.5) M.armed = now; // the first beat back; is it a big one?
    F.drop = !quiet && now - M.armed < 350 && M.fast > M.ref * 0.6 && now - M.lastDrop > 12000;
    if (F.drop) {
      M.lastDrop = now;
      M.armed = -1e9;
      M.calm = 0;
    }

    // The wave starts where the sound crosses zero, so it stands still instead of jittering.
    let start = 0;
    const span = 1150;
    for (let i = 1; i < FFT - span; i++)
      if (samples[i - 1] <= 0 && samples[i] > 0) {
        start = i;
        break;
      }
    let loud = 0;
    const step = span / POINTS;
    for (let i = 0; i < POINTS; i++) {
      const from = Math.floor(start + i * step), to = Math.floor(start + (i + 1) * step);
      let v = 0;
      for (let k = from; k < to; k++) v += samples[k];
      v /= to - from;
      F.wave[i] = v;
      if (v > loud) loud = v;
      else if (-v > loud) loud = -v;
    }
    M.waveTop = Math.max(0.004, follow(M.waveTop, loud, dt, 0.05, 3));
    for (let i = 0; i < POINTS; i++) F.wave[i] = Math.round(Math.max(-1, Math.min(1, (F.wave[i] / M.waveTop) * 0.95)) * 1000) / 1000;
    return F;
  }

  // Without the sound (capture not allowed) everything breathes gently instead, on the song's beats if known.
  let lastPulse = 0;
  function breathe(now, dt) {
    const t = now / 1000, on = GP.playing() ? 1 : 0, p = GP.pulse();
    const slow = 0.5 + 0.5 * Math.sin(t * 1.1), known = !!(S.beats && S.beats.beats && S.beats.beats.length);
    F.beat = known ? p > lastPulse + 0.25 : Math.floor(t / 1.6) !== Math.floor((t - dt) / 1.6);
    lastPulse = p;
    F.drop = false;
    F.pulse = known ? p : 0.12 + 0.3 * slow * slow;
    F.level = (0.34 + 0.1 * Math.sin(t * 0.37)) * on;
    F.bass = (0.24 + 0.2 * slow) * on;
    F.mid = (0.28 + 0.12 * Math.sin(t * 0.83)) * on;
    F.treble = (0.2 + 0.1 * Math.sin(t * 1.7)) * on;
    for (let i = 0; i < BINS; i++) F.bins[i] = on * Math.max(0.03, 0.26 + 0.13 * Math.sin(t * 1.3 + i * 0.45) + 0.1 * Math.sin(t * 0.7 - i * 0.21) - i * 0.002);
    for (let i = 0; i < POINTS; i++) F.wave[i] = on * (0.32 * Math.sin(i * 0.13 + t * 1.7) + 0.14 * Math.sin(i * 0.31 - t * 2.3)) * Math.sin((i / (POINTS - 1)) * Math.PI);
    return F;
  }

  // ---------- which effects, in which colours ----------
  const look = () => ({ ...LOOKS.FX_DEFAULTS, ...S.settings.fx });
  let lively = true; // Auto VJ: a loud part of the song
  let push = 1;
  let energy = 0.5, usual = 0.45, lastSwitch = 0;

  function applyLook() {
    if (!fx) return;
    const l = look();
    let on = l.on || [];
    if (l.auto) {
      const t = S.state && S.state.track;
      const mix = FX.autoMix(t ? t.uri || t.name + t.artist : "");
      on = mix.on.concat(lively ? mix.loud : [], on.filter((id) => LOOKS.EFFECTS[id].group === "song"));
    }
    fx.quality(S.settings.fxQuality);
    fx.set({ ...l, on, strength: Math.min(100, l.strength * (l.auto ? push : 1)) });
  }
  function applyColors() {
    const list = FX.resolveColors(look());
    if (fx) fx.colors(list);
    const css = document.documentElement.style;
    css.setProperty("--c1", list[0]);
    css.setProperty("--c2", list[1] || list[0]);
  }
  // Quiet verses calm down, choruses open up.
  function autoShift(now, dt) {
    if (!look().auto) return;
    energy = follow(energy, F.level * 0.6 + F.bass * 0.4, dt, 1.6, 2.6);
    usual = follow(usual, energy, dt, 25, 25);
    if (now - lastSwitch < 3000) return;
    const next = lively ? energy > usual * 0.8 : energy > usual * 0.98;
    const p = Math.round(Math.max(0.65, Math.min(1.25, 0.95 + (energy - usual) * 1.8)) * 10) / 10;
    if (next === lively && p === push) return;
    lively = next;
    push = p;
    lastSwitch = now;
    applyLook();
  }

  // ---------- the loop ----------
  // Runs with the screen while effects show. When only the sound is wanted (effects off or
  // hidden, where the screen loop stops) a timer sends it instead.
  let raf = 0;
  let timer = null;
  let lastDraw = 0;
  let lastSend = 0;
  let missedBeat = false;
  let missedDrop = false;
  let lostFor = 0;

  function share(now) {
    missedBeat = missedBeat || F.beat;
    missedDrop = missedDrop || F.drop;
    if (!wanted || now - lastSend < 31) return;
    lastSend = now;
    const beat = F.beat, drop = F.drop;
    F.beat = missedBeat;
    F.drop = missedDrop;
    window.glass.sendAudio(F);
    F.beat = beat;
    F.drop = drop;
    missedBeat = missedDrop = false;
  }
  function draw(ts) {
    raf = 0;
    const playing = GP.playing();
    if (!active) return;
    raf = requestAnimationFrame(draw);
    if (ts - lastDraw < 14.5) return; // about 60 a second, also on fast monitors
    const dt = Math.min(0.1, (ts - lastDraw) / 1000);
    lastDraw = ts;
    if (playing) {
      listen(performance.now());
      autoShift(ts, dt);
      share(ts);
    }
    // If the graphics card drops the picture and doesn't bring it back soon, the plain glow steps in.
    lostFor = fx && fx.lost ? lostFor + dt : 0;
    if (fx) plain.hidden = lostFor < 3;
    if (fx && lostFor < 3) {
      fx.frame(playing ? F : null, ts);
      if (!playing && (fx.idle || fx.lost)) stopDrawing(); // everything has faded away
    } else {
      plain.style.opacity = playing ? String(0.4 + F.pulse * 0.4) : "0";
      if (!playing) stopDrawing();
    }
  }
  function stopDrawing() {
    cancelAnimationFrame(raf);
    raf = 0;
    plain.classList.remove("live");
  }
  function tick() {
    const now = performance.now();
    listen(now);
    share(now);
  }

  let wasPlaying = false;
  let closeTimer = null;
  function update() {
    const playing = GP.playing();
    const needed = playing && (active || wanted);
    if (playing) {
      clearTimeout(closeTimer);
      closeTimer = null;
      if (!sound.an && !sound.failed) openSound();
      if (!wasPlaying) Object.assign(watch, { sum: -1, since: performance.now(), wait: FIRST_WAIT });
    } else if (sound.an && !closeTimer) {
      // Stop listening after a few seconds of pause. The next play starts a fresh listener, because
      // one that was put to rest can stay deaf.
      closeTimer = setTimeout(() => {
        closeTimer = null;
        if (!GP.playing()) closeSound();
      }, 4000);
    }
    wasPlaying = playing;
    if (active && playing && !raf) {
      plain.classList.add("live");
      raf = requestAnimationFrame(draw);
    }
    if (!active && raf) stopDrawing();
    const useTimer = needed && !active;
    if (useTimer && !timer) timer = setInterval(tick, 33);
    if (!useTimer && timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function resize() {
    if (fx) fx.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio);
  }
  window.addEventListener("resize", resize);
  resize();

  const setActive = (on) => {
    active = !!on;
    if (!active && fx) fx.clear(); // nothing left over when the window shows again
    update();
  };
  window.glass.on("glow-active", setActive);
  // The first message can come before this page is ready to hear it, so ask as well.
  window.glass.snapshot().then((snap) => setActive(snap.glowActive));
  window.glass.on("audio-wanted", (on) => {
    wanted = !!on;
    update();
  });
  GP.on("state", update);
  GP.on("settings", () => {
    applyLook();
    applyColors();
  });
  GP.on("colors", applyColors);

  // ---------- a new song: cover burst and title card ----------
  let shown = null; // the last song seen, so each one is announced once
  let coming = null; // { uri, image } picture ready, waiting for its song details
  function announce() {
    const t = S.state && S.state.track;
    if (!coming || !t || t.uri !== coming.uri) return;
    const { image } = coming;
    coming = null;
    if (!fx || !active || !GP.playing()) return;
    // Lyrics at the top would sit under the card, so it moves down out of their way.
    const st = S.settings;
    const top = st.lyrics && !st.lyricsBox && st.lyricsStyle && st.lyricsStyle.place === "top";
    fx.trigger("song", { image, title: t.name, artist: t.artist, at: top ? 0.62 : undefined });
  }
  function newArt() {
    const art = S.art, t = S.state && S.state.track;
    const uri = art ? art.uri : t && t.uri; // no art: this song has no cover
    if (!uri || uri === shown) return;
    const first = shown === null;
    shown = uri;
    if (first) return; // already playing when the app started
    if (!art) {
      coming = { uri, image: null };
      return announce();
    }
    const image = new Image();
    image.onload = () => {
      if (shown !== art.uri) return; // skipped on already
      coming = { uri: art.uri, image };
      announce();
    };
    image.src = art.dataUrl;
  }
  GP.on("art", newArt);
  let mixFor = null;
  GP.on("state", () => {
    announce();
    const uri = S.state && S.state.track && S.state.track.uri;
    if (uri === mixFor) return;
    mixFor = uri;
    applyLook();
  });

  // ---------- tray icon: album cover with a ring that beats ----------
  const SIZE = 32;
  const icon = document.createElement("canvas");
  icon.width = icon.height = SIZE;
  const ctx = icon.getContext("2d");
  const cover = new Image();
  let coverReady = false;
  let trayTimer = null;
  let lastSent = "";

  cover.onload = () => {
    coverReady = true;
    drawTray();
  };

  function drawTray() {
    if (!coverReady) return;
    // Use the beat that's already being followed; otherwise listen just for this.
    if (GP.playing() && !raf && !timer) listen(performance.now());
    const p = GP.playing() ? F.pulse : 0;
    const [c1] = GP.palette();
    const mid = SIZE / 2;
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.save();
    ctx.beginPath();
    ctx.arc(mid, mid, 11.5, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(cover, mid - 11.5, mid - 11.5, 23, 23);
    ctx.restore();
    ctx.beginPath();
    ctx.arc(mid, mid, 14, 0, Math.PI * 2);
    ctx.strokeStyle = GP.rgba(c1, GP.playing() ? 0.45 + p * 0.55 : 0.5);
    ctx.lineWidth = 2 + p * 1.6;
    ctx.stroke();
    const url = icon.toDataURL("image/png");
    if (url !== lastSent) {
      lastSent = url;
      window.glass.trayImage(url);
    }
  }

  function trayLoop() {
    clearInterval(trayTimer);
    trayTimer = null;
    if (GP.playing()) trayTimer = setInterval(drawTray, 110);
    drawTray();
  }

  GP.on("art", () => {
    coverReady = false;
    if (S.art) cover.src = S.art.dataUrl;
    else lastSent = ""; // main.js puts the app's own icon back
  });
  GP.on("state", trayLoop);
  GP.on("colors", drawTray);

  // The first details can arrive before this file has loaded.
  if (S.state || S.art) {
    if (S.art) cover.src = S.art.dataUrl;
    applyLook();
    applyColors();
    newArt();
    trayLoop();
    update();
  }
})();
