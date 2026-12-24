// Glass Player: main process.
// Owns the windows (player, lyrics, effects, stage), the tray icon, the shortcuts and the settings.
// What's playing comes from src/link.js, which joins Windows' media controls and the optional
// Spicetify extension.
const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, screen, session, globalShortcut } = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
const { fileURLToPath, pathToFileURL } = require("url");
const { WebSocketServer } = require("ws");
const LOOKS = require("./src/catalog");
const store = require("./src/settings");
const createLink = require("./src/link");
const createWords = require("./src/words");
const createShortcuts = require("./src/shortcuts-main");
const web = require("./src/web");
const { text, isObject } = store;

const PORT = 47830; // where the Spicetify extension knocks

app.enableSandbox();
// Its own folder, so it never touches the settings of an older Glass Player.
if (!app.commandLine.hasSwitch("user-data-dir")) app.setPath("userData", path.join(app.getPath("appData"), "glass-player-duo"));
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// ---------- settings ----------
const file = (name) => path.join(app.getPath("userData"), name);
const settingsFile = file("settings.json");
const songsFile = file("songs.json");
let settings;
let songLists = {}; // key -> { items: [{ n, title, artist, len, off }], at, complete, gone, counted }
// Lists kept before "counted" was could be called complete too soon. Those are read again when opened;
// counted: false says that nothing is known to be missing from them.
function doubt(list, counted) {
  list.counted = counted === undefined ? !list.complete : counted === true;
  if (!list.counted) list.complete = false;
}
function keptSongs() {
  const raw = store.readJson(songsFile);
  const lists = store.cleanSongs(raw);
  for (const [key, l] of Object.entries(lists)) doubt(l, raw[key].counted);
  return lists;
}
let welcome = null; // "imported" after bringing over an older version's settings
if (fs.existsSync(settingsFile)) {
  settings = store.cleanAll(store.readJson(settingsFile));
  songLists = keptSongs();
} else {
  const old = store.importOld(app.getPath("appData"));
  if (old) {
    settings = old.settings;
    songLists = old.songs;
    for (const l of Object.values(songLists)) doubt(l);
    welcome = "imported";
  } else settings = store.cleanAll({});
}
for (const i of settings.library) i.on = false; // which playlist is on is read again each time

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
    fs.writeFileSync(settingsFile + ".new", JSON.stringify(settings, null, 2));
    fs.renameSync(settingsFile + ".new", settingsFile); // never leaves half a file behind
  } catch (e) {
    console.error("settings:", e.message);
  }
}
function saveSongs() {
  try {
    fs.writeFileSync(songsFile + ".new", JSON.stringify(songLists));
    fs.renameSync(songsFile + ".new", songsFile);
  } catch (e) {
    console.error("songs:", e.message);
  }
}
if (welcome) {
  writeSettings();
  saveSongs();
}

// ---------- what every window shares ----------
const now = {
  connected: false,
  state: null, // { track, position, ts, duration, playing, shuffle, repeat, liked, source }
  lyrics: null, // { uri, lines, synced, source }
  beats: null, // { uri, beats, loudness, tempo }
  colors: null, // { uri, colors }
  art: null, // { uri, dataUrl }
  volume: null, // { value: 0-100 or -1, muted }
  albums: null, // the artist's albums, with the extension
  caps: { extension: false, like: false, albums: false, lyrics: false },
  link: "waiting", // the extension: "waiting", "on" or "busy" (an older Glass Player has its port)
};

let player = null;
let lyricsWin = null;
let glowWin = null;
let stageWin = null; // full-screen show, only while it's open
let tray = null;
let fullscreenApp = false; // on the monitor with the effects: they step aside
let miniCovered = false; // on the monitor with the small player
let gameOn = false; // on any monitor: everything switches to low power
let glowActive = false;

const alive = (w) => !!w && !w.isDestroyed();
const allWindows = () => [player, lyricsWin, glowWin, stageWin].filter(alive);
function broadcast(channel, payload) {
  for (const w of allWindows()) w.webContents.send(channel, payload);
}
const toPlayer = (channel, payload) => alive(player) && player.webContents.send(channel, payload);
// Only the player needs your library; the other windows get the settings without it.
function settingsFor(contents) {
  if (alive(player) && contents === player.webContents) return settings;
  const { library, links, covers, artistIds, ...rest } = settings;
  return rest;
}
function sendSettings() {
  for (const w of allWindows()) w.webContents.send("settings", settingsFor(w.webContents));
}

// ---------- helpers: two small PowerShell programs ----------
// "media" reads Windows' media controls (what's playing, controls, volume) and "library" reads
// playlists and songs from Spotify's own window. Each is restarted if it stops. What they're asked
// goes in as JSON, never as part of a command line.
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
      if (!isObject(m)) continue;
      if (h === helpers.media) link.fromWindows(m);
      else fromLibrary(m);
    }
  });
  child.stderr.on("data", (d) => console.error(h.file + ":", String(d).trim()));
  child.stdin.on("error", () => {});
  child.on("error", (e) => console.error(h.file, e.message));
  child.on("close", () => {
    if (h.child !== child) return;
    h.child = null;
    if (h === helpers.media) link.fromWindows({ type: "connected", value: false });
    else if (loading) onSongs({ key: loading.key, id: loading.id, items: [], total: 0, done: true, error: "Reading the list stopped. Try again." });
    if (app.isQuitting) return;
    setTimeout(() => startHelper(h), h.retry);
    h.retry = Math.min(h.retry * 2, 30000);
  });
}
function send(h, action, value) {
  if (!h.child || !h.child.stdin.writable) return false;
  h.child.stdin.write(JSON.stringify({ action, value }) + "\n");
  return true;
}
const askLibrary = (action, value) => send(helpers.library, action, value);
// You opened the library. A minimised Spotify can't be read, so when there's no list yet or it's an hour
// old, its window may be shown behind the others for a moment. Looking by itself never moves it.
let libraryRead = 0; // when it was last read, since the app started
let libraryShown = 0; // when Spotify's window was last allowed to be shown for it
function openLibrary(again) {
  const old = !settings.library.length || Date.now() - libraryRead > 3600000;
  // Not again and again when it can't be read, unless you ask for it with "Try again".
  const show = again || (old && Date.now() - libraryShown > 60000);
  if (askLibrary("library", { show }) && show) libraryShown = Date.now();
}

// ---------- the song that's on ----------
const pictures = require("./src/covers")({ dir: file("covers"), net: web, nativeImage, allowed: () => settings.songPictures });

// Windows can still hand over the last song's cover at first, and looks again after 1.5 and 4 seconds.
// So its covers are only kept once the song has been on for a while and the cover is still the same.
function keepCover(uri, song, dataUrl, fromWindows) {
  if (!fromWindows) return pictures.keep(song, dataUrl);
  setTimeout(() => {
    const on = now.state && now.state.track && now.state.track.uri === uri;
    if (on && now.art && now.art.uri === uri && now.art.dataUrl === dataUrl) pictures.keep(song, dataUrl);
  }, 5000);
}

let realLength = null; // { uri, duration }: Windows sometimes reports the length of the next song
let told = null; // { uri, position, ts, playing }: the last message, before the position is cut to the length
const upTo = (position, duration) => (duration ? Math.min(position, duration) : position);
const words = createWords({
  web,
  settings: () => settings,
  show(uri, lyrics) {
    if (!lyrics && !now.lyrics) return;
    now.lyrics = lyrics;
    broadcast("lyrics", lyrics);
  },
  length(uri, duration) {
    realLength = { uri, duration };
    if (!now.state || !now.state.track || now.state.track.uri !== uri) return;
    now.state = { ...now.state, duration, position: upTo(told.position, duration) };
    broadcast("state", now.state);
  },
});

const link = createLink({
  port: PORT,
  WebSocketServer,
  toWindows: (action, value) => send(helpers.media, action, value),
  romanise: () => settings.romanise,
  on: {
    connected(is) {
      now.connected = is;
      broadcast("connected", is);
      if (is) askLibrary("library");
      else if (now.state) broadcast("state", (now.state = { ...now.state, playing: false }));
    },
    state(st, fresh) {
      const t = st.track;
      const sure = st.source === "extension";
      const own = st.duration;
      if (t && sure) realLength = { uri: t.uri, duration: st.duration };
      else if (t && realLength && realLength.uri === t.uri && realLength.duration) st.duration = realLength.duration;
      // LRCLIB's length can be a few seconds off, so the one Windows tells counts too when it's close.
      const again = !fresh && (startedAgain(told, st) || (Math.abs(own - st.duration) < 10000 && startedAgain(told, { ...st, duration: own })));
      told = t && { uri: t.uri, position: st.position, ts: st.ts, playing: st.playing };
      st.position = upTo(st.position, st.duration);
      now.state = st;
      if (again && sleep && sleep.song === t.uri) setTimeout(sleepNow, 0);
      if (fresh) {
        expectCover(t.uri);
        if (sleep && sleep.song && sleep.song !== t.uri) setTimeout(sleepNow, 0);
        now.beats = null;
        broadcast("beats", null);
        words.song({ uri: t.uri, id: t.id, name: t.name, artist: t.artist, album: t.album, duration: st.duration, sure });
      } else if (t && sure) words.learn({ uri: t.uri, id: t.id, duration: st.duration, sure });
      broadcast("state", now.state);
      if (confirming) confirming(now.state);
      updateTrayTooltip();
    },
    cover: (c) => showCover(c),
    volume(v) {
      now.volume = v;
      toPlayer("volume", v);
    },
    lyrics: (m) => words.spotify(m),
    beats: (b) => broadcast("beats", (now.beats = b)),
    colors: (c) => broadcast("colors", (now.colors = c)),
    albums: (a) => toPlayer("albums", (now.albums = a)),
    caps(c) {
      const like = c.like !== now.caps.like;
      now.caps = c;
      broadcast("caps", c);
      if (like && app.isReady()) shortcuts.register(); // the one for liking a song comes and goes with it
    },
    status(s) {
      now.link = s;
      toPlayer("link", s);
      rebuildTrayMenu();
    },
  },
});

// A song without a cover shouldn't keep the one from the song before. Windows can be a few seconds late
// with a cover, so the old one stays on show until then.
let coverTimer = null;
function expectCover(uri) {
  clearTimeout(coverTimer);
  coverTimer = setTimeout(() => {
    if (now.art && now.art.uri === uri) return;
    now.art = null;
    broadcast("art", null);
    if (tray) tray.setImage(nativeImage.createFromPath(icon));
  }, 5500);
}
async function showCover({ uri, data, url }) {
  let dataUrl = "";
  try {
    const jpeg = data ? Buffer.from(data, "base64") : await web.picture(url);
    const type = jpeg[0] === 0xff && jpeg[1] === 0xd8 ? "jpeg" : jpeg[0] === 0x89 && jpeg[1] === 0x50 ? "png" : "";
    if (type) dataUrl = `data:image/${type};base64,${jpeg.toString("base64")}`;
  } catch (e) {
    /* offline */
  }
  if (!now.state || !now.state.track || now.state.track.uri !== uri) return; // skipped on already
  if (!dataUrl) return url && link.noPicture(uri);
  if (now.art && now.art.uri === uri && now.art.dataUrl === dataUrl) return;
  now.art = { uri, dataUrl };
  broadcast("art", now.art);
  keepCover(uri, { title: now.state.track.name, artist: now.state.track.artist }, dataUrl, !!data);
}

// ---------- playlists and songs, read from Spotify's window ----------
let loading = null; // { key, id, item, items, before, people } while a list is being read
let loadId = 0; // every reading has its own number, so an earlier one of the same list isn't taken for it
function fromLibrary(m) {
  switch (m.type) {
    case "library": {
      const items = store.cleanAll({ library: [].concat(m.items || []) }).library;
      if (!items.length) break; // nothing could be read: the list from before stays
      libraryRead = Date.now();
      settings.library = items;
      saveSettings();
      toPlayer("library", settings.library);
      break;
    }
    case "search": {
      const done = searches.get(m.id);
      searches.delete(m.id);
      if (done) done({ ok: !m.error, items: [].concat(m.items || []).map(store.cleanSong).filter(Boolean), error: m.error && text(m.error, 300) });
      break;
    }
    case "songs":
      onSongs(m);
      break;
    case "played":
      if (m.ok && m.sure === false && now.connected) {
        // Play was pressed, but Spotify's window doesn't show it. Did anything start?
        const started = (st) => !!(st && st.playing && st.track && (st.track.uri !== wasOn || st.position < 3000));
        if (!started(now.state)) {
          confirm(started, !!m.song, 4000, "Spotify didn't start it. It may not be available right now.", true);
          break;
        }
        if (skipped(now.state)) {
          played({ ok: false, song: true, error: skippedText() });
          break;
        }
      }
      played({ ok: m.ok === true, song: !!m.song, error: m.error && text(m.error, 300) });
      if (m.ok && m.resume) setTimeout(() => now.state && !now.state.playing && link.command("toggle"), 1500);
      break;
  }
}
function played(m) {
  toPlayer("played", m);
  if (m.ok) setTimeout(() => askLibrary("library"), 1500); // shows which playlist is on now
}
function onSongs(m) {
  if (!loading || loading.key !== m.key || (m.id && m.id !== loading.id)) return;
  loading.items.push(...[].concat(m.items || []).map(store.cleanSong).filter(Boolean));
  if (isObject(m.people)) Object.assign(loading.people, m.people);
  const total = Number(m.total) || 0;
  let gone = Math.round(store.number(0, 12000)(m.gone) ?? 0);
  let counted = true;
  // You started something while it was being read. The rest is read right after that.
  const longest = loading.items.length > loading.before.length ? loading.items : loading.before;
  if (m.done && !m.complete && /^play/.test(text(m.stopped, 20)) && askLibrary("songs", { ...loading.item, id: loading.id })) {
    loading.before = longest;
    loading.items = [];
    return;
  }
  if (m.done) {
    if (!m.complete) loading.items = longest;
    loading.items.sort((a, b) => a.n - b.n);
    rememberArtists(loading.people);
    // Reading stops early when you pick a song meanwhile. That never replaces a longer list. After an
    // error what was read is kept as well, but not in place of a whole list.
    const old = songLists[m.key];
    if (!m.complete && old && (old.items.length > loading.items.length || (m.error && old.complete))) {
      loading.items = old.items;
      m.complete = old.complete;
      gone = old.gone || 0;
      counted = old.counted;
    } else if (loading.items.length || (m.complete && gone)) {
      songLists[m.key] = { items: loading.items, at: Date.now(), complete: !!m.complete, gone, counted: true };
      saveSongs();
    }
  }
  const items = m.done ? loading.items : longest;
  if (m.done) loading = null;
  toPlayer("songs", { key: m.key, items, total, done: !!m.done, complete: !!m.complete, gone, counted, error: m.error && text(m.error, 300) });
}
function rememberArtists(people) {
  const ids = { ...settings.artistIds };
  for (const i of settings.library) if (/^artist/i.test(i.info) && store.fits(/^[A-Za-z0-9]{22}$/, people[i.name])) ids[i.name] = people[i.name];
  if (JSON.stringify(ids) !== JSON.stringify(settings.artistIds)) changeSetting("artistIds", ids);
}
// A playlist, album or artist as the windows send it back, or null.
function target(item) {
  if (!isObject(item) || typeof item.name !== "string" || !item.name) return null;
  const uri = item.uri === undefined || item.uri === "" ? undefined : item.uri;
  if (uri !== undefined && !store.isItemUri(uri)) return null;
  const name = text(item.name, 200), info = text(item.info, 200);
  return { key: uri || `${name}|${info}`, uri, name, info };
}

// Plays a link through the extension, and says how that went once the state shows it. False when
// the extension isn't there.
let confirming = null;
let confirmTimer = null;
function playThrough(uri, song) {
  if (!link.play(uri)) return false;
  const from = now.state && now.state.track && now.state.track.id;
  // Spotify sometimes plays the same song under another id, so any song that just started counts.
  confirm((st) => {
    const id = st.track && st.track.id;
    return st.playing && id && (id === uri || id !== from || st.position < 3000);
  }, song, 8000, "Spotify didn't start it. Try again.");
  return true;
}
function confirm(started, song, ms, error, picked) {
  const done = (ok) => {
    clearTimeout(confirmTimer);
    confirming = null;
    if (ok && picked && skipped(now.state)) played({ ok: false, song, error: skippedText() });
    else played({ ok, song, error: ok ? undefined : error });
  };
  clearTimeout(confirmTimer); // a newer pick replaces the one before
  confirmTimer = setTimeout(() => done(false), ms);
  confirming = (st) => started(st) && done(true);
}
// For what's started in Spotify's window: which song was on when you picked it.
let wasOn = "";
let askedFor = ""; // title of the song in a list that was asked for last
// A song that can't be played (greyed out in Spotify) isn't refused: Spotify quietly goes on to the next one.
const plain = (s) => String(s || "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const skipped = (st) => !!(askedFor && st && st.track && st.track.name && plain(st.track.name) !== plain(askedFor));
const skippedText = () => `Spotify can't play \u201c${askedFor}\u201d right now, so it went on to the next song.`;
function askToPlay(action, value) {
  clearTimeout(confirmTimer);
  confirming = null;
  wasOn = (now.state && now.state.track && now.state.track.uri) || "";
  askedFor = (value.song && value.song.title) || "";
  askLibrary(action, value);
}

// ---------- sleep timer ----------
let sleep = null; // { at, timer } or { song }
function setSleep(value) {
  if (sleep && sleep.timer) clearTimeout(sleep.timer);
  sleep = null;
  const minutes = Number(value);
  if (value === "song" && now.state && now.state.track) sleep = { song: now.state.track.uri };
  else if (minutes > 0 && minutes <= 720) {
    const ms = minutes * 60000;
    sleep = { at: Date.now() + ms, timer: setTimeout(sleepNow, ms) };
  }
  tellSleep();
}
// The same song from the start again, by itself (repeat): it went back by its whole length. When you
// go back to the start by hand it went back by less, except in its last second.
function startedAgain(from, st) {
  if (!from || !st.track || from.uri !== st.track.uri || !from.playing || !st.playing || st.duration < 5000) return false;
  const back = from.position + st.ts - from.ts - st.position;
  return back > st.duration - 800 && back < st.duration + 3000;
}
const tellSleep = () => toPlayer("sleep", sleep && { at: sleep.at, song: !!sleep.song });
function sleepNow() {
  setSleep(0);
  if (now.state && now.state.playing) link.command("toggle");
}

// ---------- messages from the windows ----------
// Only our own pages are listened to, and every value is checked before it's used.
// (Paths are compared, not addresses: Node and Chromium write c:, [ and ~ differently in those.)
const PAGES = path.join(__dirname, "src").toLowerCase();
function ours(e) {
  try {
    return path.dirname(fileURLToPath(e.senderFrame.url)).toLowerCase() === PAGES;
  } catch (err) {
    return false; // no frame, or not a file
  }
}
const listen = (channel, fn) => ipcMain.on(channel, (e, ...args) => {
  try {
    if (ours(e)) fn(e, ...args);
  } catch (err) {
    console.error(channel + ":", err.message); // odd values never stop the app
  }
});
const answer = (channel, fn) => ipcMain.handle(channel, (e, ...args) => {
  if (!ours(e)) throw new Error("refused");
  return fn(e, ...args);
});

answer("snapshot", (e) => {
  const isPlayer = alive(player) && e.sender === player.webContents;
  const all = { ...now, calm: gameOn, settings: settingsFor(e.sender), glowActive };
  if (isPlayer) {
    Object.assign(all, { library: settings.library, shortcuts: shortcuts.info(), monitors: screen.getAllDisplays().length, welcome });
    welcome = null;
  }
  return all;
});
listen("cmd", (_e, action, value) => typeof action === "string" && link.command(action, value));
listen("set-setting", (_e, key, value) => setSetting(key, value, true));
listen("refresh-library", (_e, again) => openLibrary(again === true));
answer("picture", (_e, w) => {
  if (!isObject(w)) return "";
  const url = w.url ? createLink.pictureUrl(w.url) : "";
  if (w.artistId) return pictures.get({ artistId: text(w.artistId, 40) });
  if (w.title) return pictures.get({ title: text(w.title, 300), artist: text(w.artist, 300), len: text(w.len, 12), url });
  return url ? pictures.get({ url }) : "";
});
answer("song-lists", () => songLists);
listen("load-songs", (_e, item) => {
  const v = target(item);
  if (!v || (loading && loading.key === v.key)) return; // already being read: that one goes on
  const id = ++loadId;
  loading = { key: v.key, id, item: v, items: [], before: [], people: {} };
  if (!askLibrary("songs", { ...v, id })) onSongs({ key: v.key, id, items: [], total: 0, done: true, error: "Glass Player is still starting. Try again in a moment." });
});
listen("play-song", (_e, item, song) => {
  const v = target(item), s = store.cleanSong(song);
  if (v && s) askToPlay("playsong", { item: v, song: { n: s.n, title: s.title, artist: s.artist } });
});
listen("play-item", (_e, item) => {
  const v = target(item);
  if (!v || (v.uri && playThrough(v.uri, false))) return;
  askToPlay(v.uri ? "playlink" : "playitem", v);
});
listen("play-album", (_e, uri) => {
  if (now.albums && now.albums.some((a) => a.uri === uri)) playThrough(uri, true);
});
// Song search: answers with { ok, items: [{ n, title, artist, len, uri, image }], error }. The extension
// answers at once; without it the results are read from Spotify's window.
const searches = new Map();
let searchId = 0;
let searchTurn = 0; // only the newest one goes on to Spotify's window
answer("search", async (_e, q) => {
  const words = text(q, 120).trim();
  if (!words) return { ok: true, items: [] };
  const turn = ++searchTurn;
  const quick = await link.search(words);
  if (turn !== searchTurn) return { ok: false, items: [], replaced: true };
  if (quick && quick.length) return { ok: true, items: quick };
  return new Promise((resolve) => {
    const id = ++searchId;
    for (const [old, done] of searches) {
      searches.delete(old);
      done({ ok: false, items: [], replaced: true });
    }
    searches.set(id, resolve);
    setTimeout(() => searches.delete(id) && resolve({ ok: false, items: [], error: "Spotify took too long to answer. Try again." }), 20000);
    if (!askLibrary("search", { id, q: words })) searches.delete(id) && resolve({ ok: false, items: [], error: "Glass Player is still starting. Try again in a moment." });
  });
});
listen("play-result", (_e, q, song) => {
  const s = store.cleanSong(song);
  if (!s) return;
  if (store.isPlayUri(song.uri) && playThrough(song.uri, true)) return;
  askToPlay("playresult", { q: text(q, 120), song: { n: s.n, title: s.title, artist: s.artist } });
});
answer("add-link", (_e, link) => addLink(text(link, 500)));
listen("remove-link", (_e, uri) => {
  if (!store.isItemUri(uri)) return;
  delete songLists[uri];
  saveSongs();
  changeSetting("links", settings.links.filter((l) => l.uri !== uri));
});
listen("tile-cover", (_e, key, dataUrl) => {
  const known = settings.library.some((i) => `${i.name}|${i.info}` === key);
  const image = store.picture(dataUrl, 60000);
  if (known && image) changeSetting("covers", { ...settings.covers, [key]: image });
});
listen("sleep", (_e, value) => setSleep(value));
listen("lyrics-preview", (_e, on) => alive(lyricsWin) && lyricsWin.webContents.send("lyrics-preview", on === true));
listen("lyrics-edit", (_e, on) => setLyricsEdit(on === true));
listen("lyrics-move", (_e, kind, x, y) => moveLyrics(kind, Number(x) || 0, Number(y) || 0));
listen("player-window", (_e, action) => {
  if (!alive(player)) return;
  if (action === "hide") hidePlayer();
  else if (action === "minimize") player.minimize();
  else if (action === "mini") setMini(!settings.mini);
});
listen("tray-image", (e, dataUrl) => {
  if (!tray || !now.art || !alive(glowWin) || e.sender !== glowWin.webContents || typeof dataUrl !== "string" || dataUrl.length > 40000) return;
  const img = nativeImage.createFromDataURL(dataUrl);
  if (!img.isEmpty()) tray.setImage(img);
});
answer("set-shortcut", (_e, id, accel) => shortcuts.set(id, accel));
listen("reset-shortcuts", () => shortcuts.reset());
listen("capture-shortcut", (_e, on) => shortcuts.capture(on === true));
listen("stage", (_e, on) => {
  if (on === true) openStage();
  else if (stageWin) stageWin.close();
});

// Turns a Spotify link into a tile. Spotify's public oEmbed page gives the name and picture without a login.
async function addLink(link) {
  const m = link.match(/^(?:https:\/\/open\.spotify\.com\/(?:intl-[\w-]+\/)?|spotify:)(playlist|album|artist)[/:]([A-Za-z0-9]{22})(?![A-Za-z0-9])/);
  if (!m) return { ok: false, error: "That isn't a Spotify playlist, album or artist link." };
  const uri = `spotify:${m[1]}:${m[2]}`;
  try {
    const res = await web.fetch("https://open.spotify.com/oembed?url=" + encodeURIComponent(`https://open.spotify.com/${m[1]}/${m[2]}`));
    if (!res.ok) return { ok: false, error: "Spotify couldn't find that link. Private playlists can't be added this way." };
    const j = await res.json();
    let image = "";
    const from = createLink.pictureUrl(j.thumbnail_url);
    if (from) {
      const img = nativeImage.createFromBuffer(await web.picture(from));
      if (!img.isEmpty()) image = "data:image/jpeg;base64," + img.resize({ width: 160, height: 160 }).toJPEG(82).toString("base64");
    }
    const name = text(j.title, 200) || "Playlist";
    changeSetting("links", [...settings.links.filter((l) => l.uri !== uri), { uri, name, info: m[1][0].toUpperCase() + m[1].slice(1), image }]);
    return { ok: true, name };
  } catch (e) {
    return { ok: false, error: "Couldn't reach Spotify to look that up." };
  }
}

// ---------- changing settings ----------
function setSetting(key, value, fromWindow) {
  const good = store.fromWindow(key, value);
  if (good !== undefined) changeSetting(key, good, fromWindow);
}
function changeSetting(key, value, fromWindow) {
  if (key === "glass") return setGlass(value, fromWindow);
  if (key === "monitor") {
    if (value === settings.monitor) return;
    leaveMonitor();
  }
  settings[key] = value;
  saveSettings();
  if (["lyrics", "glow", "glowHideFullscreen", "playerOnTop", "miniOnTop"].includes(key)) applySettings();
  if (key === "romanise") {
    link.setRomanise(value);
    words.romaniseChanged();
  }
  if (key === "lrclibFallback" && value) words.sourcesChanged();
  if (key === "launchAtLogin") applyLogin();
  if (key === "lyricsStyle" || key === "lyricsBox") placeOverlays();
  if (key === "monitor") {
    movePlayer();
    placeOverlays();
    checkFullscreen();
  }
  if (key === "lyricsStyle" || key === "lyrics") updateAudioWanted();
  if (key === "shortcutsOn") shortcuts.register();
  sendSettings();
  if (key in trayKeys) rebuildTrayMenu();
}
// The settings that have a tick in the tray menu.
const trayKeys = { lyrics: 1, glow: 1, glowHideFullscreen: 1, playerOnTop: 1, monitor: 1, mini: 1 };

function applySettings() {
  if (alive(player)) {
    const top = settings.mini ? settings.miniOnTop : settings.playerOnTop;
    player.setAlwaysOnTop(!!top, "floating");
    player.setSkipTaskbar(!!(settings.mini && settings.miniOnTop));
  }
  updateOverlayVisibility();
}
function applyLogin() {
  app.setLoginItemSettings({
    name: "Glass Player Duo",
    openAtLogin: !!settings.launchAtLogin,
    path: process.execPath,
    args: [app.getAppPath()], // Electron adds the quotes
  });
}

// ---------- keyboard shortcuts ----------
// Ctrl+Alt+M and Ctrl+Alt+Space are left out on purpose: other popular apps use them.
const shortcuts = createShortcuts({
  globalShortcut,
  settings: () => settings,
  save: (list) => changeSetting("shortcuts", list),
  changed: (info) => toPlayer("shortcuts", info),
  actions: [
    { id: "toggle", label: "Play or pause", accel: "Control+Alt+K", run: () => link.command("toggle") },
    { id: "next", label: "Next song", accel: "Control+Alt+Right", run: () => link.command("next") },
    { id: "prev", label: "Previous song", accel: "Control+Alt+Left", run: () => link.command("prev") },
    { id: "volUp", label: "Volume up", accel: "Control+Alt+Up", run: () => nudgeVolume(5) },
    { id: "volDown", label: "Volume down", accel: "Control+Alt+Down", run: () => nudgeVolume(-5) },
    { id: "like", label: "Like or unlike the song", accel: "Control+Alt+L", run: () => link.command("like"), when: () => link.caps.like },
    { id: "mini", label: "Show or hide the small player", accel: "Control+Alt+P", run: () => toggleMini() },
    { id: "vibe", label: "Next vibe", accel: "Control+Alt+G", run: () => nextVibe() },
  ],
});

// Several quick presses add up, even before Spotify has confirmed the first one.
let volumeTarget = { value: 0, at: 0 };
function nudgeVolume(step) {
  if (!now.volume || now.volume.value < 0) return;
  const from = Date.now() - volumeTarget.at < 1000 ? volumeTarget.value : now.volume.muted ? 0 : now.volume.value;
  volumeTarget = { value: Math.min(100, Math.max(0, from + step)), at: Date.now() };
  link.command("volume", volumeTarget.value);
}

// Goes through the ready-made vibes, then the looks you've saved.
function nextVibe() {
  const looks = [
    ...Object.entries(LOOKS.VIBES).map(([id, v]) => ({ id, fx: { strength: v.strength, color: v.color, on: v.on, auto: false }, lyrics: v.lyrics })),
    ...settings.savedLooks.map((l) => ({ id: "saved:" + l.id, fx: l.fx, lyrics: l.lyrics })),
  ];
  const fx = { ...LOOKS.FX_DEFAULTS, ...settings.fx };
  const at = settings.glow ? looks.findIndex((l) => l.id === fx.vibe) : -1;
  const next = looks[(at + 1) % looks.length];
  setSetting("fx", { ...fx, ...next.fx, vibe: next.id });
  setSetting("lyricsStyle", { ...LOOKS.LYRIC_DEFAULTS, ...LOOKS.LYRIC_EXTRAS, ...settings.lyricsStyle, ...next.lyrics });
  if (!settings.glow) setSetting("glow", true);
}

// ---------- sound data: the effects window listens, the player and stage draw with it ----------
// The lyrics only need the sound when their words jump with the beat.
const lyricsBounce = () => !!(settings.lyricsStyle && settings.lyricsStyle.mode === "bounce" && alive(lyricsWin) && lyricsWin.isVisible());
function updateAudioWanted() {
  const seen = alive(player) && player.isVisible() && !player.isMinimized();
  if (alive(glowWin)) glowWin.webContents.send("audio-wanted", !!(seen || stageWin || lyricsBounce()));
}
listen("audio", (e, f) => {
  if (!alive(glowWin) || e.sender !== glowWin.webContents || !isObject(f) || !Array.isArray(f.bins) || f.bins.length !== 48 || !Array.isArray(f.wave) || f.wave.length !== 96) return;
  for (const w of [player, stageWin, lyricsBounce() ? lyricsWin : null]) if (alive(w) && w.isVisible() && !w.isMinimized()) w.webContents.send("audio", f);
});

// ---------- monitors ----------
// Falls back to the main monitor while the other one is unplugged or off.
function targetDisplay() {
  const main = screen.getPrimaryDisplay();
  if (settings.monitor !== "other") return main;
  return screen.getAllDisplays().find((d) => d.id !== main.id) || main;
}
let leaving = null; // the monitor things are moving away from
function leaveMonitor() {
  leaving = targetDisplay().bounds;
  if (!alive(player)) return;
  const { x, y } = player.getBounds();
  // Only if it really was there: you can also drag it to the other monitor yourself.
  if (screen.getDisplayMatching(player.getBounds()).id === targetDisplay().id) settings.spots = { ...settings.spots, [settings.monitor]: { x, y } };
}

const MINI = { width: 440, height: 128 };
function playerSpot() {
  const b = settings.playerBounds;
  const big = settings.bigSize || { width: 440, height: 680 };
  const width = settings.mini ? MINI.width : (b && b.width) || big.width;
  const height = settings.mini ? MINI.height : (b && b.height) || big.height;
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
// Windows moves windows away from a monitor that's unplugged, but not always hidden ones.
function rescuePlayer() {
  if (!alive(player) || player.isMinimized()) return;
  const b = player.getBounds(), x = b.x + b.width / 2, y = b.y + b.height / 2;
  if (screen.getAllDisplays().some(({ bounds: d }) => x >= d.x && x < d.x + d.width && y >= d.y && y < d.y + d.height)) return;
  settings.playerBounds = b;
  player.setBounds((settings.playerBounds = playerSpot()));
  saveSettings();
}
function movePlayer() {
  const size = settings.playerBounds;
  settings.playerBounds = null;
  let spot = { ...playerSpot() };
  const a = targetDisplay().workArea;
  if (size && !settings.mini) {
    spot.width = Math.min(size.width, a.width - 40);
    spot.height = Math.min(size.height, a.height - 40);
    spot.x = Math.round(a.x + (a.width - spot.width) / 2);
    spot.y = Math.round(a.y + (a.height - spot.height) / 2);
  }
  const before = settings.spots[settings.monitor];
  if (before) {
    // Back to where it was on this monitor, if it still fits there.
    const fits = before.x >= a.x - 20 && before.y >= a.y - 20 && before.x + spot.width <= a.x + a.width + 20 && before.y + spot.height <= a.y + a.height + 20;
    if (fits) spot = { ...spot, x: before.x, y: before.y };
  }
  if (alive(player)) player.setBounds(spot);
  settings.playerBounds = spot;
  // Lyrics you dragged somewhere go to the same place on the new monitor.
  const box = settings.lyricsBox;
  if (box && leaving) {
    const to = targetDisplay().bounds;
    const w = Math.min(box.w, to.width);
    settings.lyricsBox = { ...box, w, x: to.x + ((box.x + box.w / 2 - leaving.x) / leaving.width) * to.width - w / 2, cy: to.y + ((box.cy - leaving.y) / leaving.height) * to.height };
  }
  saveSettings();
}

// Lyrics sit just above the taskbar, in the middle or at the top, or where you dragged them.
function lyricsSpot() {
  const d = targetDisplay().workArea;
  const style = { ...LOOKS.LYRIC_DEFAULTS, ...LOOKS.LYRIC_EXTRAS, ...settings.lyricsStyle };
  // Tall enough for a long line that wraps, at the chosen text size.
  const height = Math.min(d.height - 40, Math.max(340, Math.round(style.size * 5.6 + 90)));
  if (settings.lyricsBox) return boxSpot(settings.lyricsBox, height);
  const width = Math.min(1700, d.width - 24);
  const y = style.place === "top" ? d.y + 20 : style.place === "middle" ? d.y + (d.height - height) / 2 : d.y + d.height - height - 40;
  return { x: Math.round(d.x + (d.width - width) / 2), y: Math.round(y), width, height };
}
// A place you dragged the lyrics to, kept fully on whichever monitor it's on.
function boxSpot(box, height) {
  const s = screen.getDisplayNearestPoint({ x: Math.round(box.x + box.w / 2), y: Math.round(box.cy) }).bounds;
  const width = Math.round(Math.max(420, Math.min(box.w, s.width)));
  const h = Math.min(height, s.height);
  return {
    x: Math.round(Math.max(s.x, Math.min(box.x, s.x + s.width - width))),
    y: Math.round(Math.max(s.y, Math.min(box.cy - h / 2, s.y + s.height - h))),
    width,
    height: h,
  };
}

// Lyrics and effects follow the chosen monitor, also when monitors are plugged in or resized. When the
// taskbar changes, Windows shrinks windows to the space that's left, so this is looked at again now and then.
function placeOverlays() {
  for (const [w, want] of [[glowWin, targetDisplay().bounds], [lyricsWin, lyricsSpot()]]) {
    if (!alive(w) || (w === lyricsWin && lyricsDrag)) continue;
    const b = w.getBounds();
    if (b.x !== want.x || b.y !== want.y || b.width !== want.width || b.height !== want.height) w.setBounds(want);
  }
}

// ---------- moving the lyrics by hand ----------
let lyricsEditing = false;
let lyricsDrag = null; // where the box was when the drag began

function setLyricsEdit(on) {
  if (!alive(lyricsWin) || on === lyricsEditing || (on && overlaysAway())) return;
  if (on && !settings.lyrics) changeSetting("lyrics", true);
  lyricsEditing = on;
  lyricsDrag = null;
  lyricsWin.setIgnoreMouseEvents(!on); // normally clicks go straight through the lyrics
  lyricsWin.setAlwaysOnTop(true, on ? "screen-saver" : "floating");
  updateOverlayVisibility();
  if (on) lyricsWin.moveTop();
  broadcast("lyrics-edit", on);
}
function moveLyrics(kind, clickX, clickY) {
  if (!lyricsEditing) return;
  if (kind === "reset") {
    settings.lyricsBox = null;
    return changeSetting("lyricsStyle", { ...LOOKS.LYRIC_DEFAULTS, ...LOOKS.LYRIC_EXTRAS, ...settings.lyricsStyle, size: LOOKS.LYRIC_DEFAULTS.size, place: "bottom" });
  }
  if (kind === "start") {
    lyricsDrag = { ...lyricsWin.getBounds(), cursor: { x: clickX, y: clickY } }; // where the click was
    return;
  }
  if (kind === "end") {
    lyricsDrag = null;
    saveSettings();
    return sendSettings();
  }
  if (!lyricsDrag) return;
  // Go by where the pointer really is, so the box stays under it however busy the page is.
  const from = lyricsDrag;
  const p = screen.getCursorScreenPoint();
  const dx = p.x - from.cursor.x, dy = p.y - from.cursor.y;
  let x = from.x, w = from.width, cy = from.y + from.height / 2;
  if (kind === "move") {
    x += dx;
    cy += dy;
  } else if (kind === "right") w = Math.max(420, w + dx);
  else if (kind === "left") {
    w = Math.max(420, w - dx);
    x = from.x + from.width - w;
  } else return;
  const s = screen.getDisplayNearestPoint({ x: Math.round(x + w / 2), y: Math.round(cy) }).bounds;
  // Snap to the middle of the screen when it's close.
  const middle = s.x + s.width / 2;
  const snapped = kind === "move" && Math.abs(x + w / 2 - middle) < 16;
  if (snapped) x = middle - w / 2;
  const b = boxSpot({ x, cy, w }, from.height);
  // Near a side of the screen the words line up with that side.
  const at = (b.x + b.width / 2 - s.x) / s.width;
  const align = at < 0.4 ? "left" : at > 0.6 ? "right" : "center";
  settings.lyricsBox = { x: b.x, cy: b.y + b.height / 2, w: b.width, align };
  lyricsWin.setBounds(b);
  lyricsWin.webContents.send("lyrics-box", { align, snapped });
}

// ---------- windows ----------
const page = (name) => pathToFileURL(path.join(__dirname, "src", name)).href; // loadFile gets a % in the folder's name wrong
const icon = path.join(__dirname, "assets", "icon.png");
const prefs = (more) => ({ preload: path.join(__dirname, "preload.js"), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, ...more });

// Nothing in here ever opens another page.
app.on("web-contents-created", (_e, contents) => {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  for (const ev of ["will-navigate", "will-redirect", "will-attach-webview"]) contents.on(ev, (e) => e.preventDefault());
});

let miniHidden = false; // closed with its X or the shortcut
let miniPeek = false; // brought up with the shortcut while a full-screen app is open

function createPlayer(show = true, sheet = null) {
  const frosted = settings.glass === "frosted";
  player = new BrowserWindow({
    ...playerSpot(),
    minWidth: settings.mini ? MINI.width : 360,
    minHeight: settings.mini ? MINI.height : 520,
    resizable: !settings.mini,
    maximizable: !settings.mini,
    frame: false,
    show: false,
    title: "Glass Player",
    icon,
    transparent: !frosted,
    backgroundColor: "#00000000",
    backgroundMaterial: frosted ? "acrylic" : "none",
    roundedCorners: true,
    webPreferences: prefs(),
  });
  const w = player;
  w.loadURL(page("player.html"));
  // What a new window can't know yet, after a change of glass.
  w.webContents.on("did-finish-load", () => {
    tellSleep();
    w.webContents.send("stage", !!stageWin);
    w.webContents.send("lyrics-edit", lyricsEditing);
    if (sheet) w.webContents.send("open-sheet", sheet);
  });
  w.once("ready-to-show", () => {
    if (!alive(w)) return;
    applySettings();
    if (!show) return;
    if (settings.mini) w.showInactive();
    else w.show();
  });
  const remember = () => {
    if (!alive(w) || w.isMinimized()) return;
    settings.playerBounds = w.getBounds();
    saveSettings();
  };
  for (const ev of ["show", "hide", "minimize", "restore"]) w.on(ev, updateAudioWanted);
  w.on("moved", remember);
  w.on("resized", remember);
  w.on("close", (e) => {
    if (app.isQuitting) return;
    e.preventDefault();
    hidePlayer();
  });
}
function hidePlayer() {
  if (settings.mini) {
    miniHidden = true;
    miniPeek = false;
  }
  player.hide();
}

// The small player keeps its own size; the big one comes back the way it was.
function setMini(on) {
  if (!alive(player)) return;
  const b = player.getBounds();
  settings.mini = on;
  miniHidden = false;
  miniPeek = on && miniCovered;
  player.setResizable(!on);
  player.setMaximizable(!on);
  player.setMinimumSize(on ? MINI.width : 360, on ? MINI.height : 520); // last: setResizable brings back the limits from before
  const big = settings.bigSize || { width: 440, height: 680 };
  if (on) settings.bigSize = { width: b.width, height: b.height };
  const size = on ? MINI : big;
  const a = screen.getDisplayMatching(b).workArea;
  const x = Math.max(a.x, Math.min(b.x + b.width - size.width, a.x + a.width - size.width));
  const y = Math.max(a.y, Math.min(b.y, a.y + a.height - size.height));
  player.setBounds({ x: Math.round(x), y: Math.round(y), ...size });
  settings.playerBounds = player.getBounds();
  saveSettings();
  applySettings();
  sendSettings();
  rebuildTrayMenu();
}
function toggleMini() {
  if (!alive(player)) return;
  if (settings.mini && player.isVisible()) return hidePlayer();
  if (!settings.mini) setMini(true);
  miniHidden = false;
  miniPeek = miniCovered;
  player.showInactive();
  updateOverlayVisibility();
}

function overlayWindow(spot, name) {
  const w = new BrowserWindow({
    ...spot,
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
    webPreferences: prefs({ backgroundThrottling: false }),
  });
  w.setIgnoreMouseEvents(true);
  w.loadURL(page(name));
  return w;
}
function createLyrics() {
  lyricsWin = overlayWindow(lyricsSpot(), "lyrics.html");
  lyricsWin.setAlwaysOnTop(true, "floating");
  lyricsWin.once("ready-to-show", () => updateOverlayVisibility());
}
function createGlow() {
  glowWin = overlayWindow({ ...targetDisplay().bounds }, "glow.html");
  glowWin.setAlwaysOnTop(true, "screen-saver");
  markNotFullscreen(glowWin);
  glowWin.once("ready-to-show", () => {
    updateOverlayVisibility();
    updateAudioWanted();
  });
}

// The stage: a full-screen show.
function openStage() {
  if (stageWin) return stageWin.focus();
  setLyricsEdit(false);
  stageWin = new BrowserWindow({
    ...targetDisplay().bounds,
    frame: false,
    show: false,
    fullscreen: true,
    backgroundColor: "#000000",
    title: "Glass Player stage",
    icon,
    webPreferences: prefs({ backgroundThrottling: false }),
  });
  stageWin.loadURL(page("stage.html"));
  stageWin.once("ready-to-show", () => stageWin && stageWin.show());
  stageWin.on("closed", () => {
    stageWin = null;
    stageChanged();
  });
  stageChanged();
}
function stageChanged() {
  toPlayer("stage", !!stageWin);
  updateOverlayVisibility();
  updateAudioWanted();
}

// Lyrics, effects and the small player step aside while a game or video is full screen.
const overlaysAway = () => !!stageWin || (settings.glowHideFullscreen && fullscreenApp);
function updateOverlayVisibility() {
  const away = overlaysAway();
  if (lyricsEditing && (away || !settings.lyrics)) return setLyricsEdit(false);
  if (alive(player) && settings.mini && !player.isMinimized()) {
    const show = !miniHidden && (miniPeek || !(settings.glowHideFullscreen && miniCovered));
    if (show && !player.isVisible() && !player.webContents.isLoading()) player.showInactive();
    else if (!show && player.isVisible()) player.hide();
  }
  if (alive(lyricsWin)) {
    const show = settings.lyrics && !away;
    if (show !== lyricsWin.isVisible()) {
      if (show) lyricsWin.showInactive();
      else lyricsWin.hide();
    }
    lyricsWin.webContents.send("glow-active", show); // rests while hidden
  }
  if (alive(glowWin)) {
    glowActive = settings.glow && !away;
    if (glowActive !== glowWin.isVisible()) {
      if (glowActive) glowWin.showInactive();
      else glowWin.hide();
    }
    glowWin.webContents.send("glow-active", glowActive);
  }
}

// ---------- Windows itself: full-screen apps and the taskbar ----------
let win32 = null;
try {
  const koffi = require("koffi");
  const user32 = koffi.load("user32.dll");
  koffi.struct("GP_RECT", { left: "long", top: "long", right: "long", bottom: "long" });
  win32 = {
    GetForegroundWindow: user32.func("void* __stdcall GetForegroundWindow()"),
    GetWindowRect: user32.func("bool __stdcall GetWindowRect(void* hWnd, _Out_ GP_RECT* rect)"),
    GetClassNameW: user32.func("int __stdcall GetClassNameW(void* hWnd, void* buf, int max)"),
    IsZoomed: user32.func("bool __stdcall IsZoomed(void* hWnd)"),
    GetWindowLongW: user32.func("long __stdcall GetWindowLongW(void* hWnd, int index)"),
    FindWindowW: user32.func("void* __stdcall FindWindowW(str16 cls, str16 title)"),
    GetWindow: user32.func("void* __stdcall GetWindow(void* hWnd, uint cmd)"),
    SetPropW: user32.func("bool __stdcall SetPropW(uintptr_t hWnd, str16 name, intptr_t value)"),
    address: (p) => koffi.address(p),
  };
} catch (e) {
  console.error("full-screen detection unavailable:", e.message);
}
const handleOf = (w) => w.getNativeWindowHandle().readBigUInt64LE(0);

// The effects window is as big as the screen, so tell Windows it isn't a full-screen app. Otherwise it
// could stop an auto-hiding taskbar from sliding up.
function markNotFullscreen(w) {
  try {
    if (win32) win32.SetPropW(handleOf(w), "NonRudeHWND", 1);
  } catch (e) {
    /* not essential */
  }
}
// Clicking the taskbar brings it in front of the effects. If it's in front, lift them again.
function keepAboveTaskbar() {
  if (!win32 || !alive(glowWin) || !glowWin.isVisible()) return;
  try {
    const glow = handleOf(glowWin);
    const other = targetDisplay().id !== screen.getPrimaryDisplay().id;
    let h = win32.FindWindowW(other ? "Shell_SecondaryTrayWnd" : "Shell_TrayWnd", null);
    for (let i = 0; h && i < 200; i++) {
      h = win32.GetWindow(h, 2); // the next window below
      if (h && win32.address(h) === glow) return glowWin.moveTop();
    }
  } catch (e) {
    /* try again next time */
  }
}

// The window in front, when it fills a monitor: { left, top, right, bottom }, or null.
function fullWindow() {
  const h = win32.GetForegroundWindow();
  if (!h) return null;
  const address = win32.address(h);
  // Clicking the small player over a game doesn't mean the game has gone.
  if (settings.mini && alive(player) && address === handleOf(player)) return undefined;
  if (allWindows().map(handleOf).includes(address)) return null;
  const buf = Buffer.alloc(512);
  win32.GetClassNameW(h, buf, 256);
  const cls = buf.toString("utf16le").replace(/\0[\s\S]*$/, "");
  if (["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"].includes(cls)) return null;
  // With the taskbar hidden, an ordinary maximised window also fills the screen. It still has a
  // resizable frame, which real full-screen games and videos don't.
  if (win32.IsZoomed(h) && win32.GetWindowLongW(h, -16) & 0x00040000) return null;
  const r = {};
  win32.GetWindowRect(h, r);
  return r;
}
function checkFullscreen() {
  if (!win32) return;
  let filled = [];
  try {
    const r = fullWindow();
    if (r === undefined) return;
    if (r) filled = screen.getAllDisplays().filter((d) => {
      const b = screen.dipToScreenRect(null, d.bounds);
      return r.left <= b.x && r.top <= b.y && r.right >= b.x + b.width && r.bottom >= b.y + b.height;
    }).map((d) => d.id);
  } catch (e) {
    filled = [];
  }
  setFullscreen(filled);
}
// filled: the monitors a full-screen app covers
function setFullscreen(filled) {
  if (filled.length > 0 !== gameOn) broadcast("calm", (gameOn = filled.length > 0));
  const here = filled.includes(targetDisplay().id);
  const mini = alive(player) && filled.includes(screen.getDisplayMatching(player.getBounds()).id);
  if (here === fullscreenApp && mini === miniCovered) return;
  fullscreenApp = here;
  miniCovered = mini;
  if (!mini) miniPeek = false;
  updateOverlayVisibility();
  updateAudioWanted();
}

// ---------- tray ----------
function updateTrayTooltip() {
  if (!tray) return;
  const t = now.state && now.state.track;
  tray.setToolTip(t ? `${t.name} - ${t.artist}`.slice(0, 120) : "Glass Player");
}
function rebuildTrayMenu() {
  if (!tray) return;
  const toggle = (label, key) => ({ label, type: "checkbox", checked: !!settings[key], click: (item) => setSetting(key, item.checked) });
  const choice = (label, key, value) => ({ label, type: "radio", checked: settings[key] === value, click: () => setSetting(key, value) });
  const connection = { on: "Connected through Spicetify", waiting: "Connected through Windows", busy: "Connected through Windows (an older Glass Player has the Spicetify link)" }[now.link];
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Show player", click: showFull },
    { label: "Small player", click: () => (settings.mini ? toggleMini() : setMini(true)), type: "checkbox", checked: !!settings.mini },
    { type: "separator" },
    { label: "Play / pause", click: () => link.command("toggle") },
    { label: "Next", click: () => link.command("next") },
    { label: "Previous", click: () => link.command("prev") },
    { type: "separator" },
    toggle("Desktop lyrics", "lyrics"),
    toggle("Desktop effects", "glow"),
    { label: "Look studio...", click: () => openSheet("look") },
    { label: "Move the lyrics", click: () => setLyricsEdit(true) },
    { label: "Open the stage (full screen)", click: openStage },
    { type: "separator" },
    toggle("Step aside for games and videos", "glowHideFullscreen"),
    toggle("Player always on top", "playerOnTop"),
    { label: "Show on", submenu: [choice("Main monitor", "monitor", "main"), choice("Other monitor", "monitor", "other")] },
    { label: "Glass style", submenu: [choice("Clear (wallpaper shows through)", "glass", "clear"), choice("Frosted (blurs what's behind)", "glass", "frosted")] },
    { label: "Settings...", click: () => openSheet("settings") },
    { type: "separator" },
    { label: connection, enabled: false },
    { label: "Quit Glass Player", click: () => { app.isQuitting = true; app.quit(); } },
  ]));
}

function setGlass(style, fromWindow) {
  if (settings.glass === style) return;
  settings.glass = style;
  saveSettings();
  // Transparency can only be chosen when a window is created, so rebuild the player.
  const wasVisible = alive(player) && player.isVisible();
  shortcuts.capture(false); // in case new keys were being pressed
  if (alive(lyricsWin)) lyricsWin.webContents.send("lyrics-preview", false);
  if (alive(player)) player.destroy();
  createPlayer(wasVisible, fromWindow ? "settings" : null); // chosen in Settings: open them again
  sendSettings();
  rebuildTrayMenu();
}

function showFull() {
  if (settings.mini) setMini(false);
  if (player.isMinimized()) player.restore();
  player.show();
  player.focus();
}
// Tray click or starting the app again: show the player you use. If the small one is already
// showing, open the full one.
function showPlayer() {
  if (!settings.mini || player.isVisible()) return showFull();
  toggleMini();
}
function openSheet(id) {
  showFull();
  toPlayer("open-sheet", id);
}

// ---------- app lifecycle ----------
// Started again while it's still quitting: it comes back once it has closed.
let comingBack = false;
app.on("second-instance", () => {
  if (!app.isQuitting) return showPlayer();
  if (!comingBack) app.relaunch();
  comingBack = true;
});
app.whenReady().then(() => {
  app.setAppUserModelId("GlassPlayerDuo");
  const mayListen = (contents) => alive(glowWin) && contents === glowWin.webContents;
  session.defaultSession.setPermissionRequestHandler((contents, what, done) => done(mayListen(contents) && ["media", "display-capture"].includes(what)));
  session.defaultSession.setPermissionCheckHandler((contents, what) => mayListen(contents) && ["media", "display-capture"].includes(what));
  // Lets the effects window hear what the PC is playing (Windows "loopback") so it can follow the
  // beat. The picture that has to come with it is the effects window itself, never your screen.
  session.defaultSession.setDisplayMediaRequestHandler((request, done) => {
    if (!request.frame || !alive(glowWin) || request.frame !== glowWin.webContents.mainFrame) return done({});
    done({ video: request.frame, audio: "loopback" });
  }, { useSystemPicker: false });

  tray = new Tray(nativeImage.createFromPath(icon));
  tray.on("click", showPlayer);
  rebuildTrayMenu();
  updateTrayTooltip();
  createPlayer();
  createLyrics();
  createGlow();
  if (settings.launchAtLogin) applyLogin(); // keeps the path right if the folder was moved
  shortcuts.register();
  startHelper(helpers.media);
  startHelper(helpers.library);
  setInterval(checkFullscreen, 1500);
  setInterval(placeOverlays, 1500);
  setInterval(keepAboveTaskbar, 250);
  for (const ev of ["display-added", "display-removed", "display-metrics-changed"]) screen.on(ev, () => setTimeout(() => {
    placeOverlays();
    rescuePlayer();
    toPlayer("monitors", screen.getAllDisplays().length);
  }, 500));
});
app.on("window-all-closed", () => {}); // it lives in the tray until you quit it
app.on("before-quit", () => {
  app.isQuitting = true;
  globalShortcut.unregisterAll();
  link.close();
  if (saveTimer) writeSettings();
  for (const h of Object.values(helpers)) {
    try {
      if (h.child) h.child.stdin.end(); // they exit by themselves
    } catch (e) {
      /* already gone */
    }
  }
});
// Windows ends the helpers together with the app. The library helper may still have to put Spotify's
// window back, so it gets a moment to finish first.
app.on("will-quit", (e) => {
  const { child } = helpers.library;
  if (tray) tray.destroy();
  tray = null;
  if (!child) return;
  e.preventDefault();
  const go = () => app.exit(0);
  child.once("close", go);
  setTimeout(go, 6000);
});
