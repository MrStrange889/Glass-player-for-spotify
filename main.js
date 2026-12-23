// Glass Player: main process.
// Talks to Spotify through Windows media controls (media-bridge.ps1), owns the
// windows (player, lyrics, edge glow) and the tray icon, and stores settings.
const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, screen, net, session, desktopCapturer } = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
const { romanise, hasScript } = require("./src/romanise");
const { clean, choose } = require("./src/lrclib");

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// ---------- settings ----------
const settingsFile = path.join(app.getPath("userData"), "settings.json");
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
  monitor: "main", // "main" or "other": where the player, lyrics and glow go
  playerBounds: null,
  spots: {}, // where the player was on each monitor: { main: { x, y }, other: { x, y } }
  launchAtLogin: false,
  library: [], // last library read from Spotify: { name, info, on }; on is true for the one that's playing
  links: [], // playlists added by link: { uri, name, info, image }
  lyricsDelay: 0, // ms; positive shows the lyrics later
  lyricsStyle: null, // { size, font, effect, color }; see GP.LYRIC_DEFAULTS in src/common.js
  fx: null, // desktop effects { vibe, strength, color, auto, on }; see src/catalog.js
  mini: false, // small player
  savedLooks: [], // your own looks from the Look studio
  stageLyrics: true,
  stageFx: true,
  vinyl: true, // spinning record behind the cover
  stageScene: null, // last scene used on the full-screen stage
  covers: {}, // small covers for library tiles
};
let settings = { ...defaults };
try {
  settings = { ...defaults, ...JSON.parse(fs.readFileSync(settingsFile, "utf8")) };
} catch (e) {
  /* first run */
}
for (const i of settings.library) delete i.on; // which playlist is on is read again each time
// Saved a moment after the last change, so dragging a slider doesn't write the file over and over.
let saveTimer = null;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeSettings, 300);
}
function writeSettings() {
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
  } catch (e) {
    /* ignore */
  }
}

// ---------- shared now-playing state ----------
const now = {
  connected: false,
  state: null, // latest "state" message from Spotify
  lyrics: null, // { uri, lines, synced, source }
  beats: null, // { uri, beats, loudness, tempo }
  colors: null, // { uri, colors }
  art: null, // { uri, dataUrl }
};

let player = null;
let lyricsWin = null;
let glowWin = null;
let stageWin = null; // full-screen show, only while it's open
let tray = null;
let fullscreenApp = false; // on the monitor with the effects: they step aside
let gameOn = false; // on any monitor: everything switches to low power

function allWindows() {
  return [player, lyricsWin, glowWin, stageWin].filter((w) => w && !w.isDestroyed());
}
function broadcast(channel, payload) {
  for (const w of allWindows()) w.webContents.send(channel, payload);
}

// ---------- link to Spotify (Windows media controls) ----------
// Two small PowerShell helpers: "media" (what's playing, controls, volume) and "library"
// (playlists and songs, read from Spotify's own window). Each is restarted if it stops.
const helpers = {
  media: { file: "media-bridge.ps1", child: null, retry: 1000 },
  library: { file: "spotify-library.ps1", child: null, retry: 1000 },
};
function startHelper(h) {
  const ps = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const child = spawn(ps, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, h.file)], { windowsHide: true });
  h.child = child;
  let buf = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let m;
      try {
        m = JSON.parse(line);
      } catch (e) {
        continue;
      }
      h.retry = 1000;
      handleSpotify(m);
    }
  });
  child.stderr.on("data", (d) => console.error(h.file + ":", String(d).trim()));
  child.stdin.on("error", () => {});
  child.on("error", (e) => console.error(h.file, e.message));
  child.on("close", () => {
    if (h.child !== child) return;
    h.child = null;
    if (h === helpers.media) setConnected(false);
    else if (loading) handleSpotify({ type: "songs", key: loading.key, items: [], total: 0, done: true, error: "Reading the list stopped. Try again." });
    if (app.isQuitting) return;
    setTimeout(() => startHelper(h), h.retry);
    h.retry = Math.min(h.retry * 2, 30000);
  });
}

function setConnected(on) {
  now.connected = on;
  broadcast("connected", on);
  if (!on && now.state) {
    now.state = { ...now.state, playing: false };
    broadcast("state", now.state);
  }
}

function send(h, action, value) {
  if (!h.child || !h.child.stdin.writable) return false;
  h.child.stdin.write(JSON.stringify({ action, value }) + "\n");
  return true;
}
const sendCommand = (action, value) => send(helpers.media, action, value);
const askLibrary = (action, value) => send(helpers.library, action, value);

// ---------- song lists (kept on disk so they open straight away next time) ----------
const songsFile = path.join(app.getPath("userData"), "songs.json");
let songLists = {}; // key -> { items: [{ n, title, artist, len }], at, complete }
try {
  songLists = JSON.parse(fs.readFileSync(songsFile, "utf8"));
} catch (e) {
  /* none yet */
}
let loading = null; // { key, items, people } while a list is being read
function onSongs(m) {
  if (!loading || loading.key !== m.key) return;
  loading.items.push(...(m.items || []));
  Object.assign(loading.people, m.people);
  if (m.done) {
    loading.items.sort((a, b) => a.n - b.n);
    rememberArtists(loading.people);
    // Reading stops early when you pick a song meanwhile. That never replaces a longer list.
    const old = songLists[m.key];
    if (!m.error && !m.complete && old && old.items.length > loading.items.length) loading.items = old.items;
    else if (!m.error && loading.items.length) {
      songLists[m.key] = { items: loading.items, at: Date.now(), complete: !!m.complete };
      fs.writeFile(songsFile, JSON.stringify(songLists), () => {});
    }
  }
  const { items } = loading;
  if (m.done) loading = null;
  if (player && !player.isDestroyed()) player.webContents.send("songs", { key: m.key, items, total: m.total, done: m.done, complete: m.complete, error: m.error });
}
function rememberArtists(people) {
  const ids = { ...settings.artistIds };
  for (const i of settings.library) if (/^artist/i.test(i.info) && /^[A-Za-z0-9]{22}$/.test(people[i.name] || "")) ids[i.name] = people[i.name];
  if (JSON.stringify(ids) !== JSON.stringify(settings.artistIds)) setSetting("artistIds", ids);
}
// Pictures for the song lists, kept on disk once found.
const pictures = require("./src/covers")({ dir: path.join(app.getPath("userData"), "covers"), net, nativeImage, allowed: () => settings.songPictures !== false });
ipcMain.handle("picture", (_e, w) => {
  if (!w || typeof w !== "object") return "";
  const text = (v) => String(v || "").slice(0, 300);
  return pictures.get(w.artistId ? { artistId: text(w.artistId) } : { title: text(w.title), artist: text(w.artist), len: text(w.len) });
});
const target = (item) => ({ key: item.uri || `${item.name}|${item.info}`, uri: item.uri, name: String(item.name), info: item.info || "" });

// ---------- sleep timer ----------
let sleep = null; // { at, timer } or { song }
function setSleep(value) {
  if (sleep && sleep.timer) clearTimeout(sleep.timer);
  sleep = null;
  if (value === "song" && now.state) sleep = { song: now.state.track.uri };
  else if (Number(value) > 0) {
    const ms = Number(value) * 60000;
    sleep = { at: Date.now() + ms, timer: setTimeout(sleepNow, ms) };
  }
  broadcast("sleep", sleep && { at: sleep.at, song: !!sleep.song });
}
function sleepNow() {
  setSleep(0);
  if (now.state && now.state.playing) sendCommand("toggle");
}

async function lrclibSearch(title, artist) {
  const p = new URLSearchParams({ track_name: title, artist_name: artist });
  const res = await net.fetch("https://lrclib.net/api/search?" + p.toString(), { headers: { "User-Agent": "GlassPlayer/1.0" } });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

// Finds lyrics and the song's real length. Several artists arrive as "A, B", so the
// first one alone is tried when the full name finds nothing.
async function lookUp(track, duration) {
  const song = { title: track.name, artist: track.artist, album: track.album, duration };
  const latin = settings.romanise ? (lines) => (lines.some((l) => hasScript(l.text)) ? 0 : 1) : null;
  const first = track.artist.split(/, | & /)[0];
  for (const artist of new Set([track.artist, first])) {
    const found = choose(await lrclibSearch(clean(track.name), artist), { ...song, artist }, latin);
    if (found) return found;
  }
  return null;
}

let realLength = null; // { uri, duration }
async function loadLyrics(uri) {
  const current = () => now.state && now.state.track && now.state.track.uri === uri;
  if (!current() || !settings.lrclibFallback) return;
  let found = null;
  try {
    found = await lookUp(now.state.track, now.state.duration);
  } catch (e) {
    console.error("lyrics:", e.message);
  }
  if (!found || !current()) return;
  realLength = { uri, duration: found.duration };
  now.state = { ...now.state, duration: found.duration };
  broadcast("state", now.state);
  now.rawLyrics = found.lines ? { uri, synced: true, lines: found.lines, source: "lrclib" } : null;
  now.lyrics = displayLyrics(now.rawLyrics);
  broadcast("lyrics", now.lyrics);
}

// Lyrics as shown: romanised when the setting is on (English songs are untouched).
function displayLyrics(ly) {
  if (!ly || !settings.romanise) return ly;
  return { ...ly, lines: ly.lines.map((l) => ({ ...l, text: romanise(l.text) })) };
}

let lyricsTimer = null;
function handleSpotify(m) {
  switch (m.type) {
    case "connected":
      setConnected(!!m.value);
      if (m.value) askLibrary("library");
      break;
    case "state": {
      const prevUri = now.state && now.state.track && now.state.track.uri;
      const uri = m.track.uri;
      if (realLength && realLength.uri === uri) m.duration = realLength.duration;
      now.state = m;
      if (uri !== prevUri) {
        if (sleep && sleep.song && sleep.song !== uri) setTimeout(sleepNow, 0);
        now.lyrics = now.rawLyrics = null;
        broadcast("lyrics", null);
        clearTimeout(lyricsTimer);
        // Give Windows a moment to settle on the new song, and don't look up songs you skip past.
        lyricsTimer = setTimeout(() => loadLyrics(uri), 1200);
      }
      broadcast("state", m);
      updateTrayTooltip();
      break;
    }
    case "library":
      if (m.items && m.items.length) {
        settings.library = [].concat(m.items);
        saveSettings();
        broadcast("library", settings.library);
      }
      break;
    case "volume":
      if (player && !player.isDestroyed()) player.webContents.send("volume", m);
      break;
    case "search": {
      const done = searches.get(m.id);
      searches.delete(m.id);
      if (done) done({ ok: !m.error, items: [].concat(m.items || []), error: m.error });
      break;
    }
    case "songs":
      onSongs({ ...m, items: [].concat(m.items || []) });
      break;
    case "played":
      if (m.ok && m.resume) setTimeout(() => now.state && !now.state.playing && sendCommand("toggle"), 1500);
      broadcast("played", m);
      if (m.ok) setTimeout(() => askLibrary("library"), 1500); // shows which playlist is on now
      break;
    case "cover": {
      const type = m.data.startsWith("/9j/") ? "image/jpeg" : "image/png";
      now.art = { uri: m.uri, dataUrl: `data:${type};base64,${m.data}` };
      broadcast("art", now.art);
      if (now.state && now.state.track.uri === m.uri) pictures.keep({ title: now.state.track.name, artist: now.state.track.artist }, now.art.dataUrl);
      break;
    }
  }
}

// ---------- IPC from the windows ----------
ipcMain.handle("snapshot", () => ({ ...now, calm: gameOn, settings, library: settings.library }));
ipcMain.on("cmd", (_e, action, value) => sendCommand(action, value));
ipcMain.on("refresh-library", () => askLibrary("library"));
ipcMain.handle("song-lists", () => songLists);
ipcMain.on("load-songs", (_e, item) => {
  const v = target(item);
  loading = { key: v.key, items: [], people: {} };
  if (!askLibrary("songs", v)) handleSpotify({ type: "songs", key: v.key, items: [], total: 0, done: true, error: "Glass Player is still starting. Try again in a moment." });
});
ipcMain.on("play-song", (_e, item, song) => askLibrary("playsong", { item: target(item), song: { n: song.n, title: song.title, artist: song.artist } }));
// Song search: answers with { ok, items: [{ n, title, artist, len }], error }.
const searches = new Map();
let searchId = 0;
ipcMain.handle("search", (_e, q) => {
  const text = String(q || "").trim().slice(0, 120);
  if (!text) return { ok: true, items: [] };
  return new Promise((resolve) => {
    const id = ++searchId;
    for (const [old, done] of searches) {
      searches.delete(old);
      done({ ok: false, items: [], replaced: true });
    }
    searches.set(id, resolve);
    setTimeout(() => searches.delete(id) && resolve({ ok: false, items: [], error: "Spotify took too long to answer. Try again." }), 20000);
    if (!askLibrary("search", { id, q: text })) searches.delete(id) && resolve({ ok: false, items: [], error: "Glass Player is still starting. Try again in a moment." });
  });
});
ipcMain.on("play-result", (_e, q, song) => askLibrary("playresult", { q: String(q).slice(0, 120), song: { n: song.n, title: song.title, artist: song.artist } }));

// ---------- sound data: the glow window listens, the player and stage draw with it ----------
let audioWanted = false;
// The lyrics only need the sound when their words jump with the beat.
const lyricsBounce = () => !!(settings.lyricsStyle && settings.lyricsStyle.mode === "bounce" && lyricsWin && !lyricsWin.isDestroyed() && lyricsWin.isVisible());
function updateAudioWanted() {
  const seen = player && !player.isDestroyed() && player.isVisible() && !player.isMinimized();
  audioWanted = !!(seen || stageWin || lyricsBounce());
  if (glowWin && !glowWin.isDestroyed()) glowWin.webContents.send("audio-wanted", audioWanted);
}
ipcMain.on("audio", (e, data) => {
  if (!glowWin || e.sender !== glowWin.webContents) return;
  for (const w of [player, stageWin, lyricsBounce() ? lyricsWin : null]) if (w && !w.isDestroyed() && w.isVisible() && !w.isMinimized()) w.webContents.send("audio", data);
});

// ---------- stage (full-screen show) ----------
function openStage() {
  if (stageWin) return stageWin.focus();
  stageWin = new BrowserWindow({
    ...targetDisplay().bounds,
    frame: false,
    show: false,
    fullscreen: true,
    backgroundColor: "#000000",
    title: "Glass Player stage",
    icon: path.join(__dirname, "assets", "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), backgroundThrottling: false },
  });
  stageWin.loadFile(path.join(__dirname, "src", "stage.html"));
  stageWin.once("ready-to-show", () => stageWin && stageWin.show());
  stageWin.on("closed", () => {
    stageWin = null;
    stageChanged();
  });
  stageChanged();
}
function stageChanged() {
  broadcast("stage", !!stageWin);
  updateOverlayVisibility();
  updateAudioWanted();
}
ipcMain.on("stage", (_e, on) => {
  if (on) openStage();
  else if (stageWin) stageWin.close();
});

ipcMain.on("sleep", (_e, value) => setSleep(value));
ipcMain.on("play-item", (_e, item) => {
  if (!item || typeof item.name !== "string") return;
  askLibrary(item.uri ? "playlink" : "playitem", target(item));
});
ipcMain.handle("add-link", (_e, text) => addLink(String(text)));
ipcMain.on("remove-link", (_e, uri) => {
  delete songLists[uri];
  fs.writeFile(songsFile, JSON.stringify(songLists), () => {});
  setSetting("links", settings.links.filter((l) => l.uri !== uri));
});
ipcMain.on("tile-cover", (_e, key, dataUrl) => {
  const known = settings.library.some((i) => `${i.name}|${i.info}` === key);
  if (known && /^data:image\/jpeg;base64,/.test(dataUrl) && dataUrl.length < 60000) setSetting("covers", { ...settings.covers, [key]: dataUrl });
});

// Turns a Spotify link into a tile. Spotify's public oEmbed page gives the name and picture without a login.
async function addLink(text) {
  const m = text.match(/^(?:https:\/\/open\.spotify\.com\/(?:intl-[\w-]+\/)?|spotify:)(playlist|album|artist)[/:]([A-Za-z0-9]{22})(?![A-Za-z0-9])/);
  if (!m) return { ok: false, error: "That isn't a Spotify playlist, album or artist link." };
  const uri = `spotify:${m[1]}:${m[2]}`;
  try {
    const res = await net.fetch("https://open.spotify.com/oembed?url=" + encodeURIComponent(`https://open.spotify.com/${m[1]}/${m[2]}`));
    if (!res.ok) return { ok: false, error: "Spotify couldn't find that link. Private playlists can't be added this way." };
    const j = await res.json();
    let image = "";
    const pic = new URL(j.thumbnail_url || "about:blank");
    if (pic.protocol === "https:" && /\.(scdn\.co|spotifycdn\.com)$/.test(pic.hostname)) {
      const img = nativeImage.createFromBuffer(Buffer.from(await (await net.fetch(pic.href)).arrayBuffer()));
      if (!img.isEmpty()) image = "data:image/jpeg;base64," + img.resize({ width: 160, height: 160 }).toJPEG(82).toString("base64");
    }
    const info = m[1][0].toUpperCase() + m[1].slice(1);
    setSetting("links", [...settings.links.filter((l) => l.uri !== uri), { uri, name: String(j.title), info, image }]);
    return { ok: true, name: String(j.title) };
  } catch (e) {
    return { ok: false, error: "Couldn't reach Spotify to look that up." };
  }
}

ipcMain.on("lyrics-preview", (_e, on) => {
  if (lyricsWin && !lyricsWin.isDestroyed()) lyricsWin.webContents.send("lyrics-preview", on);
});
ipcMain.on("set-setting", (_e, key, value) => setSetting(key, value));
ipcMain.on("player-window", (_e, action) => {
  if (!player || player.isDestroyed()) return;
  if (action === "hide") player.hide();
  else if (action === "minimize") player.minimize();
  else if (action === "mini") setMini(!settings.mini);
});
ipcMain.on("tray-image", (_e, dataUrl) => {
  if (!tray) return;
  const img = nativeImage.createFromDataURL(dataUrl);
  if (!img.isEmpty()) tray.setImage(img);
});

function setSetting(key, value) {
  if (key === "monitor" && value !== settings.monitor && player && !player.isDestroyed()) {
    const { x, y } = player.getBounds();
    // Only if it really was there: you can also drag it to the other monitor yourself.
    if (screen.getDisplayMatching(player.getBounds()).id === targetDisplay().id) settings.spots = { ...settings.spots, [settings.monitor]: { x, y } };
  }
  settings[key] = value;
  saveSettings();
  if (["lyrics", "glow", "glowHideFullscreen", "playerOnTop"].includes(key)) applySettings();
  if (key === "romanise") {
    now.lyrics = displayLyrics(now.rawLyrics);
    broadcast("lyrics", now.lyrics);
  }
  if (key === "launchAtLogin") applyLogin();
  if (key === "lyricsStyle" && lyricsWin && !lyricsWin.isDestroyed()) lyricsWin.setBounds(lyricsSpot());
  if (key === "monitor") {
    movePlayer();
    placeOverlays();
  }
  if (key === "lyricsStyle" || key === "lyrics") updateAudioWanted();
  if (key === "lrclibFallback" && value && now.state) loadLyrics(now.state.track.uri);
  broadcast("settings", settings);
  if (key in trayKeys) rebuildTrayMenu();
}
// The settings that have a tick in the tray menu.
const trayKeys = { lyrics: 1, glow: 1, glowHideFullscreen: 1, playerOnTop: 1, monitor: 1, romanise: 1, lrclibFallback: 1, songPictures: 1, launchAtLogin: 1 };

function applySettings() {
  if (player && !player.isDestroyed()) player.setAlwaysOnTop(!!settings.playerOnTop, "floating");
  updateOverlayVisibility();
}
function applyLogin() {
  app.setLoginItemSettings({
    openAtLogin: !!settings.launchAtLogin,
    path: process.execPath,
    args: [app.getAppPath()], // Electron adds the quotes
  });
}

// ---------- monitor ----------
// Falls back to the main monitor while the other one is unplugged or off.
function targetDisplay() {
  const main = screen.getPrimaryDisplay();
  if (settings.monitor !== "other") return main;
  return screen.getAllDisplays().find((d) => d.id !== main.id) || main;
}

function playerSpot() {
  const b = settings.playerBounds;
  const width = settings.mini ? MINI.width : (b && b.width) || 440;
  const height = settings.mini ? MINI.height : (b && b.height) || 660;
  const onScreen = b && screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return b.x + b.width / 2 > a.x && b.x + b.width / 2 < a.x + a.width && b.y >= a.y - 20 && b.y < a.y + a.height - 60;
  });
  if (onScreen) return { x: b.x, y: b.y, width, height };
  const a = targetDisplay().workArea;
  const w = Math.min(width, a.width - 40); // a wide player has to fit on a narrow monitor
  const h = Math.min(height, a.height - 40);
  return { x: Math.round(a.x + (a.width - w) / 2), y: Math.round(a.y + (a.height - h) / 2), width: w, height: h };
}

function lyricsSpot() {
  const d = targetDisplay().workArea;
  const width = Math.min(1700, d.width - 24);
  // Tall enough for a long line that wraps, at the chosen text size.
  const size = (settings.lyricsStyle && settings.lyricsStyle.size) || 46;
  const height = Math.min(d.height - 40, Math.max(340, Math.round(size * 5.6 + 90)));
  const place = (settings.lyricsStyle && settings.lyricsStyle.place) || "bottom";
  const y = place === "top" ? d.y + 20 : place === "middle" ? d.y + (d.height - height) / 2 : d.y + d.height - height - 40;
  return { x: Math.round(d.x + (d.width - width) / 2), y: Math.round(y), width, height };
}

// Lyrics and glow follow the chosen monitor, also when monitors are plugged in, removed or resized.
function placeOverlays() {
  if (lyricsWin && !lyricsWin.isDestroyed()) lyricsWin.setBounds(lyricsSpot());
  if (glowWin && !glowWin.isDestroyed()) glowWin.setBounds(targetDisplay().bounds);
  checkFullscreen();
}

// The small player keeps its own size; the big one comes back the way it was.
const MINI = { width: 400, height: 128 };
function setMini(on) {
  if (!player || player.isDestroyed()) return;
  const b = player.getBounds();
  settings.mini = on;
  player.setMinimumSize(on ? MINI.width : 360, on ? MINI.height : 520);
  player.setResizable(!on);
  const big = settings.bigSize || { width: 440, height: 660 };
  if (on) settings.bigSize = { width: b.width, height: b.height };
  const size = on ? MINI : big;
  const a = screen.getDisplayMatching(b).workArea;
  const x = Math.max(a.x, Math.min(b.x + b.width - size.width, a.x + a.width - size.width));
  const y = Math.max(a.y, Math.min(b.y, a.y + a.height - size.height));
  player.setBounds({ x: Math.round(x), y: Math.round(y), ...size });
  settings.playerBounds = player.getBounds();
  saveSettings();
  broadcast("settings", settings);
}

function movePlayer() {
  if (settings.playerBounds) settings.playerBounds = { ...settings.playerBounds, x: NaN, y: NaN };
  let spot = playerSpot();
  const before = settings.spots[settings.monitor];
  if (before) {
    // Back to where it was on this monitor, if it still fits there.
    const a = targetDisplay().workArea;
    const fits = before.x >= a.x - 20 && before.y >= a.y - 20 && before.x + spot.width <= a.x + a.width + 20 && before.y + spot.height <= a.y + a.height + 20;
    if (fits) spot = { ...spot, x: before.x, y: before.y };
  }
  if (player && !player.isDestroyed()) player.setBounds(spot);
  settings.playerBounds = spot;
  saveSettings();
}

// ---------- windows ----------
function createPlayer() {
  const frosted = settings.glass === "frosted";
  player = new BrowserWindow({
    ...playerSpot(),
    minWidth: settings.mini ? MINI.width : 360,
    minHeight: settings.mini ? MINI.height : 520,
    resizable: !settings.mini,
    frame: false,
    show: false,
    skipTaskbar: false,
    title: "Glass Player",
    icon: path.join(__dirname, "assets", "icon.png"),
    transparent: !frosted,
    backgroundColor: "#00000000",
    backgroundMaterial: frosted ? "acrylic" : "none",
    roundedCorners: true,
    webPreferences: { preload: path.join(__dirname, "preload.js") },
  });
  player.loadFile(path.join(__dirname, "src", "player.html"));
  player.once("ready-to-show", () => player.show());
  const remember = () => {
    if (!player.isDestroyed() && !player.isMinimized()) {
      settings.playerBounds = player.getBounds();
      saveSettings();
    }
  };
  for (const ev of ["show", "hide", "minimize", "restore"]) player.on(ev, updateAudioWanted);
  player.on("moved", remember);
  player.on("resized", remember);
  player.on("close", (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      player.hide();
    }
  });
}

function overlayWindow(opts) {
  const w = new BrowserWindow({
    ...opts,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    focusable: false,
    // See-through windows only stay transparent on Windows while they're kept on top.
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), backgroundThrottling: false },
  });
  w.setIgnoreMouseEvents(true);
  return w;
}

function createLyrics() {
  lyricsWin = overlayWindow(lyricsSpot());
  lyricsWin.setAlwaysOnTop(true, "floating");
  lyricsWin.loadFile(path.join(__dirname, "src", "lyrics.html"));
  lyricsWin.once("ready-to-show", () => updateOverlayVisibility());
}

function createGlow() {
  glowWin = overlayWindow({ ...targetDisplay().bounds });
  glowWin.setAlwaysOnTop(true, "screen-saver");
  glowWin.loadFile(path.join(__dirname, "src", "glow.html"));
  glowWin.once("ready-to-show", () => {
    updateOverlayVisibility();
    updateAudioWanted();
  });
}

// Lyrics and glow both step aside while a game or video is full screen.
function updateOverlayVisibility() {
  const away = !!stageWin || (settings.glowHideFullscreen && fullscreenApp);
  if (lyricsWin && !lyricsWin.isDestroyed()) {
    const show = settings.lyrics && !away;
    if (show) lyricsWin.showInactive();
    else lyricsWin.hide();
    lyricsWin.webContents.send("glow-active", show); // rests while hidden
  }
  if (glowWin && !glowWin.isDestroyed()) {
    const show = settings.glow && !away;
    if (show) glowWin.showInactive();
    else glowWin.hide();
    glowWin.webContents.send("glow-active", show);
  }
}

// ---------- full-screen app detection (pauses the glow in games) ----------
let fg = null;
try {
  const koffi = require("koffi");
  const user32 = koffi.load("user32.dll");
  const RECT = koffi.struct("GP_RECT", { left: "long", top: "long", right: "long", bottom: "long" });
  fg = {
    GetForegroundWindow: user32.func("void* __stdcall GetForegroundWindow()"),
    GetWindowRect: user32.func("bool __stdcall GetWindowRect(void* hWnd, _Out_ GP_RECT* rect)"),
    GetClassNameW: user32.func("int __stdcall GetClassNameW(void* hWnd, void* buf, int max)"),
    address: (p) => koffi.address(p),
  };
} catch (e) {
  console.error("full-screen detection unavailable:", e.message);
}

function ownHandles() {
  return allWindows().map((w) => w.getNativeWindowHandle().readBigUInt64LE(0));
}

function checkFullscreen() {
  if (!fg) return;
  let isFull = false;
  let anyFull = false;
  try {
    const h = fg.GetForegroundWindow();
    if (h) {
      const addr = fg.address(h);
      if (!ownHandles().includes(addr)) {
        const buf = Buffer.alloc(512);
        fg.GetClassNameW(h, buf, 256);
        const cls = buf.toString("utf16le").replace(/\0[\s\S]*$/, "");
        if (!["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"].includes(cls)) {
          const r = {};
          fg.GetWindowRect(h, r);
          const fills = (disp) => {
            const b = screen.dipToScreenRect(null, disp.bounds);
            return r.left <= b.x && r.top <= b.y && r.right >= b.x + b.width && r.bottom >= b.y + b.height;
          };
          isFull = fills(targetDisplay());
          anyFull = isFull || screen.getAllDisplays().some(fills);
        }
      }
    }
  } catch (e) {
    isFull = anyFull = false;
  }
  if (anyFull !== gameOn) {
    gameOn = anyFull;
    broadcast("calm", gameOn);
  }
  if (isFull !== fullscreenApp) {
    fullscreenApp = isFull;
    updateOverlayVisibility();
    updateAudioWanted();
  }
}

// ---------- tray ----------
function updateTrayTooltip() {
  if (!tray) return;
  const t = now.state && now.state.track;
  tray.setToolTip(t ? `${t.name} - ${t.artist}`.slice(0, 120) : "Glass Player");
}

function rebuildTrayMenu() {
  if (!tray) return;
  const toggle = (label, key) => ({
    label,
    type: "checkbox",
    checked: !!settings[key],
    click: (item) => setSetting(key, item.checked),
  });
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Show player", click: showPlayer },
      { type: "separator" },
      { label: "Play / pause", click: () => sendCommand("toggle") },
      { label: "Next", click: () => sendCommand("next") },
      { label: "Previous", click: () => sendCommand("prev") },
      { type: "separator" },
      toggle("Desktop lyrics", "lyrics"),
      toggle("Desktop effects", "glow"),
      { label: "Open the stage (full screen)", click: openStage },
      toggle("Hide lyrics and effects in full-screen apps", "glowHideFullscreen"),
      toggle("Player always on top", "playerOnTop"),
      {
        label: "Show on",
        submenu: [
          { label: "Main monitor", type: "radio", checked: settings.monitor !== "other", click: () => setSetting("monitor", "main") },
          { label: "Other monitor", type: "radio", checked: settings.monitor === "other", click: () => setSetting("monitor", "other") },
        ],
      },
      {
        label: "Glass style",
        submenu: [
          { label: "Clear (wallpaper shows through)", type: "radio", checked: settings.glass !== "frosted", click: () => setGlass("clear") },
          { label: "Frosted (blurs what's behind)", type: "radio", checked: settings.glass === "frosted", click: () => setGlass("frosted") },
        ],
      },
      toggle("Romanise Punjabi / Hindi lyrics", "romanise"),
      toggle("Look up lyrics and song length on LRCLIB", "lrclibFallback"),
      toggle("Look up song and artist pictures (Deezer, Spotify)", "songPictures"),
      toggle("Start with Windows", "launchAtLogin"),
      { type: "separator" },
      { label: "Quit Glass Player", click: () => { app.isQuitting = true; app.quit(); } },
    ])
  );
}

function setGlass(style) {
  if (settings.glass === style) return;
  settings.glass = style;
  saveSettings();
  // Transparency can only be chosen when a window is created, so rebuild the player.
  const wasVisible = player && player.isVisible();
  if (lyricsWin && !lyricsWin.isDestroyed()) lyricsWin.webContents.send("lyrics-preview", false);
  if (player && !player.isDestroyed()) player.destroy();
  createPlayer();
  if (!wasVisible) player.once("ready-to-show", () => player.hide());
  rebuildTrayMenu();
}

function showPlayer() {
  if (!player || player.isDestroyed()) createPlayer();
  if (player.isMinimized()) player.restore();
  player.show();
  player.focus();
}

// ---------- app lifecycle ----------
app.on("second-instance", showPlayer);
app.whenReady().then(() => {
  app.setAppUserModelId("GlassPlayerNormalSpotify");
  // Lets the glow window hear the system audio (Windows "loopback") so it can react to the beat.
  // Only the glow window asks for it, and it throws the screen video away immediately.
  session.defaultSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      const from = request.frame && request.frame.url;
      if (!glowWin || glowWin.isDestroyed() || !from || !from.endsWith("glow.html")) return callback({});
      desktopCapturer
        .getSources({ types: ["screen"] })
        .then((sources) => callback({ video: sources[0], audio: "loopback" }))
        .catch(() => callback({}));
    },
    { useSystemPicker: false }
  );
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, "assets", "icon.png")));
  tray.on("click", showPlayer);
  rebuildTrayMenu();
  updateTrayTooltip();
  createPlayer();
  createLyrics();
  createGlow();
  applySettings();
  applyLogin();
  startHelper(helpers.media);
  startHelper(helpers.library);
  setInterval(checkFullscreen, 1500);
  for (const ev of ["display-added", "display-removed", "display-metrics-changed"]) screen.on(ev, () => setTimeout(placeOverlays, 500));
});
app.on("window-all-closed", (e) => e.preventDefault());
app.on("before-quit", () => {
  app.isQuitting = true;
  if (saveTimer) writeSettings();
  try {
    for (const h of Object.values(helpers)) if (h.child) h.child.stdin.end(); // they exit by themselves
  } catch (e) {
    /* ignore */
  }
});
