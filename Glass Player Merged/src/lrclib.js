// Picks the best LRCLIB entry for a song: synced lyrics plus the song's real length.
// (Windows sometimes reports the length of the NEXT song in Spotify's queue instead.)
const clean = (s) => (s || "").replace(/\s*[([](feat|ft|with)\b[^)\]]*[)\]]/gi, "").replace(/\s+(feat|ft)\.? .*$/i, "").trim();
const norm = (s) => clean(s).normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, "");

function parseLrc(text) {
  const lines = [];
  for (const row of (text || "").split(/\r?\n/).slice(0, 3000)) {
    const m = row.match(/^\[(\d{1,3}):(\d+(?:\.\d+)?)\](.*)$/);
    if (m && m[3].trim()) lines.push({ t: Math.round((Number(m[1]) * 60 + Number(m[2])) * 1000), text: m[3].trim().slice(0, 500) });
  }
  return lines;
}

// song: { title, artist, album, duration (ms, may be wrong), sure (the length is certainly right) }
// preferLatin(lines) -> 1 if they're in English letters, 0 if not
function choose(results, song, preferLatin) {
  const a = norm(song.artist);
  const hits = (results || []).filter((r) => {
    const ra = norm(r.artistName);
    return r.duration > 0 && norm(r.trackName) === norm(song.title) && ra && (a.includes(ra) || ra.includes(a));
  });
  if (!hits.length) return null;
  const sameAlbum = (r) => norm(r.albumName) === norm(song.album);
  // Trust Windows if this very album has that length; otherwise take the most common one.
  const told = song.duration / 1000;
  let secs = hits.some((r) => (song.sure || sameAlbum(r)) && Math.abs(r.duration - told) <= (song.sure ? 3 : 2)) ? told : 0;
  if (!secs && song.sure) return null;
  if (!secs) {
    const score = (r) => hits.reduce((n, o) => n + (Math.abs(o.duration - r.duration) <= 1.5 ? (sameAlbum(o) ? 2 : 1) : 0), 0);
    secs = hits.slice().sort((x, y) => score(y) - score(x))[0].duration;
  }
  const synced = hits
    .filter((r) => r.syncedLyrics && Math.abs(r.duration - secs) <= 3)
    .map((r) => ({ r, lines: parseLrc(r.syncedLyrics) }))
    .filter((x) => x.lines.length)
    .sort((x, y) =>
      (preferLatin ? preferLatin(y.lines) - preferLatin(x.lines) : 0) ||
      sameAlbum(y.r) - sameAlbum(x.r) ||
      Math.abs(x.r.duration - secs) - Math.abs(y.r.duration - secs));
  return { duration: Math.round(secs * 1000), lines: synced.length ? synced[0].lines : null };
}

module.exports = { clean, choose, parseLrc };
