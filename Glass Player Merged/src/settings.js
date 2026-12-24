// The saved settings: their defaults, a check for every value (whoever sends it), and bringing over
// the settings of the two older versions of Glass Player. Runs in the main process.
const fs = require("fs");
const path = require("path");
const LOOKS = require("./catalog");

const defaults = {
  lyrics: true,
  glow: true,
  glowHideFullscreen: true,
  playerOnTop: false,
  glass: "clear", // "clear" (wallpaper shows through) or "frosted" (blurs what's behind)
  lrclibFallback: true, // look up lyrics and the real song length on lrclib.net
  songPictures: true, // look up album covers (Deezer) and artist photos (Spotify) for the song lists
  artistIds: {}, // Spotify ids of the artists in your library, for their photos
  romanise: true, // Punjabi/Hindi script lyrics shown in English letters
  monitor: "main", // "main" or "other": where the player, lyrics and effects go
  playerBounds: null,
  bigSize: null, // size of the full player while the small one is used
  spots: {}, // where the player was on each monitor: { main: { x, y }, other: { x, y } }
  launchAtLogin: false,
  library: [], // last library read from Spotify: { name, info, on }; on is true for the one that's playing
  links: [], // playlists added by link: { uri, name, info, image }
  covers: {}, // small covers for library tiles
  lyricsDelay: 0, // ms; positive shows the lyrics later
  lyricsStyle: null, // { size, font, effect, color, mode, entrance, place }; see catalog.js
  lyricsBox: null, // where you dragged the lyrics to: { x, cy, w, align }
  fx: null, // desktop effects; see FX_DEFAULTS in catalog.js
  fxQuality: "high", // "high" or "light" (half the detail, for slower PCs)
  mini: false, // small player
  miniOnTop: true, // the small player stays above other windows
  savedLooks: [], // your own looks from the Look studio
  stageLyrics: true,
  stageFx: true,
  stageScene: null, // last scene used on the full-screen stage
  vinyl: true, // spinning record behind the cover
  albumsView: false, // the artist's albums instead of the song deck (needs the Spicetify extension)
  shortcutsOn: true,
  shortcuts: {}, // only the ones changed from the defaults in main.js
};

// ---------- checks: each gives back a clean value, or undefined to refuse it ----------
const bool = (v) => (typeof v === "boolean" ? v : undefined);
const oneOf = (...list) => (v) => (list.includes(v) ? v : undefined);
const number = (lo, hi) => (v) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const has = (o, k) => typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k);
const text = (v, max) => (typeof v === "string" || typeof v === "number" ? String(v) : "").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, max);
const hex = (v) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : undefined);
const picture = (v, max) => (typeof v === "string" && v.length < max && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]*$/.test(v) ? v : "");
const fits = (pattern, v) => typeof v === "string" && pattern.test(v);
const ID = "[A-Za-z0-9]{22}";
const isItemUri = (v) => typeof v === "string" && new RegExp(`^spotify:(playlist|album|artist):${ID}$`).test(v);
const isPlayUri = (v) => typeof v === "string" && new RegExp(`^spotify:(track|album|artist|playlist|episode|show):${ID}$`).test(v);
const isAccel = (v) => typeof v === "string" && v.length < 60 && /^(?:(?:Control|Alt|Shift|Super)\+)*(?:[A-Z0-9]|num\d|F(?:[1-9]|1\d|2[0-4])|Up|Down|Left|Right|Space|Home|End|PageUp|PageDown|Insert|Delete)$/.test(v);

function rect(v, sized) {
  if (v === null) return null;
  const keys = sized ? ["x", "y", "width", "height"] : ["x", "y"];
  if (!isObject(v) || !keys.every((k) => Number.isFinite(v[k]) && Math.abs(v[k]) < 100000)) return undefined;
  return Object.fromEntries(keys.map((k) => [k, Math.round(v[k])]));
}

function fx(v) {
  if (v === null) return null;
  if (!isObject(v)) return undefined;
  const d = LOOKS.FX_DEFAULTS;
  const whole = (value, range, normal) => Math.round(number(...range)(value) ?? normal);
  const amt = {};
  if (isObject(v.amt)) for (const id of Object.keys(LOOKS.EFFECTS)) {
    const n = whole(v.amt[id], LOOKS.RANGES.amt, 100);
    if (n !== 100) amt[id] = n;
  }
  const custom = Array.isArray(v.custom) ? v.custom.slice(0, 3).map(hex) : [];
  return {
    vibe: text(v.vibe || "custom", 40),
    strength: whole(v.strength, LOOKS.RANGES.strength, d.strength),
    color: has(LOOKS.COLORS, v.color) ? v.color : d.color,
    auto: v.auto === true,
    on: Array.isArray(v.on) ? Object.keys(LOOKS.EFFECTS).filter((id) => v.on.includes(id)) : [...d.on],
    custom: custom.length === 3 && custom.every(Boolean) ? custom : [...d.custom],
    beat: whole(v.beat, LOOKS.RANGES.beat, 100),
    speed: whole(v.speed, LOOKS.RANGES.speed, 100),
    reach: whole(v.reach, LOOKS.RANGES.reach, 100),
    sides: Object.fromEntries(Object.keys(d.sides).map((k) => [k, !isObject(v.sides) || v.sides[k] !== false])),
    amt,
  };
}

function lyricsStyle(v) {
  if (v === null) return null;
  if (!isObject(v)) return undefined;
  const d = { ...LOOKS.LYRIC_DEFAULTS, ...LOOKS.LYRIC_EXTRAS };
  const pick = (list, key) => (has(list, v[key]) ? v[key] : d[key]);
  return {
    size: Math.round(number(...LOOKS.LYRIC_SIZE)(v.size) ?? d.size),
    font: pick(LOOKS.LYRIC_FONTS, "font"),
    effect: pick(LOOKS.LYRIC_EFFECTS, "effect"),
    color: v.color === "album" ? "album" : hex(v.color) || d.color,
    mode: pick(LOOKS.LYRIC_MODES, "mode"),
    entrance: pick(LOOKS.LYRIC_ENTRANCES, "entrance"),
    place: pick(LOOKS.LYRIC_PLACES, "place"),
  };
}

function savedLooks(v) {
  if (!Array.isArray(v)) return undefined;
  const out = [];
  for (const l of v.slice(0, 12)) {
    if (!isObject(l) || !fits(/^[a-z0-9]{1,16}$/, l.id) || out.some((o) => o.id === l.id)) continue;
    const { vibe, ...look } = fx(isObject(l.fx) ? l.fx : {});
    const { size, place, ...lyrics } = lyricsStyle(isObject(l.lyrics) ? l.lyrics : {});
    out.push({ id: l.id, name: text(l.name, 24).trim() || "My look", fx: look, lyrics });
  }
  return out;
}

function library(v) {
  if (!Array.isArray(v)) return undefined;
  return v.slice(0, 1000).filter((i) => isObject(i) && text(i.name, 200)).map((i) => ({ name: text(i.name, 200), info: text(i.info, 200), on: i.on === true }));
}
function links(v) {
  if (!Array.isArray(v)) return undefined;
  return v.slice(0, 200).filter((l) => isObject(l) && isItemUri(l.uri)).map((l) => ({ uri: l.uri, name: text(l.name, 200) || "Playlist", info: text(l.info, 60), image: picture(l.image, 200000) }));
}
function mapOf(check, max) {
  return (v) => {
    if (!isObject(v)) return undefined;
    const out = {};
    for (const [k, x] of Object.entries(v).slice(0, max)) {
      const good = k.length < 500 && k !== "__proto__" ? check(x) : undefined;
      if (good) out[k] = good;
    }
    return out;
  };
}

const checks = {
  lyrics: bool,
  glow: bool,
  glowHideFullscreen: bool,
  playerOnTop: bool,
  glass: oneOf("clear", "frosted"),
  lrclibFallback: bool,
  songPictures: bool,
  romanise: bool,
  monitor: oneOf("main", "other"),
  launchAtLogin: bool,
  lyricsDelay: (v) => { const n = number(-5000, 5000)(v); return n === undefined ? n : Math.round(n); },
  lyricsStyle,
  lyricsBox: (v) => (v === null ? null : undefined), // a window can only put them back
  fx,
  fxQuality: oneOf("high", "light"),
  miniOnTop: bool,
  savedLooks,
  stageLyrics: bool,
  stageFx: bool,
  stageScene: (v) => (v === null || (typeof v === "string" && /^[a-z]{1,20}$/.test(v)) ? v : undefined),
  vinyl: bool,
  albumsView: bool,
  shortcutsOn: bool,
};
// Only the app itself changes these, but the file they come from could hold anything.
const inside = {
  mini: bool,
  playerBounds: (v) => rect(v, true),
  bigSize: (v) => (v === null || (isObject(v) && v.width > 100 && v.width < 20000 && v.height > 100 && v.height < 20000) ? v && { width: Math.round(v.width), height: Math.round(v.height) } : undefined),
  spots: mapOf((v) => rect(v, false), 4),
  lyricsBox: (v) => (v === null || (isObject(v) && ["x", "cy", "w"].every((k) => Number.isFinite(v[k])) && ["left", "center", "right"].includes(v.align)) ? v && { x: v.x, cy: v.cy, w: v.w, align: v.align } : undefined),
  library,
  links,
  covers: mapOf((v) => picture(v, 60000) || undefined, 1200),
  artistIds: mapOf((v) => (typeof v === "string" && new RegExp(`^${ID}$`).test(v) ? v : undefined), 3000),
  shortcuts: mapOf((v) => (isAccel(v) ? v : undefined), 20),
};

// A value sent by one of the windows: undefined when the key or the value isn't allowed.
const fromWindow = (key, value) => (has(checks, key) ? checks[key](value) : undefined);

function cleanAll(raw) {
  const out = {};
  for (const [key, check] of Object.entries({ ...checks, ...inside })) {
    const good = isObject(raw) && has(raw, key) ? check(raw[key]) : undefined;
    out[key] = good === undefined ? structuredClone(defaults[key]) : good;
  }
  return out;
}

// { "<list key>": { items: [{ n, title, artist, len, off }], at, complete, gone } }
// off: it's listed but can't be played right now. gone: how many rows were songs removed from Spotify.
// One version wrote every song down twice, the second time under a number a few further on. In a short list
// no number is there twice, so the songs themselves are compared as well.
function doubled(items) {
  const at = new Map(items.map((s) => [s.n, s]));
  if (at.size < items.length) return true;
  const same = (a, b) => !!b && a.title === b.title && a.artist === b.artist && a.len === b.len;
  return items.length > 1 && [3, 4, 5, 6, 7, 8].some((d) => items.every((s) => same(s, at.get(s.n + d)) || same(s, at.get(s.n - d))));
}
function cleanSongs(raw) {
  const out = {};
  if (!isObject(raw)) return out;
  for (const [key, list] of Object.entries(raw).slice(0, 1200)) {
    if (key === "__proto__" || key.length > 500 || !isObject(list) || !Array.isArray(list.items)) continue;
    const items = list.items.slice(0, 12000).map(cleanSong).filter(Boolean);
    if (doubled(items)) continue; // read again when it's opened
    out[key] = { items, at: number(0, 1e14)(list.at) || 0, complete: list.complete === true, gone: Math.round(number(0, 12000)(list.gone) ?? 0) };
  }
  return out;
}
function cleanSong(s) {
  const title = isObject(s) ? text(s.title, 300) : "";
  if (!title) return null;
  return { n: Math.round(number(0, 100000)(s.n) ?? 0), title, artist: text(s.artist, 300), len: fits(/^\d+(:\d\d)+$/, s.len) ? s.len : "", ...(s.off === true && { off: true }) };
}

function readJson(file) {
  try {
    if (fs.statSync(file).size > 60e6) return null;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    return null;
  }
}

// ---------- the two older versions ----------
// Their files are only ever read.
const OLD_SPICETIFY = "glass-player"; // the one built on Spicetify
const OLD_NORMAL = "glass-player-normal-spotify"; // the one for ordinary Spotify

// The Spicetify version had other names for the same things.
function fromSpicetify(o) {
  const out = {};
  for (const k of ["lyrics", "glow", "glowHideFullscreen", "playerOnTop", "glass", "lrclibFallback", "romanise", "playerBounds", "shortcutsOn", "shortcuts", "fxQuality"]) if (has(o, k)) out[k] = o[k];
  const STYLE = { flow: { mode: "flow", effect: "glow", color: "#ffffff" }, neon: { mode: "still", effect: "neon", color: "album" }, karaoke: { mode: "sweep", effect: "glow", color: "#ffffff" }, clean: { mode: "still", effect: "glow", color: "#ffffff" } };
  const FONT = { bold: "modern", sleek: "sleek", elegant: "elegant", script: "script" };
  if (has(STYLE, o.lyricStyle) || Number.isFinite(o.lyricSize)) {
    out.lyricsStyle = { ...(STYLE[o.lyricStyle] || STYLE.flow), font: FONT[o.lyricFont] || "modern", entrance: o.lyricAnim, size: 46 * (Number(o.lyricSize) || 1), place: o.lyricPos };
  }
  if (isObject(o.lyricBox)) out.lyricsBox = o.lyricBox;
  if (Number.isFinite(o.lyricShift)) out.lyricsDelay = -o.lyricShift * 1000; // that one counted the other way round
  const look = (s) => {
    const IDS = { edges: ["edge"], splash: ["droplets", "confetti"], shock: ["frames"], comets: ["comets"], lightning: ["lightning"], sparks: ["sparkles"], bokeh: ["bokeh"], rain: ["rain"], aurora: ["aurora"], smoke: ["smoke"], wave: ["wave"], bars: ["bars"], wash: ["wash"] };
    const on = [], amt = {};
    for (const [old, ids] of Object.entries(IDS)) {
      if (isObject(s.fx) && s.fx[old]) on.push(...ids);
      const n = isObject(s.fxAmt) && Number(s.fxAmt[old]);
      if (n) for (const id of ids) amt[id] = n * 100;
    }
    const pc = (v) => (Number.isFinite(v) ? v * 100 : undefined);
    return { vibe: "custom", strength: Math.max(10, Math.min(100, (Number(s.fxPower) || 1) * 60)), color: s.colorMode, custom: s.customColors, on, amt, beat: pc(s.fxBeat), speed: pc(s.fxSpeed), reach: pc(s.edgeSize), sides: s.edgeSides };
  };
  if (isObject(o.fx)) out.fx = look(o);
  if (isObject(o.myVibe)) out.savedLooks = [{ id: "myvibe", name: "My vibe", fx: look(o.myVibe), lyrics: out.lyricsStyle || {} }];
  return out;
}

// Which older versions have settings on this PC, the one used last first.
function findOld(appData) {
  const out = [];
  for (const name of [OLD_SPICETIFY, OLD_NORMAL]) {
    try {
      const file = path.join(appData, name, "settings.json");
      out.push({ name, dir: path.dirname(file), at: fs.statSync(file).mtimeMs });
    } catch (e) {
      /* that one was never used here */
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

// The older versions' settings as this version keeps them, or null. When there are two, the one
// used last wins and the other fills in what it doesn't have.
function importOld(appData) {
  const found = findOld(appData);
  let all = {}, songs = {}, used = 0;
  for (const old of found.slice().reverse()) {
    const raw = readJson(path.join(old.dir, "settings.json"));
    if (!isObject(raw)) continue;
    used++;
    const next = old.name === OLD_SPICETIFY ? fromSpicetify(raw) : raw;
    if (old.name === OLD_NORMAL && raw.mini === true) next.playerBounds = null; // that was the small player's place
    const looks = [...(Array.isArray(next.savedLooks) ? next.savedLooks : []), ...(all.savedLooks || [])];
    all = { ...all, ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== null && v !== undefined)), savedLooks: looks };
    if (old.name === OLD_NORMAL) songs = readJson(path.join(old.dir, "songs.json")) || {};
  }
  if (!used) return null;
  const settings = cleanAll(all);
  // The other version may still start with Windows, and two of them at once would be a surprise.
  settings.launchAtLogin = false;
  settings.mini = false;
  return { settings, songs: cleanSongs(songs) };
}

module.exports = { defaults, fromWindow, cleanAll, cleanSongs, cleanSong, readJson, findOld, importOld, isObject, has, text, fits, number, isItemUri, isPlayUri, isAccel, picture };
