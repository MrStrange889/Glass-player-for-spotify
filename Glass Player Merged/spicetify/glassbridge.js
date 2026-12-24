// Glass Player bridge for Spicetify.
// Streams what Spotify is playing (track, position, lyrics, beats, colours) to the
// Glass Player desktop app over a local WebSocket, and runs the app's commands.
(function glassBridge() {
  // Note: Spicetify.Player.data stays undefined until a song is loaded, and on newer Spotify
  // versions CosmosAsync and GraphQL.Request are missing, so only wait for what's always there.
  if (!(window.Spicetify && Spicetify.Platform && Spicetify.Platform.PlayerAPI && Spicetify.Platform.AuthorizationAPI)) {
    setTimeout(glassBridge, 500);
    return;
  }

  const URL = "ws://127.0.0.1:47830";
  let ws = null;
  let retry = 2000;
  let lastUri = null;

  // ---------- helpers ----------
  const imageUrl = (u) => {
    if (!u) return "";
    if (u.startsWith("spotify:image:")) return "https://i.scdn.co/image/" + u.slice(14);
    if (u.startsWith("https://")) return u;
    return "";
  };
  const idOf = (uri) => (uri || "").split(":").pop();

  function send(msg) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  }

  function safe(fn, fallback) {
    try {
      const v = fn();
      return v === undefined || v === null ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  // Spotify's own player (Spicetify.Player doesn't see the current song on newer Spotify versions).
  const api = () => Spicetify.Platform.PlayerAPI;
  const pstate = () => safe(() => api().getState(), null);
  const isPlaying = () => {
    const st = pstate();
    return !!(st && st.item && !st.isPaused);
  };

  function livePosition(st) {
    if (!st) return 0;
    const pos = Number(st.positionAsOfTimestamp) || 0;
    if (st.isPaused || st.isBuffering) return pos;
    return pos + Math.max(0, Date.now() - Number(st.timestamp || Date.now())) * (Number(st.speed) || 1);
  }

  function trackOf(item) {
    if (!item) return null;
    const md = item.metadata || {};
    const artists = item.artists || [];
    return {
      uri: item.uri,
      name: item.name || md.title || "",
      artists: artists.map((a) => ({ name: a.name, uri: a.uri })),
      artist: artists.map((a) => a.name).join(", ") || md.artist_name || "",
      album: (item.album && item.album.name) || md.album_title || "",
      albumUri: (item.album && item.album.uri) || md.album_uri || "",
      image: imageUrl(md.image_xlarge_url || md.image_large_url || md.image_url),
    };
  }
  const durationOf = (item) => (item && ((item.duration && item.duration.milliseconds) || Number((item.metadata || {}).duration))) || 0;

  // The song Spotify will play next (skipping adverts), or null.
  function nextItem() {
    const q = safe(() => api().getQueue(), {});
    const list = [...(q.queued || []), ...(q.nextUp || []), ...((pstate() || {}).nextItems || [])];
    return list.find((i) => i && /^spotify:track:/.test(i.uri || "")) || null;
  }

  function stateMessage() {
    const st = pstate() || {};
    const item = st.item || null;
    const md = (item && item.metadata) || {};
    const dur = Number(st.duration) || durationOf(item);
    return {
      type: "state",
      ts: Date.now(),
      position: Math.min(livePosition(st), dur || Infinity),
      duration: dur,
      playing: !!item && !st.isPaused,
      shuffle: !!st.shuffle,
      repeat: Number(st.repeat) || 0,
      liked: md["collection.in_collection"] === "true",
      track: trackOf(item),
    };
  }

  // ---------- volume ----------
  // 0..1, the same number as Spotify's own slider. Spotify gives -1 when the device it's
  // playing on doesn't let you change the volume; that's passed on as null.
  let volume; // last value sent
  // Spotify ignores volume changes while it's idle, so the one you picked is kept here and
  // set when the music starts.
  let wanted = null; // { value, was, tries }
  async function applyVolume(v) {
    try {
      await Spicetify.Platform.PlaybackAPI.setVolume(v);
    } catch (e) {
      /* ignore */
    }
  }
  async function setVolume(v) {
    const was = wanted ? wanted.was : Number(await safe(() => Spicetify.Platform.PlaybackAPI.getVolume(), -1));
    wanted = was >= 0 && !isPlaying() ? { value: v, was, tries: 0 } : null;
    await applyVolume(v);
    readVolume();
  }
  // What to show: the volume you picked while it's still waiting, otherwise Spotify's own.
  function pendingVolume(actual) {
    if (!wanted) return actual;
    const done = actual === null || Math.abs(actual - wanted.value) < 0.015;
    const changedElsewhere = actual !== null && Math.abs(actual - wanted.was) > 0.005;
    if (done || changedElsewhere || wanted.tries >= 6) {
      wanted = null;
      return actual;
    }
    if (isPlaying()) {
      wanted.tries++;
      applyVolume(wanted.value);
    }
    return wanted.value;
  }
  async function readVolume(force) {
    let v = null;
    try {
      const n = Number(await Spicetify.Platform.PlaybackAPI.getVolume());
      if (n >= 0) v = Math.round(Math.min(1, n) * 1000) / 1000;
    } catch (e) {
      /* volume isn't available */
    }
    v = pendingVolume(v);
    if (v !== volume || force) {
      volume = v;
      send({ type: "volume", volume: v });
    }
  }

  // ---------- data fetchers ----------
  // Uses Spotify's own session token with plain fetch (works even without CosmosAsync).
  function token() {
    try {
      return Spicetify.Platform.AuthorizationAPI.getState().token.accessToken;
    } catch (e) {
      return null;
    }
  }

  async function getJson(url, headers) {
    const r = await fetch(url, { headers: { Authorization: "Bearer " + token(), ...(headers || {}) } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  // Spotify's internal GraphQL endpoint (what the app itself uses for search and artist pages).
  async function gql(defName, variables) {
    const def = Spicetify.GraphQL && Spicetify.GraphQL.Definitions && Spicetify.GraphQL.Definitions[defName];
    if (!def) throw new Error("no query " + defName);
    const r = await fetch("https://api-partner.spotify.com/pathfinder/v2/query", {
      method: "POST",
      headers: { Authorization: "Bearer " + token(), "Content-Type": "application/json;charset=UTF-8", "app-platform": "WebPlayer" },
      body: JSON.stringify({ variables, operationName: def.name, extensions: { persistedQuery: { version: 1, sha256Hash: def.sha256Hash } } }),
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  async function fetchLyrics(uri) {
    try {
      const res = await getJson(
        `https://spclient.wg.spotify.com/color-lyrics/v2/track/${idOf(uri)}?format=json&vocalRemoval=false&market=from_token`,
        { "app-platform": "WebPlayer" }
      );
      const ly = res && res.lyrics;
      if (ly && ly.syncType === "LINE_SYNCED" && Array.isArray(ly.lines)) {
        const lines = ly.lines
          .map((l) => ({ t: Number(l.startTimeMs) || 0, text: (l.words || "").trim() }))
          .filter((l) => l.text && l.text !== "♪");
        return { synced: true, lines, source: "spotify" };
      }
    } catch (e) {
      /* no Spotify lyrics for this track */
    }
    return null;
  }

  // Lyrics are fetched once per song and kept, so the next song's can be ready before it starts.
  const lyricsCache = new Map(); // uri -> promise
  function getLyrics(uri) {
    if (!lyricsCache.has(uri)) {
      const p = fetchLyrics(uri);
      lyricsCache.set(uri, p);
      p.then((ly) => ly || lyricsCache.delete(uri)); // nothing found: ask again next time
      if (lyricsCache.size > 60) lyricsCache.delete(lyricsCache.keys().next().value);
    }
    return lyricsCache.get(uri);
  }

  async function sendLyrics(t, duration) {
    const lyrics = await getLyrics(t.uri);
    send({ type: "lyrics", uri: t.uri, lyrics, query: { artist: (t.artists[0] || {}).name || t.artist, title: t.name, album: t.album, duration } });
  }

  let prefetched = null;
  function prefetchNext() {
    const item = nextItem();
    if (!item || item.uri === prefetched || item.uri === lastUri) return;
    prefetched = item.uri;
    sendLyrics(trackOf(item), durationOf(item));
  }

  async function fetchBeats(uri) {
    try {
      const data = await Spicetify.getAudioData(uri);
      if (data && Array.isArray(data.beats) && data.beats.length) {
        return {
          beats: data.beats.map((b) => Math.round(b.start * 1000)),
          loudness: (data.segments || []).map((s) => [Math.round(s.start * 1000), Number(s.loudness_max) || -60]),
          tempo: (data.track && data.track.tempo) || 0,
        };
      }
    } catch (e) {
      /* audio analysis not available */
    }
    return null;
  }

  async function fetchColors(uri) {
    try {
      const c = await Spicetify.colorExtractor(uri);
      if (c) return { vibrant: c.VIBRANT, prominent: c.PROMINENT, dark: c.DARK_VIBRANT, light: c.LIGHT_VIBRANT };
    } catch (e) {
      /* fall back to colours computed by the app */
    }
    return null;
  }

  function mapAlbum(a) {
    if (!a) return null;
    const imgs = a.images || (a.coverArt && a.coverArt.sources) || [];
    const big = imgs.slice().sort((x, y) => (y.width || 0) - (x.width || 0))[0];
    return {
      uri: a.uri,
      name: a.name,
      year: (a.release_date || (a.date && String(a.date.year)) || "").slice(0, 4),
      image: big ? imageUrl(big.url) : "",
    };
  }

  // Albums and singles by the artist, newest first, for the cover flow.
  async function fetchAlbums(artistUri) {
    try {
      const res = await gql("queryArtistOverview", { uri: artistUri, locale: "", includePrerelease: false });
      const disc = res.data.artistUnion.discography;
      const groups = [disc.albums, disc.singles].filter(Boolean);
      const seen = new Set();
      const all = [];
      for (const grp of groups) {
        for (const it of grp.items || []) {
          const a = mapAlbum(it.releases && it.releases.items && it.releases.items[0]);
          if (!a || !a.image) continue;
          const key = a.name.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          all.push(a);
        }
      }
      return all.sort((x, y) => (y.year || "").localeCompare(x.year || "")).slice(0, 30);
    } catch (e) {
      return [];
    }
  }

  async function search(q) {
    try {
      const res = await gql("searchModalResults", {
        searchTerm: q, offset: 0, limit: 12, numberOfTopResults: 12, includeAudiobooks: false,
        includeArtistHasConcertsField: false, includePreReleases: false, includeLocalConcertsField: false, includeAuthors: false,
      });
      const sv = res.data.searchV2;
      const items = (sv.tracksV2 && sv.tracksV2.items) || (sv.topResultsV2 && sv.topResultsV2.itemsV2) || [];
      return items
        .map((i) => (i.item ? i.item.data : i.data))
        .filter((t) => t && t.__typename === "Track")
        .map((t) => {
          const srcs = (t.albumOfTrack && t.albumOfTrack.coverArt && t.albumOfTrack.coverArt.sources) || [];
          const small = srcs.slice().sort((a, b) => (a.width || 0) - (b.width || 0))[0];
          return {
            uri: t.uri,
            name: t.name,
            artist: ((t.artists && t.artists.items) || []).map((a) => a.profile.name).join(", "),
            image: small ? imageUrl(small.url) : "",
            duration: t.duration && t.duration.totalMilliseconds,
          };
        });
    } catch (e) {
      return [];
    }
  }

  // ---------- events ----------
  let changedAt = 0;
  async function onSongChange() {
    const msg = stateMessage();
    send(msg);
    const t = msg.track;
    if (!t || t.uri === lastUri) return;
    lastUri = t.uri;
    const uri = t.uri;
    fetchColors(uri).then((colors) => colors && send({ type: "colors", uri, colors }));
    changedAt = Date.now();
    sendLyrics(t, msg.duration);
    fetchBeats(uri).then((beats) => send({ type: "beats", uri, beats }));
  }

  async function onMessage(raw) {
    let m;
    try {
      m = JSON.parse(raw);
    } catch (e) {
      return;
    }
    const A = api();
    switch (m.type) {
      case "hello":
        setRomanise(m.romanise !== false);
        lastUri = null;
        prefetched = null;
        onSongChange();
        readVolume(true);
        break;
      case "volume": {
        const v = Number(m.value);
        if (v >= 0 && v <= 1) await setVolume(v);
        break;
      }
      case "settings":
        if ("romanise" in m) setRomanise(!!m.romanise);
        break;
      case "cmd": {
        const st = pstate() || {};
        try {
          if (m.action === "toggle") await (st.isPaused ? A.resume() : A.pause());
          else if (m.action === "next") await A.skipToNext();
          else if (m.action === "prev") await A.skipToPrevious();
          else if (m.action === "seek") await A.seekTo(Math.max(0, Number(m.value) || 0));
          else if (m.action === "shuffle") await A.setShuffle(!st.shuffle);
          else if (m.action === "repeat") await A.setRepeat(((Number(st.repeat) || 0) + 1) % 3);
          else if (m.action === "like" && st.item) {
            const lib = Spicetify.Platform.LibraryAPI;
            const liked = st.item.metadata && st.item.metadata["collection.in_collection"] === "true";
            await (liked ? lib.remove({ uris: [st.item.uri] }) : lib.add({ uris: [st.item.uri] }));
          }
        } catch (e) {
          /* ignore */
        }
        setTimeout(() => send(stateMessage()), 300);
        break;
      }
      case "play":
        if (m.uri) {
          try {
            await A.play({ uri: m.uri }, { featureIdentifier: "harmony", referrer: "other" }, {});
          } catch (e) {
            /* ignore */
          }
          setTimeout(() => send(stateMessage()), 500);
        }
        break;
      case "albums":
        send({ type: "albums", artistUri: m.artistUri, albums: await fetchAlbums(m.artistUri) });
        break;
      case "search":
        send({ type: "search-results", id: m.id, results: await search(String(m.q || "")) });
        break;
    }
  }

  function connect() {
    try {
      ws = new WebSocket(URL);
    } catch (e) {
      setTimeout(connect, retry);
      return;
    }
    ws.onopen = () => {
      retry = 2000;
      lastUri = null;
      onSongChange();
    };
    ws.onmessage = (e) => onMessage(e.data);
    ws.onclose = () => {
      ws = null;
      setTimeout(connect, retry);
      retry = Math.min(retry * 1.5, 15000);
    };
    ws.onerror = () => {};
  }

  // ---------- romanised lyrics inside Spotify ----------
  // Spotify's lyric lines (side panel and full lyrics page) use .lyrics-lyricsContent-text.
  // Gurmukhi/Devanagari lines get swapped for English letters; the originals are kept so
  // turning the option off puts them back. Only the lyric lines are touched.
  const R = window.GlassRomanise;
  const originals = new WeakMap(); // text node -> original text
  const touched = new Set();
  let romaniseOn = false;
  let scanQueued = false;

  function scanLyrics() {
    scanQueued = false;
    if (!R) return;
    for (const el of document.querySelectorAll(".lyrics-lyricsContent-text")) {
      for (const node of el.childNodes) {
        if (node.nodeType !== 3) continue;
        const text = node.nodeValue;
        if (romaniseOn) {
          if (!R.hasScript(text)) continue;
          originals.set(node, text);
          touched.add(node);
          node.nodeValue = R.romanise(text);
        } else if (originals.has(node)) {
          node.nodeValue = originals.get(node);
          originals.delete(node);
        }
      }
    }
    if (!romaniseOn) touched.clear();
  }

  function queueScan() {
    if (scanQueued) return;
    scanQueued = true;
    setTimeout(scanLyrics, 120);
  }

  const lyricsObserver = new MutationObserver((muts) => {
    if (!romaniseOn) return;
    for (const mu of muts) {
      const el = mu.target.nodeType === 3 ? mu.target.parentElement : mu.target;
      if (!el) continue;
      if (
        (el.closest && el.closest(".lyrics-lyricsContent-text")) ||
        (mu.addedNodes.length && el.querySelector && el.querySelector(".lyrics-lyricsContent-text"))
      ) {
        queueScan();
        return;
      }
    }
  });

  function setRomanise(on) {
    try {
      localStorage.setItem("glassplayer:romanise", on ? "1" : "0");
    } catch (e) {}
    if (on === romaniseOn) return;
    romaniseOn = on;
    if (on) lyricsObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
    else lyricsObserver.disconnect();
    scanLyrics();
  }
  // On by default, and remembered, so it works even when Glass Player isn't open.
  setRomanise(safe(() => localStorage.getItem("glassplayer:romanise"), "1") !== "0");

  // Watch Spotify's player twice a second: send right away when the song, play/pause,
  // shuffle, repeat or like changes or you seek, plus a heartbeat every 2 s while playing.
  let lastKey = "";
  let lastSent = 0;
  let lastPos = 0;
  function check() {
    if (!ws || ws.readyState !== 1) return;
    // Give the current song's own requests a moment first, then get the next song's lyrics.
    if (Date.now() - changedAt > 1500) prefetchNext();
    const st = pstate();
    const item = st && st.item;
    const key = item
      ? [item.uri, st.isPaused, st.shuffle, st.repeat, item.metadata && item.metadata["collection.in_collection"]].join("|")
      : "none";
    const pos = livePosition(st);
    const jumped = Math.abs(pos - (lastPos + (st && !st.isPaused ? Date.now() - lastSent : 0))) > 1500;
    if (item && item.uri !== lastUri) {
      onSongChange();
    } else if (key !== lastKey || jumped || (isPlaying() && Date.now() - lastSent > 2000)) {
      send(stateMessage());
    } else {
      return;
    }
    lastKey = key;
    lastSent = Date.now();
    lastPos = pos;
  }
  setInterval(() => {
    check();
    if (ws && ws.readyState === 1) readVolume();
  }, 500);
  // Spotify also announces changes itself, which is quicker than waiting for the next check.
  safe(() => api()._events.addListener("update", () => setTimeout(() => {
    check();
    if (wanted) readVolume();
  }, 0)), null);

  connect();
})();
