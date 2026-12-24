// Finds the lyrics for each song. With the extension they come from Spotify itself, the next song's
// ahead of time; otherwise, or when Spotify has none, from LRCLIB. Runs in the main process.
const { clean, choose } = require("./lrclib");
const { romanise, hasScript } = require("./romanise");

/* createWords({ web, settings, show, length })
     settings()               the current settings
     show(uri, lyrics)        lyrics (or null) for the song on show, ready to display
     length(uri, ms)          the song's real length, when LRCLIB knows it better than Windows */
module.exports = function createWords({ web, settings, show, length }) {
  const cache = new Map(); // song id or name -> { lines, source, duration }
  const asking = new Set(); // ids being looked up
  let song = null; // the one on show: { uri, id, name, artist, album, duration, sure }
  let raw = null; // its lyrics before romanising
  let timer = null;

  const nameOf = (title, artist, album) => [clean(title), String(artist).split(/, | & /)[0], album || ""].join("|").toLowerCase();
  function remember(keys, found) {
    for (const k of keys) if (k) (cache.delete(k), cache.set(k, found));
    while (cache.size > 120) cache.delete(cache.keys().next().value);
  }
  const foreign = (lines) => lines.some((l) => hasScript(l.text));

  // Lyrics as shown: romanised when the setting is on (English songs are untouched).
  function give() {
    if (!song) return;
    if (!raw) return show(song.uri, null);
    const lines = settings().romanise ? raw.lines.map((l) => ({ ...l, text: romanise(l.text) })) : raw.lines;
    show(song.uri, { uri: song.uri, synced: true, source: raw.source, lines });
  }

  async function ask(title, artist) {
    const p = new URLSearchParams({ track_name: title, artist_name: artist });
    const res = await web.fetch("https://lrclib.net/api/search?" + p.toString());
    if (!res.ok) throw new Error("HTTP " + res.status);
    const list = await res.json();
    return Array.isArray(list) ? list : [];
  }
  // Several artists arrive as "A, B", so the first one alone is tried when the full name finds nothing.
  async function lookUp(s) {
    const latin = settings().romanise ? (lines) => (foreign(lines) ? 0 : 1) : null;
    for (const artist of new Set([s.artist, s.artist.split(/, | & /)[0]])) {
      const found = choose(await ask(clean(s.title), artist), { ...s, artist }, latin);
      if (found) return found;
    }
    return null;
  }

  function use(found) {
    if (found.duration && !song.sure) length(song.uri, found.duration);
    raw = found.lines ? { lines: found.lines, source: found.source } : null;
    give(); // also when there are none, so the last song's go away
  }

  async function search() {
    if (!song || raw || !settings().lrclibFallback) return;
    const { uri } = song;
    if (asking.has(song.id)) return;
    let found = null;
    try {
      found = await lookUp({ title: song.name, artist: song.artist, album: song.album, duration: song.duration, sure: song.sure });
    } catch (e) {
      console.error("lyrics:", e.message);
    }
    if (!found) return;
    found.source = "lrclib";
    if (song && song.uri === uri && !raw) {
      remember([song.id, nameOf(song.name, song.artist, song.album)], found);
      use(found);
    }
  }

  return {
    // A new song is on. sure: its length is right (it came from the extension).
    song(s) {
      clearTimeout(timer);
      song = s;
      raw = null;
      if (!s) return;
      const had = cache.get(s.id) || cache.get(nameOf(s.name, s.artist, s.album));
      if (had && (!s.sure || !had.duration || Math.abs(had.duration - s.duration) < 4000)) use(had);
      else give();
      // Give Windows a moment to settle on the new song, and don't look up songs you skip past.
      // The extension sends lyrics by itself, so LRCLIB only steps in when nothing came.
      timer = setTimeout(search, s.sure ? 5000 : 1200);
    },
    // The same song, but now its id or its real length is known.
    learn(more) {
      if (song && song.uri === more.uri) Object.assign(song, more);
    },
    // From the extension: lyrics for the song on show, or ahead of time for the next one.
    async spotify({ id, lyrics, query }) {
      const current = () => song && song.id === id;
      // What's already on screen stays, so taking over in the middle of a song doesn't restart a line.
      // When only the length was known until now, Spotify's lyrics are still welcome.
      const had = cache.get(id);
      if ((had && (had.lines || !lyrics)) || (current() && raw)) return;
      let found = lyrics && { lines: lyrics.lines, source: "spotify", duration: query.duration };
      // Spotify has none, or they're in Gurmukhi or Devanagari: people often wrote a version in
      // English letters for LRCLIB, which reads best.
      if (settings().lrclibFallback && query.title && (!found || (settings().romanise && foreign(found.lines)))) {
        if (asking.has(id)) return;
        asking.add(id);
        if (found && current()) use(found); // ours meanwhile
        try {
          const other = await lookUp({ ...query, sure: query.duration > 0 });
          if (other && other.lines && (!found || !foreign(other.lines))) found = { lines: other.lines, source: "lrclib", duration: query.duration };
        } catch (e) {
          console.error("lyrics:", e.message);
        }
        asking.delete(id);
      }
      if (!found) return;
      remember([id, nameOf(query.title, query.artist, query.album)], found);
      if (current() && (!raw || raw.lines !== found.lines)) use(found);
    },
    // Settings changed: the same lyrics written another way, or other sources allowed.
    romaniseChanged() {
      cache.clear();
      give();
    },
    sourcesChanged() {
      cache.clear();
      search();
    },
  };
};
