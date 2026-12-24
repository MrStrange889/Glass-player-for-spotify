// At most 60 pictures a second on every monitor (some windows draw less often, see "pace" below). On
// a 240 Hz screen everything here would otherwise be worked out and drawn four times as often, for no
// visible gain and a lot of processor time.
(function () {
  const real = window.requestAnimationFrame.bind(window);
  let waiting = new Map();
  let id = 0;
  let last = 0;
  let asked = false;
  let gap = 1000 / 60;
  window.setFrameRate = (n) => (gap = 1000 / n);
  function run(ts) {
    if (ts - last < gap - 2.2) return real(run); // a little early: take the next one
    last = ts;
    asked = false;
    const now = waiting;
    waiting = new Map();
    for (const fn of now.values()) {
      try {
        fn(ts);
      } catch (e) {
        reportError(e);
      }
    }
  }
  window.requestAnimationFrame = (fn) => {
    waiting.set(++id, fn);
    if (!asked) {
      asked = true;
      const spare = last + gap - performance.now();
      if (spare > 6 && spare < gap + 1) setTimeout(() => real(run), spare - 5);
      else real(run);
    }
    return id;
  };
  window.cancelAnimationFrame = (n) => waiting.delete(n);

  // CSS animations and transitions follow the monitor too, and one short fade is enough to make the
  // whole window draw 240 times a second. In the lyrics and on the stage something nearly always
  // fades, so there they're moved along here instead, in step with everything else.
  if (!/(lyrics|stage)\.html$/.test(location.pathname)) return;
  const held = new WeakMap(); // animation -> { at, from }
  let going = false;
  function step(ts) {
    going = false;
    for (const a of document.getAnimations()) {
      const h = held.get(a);
      if (a.playState === "running") {
        const from = Number(a.currentTime) || 0;
        a.pause();
        a.currentTime = from;
        held.set(a, { at: ts, from });
        going = true;
      } else if (h && a.playState === "paused") {
        const to = h.from + ts - h.at;
        if (to >= a.effect.getComputedTiming().endTime) a.finish();
        else {
          a.currentTime = to;
          going = true;
        }
      }
    }
    if (going) window.requestAnimationFrame(step);
  }
  const begin = () => {
    if (going) return;
    going = true;
    window.requestAnimationFrame(step);
  };
  document.addEventListener("animationstart", begin, true);
  document.addEventListener("transitionrun", begin, true);
})();

// Shared by all windows: keeps the now-playing state in sync and works out the
// live song position, the beat pulse and the album colours.
window.GP = (function () {
  const S = {
    connected: false,
    state: null,
    lyrics: null,
    beats: null,
    colors: null,
    art: null,
    settings: {},
    calm: false, // a full-screen game or video is running
    library: [],
    caps: {}, // what the Spicetify extension adds while it's connected: { extension, like, albums, lyrics }
    albums: null, // the artist's albums, with the extension
    cover: null, // three colours worked out from the cover
  };
  const listeners = {};
  let audioAt = -1e9;

  function emit(name) {
    (listeners[name] || []).forEach((fn) => fn(S[name], S));
    (listeners["*"] || []).forEach((fn) => fn(name, S));
  }

  const api = {
    S,
    audio: null, // the latest sound frame, in windows that receive the "audio" channel
    on(name, fn) {
      (listeners[name] = listeners[name] || []).push(fn);
    },

    // Current song position in ms, smoothed between updates.
    position() {
      const st = S.state;
      if (!st) return 0;
      const p = st.playing ? st.position + (Date.now() - st.ts) : st.position;
      return Math.max(0, Math.min(p, st.duration || p));
    },

    playing() {
      return !!(S.state && S.state.playing);
    },

    // 0..1 pulse that jumps on each beat and fades out, scaled by how loud the music is.
    pulse() {
      const b = S.beats;
      const t = api.position();
      if (!api.playing()) return 0;
      if (api.audio && performance.now() - audioAt < 300) return Math.max(0, Math.min(1, api.audio.pulse || 0));
      if (!b || !b.beats || !b.beats.length) {
        return 0.35 + 0.25 * Math.sin(Date.now() / 900); // gentle breathing when there's no beat data
      }
      let lo = 0,
        hi = b.beats.length - 1;
      if (t < b.beats[0]) return 0;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (b.beats[mid] <= t) lo = mid;
        else hi = mid - 1;
      }
      const since = t - b.beats[lo];
      const decay = Math.exp(-since / 170);
      return decay * api.loudness(t);
    },

    // 0.35..1 based on the loudness of the current part of the song.
    loudness(t) {
      const L = S.beats && S.beats.loudness;
      if (!L || !L.length) return 0.8;
      let lo = 0,
        hi = L.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (L[mid][0] <= t) lo = mid;
        else hi = mid - 1;
      }
      const db = L[lo][1];
      return Math.max(0.35, Math.min(1, (db + 30) / 26));
    },

    // Three colours that stand out on the album cover: [main, second, third]. With the extension,
    // Spotify's own picks lead and the cover fills in the rest.
    palette() {
      const own = S.cover || ["#ff4fa3", "#7a5cff", "#ffb14f"];
      const c = S.colors && S.art && S.colors.uri === S.art.uri && S.colors.colors;
      const picks = c ? [c.vibrant || c.light, c.prominent].filter(Boolean).map(vivid).filter(Boolean) : [];
      if (!picks.length) return own;
      const out = [picks[0]];
      for (const hex of [...picks.slice(1), ...own]) if (out.length < 3 && out.every((o) => apart(hueOf(o), hueOf(hex)) > 24)) out.push(hex);
      for (const hex of own) if (out.length < 3 && !out.includes(hex)) out.push(hex);
      return out.slice(0, 3);
    },

    rgba(hex, a) {
      const n = parseInt(hex.slice(1), 16);
      return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
    },

    // ---------- lyric looks (shared by the desktop lyrics and the preview) ----------
    LYRIC_DEFAULTS: LOOKS.LYRIC_DEFAULTS,
    LYRIC_FONTS: LOOKS.LYRIC_FONTS,
    LYRIC_EFFECTS: LOOKS.LYRIC_EFFECTS,
    lyricStyle: (style) => ({ ...LOOKS.LYRIC_DEFAULTS, ...LOOKS.LYRIC_EXTRAS, ...style }),
    applyLyricStyle(el, style, scale) {
      const s = api.lyricStyle(style);
      const album = api.palette()[0];
      const color = s.color === "album" ? album : s.color;
      el.style.setProperty("--ly-size", s.size * (scale || 1) + "px");
      const font = api.LYRIC_FONTS[s.font] || api.LYRIC_FONTS.modern;
      el.style.setProperty("--ly-font", font.css);
      el.style.setProperty("--ly-weight", font.weight || 800);
      el.style.setProperty("--ly-slant", font.slant || "normal");
      el.style.setProperty("--ly-space", font.space || "-0.01em");
      el.style.setProperty("--ly-color", color);
      // White text glows in the album's colour, coloured text in its own.
      el.style.setProperty("--ly-glow", color.toLowerCase() === "#ffffff" ? album : color);
      for (const fx of Object.keys(api.LYRIC_EFFECTS)) el.classList.toggle("fx-" + fx, fx === s.effect);
      const extra = moodColors(color, s.color === "album");
      for (const k in extra) el.style.setProperty("--ly-" + k, extra[k]);
      return s;
    },

    fmt(ms) {
      const s = Math.max(0, Math.floor((ms || 0) / 1000));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    },
  };

  // The extra colours a lyric line needs: sung and waiting words, and three that flow through the line.
  const rgb = (hex) => (/^#[0-9a-f]{6}$/i.test(hex || "") ? [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) : [255, 255, 255]);
  const hexOf = (c) => "#" + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const WHITE = [255, 255, 255];
  const grey = (c) => Math.max(...c) - Math.min(...c) < 40;
  function lift(c) {
    // light enough to read over dark, still clearly coloured
    const bright = (v) => (0.3 * v[0] + 0.59 * v[1] + 0.11 * v[2]) / 255;
    if (bright(c) >= 0.6) return c;
    const top = Math.max(...c, 1);
    if (!grey(c)) {
      // full strength first, so dark covers give vivid colours instead of muddy ones
      const low = Math.min(...c) * 0.5;
      c = c.map((v) => ((v - low) / (top - low)) * 255);
    }
    const light = bright(c);
    return light < 0.6 ? mix(c, WHITE, (0.6 - light) / (1 - light)) : c;
  }
  function turn(c, deg) {
    // same brightness, neighbouring hue
    const a = (deg * Math.PI) / 180,
      k = Math.cos(a),
      s = Math.sin(a) * 0.577,
      o = (1 - k) / 3;
    return [0, 1, 2].map((i) => c[i] * (k + o) + c[(i + 1) % 3] * (o - s) + c[(i + 2) % 3] * (o + s)).map((v) => Math.max(0, Math.min(255, v)));
  }
  function moodColors(color, isAlbum) {
    const c = rgb(color);
    const [main, second] = api.palette().map(rgb);
    const plain = grey(c) && !isAlbum;
    let sung = plain ? lift(main) : c;
    let wait = plain ? c : mix(c, WHITE, 0.6);
    let waitAlpha = 0.92;
    if (plain && grey(main)) {
      sung = c; // black and white cover: fill from faint to full instead
      waitAlpha = 0.45;
    } else if (grey(sung)) waitAlpha = 0.45;
    const two = grey(second) ? turn(lift(main), 50) : lift(second);
    const flow = plain ? [c, lift(main), two] : isAlbum ? [lift(main), two, mix(lift(main), WHITE, 0.75)] : [c, lift(turn(c, 48)), mix(c, WHITE, 0.7)];
    return { sung: hexOf(sung), wait: `rgba(${wait.map(Math.round).join(",")},${waitAlpha})`, c1: hexOf(flow[0]), c2: hexOf(flow[1]), c3: hexOf(flow[2]) };
  }

  // ---------- colours from the cover ----------
  function toHsl(r, g, b) {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b),
      min = Math.min(r, g, b),
      d = max - min,
      l = (max + min) / 2;
    if (!d) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }
  function toHex(h, s, l) {
    h = ((h % 360) + 360) % 360;
    const f = (n) => {
      const k = (n + h / 30) % 12;
      const v = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      return Math.round(v * 255).toString(16).padStart(2, "0");
    };
    return "#" + f(0) + f(8) + f(4);
  }
  const hueOf = (hex) => toHsl(...rgb(hex))[0];
  const apart = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  // Bright enough to glow, whatever the cover: most of them are mostly dark or brown.
  function bright(h, s, l) {
    const blue = apart(h, 240) < 45 ? 0.07 : 0; // blues look darker than they measure
    return toHex(h, Math.max(0.62, Math.min(0.95, s * 1.25)), Math.max(0.57 + blue, Math.min(0.7, l)));
  }
  // A colour Spotify picked, made to glow; null when it's too grey to be a colour.
  function vivid(hex) {
    const c = rgb(hex);
    return grey(c) ? null : bright(...toHsl(...c));
  }

  // px: RGBA values. Finds the colours that stand out on the cover. Every window works them out from
  // the same cover in the same way, so the lyrics, effects and player always match.
  api.coverColors = function (px) {
    const bins = Array.from({ length: 24 }, () => ({ w: 0, x: 0, y: 0, s: 0, l: 0 }));
    let strong = 0,
      count = 0;
    for (let i = 0; i < px.length; i += 4) {
      const [h, s, l] = toHsl(px[i], px[i + 1], px[i + 2]);
      const chroma = (Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2])) / 255;
      const w = chroma * chroma * (0.25 + l);
      const b = bins[Math.floor(h / 15) % 24];
      const rad = (h * Math.PI) / 180;
      b.w += w;
      b.x += Math.cos(rad) * w;
      b.y += Math.sin(rad) * w;
      b.s += s * w;
      b.l += l * w;
      strong += chroma;
      count++;
    }
    if (strong / count < 0.035) return ["#dfe6f5", "#9fb2dc", "#ffffff"]; // black and white cover: silver
    const middle = (b) => (Math.atan2(b.y, b.x) * 180) / Math.PI;
    // Count neighbouring shades together so one colour split across two groups still wins.
    const score = (i) => bins[i].w + 0.5 * (bins[(i + 1) % 24].w + bins[(i + 23) % 24].w);
    const order = bins.map((b, i) => ({ b, score: score(i) })).filter((x) => x.b.w > 0).sort((x, y) => y.score - x.score);
    const best = order[0];
    const h1 = middle(best.b);
    const chosen = [[h1, best.b]];
    for (const o of order) {
      if (chosen.length === 3) break;
      const h = middle(o.b);
      if (o.score > best.score * 0.2 && chosen.every(([k]) => apart(k, h) >= 38)) chosen.push([h, o.b]);
    }
    // One-colour covers: add neighbouring shades so gradients still have somewhere to go.
    for (const shift of [-30, 28]) if (chosen.length < 3) chosen.push([h1 + shift, best.b]);
    return chosen.map(([h, b]) => bright(h, b.s / b.w, b.l / b.w));
  };
  function sampleColors({ uri, dataUrl }) {
    const img = new Image();
    img.onload = () => {
      if (!S.art || S.art.uri !== uri) return; // the song changed meanwhile
      const c = document.createElement("canvas");
      c.width = c.height = 48;
      const x = c.getContext("2d", { willReadFrequently: true });
      x.drawImage(img, 0, 0, 48, 48);
      S.cover = api.coverColors(x.getImageData(0, 0, 48, 48).data);
      emit("colors");
    };
    img.src = dataUrl;
  }

  const g = window.glass;

  // ---------- pace: how many pictures a second this window draws ----------
  // Full speed only where you're looking, and low power while a game or video is full screen.
  const page = location.pathname.split("/").pop();
  let near = false; // the mouse is over the window
  function pace() {
    let n = 60;
    if (page === "player.html") n = S.calm ? 20 : near || document.hasFocus() ? 60 : 30;
    else if (page === "lyrics.html") n = !S.calm && (S.settings.lyricsStyle || {}).mode === "bounce" ? 60 : 30;
    else if (page === "glow.html") n = S.calm ? 30 : 60;
    window.setFrameRate(n);
  }
  for (const [type, over] of [["pointerenter", true], ["pointerleave", false]]) document.documentElement.addEventListener(type, () => ((near = over), pace()));
  addEventListener("focus", pace);
  addEventListener("blur", pace);
  api.on("settings", pace);
  api.on("calm", pace);
  pace();
  // Wait until every script on the page is listening, or the first song would be missed.
  const pageReady = new Promise((done) => (document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", done, { once: true }) : done()));
  Promise.all([g.snapshot(), pageReady]).then(([snap]) => {
    Object.assign(S, snap);
    if (S.art) sampleColors(S.art);
    ["connected", "caps", "state", "lyrics", "beats", "colors", "art", "albums", "settings", "library", "calm"].forEach(emit);
  });
  ["state", "lyrics", "beats", "colors", "albums", "connected", "caps", "settings", "library", "calm"].forEach((ch) =>
    g.on(ch, (payload) => {
      S[ch] = payload;
      emit(ch);
    })
  );
  g.on("art", (payload) => {
    S.art = payload;
    if (payload) sampleColors(payload); // the old colours stay until these are ready
    emit("art");
  });

  // Sound frames arrive about 30 times a second, so they skip the "*" listeners.
  g.on("audio", (frame) => {
    api.audio = S.audio = frame;
    audioAt = performance.now();
    for (const fn of listeners.audio || []) fn(frame, S);
  });

  return api;
})();


// ---------- which lyric is being sung ----------
(function () {
  const S = GP.S;
  const LEAD = 250; // each line shows a touch early so it's readable as it's sung
  const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const letters = (text) => {
    let n = 0;
    for (const _ of seg.segment(text)) n++;
    return n;
  };
  const isBlank = (text) => !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(text || "");

  // Only the start of each line is known, so how long it takes to sing is a guess from
  // its length. Long gaps before the next line don't slow it down.
  function singTime(text, room) {
    const guess = 900 + letters(text) * 120 + text.trim().split(/\s+/).length * 80;
    return Math.max(300, Math.min(room * 0.92, guess));
  }

  let parts = null,
    from = null,
    fromEnd = 0;
  // The song as a list of lines and gaps, in song time without the lead and delay.
  function build(L, songEnd) {
    if (parts && from === L && fromEnd === songEnd) return parts;
    from = L;
    fromEnd = songEnd;
    parts = [];
    const gap = (index, start, end) => parts.push({ index, text: "", start, end, gap: true });
    let i = 0;
    while (i < L.length && isBlank(L[i].text)) i++;
    if (i >= L.length) return parts;
    gap(i - 1, 0, L[i].t);
    while (i < L.length) {
      let next = i + 1;
      while (next < L.length && isBlank(L[next].text)) next++;
      const start = L[i].t;
      const last = next >= L.length;
      const end = last ? Infinity : L[next].t;
      const blank = next > i + 1 ? L[i + 1].t : end; // where an empty line says the singing stops
      const sung = start + singTime(L[i].text, Math.min(blank, songEnd || Infinity) - start);
      let stop = end;
      if (last) stop = sung + 4000;
      else if (blank < end && end - blank > 3500) stop = blank;
      else if (end - sung > 6500) stop = sung + 1800;
      parts.push({ index: i, text: L[i].text, start, end: stop, gap: false });
      if (stop < end) gap(i, stop, end);
      i = next;
    }
    return parts;
  }

  const shift = () => LEAD - ((S.settings && S.settings.lyricsDelay) || 0);

  GP.lyrics = {
    LEAD,
    singTime,
    // The timed lines of the current song, or null.
    lines() {
      const ly = S.lyrics;
      const t = S.state && S.state.track;
      return ly && t && ly.uri === t.uri && ly.lines && ly.lines.length ? ly.lines : null;
    },
    // Which line shows at this song position (-1 before the first).
    indexAt(ms) {
      const L = GP.lyrics.lines();
      if (!L) return -1;
      const at = ms + shift();
      if (at < L[0].t) return -1;
      let lo = 0,
        hi = L.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (L[mid].t <= at) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    },
    // What to show right now: { index, text, start, end, gap, prev, next }. Compare start and end with
    // GP.position(). In a long instrumental part gap is true and text is "" (end is Infinity after
    // the last line). prev and next are the neighbouring lines' text.
    current(ms) {
      const L = GP.lyrics.lines();
      if (!L) return null;
      const list = build(L, S.state.duration || 0);
      if (!list.length) return null;
      const off = shift();
      const at = (ms === undefined ? GP.position() : ms) + off;
      let lo = 0,
        hi = list.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (list[mid].start <= at) lo = mid;
        else hi = mid - 1;
      }
      const p = list[lo];
      if (!p.view || p.off !== off) {
        const near = (step) => {
          for (let j = lo + step; j >= 0 && j < list.length; j += step) if (!list[j].gap) return list[j].text;
          return "";
        };
        p.off = off;
        p.view = { index: p.index, text: p.text, start: p.start - off, end: p.end - off, gap: p.gap, prev: near(-1), next: near(1) };
      }
      return p.view;
    },
  };

  // ---------- one animated lyric line ----------
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const wordSeg = new Intl.Segmenter(undefined, { granularity: "word" });
  const UNSPACED = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff]/;
  const RTL = /^[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u;

  // Words with whether a space follows. Languages written without spaces are cut where words end.
  function split(text) {
    const out = [];
    for (const chunk of text.trim().split(/\s+/)) {
      if (!chunk) continue;
      if (UNSPACED.test(chunk)) {
        const first = out.length;
        for (const s of wordSeg.segment(chunk)) {
          if (s.isWordLike || out.length === first) out.push({ text: s.segment, space: false });
          else out[out.length - 1].text += s.segment;
        }
      } else out.push({ text: chunk, space: false });
      out[out.length - 1].space = true;
    }
    return out;
  }

  const node = (tag, cls) => {
    const e = document.createElement(tag);
    e.className = cls;
    return e;
  };
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // GP.lyricLine(el) draws ONE animated line inside el:
  //   style(style, scale, { maxHeight })  the saved lyricsStyle; scale shrinks it for previews
  //   show(text, { duration, elapsed })   next line; the old one leaves. ms. "" = countdown dots
  //   tick(nowMs, elapsed)                once per frame; elapsed is optional and keeps it exact
  //   beat(strength 0..1)                 optional: drive the beat yourself instead of GP.pulse()
  //   busy()                              false while nothing would change, so the owner may rest
  //   replay(), clear()
  GP.lyricLine = function (el) {
    el.classList.add("ly", "lyl-host");
    let st = GP.lyricStyle(null);
    let maxHeight = 0;
    let cur = null; // the line on screen
    let lastArgs = null;
    let clock = 0, // ms into the line
      lastNow = 0;
    let given = 0,
      givenAt = -1e9,
      lastPulse = 0,
      beats = 0;
    let width = 0;
    const leaving = new Map();

    function drop(line) {
      clearTimeout(leaving.get(line));
      leaving.delete(line);
      line.remove();
    }

    function leave(line, top) {
      line.classList.add("lyl-out");
      const now = el.getBoundingClientRect();
      const zoom = el.offsetWidth ? now.width / el.offsetWidth || 1 : 1;
      line.style.top = (top - now.top) / zoom + "px";
      leaving.set(line, setTimeout(() => drop(line), 700));
    }

    function layer(name, words) {
      const box = node("div", "lyl-" + name);
      const list = [];
      for (const w of words) {
        const s = node("span", "lyl-w" + (w.emoji ? " lyl-e" : ""));
        s.textContent = w.text;
        s.style.setProperty("--d", w.delay + "ms");
        s.style.setProperty("--n", w.count);
        s.style.setProperty("--side", w.side);
        box.append(s, w.space ? " " : "\u200b");
        list.push(s);
      }
      return { box, list };
    }

    function build(text, duration) {
      const line = node("div", "lyl");
      const words = split(text);
      const n = words.length;
      const speed = clamp(duration / 2600, 0.4, 1);
      line.style.setProperty("--k", speed);
      if (RTL.test(text)) {
        line.dir = "rtl";
        line.style.setProperty("--turn", "270deg");
      }
      line.classList.add("in-" + st.entrance, "mode-" + st.mode);

      // Where each word falls inside the line: longer words take longer, commas take a breath.
      const sing = singTime(text, duration);
      let total = 0;
      for (const w of words) {
        w.count = letters(w.text);
        w.emoji = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(w.text);
        w.weight = 1.6 + w.count;
        w.at = total;
        total += w.weight + (/[,.;:!?…।]$/.test(w.text) ? 1.8 : 0);
      }
      const lead = Math.min(200, duration * 0.08);
      const typing = Math.min(duration * 0.5, total * 48);
      const gapEach = Math.min(st.entrance === "slam" ? 85 : st.entrance === "fly" ? 60 : 48, 520 / n) * speed;
      words.forEach((w, i) => {
        w.start = lead + (w.at / total) * sing;
        w.length = Math.max(60, (w.weight / total) * sing);
        w.side = i % 2 ? 1 : -1;
        w.delay = Math.round(st.entrance === "type" ? (w.at / total) * typing : i * gapEach);
        w.p = -1;
      });
      line.style.setProperty("--type", typing / total + "ms");

      const box = node("i", "lyl-box");
      const back = layer("b", words),
        halo = layer("g", words),
        front = layer("f", words);
      line.append(box, back.box, halo.box, front.box);
      if (st.entrance === "slam") line.prepend(node("i", "lyl-shock"));
      let caret = null;
      if (st.entrance === "type") line.append((caret = node("i", "lyl-caret")));
      return { line, words, box, caret, halo: halo.box, layers: [back.list, halo.list, front.list], front: front.box, frontWords: front.list, typing, total, moving: true, fit: 1, dots: null, haloAt: -1 };
    }

    // Three dots that fill up until the singing starts again.
    function buildDots(duration) {
      const line = node("div", "lyl lyl-dots");
      const dots = [0, 1, 2].map(() => node("i", "lyl-dot"));
      line.append(...dots);
      return { line, words: [], dots, duration, moving: true };
    }

    // Makes the text fit: smaller first, and only then cut short.
    function fit() {
      if (!cur || cur.dots || !el.offsetWidth) return;
      const { line, front } = cur;
      let f = 1;
      let rows = 0;
      line.style.setProperty("--fit", 1);
      const size = parseFloat(getComputedStyle(front).fontSize) || 46;
      for (let go = 0; go < 9; go++) {
        rows = Math.round(front.offsetHeight / (size * f * 1.2));
        const tall = maxHeight && front.offsetHeight > maxHeight;
        if ((rows <= 3 && !tall) || f <= 0.42) break;
        f = Math.max(0.42, f * (rows > 3 ? clamp(Math.sqrt(3 / rows) * 1.04, 0.75, 0.94) : clamp(maxHeight / front.offsetHeight, 0.75, 0.97)));
        line.style.setProperty("--fit", f);
      }
      cur.fit = f;
      if (rows > 3) {
        const limit = cur.frontWords[0].offsetTop + size * f * 1.2 * 2.5;
        let keep = cur.frontWords.findIndex((w) => w.offsetTop > limit);
        if (keep > 0) {
          for (const list of cur.layers) {
            for (const w of list.splice(keep)) {
              w.nextSibling.remove();
              w.remove();
            }
            list[keep - 1].textContent += "…";
          }
          cur.words.length = keep;
        }
      }
      // Remember where the words are, for the flowing colours, the caret and the box.
      let l = 1e9,
        r = 0;
      cur.words.forEach((w, i) => {
        const s = cur.frontWords[i];
        w.x = s.offsetLeft;
        w.y = s.offsetTop;
        w.w = s.offsetWidth;
        w.h = s.offsetHeight;
        l = Math.min(l, w.x);
        r = Math.max(r, w.x + w.w);
      });
      cur.em = size * f;
      cur.words.forEach((w, i) => cur.frontWords[i].style.setProperty("--x", Math.round(w.x + w.y * 0.5) + "px"));
      cur.box.style.left = l - cur.em * 0.14 + "px";
      cur.box.style.width = r - l + cur.em * 0.28 + "px";
    }

    function show(text, opts) {
      const o = opts || {};
      const duration = o.duration > 0 ? o.duration : 4000;
      const quiet = isBlank(text);
      lastArgs = [text, { duration: o.duration }];
      const old = cur;
      const top = old ? old.line.getBoundingClientRect().top : 0;
      for (const l of [...leaving.keys()]) drop(l);
      cur = null;
      clock = o.elapsed || 0;
      lastNow = 0;
      if (!quiet) cur = build(text, duration);
      else if (isFinite(o.duration) && duration - clock > 2500) cur = buildDots(duration);
      if (cur) {
        el.append(cur.line);
        fit();
      }
      if (old) {
        if (o.replace) old.line.remove();
        else leave(old.line, top);
      }
      if (cur) paint(0);
    }

    function pulseNow(now) {
      const p = now - givenAt < 300 ? given : GP.pulse();
      if (p > lastPulse + 0.12 && p > 0.3) beats++;
      lastPulse = p;
      return calm.matches ? 0 : p;
    }

    function paint(pulse) {
      const c = cur;
      if (c.dots) {
        const left = c.duration - clock;
        const span = c.duration - 500;
        for (let i = 0; i < 3; i++) {
          const p = clamp((clock / span) * 3 - i, 0, 1);
          const now = p > 0 && p < 1 ? 0.12 + 0.12 * Math.sin(clock / 260) : 0;
          const end = left < 600 ? clamp(left / 600, 0, 1) : 1;
          const s = (0.7 + 0.3 * p + now + pulse * 0.14 * (p > 0 ? 1 : 0.3)) * (end < 1 ? 0.2 + 0.8 * end + Math.sin(end * Math.PI) * 0.7 : 1);
          c.dots[i].style.transform = `translateY(${(Math.sin(clock / 420 - i * 0.8) * (calm.matches ? 0 : 0.07)).toFixed(3)}em) scale(${s.toFixed(3)})`;
          c.dots[i].style.opacity = ((0.35 + 0.65 * p) * end).toFixed(2);
        }
        return;
      }

      let moving = false;
      const mode = st.mode;
      const halo = mode === "still" ? 1 : Math.round((0.72 + 0.28 * pulse) * 25) / 25;
      if (halo !== c.haloAt) c.halo.style.opacity = c.haloAt = halo;

      if (mode === "sweep") {
        for (let i = 0; i < c.words.length; i++) {
          const w = c.words[i];
          const p = Math.round(clamp((clock - w.start) / w.length, 0, 1) * 200) / 200;
          if (p < 1) moving = true;
          if (p === w.p) continue;
          w.p = p;
          c.frontWords[i].style.setProperty("--p", p);
          const lit = p > 0.12;
          if (lit !== w.lit) {
            w.lit = lit;
            c.layers[1][i].classList.toggle("lyl-on", lit);
            c.frontWords[i].classList.toggle("lyl-on", lit);
          }
        }
      } else if (mode === "flow") {
        moving = true;
        const x = Math.round((clock * (calm.matches ? 0.012 : 0.09) * c.em) / 46);
        if (x !== c.flowAt) c.front.style.setProperty("--flow", (c.flowAt = x) + "px");
      } else if (mode === "bounce") {
        moving = true;
        for (let i = 0; i < c.words.length; i++) {
          const w = c.words[i];
          // A hop as the word is sung, plus every other word jumping on the beat.
          const u = (clock - w.start) / 460;
          const hop = u > 0 && u < 1 && !calm.matches ? Math.sin(Math.PI * Math.pow(u, 0.7)) : 0;
          const beat = pulse * ((i + beats) % 2 ? 1 : 0.3);
          const y = Math.round(-(hop * 0.24 + beat * 0.15) * c.em * 4) / 4;
          const s = Math.round((1 + hop * 0.1 + beat * 0.05) * 250) / 250;
          const turn = Math.round((hop * 2.5 + beat * 1.6) * w.side * Math.min(1, (c.em * 2) / w.w) * 10) / 10;
          if (y !== w.ty || s !== w.ts || turn !== w.tr) {
            w.ty = y;
            w.ts = s;
            w.tr = turn;
            const a = `0 ${y}px`,
              r = turn + "deg";
            for (const list of c.layers) {
              const e = list[i].style;
              e.translate = a;
              e.scale = s;
              e.rotate = r;
            }
          }
          const lit = hop > 0;
          if (lit !== w.lit) {
            w.lit = lit;
            c.frontWords[i].classList.toggle("lyl-on", lit);
          }
        }
      }

      if (c.caret && !c.caretDone) {
        moving = true;
        const at = (clock - c.shownAt) / c.typing;
        let k = 0;
        while (k < c.words.length - 1 && c.words[k + 1].at / c.total <= at) k++;
        const w = c.words[k];
        const step = clamp(((at - w.at / c.total) * c.total) / w.count, 0, 1);
        const part = Math.ceil(step * w.count) / w.count;
        const rtl = c.line.dir === "rtl";
        const x = w.x + c.em * 0.3 + (w.w - c.em * 0.6) * (rtl ? 1 - part : part);
        c.caret.style.transform = `translate(${x.toFixed(1)}px,${w.y + w.h / 2}px)`;
        if (at > 1) c.caret.classList.add("lyl-gone");
        if (at > 2.2) c.caretDone = true;
      }
      c.moving = moving;
    }

    const api = {
      show,
      beat(strength) {
        given = clamp(strength || 0, 0, 1);
        givenAt = performance.now();
      },
      style(style, scale, more) {
        const before = st;
        st = GP.applyLyricStyle(el, style, scale) || GP.lyricStyle(style);
        if (more && "maxHeight" in more) maxHeight = more.maxHeight;
        if (cur && lastArgs && (before.mode !== st.mode || before.entrance !== st.entrance)) api.replay();
        else fit();
      },
      tick(now, elapsed) {
        if (!cur) return;
        if (elapsed !== undefined) clock = elapsed;
        else if (lastNow) clock += clamp(now - lastNow, 0, 250);
        lastNow = now;
        if (cur.shownAt === undefined) cur.shownAt = clock;
        paint(pulseNow(performance.now()));
      },
      busy: () => !!cur && cur.moving,
      // Same line again from the start, to show off a new entrance.
      replay() {
        if (lastArgs) show(lastArgs[0], { ...lastArgs[1], elapsed: 0, replace: true });
      },
      clear() {
        for (const l of [...leaving.keys()]) drop(l);
        if (cur) cur.line.remove();
        cur = lastArgs = null;
      },
    };
    new ResizeObserver(() => {
      if (el.offsetWidth !== width) {
        width = el.offsetWidth;
        fit();
      }
    }).observe(el);
    return api;
  };
})();
