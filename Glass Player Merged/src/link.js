// The link to Spotify. Two sources feed one state:
//   Windows     media controls, through media-bridge.ps1. Always there, works with any Spotify.
//   extension   the optional Spicetify extension, over a local socket. While it's connected it takes
//               over the state, the controls, lyrics, colours, albums and search, and it hands back
//               when it goes away.
// Every command goes to exactly one of them. A song keeps the same key when the source changes, so
// nothing on screen starts over. Runs in the main process.
const { clean } = require("./lrclib");
const { isObject, text, fits, number, isPlayUri } = require("./settings");

const SPOTIFY_ORIGIN = "https://xpui.app.spotify.com";
const GRACE = 1200; // ms the extension may be gone before Windows takes over again
const DAY = 24 * 3600 * 1000;

// ---------- checking what comes in ----------
const bool = (v) => v === true;
const time = (v) => Math.round(number(0, DAY)(v) ?? 0);
const hex = (v) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : null);
const spotifyUri = (v) => (typeof v === "string" && v.length < 600 && /^spotify:[a-z]+:/.test(v) ? v : "");
const PICTURE_HOSTS = /(^|\.)(scdn\.co|spotifycdn\.com)$/;
function pictureUrl(v) {
  try {
    const u = new URL(typeof v === "string" && v.length < 500 ? v : "");
    return u.protocol === "https:" && PICTURE_HOSTS.test(u.hostname) && !u.port && !u.username ? u.href : "";
  } catch (e) {
    return "";
  }
}

function cleanTrack(t) {
  if (!isObject(t)) return null;
  const name = text(t.name, 300).trim();
  if (!name) return null;
  const artists = Array.isArray(t.artists) ? t.artists.slice(0, 20).filter(isObject).map((a) => ({ name: text(a.name, 200), uri: spotifyUri(a.uri) })) : [];
  return { id: spotifyUri(t.uri), name, artist: text(t.artist, 300), artists, album: text(t.album, 300), albumUri: text(t.albumUri, 600), image: pictureUrl(t.image) };
}
function cleanState(m) {
  const now = Date.now();
  const ts = number(now - 10000, now + 1000)(m.ts) ?? now;
  return {
    ts,
    position: time(m.position), // can be past the length: Windows sometimes tells a wrong one
    duration: time(m.duration),
    playing: bool(m.playing),
    shuffle: bool(m.shuffle),
    repeat: [0, 1, 2].includes(m.repeat) ? m.repeat : 0,
    liked: typeof m.liked === "boolean" ? m.liked : null,
    track: cleanTrack(m.track),
  };
}
function cleanLyrics(ly) {
  if (!isObject(ly) || !Array.isArray(ly.lines)) return null;
  const lines = ly.lines
    .slice(0, 3000)
    .filter((l) => isObject(l) && typeof l.text === "string")
    .map((l) => ({ t: time(l.t), text: text(l.text, 500).trim() }))
    .filter((l) => l.text)
    .sort((a, b) => a.t - b.t);
  return lines.length ? { synced: true, lines, source: "spotify" } : null;
}
function cleanBeats(b) {
  if (!isObject(b) || !Array.isArray(b.beats)) return null;
  const beats = b.beats.slice(0, 20000).filter(Number.isFinite);
  const pair = (s) => Array.isArray(s) && Number.isFinite(s[0]) && Number.isFinite(s[1]);
  const loudness = Array.isArray(b.loudness) ? b.loudness.slice(0, 20000).filter(pair).map((s) => [s[0], s[1]]) : [];
  return beats.length ? { beats, loudness, tempo: number(0, 400)(b.tempo) || 0 } : null;
}
function cleanColors(c) {
  if (!isObject(c)) return null;
  const out = { vibrant: hex(c.vibrant), prominent: hex(c.prominent), dark: hex(c.dark), light: hex(c.light) };
  return out.vibrant || out.light ? out : null;
}
function cleanAlbums(list) {
  if (!Array.isArray(list)) return [];
  return list
    .slice(0, 40)
    .filter((a) => isObject(a) && isPlayUri(a.uri) && text(a.name, 200))
    .map((a) => ({ uri: a.uri, name: text(a.name, 200), year: fits(/^\d{4}$/, a.year) ? a.year : "", image: pictureUrl(a.image) }));
}
const length = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
function cleanResults(list) {
  if (!Array.isArray(list)) return [];
  return list
    .slice(0, 30)
    .filter((r) => isObject(r) && isPlayUri(r.uri) && text(r.name, 300))
    .map((r, i) => ({ n: i + 1, uri: r.uri, title: text(r.name, 300), artist: text(r.artist, 300), len: time(r.duration) ? length(time(r.duration)) : "", image: pictureUrl(r.image) }));
}

// ---------- is it the same song? ----------
const plain = (s) => clean(s).normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, "") || String(s || "").trim();
const first = (artist) => plain(String(artist || "").split(/, | & /)[0]);
const sameSong = (a, b) => !!a && !!b && plain(a.name) === plain(b.name) && (plain(a.artist).includes(first(b.artist)) || plain(b.artist).includes(first(a.artist)));

/* createLink({ port, WebSocketServer, toWindows, on, romanise })
     toWindows(action, value)  sends a command to the Windows helper
     on.<event>(...)           connected, state, volume, cover, lyrics, beats, colors, albums, caps, status
     romanise()                the setting, for the lyrics inside Spotify */
module.exports = function createLink({ port, WebSocketServer, toWindows, on, romanise }) {
  const win = { connected: false, state: null, cover: null, volume: null };
  const ext = { socket: null, state: null, volume: null, heard: undefined, albums: null, artist: null, graceTimer: null };
  let source = "windows"; // whose state is on show
  let song = null; // the one on show: { key, id, name, artist, album, from, first }, first: who told it first
  let connected = null;
  let status = "waiting"; // the extension: "waiting", "on", or "busy" when another program has the port
  let caps = { extension: false, like: false, albums: false, lyrics: false }; // what the windows may show
  let closed = false;
  let noPicture = ""; // the song whose picture couldn't be fetched, so Windows' own will do

  // ---------- the state on show ----------
  const ready = () => source === "extension" && !!ext.socket && ext.socket.readyState === 1;

  function publish() {
    const st = source === "extension" ? ext.state : win.state;
    const is = source === "extension" || win.connected;
    if (is !== connected) on.connected((connected = is));
    if (!st) return updateCaps();
    const t = st.track;
    let fresh = false;
    if (!t) song = null;
    else {
      // With the extension the song's id decides; Windows only knows the names. There, another album
      // means another song ("Intro" twice in a row), unless the album's name just came a little later.
      const otherAlbum = song && source === "windows" && song.from === "windows" && song.album && t.album && song.album !== t.album;
      const kept = song && (song.id && t.id ? song.id === t.id : sameSong(song, t) && !otherAlbum);
      if (!kept) {
        const names = `${t.name}|${t.artist}|${t.album}`;
        song = { key: song && song.key === names ? `${names}|${t.id}` : names, id: "", first: source };
        fresh = true;
        noPicture = "";
      }
      Object.assign(song, { name: t.name, artist: t.artist, album: t.album || song.album, id: t.id || song.id, from: source });
    }
    updateCaps();
    on.state({ ...st, track: t && { uri: song.key, id: song.id, name: t.name, artist: t.artist, album: t.album }, source }, fresh);
    if (!fresh) return;
    if (source === "extension" && t.image) on.cover({ uri: song.key, url: t.image });
    else windowsCover();
  }

  function updateCaps() {
    const live = ready();
    const st = ext.state;
    const next = {
      extension: live,
      like: !!(live && st && st.liked !== null && st.track && /^spotify:track:/.test(st.track.id)),
      albums: !!(live && ext.albums && ext.albums.length > 1),
      lyrics: live,
    };
    if (JSON.stringify(next) !== JSON.stringify(caps)) on.caps((caps = next));
  }
  function setStatus(s) {
    if (s !== status) on.status((status = s));
  }

  // ---------- Windows ----------
  const names = (t) => t.name + "|" + t.artist;
  function windowsCover() {
    const t = win.state && win.state.track;
    if (t && win.cover && win.cover.of === names(t) && sameSong(song, t)) on.cover({ uri: song.key, data: win.cover.data });
  }
  function fromWindows(m) {
    if (!isObject(m)) return;
    switch (m.type) {
      case "connected":
        win.connected = bool(m.value);
        if (!win.connected) {
          win.cover = null;
          if (win.state) win.state = { ...win.state, playing: false };
        }
        if (source === "windows") publish();
        break;
      case "state":
        win.state = { ...cleanState(m), liked: null };
        if (source === "windows") publish();
        break;
      case "cover": {
        const t = win.state && win.state.track;
        if (!t || typeof m.data !== "string" || m.data.length > 8e6 || !/^[A-Za-z0-9+/=]+$/.test(m.data)) break;
        win.cover = { of: names(t), data: m.data };
        // The extension's own picture is only asked for when it told the song first.
        if (source === "windows" || (song && song.first === "windows") || !(ext.state && ext.state.track && ext.state.track.image) || (song && song.key === noPicture)) windowsCover();
        break;
      }
      case "volume":
        win.volume = { value: Math.round(number(-1, 100)(m.value) ?? -1), muted: bool(m.muted) };
        showVolume(!ownVolume());
        break;
    }
  }

  // ---------- volume ----------
  // With the extension it's Spotify's own slider, otherwise Spotify's row in the Windows mixer.
  let held = 0; // until when Spotify's echoes are ignored, so the slider doesn't jump back mid-drag
  let settle = null;
  let before = 50; // the volume to go back to when unmuting
  let said = ""; // the last one told
  const ownVolume = () => ready() && ext.volume !== null;
  // Muted in the mixer: nothing is heard, whatever Spotify's own slider says.
  const mixerMuted = () => !!win.volume && win.volume.muted;
  function showVolume(always) {
    const v = ownVolume() ? { value: ext.volume, muted: ext.volume === 0 || mixerMuted() } : win.volume;
    if (!v || (!always && said === JSON.stringify(v))) return;
    said = JSON.stringify(v);
    on.volume(v);
  }
  // Its mute is taken off when you unmute or change the volume here. How loud it's set is left alone.
  function unmuteMixer() {
    if (!mixerMuted()) return;
    win.volume = { ...win.volume, muted: false };
    toWindows("mute", 0);
  }
  function setOwnVolume(v) {
    if (v > 0) unmuteMixer();
    if (ext.volume > 0) before = ext.volume;
    ext.volume = v;
    held = Date.now() + 900;
    clearTimeout(settle);
    settle = setTimeout(() => {
      if (ownVolume() && ext.heard !== undefined) ext.volume = ext.heard;
      showVolume(true); // whatever Spotify really ended up at
    }, 1300);
    tell({ type: "volume", value: v / 100 });
    showVolume(true); // the slider waits for an answer before it sends the next value
  }

  // ---------- the extension ----------
  let server = null;
  let retry = null;
  let beating = null;
  const waiting = new Map(); // searches: id -> function
  let searchId = 0;

  function tell(msg) {
    if (!ext.socket || ext.socket.readyState !== 1) return false;
    ext.socket.send(JSON.stringify(msg));
    return true;
  }

  function listen() {
    if (closed) return;
    server = new WebSocketServer({
      host: "127.0.0.1",
      port,
      maxPayload: 1 << 20,
      perMessageDeflate: false,
      // Only Spotify's own window may connect, so web pages can't control it.
      verifyClient: (info) => info.origin === SPOTIFY_ORIGIN,
    });
    server.on("listening", () => setStatus(ext.socket ? "on" : "waiting"));
    server.on("connection", welcome);
    server.on("error", (e) => {
      // Most likely an older Glass Player is open and has the port. Windows' controls still work.
      if (e.code === "EADDRINUSE") setStatus("busy");
      else console.error("extension link:", e.message);
      server = null;
      clearTimeout(retry);
      retry = setTimeout(listen, 30000);
    });
  }

  function welcome(socket) {
    const old = ext.socket;
    ext.socket = socket;
    if (old) old.terminate();
    clearTimeout(ext.graceTimer);
    setStatus("on");
    let alive = true;
    let count = 0;
    let second = 0;
    socket.on("pong", () => (alive = true));
    socket.on("error", () => {}); // too big or broken: "close" follows
    socket.on("message", (raw, binary) => {
      if (ext.socket !== socket || binary) return;
      const now = Math.floor(Date.now() / 1000);
      if (now !== second) {
        second = now;
        count = 0;
      }
      if (++count > 300) return socket.terminate();
      let m;
      try {
        m = JSON.parse(raw.toString());
      } catch (e) {
        return;
      }
      try {
        if (isObject(m)) fromExtension(m);
      } catch (e) {
        console.error("extension link:", e.message);
      }
    });
    clearInterval(beating);
    beating = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      socket.ping();
    }, 10000);
    socket.on("close", () => {
      if (ext.socket !== socket) return;
      ext.socket = null;
      clearInterval(beating);
      setStatus("waiting");
      for (const done of [...waiting.values()]) done(null);
      // It may just be reloading, so what's on screen stays for a moment.
      clearTimeout(ext.graceTimer);
      ext.graceTimer = setTimeout(handBack, GRACE);
    });
    tell({ type: "hello", romanise: !!romanise() });
  }

  function handBack() {
    if (ext.socket) return;
    const had = source === "extension";
    const last = ext.state;
    Object.assign(ext, { state: null, volume: null, heard: undefined, albums: null, artist: null });
    source = "windows";
    if (had && !win.state && last) win.state = { ...last, liked: null, playing: false }; // Windows never saw it
    publish();
    on.albums(null);
    showVolume();
  }

  function fromExtension(m) {
    switch (m.type) {
      case "state": {
        const was = ready();
        ext.state = cleanState(m);
        const t = ext.state.track;
        // It takes over once it knows a song. With nothing loaded, Windows may still know more.
        source = t || !(win.state && win.state.track) ? "extension" : "windows";
        publish();
        if (was !== ready()) showVolume();
        const artist = (t && t.artists[0] && t.artists[0].uri) || null;
        if (t && artist !== ext.artist) {
          ext.artist = artist;
          if (artist) tell({ type: "albums", artistUri: artist });
          else {
            // a podcast or your own file: the albums of the artist before don't belong to it
            on.albums((ext.albums = null));
            updateCaps();
          }
        }
        break;
      }
      case "volume": {
        const v = number(0, 1)(m.volume);
        ext.heard = v === undefined ? null : Math.round(v * 100);
        if (Date.now() < held) break;
        ext.volume = ext.heard;
        showVolume();
        break;
      }
      case "lyrics": {
        const q = isObject(m.query) ? m.query : {};
        const id = spotifyUri(m.uri);
        if (id) on.lyrics({ id, lyrics: cleanLyrics(m.lyrics), query: { title: text(q.title, 300), artist: text(q.artist, 300), album: text(q.album, 300), duration: time(q.duration) } });
        break;
      }
      case "beats": {
        const beats = cleanBeats(m.beats);
        if (beats && song && song.id && song.id === m.uri) on.beats({ uri: song.key, ...beats });
        break;
      }
      case "colors": {
        const colors = cleanColors(m.colors);
        if (colors && song && song.id && song.id === m.uri) on.colors({ uri: song.key, colors });
        break;
      }
      case "albums":
        if (!ext.artist || m.artistUri !== ext.artist) break;
        ext.albums = cleanAlbums(m.albums);
        on.albums(ext.albums);
        updateCaps();
        break;
      case "search-results": {
        const done = waiting.get(m.id);
        if (done) done(cleanResults(m.results));
        break;
      }
    }
  }

  // ---------- commands ----------
  const SIMPLE = ["toggle", "next", "prev", "shuffle", "repeat", "seek"];
  function command(action, value) {
    if (action === "getvolume") return ownVolume() ? showVolume(true) : void toWindows("getvolume");
    if (action === "volume" || action === "mute") {
      const v = action === "volume" ? number(0, 100)(value) : value ? 1 : 0;
      if (v === undefined) return;
      if (!ownVolume()) return void toWindows(action, Math.round(v));
      return setOwnVolume(action === "volume" ? Math.round(v) : v ? 0 : ext.volume || before);
    }
    if (action === "like") return void (caps.like && tell({ type: "cmd", action }));
    if (action === "seek") {
      value = number(0, DAY)(value);
      if (value === undefined) return;
      value = Math.round(value);
    } else value = undefined;
    if (!SIMPLE.includes(action) && action !== "prevsong") return;
    if (!ready()) return void toWindows(action, value);
    if (action !== "prevsong") return void tell({ type: "cmd", action, value });
    // "Previous" only restarts a song that's past its first seconds, so go to its start first.
    const st = ext.state;
    if (st.position + (st.playing ? Date.now() - st.ts : 0) < 2500) return void tell({ type: "cmd", action: "prev" });
    const { socket } = ext;
    tell({ type: "cmd", action: "seek", value: 0 });
    setTimeout(() => ext.socket === socket && tell({ type: "cmd", action: "prev" }), 250);
  }

  // Plays a Spotify link through the extension. False when it isn't there.
  const play = (uri) => ready() && isPlayUri(uri) && tell({ type: "play", uri });

  // Asks the extension. Answers with a list, or null when it can't say.
  function search(q) {
    if (!ready()) return Promise.resolve(null);
    return new Promise((resolve) => {
      const id = ++searchId;
      const done = (list) => {
        clearTimeout(timer);
        waiting.delete(id);
        resolve(list);
      };
      const timer = setTimeout(() => done(null), 6000);
      waiting.set(id, done);
      tell({ type: "search", id, q });
    });
  }

  listen();
  return {
    fromWindows,
    command,
    play,
    search,
    // The extension's picture for this song can't be fetched: Windows' cover will do, now or when it comes.
    noPicture(key) {
      noPicture = key;
      if (song && song.key === key) windowsCover();
    },
    setRomanise: (v) => tell({ type: "settings", romanise: !!v }),
    get source() {
      return source;
    },
    get status() {
      return status;
    },
    get caps() {
      return caps;
    },
    get song() {
      return song;
    },
    close() {
      closed = true;
      for (const t of [retry, ext.graceTimer, settle]) clearTimeout(t);
      clearInterval(beating);
      const { socket } = ext;
      ext.socket = null; // so nothing is handed back while quitting
      if (socket) socket.terminate();
      if (server) server.close();
    },
  };
};
module.exports.SPOTIFY_ORIGIN = SPOTIFY_ORIGIN;
module.exports.pictureUrl = pictureUrl;
module.exports.sameSong = sameSong;
