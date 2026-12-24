// Small pictures for the song lists: album covers looked up on Deezer's public catalogue by title and
// artist, and artist photos from Spotify's public oEmbed page. Each one is looked up once and then
// kept on disk. Runs in the main process.
const fs = require("fs");
const path = require("path");
const { createHash } = require("crypto");
const { clean } = require("./lrclib");

const HOSTS = /(^|\.)(dzcdn\.net|scdn\.co|spotifycdn\.com)$/;
const AGAIN = 7 * 24 * 3600 * 1000; // songs without a cover are tried again after a week
const ID = /^[A-Za-z0-9]{22}$/;

const norm = (s) => clean(s).normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, "");
const base = (s) => norm(clean(s).replace(/\s+[-\u2013]\s+.*$/, "").replace(/\s*[([].*$/, "")); // without "- Remastered", "(From ...)"
const first = (artist) => (artist || "").split(/, | & /)[0];
const seconds = (len) => (len || "").split(":").reduce((n, p) => n * 60 + Number(p), 0);

// The entry that really is this song, or null. A wrong cover is worse than none.
function pick(results, song) {
  const secs = seconds(song.len);
  const everyone = norm(song.artist);
  const off = (r) => (secs ? Math.abs(r.duration - secs) : 0);
  const same = (results || []).filter((r) => {
    const who = r.artist && norm(r.artist.name);
    return r.album && who && (everyone.includes(who) || who.includes(norm(first(song.artist))));
  });
  const exact = same.filter((r) => norm(r.title) === norm(song.title) || norm(r.title_short) === norm(song.title));
  const close = same.filter((r) => base(song.title) && base(r.title) === base(song.title) && off(r) <= 6);
  return [...exact, ...close].sort((a, b) => off(a) - off(b))[0] || null;
}

module.exports = function covers({ dir, net, nativeImage, allowed }) {
  const waiting = new Map(); // name -> promise
  const queue = [];
  let busy = 0;
  let pause = 0; // until when to leave the servers alone

  // What a picture is stored as: the song's title and first artist, the artist's id, or its address.
  function nameOf(what) {
    if (what.url && !what.title) return "link-" + createHash("sha1").update(what.url).digest("hex");
    if (what.artistId) return ID.test(what.artistId) ? "artist-" + what.artistId : null;
    const title = norm(what.title) || (what.title || "").trim();
    return title ? "song-" + createHash("sha1").update(title + "|" + (norm(first(what.artist)) || what.artist)).digest("hex") : null;
  }
  const fileOf = (name) => path.join(dir, name + ".jpg");

  function next() {
    if (busy >= 3 || !queue.length) return;
    const late = pause - Date.now();
    if (late > 0) return void setTimeout(next, late + 20);
    busy++;
    const job = queue.pop(); // the newest first: those are the rows on screen
    job().finally(() => setTimeout(() => (busy--, next()), 60));
    next();
  }

  async function json(url) {
    for (let n = 0; ; n++) {
      const res = await net.fetch(url);
      const j = res.ok ? await res.json() : null;
      const slow = res.status === 429 || (j && j.error && j.error.code === 4); // asked too often
      if (!slow) {
        if (!j && res.status >= 500) throw new Error("HTTP " + res.status);
        return j;
      }
      if (n === 2) throw new Error("too many questions");
      pause = Date.now() + 5000;
      await new Promise((r) => setTimeout(r, 5000));
    }
  }

  async function find(what) {
    if (what.url) return what.url;
    if (what.artistId) {
      const j = await json("https://open.spotify.com/oembed?url=" + encodeURIComponent("https://open.spotify.com/artist/" + what.artistId));
      return j && j.thumbnail_url;
    }
    const q = `${clean(what.title)} ${first(what.artist)}`.slice(0, 200);
    const j = await json("https://api.deezer.com/search?limit=15&q=" + encodeURIComponent(q));
    const hit = pick(j && j.data, what);
    return hit && hit.album.cover_medium;
  }

  function save(name, image, size) {
    const { width, height } = image.getSize();
    const s = Math.min(width, height);
    const square = image.crop({ x: Math.round((width - s) / 2), y: Math.round((height - s) / 2), width: s, height: s });
    const jpeg = (s > size ? square.resize({ width: size, height: size, quality: "best" }) : square).toJPEG(84);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(fileOf(name), jpeg);
    return url(jpeg);
  }
  const url = (jpeg) => "data:image/jpeg;base64," + jpeg.toString("base64");

  // Looks on disk only: a picture, "" when there is none, or null when nobody has looked yet.
  function onDisk(name) {
    try {
      const jpeg = fs.readFileSync(fileOf(name));
      if (jpeg.length) return url(jpeg);
      return Date.now() - fs.statSync(fileOf(name)).mtimeMs < AGAIN ? "" : null;
    } catch (e) {
      return null;
    }
  }

  // what: { title, artist, len }, { artistId } or { url }, an address on Spotify's picture servers that came
  // with the extension's answers. Answers with a data: URL, or "".
  function get(what) {
    const name = nameOf(what);
    if (!name) return Promise.resolve("");
    const had = onDisk(name);
    if (had !== null && (had || !what.url)) return Promise.resolve(had);
    if (!allowed() && !what.url) return Promise.resolve(had || "");
    if (waiting.has(name)) return waiting.get(name);
    const asked = new Promise((done) => {
      queue.push(async () => {
        let out = "";
        try {
          const link = await find(what);
          const from = link ? new URL(link) : null;
          if (from && from.protocol === "https:" && HOSTS.test(from.hostname)) {
            const image = nativeImage.createFromBuffer(await net.picture(from.href));
            if (!image.isEmpty()) out = save(name, image, what.artistId ? 240 : what.title ? 160 : 320);
          }
          if (!out && onDisk(name) === null) {
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(fileOf(name), ""); // remembers that there is none
          }
        } catch (e) {
          /* offline or refused: tried again next time */
        }
        waiting.delete(name);
        done(out || onDisk(name) || "");
      });
    });
    waiting.set(name, asked);
    next();
    return asked;
  }

  // The cover Windows shows for the song that's on is certainly the right one, so it's kept as well.
  function keep(what, dataUrl) {
    const name = nameOf(what);
    if (!name) return;
    const image = nativeImage.createFromDataURL(dataUrl);
    try {
      if (!image.isEmpty()) save(name, image, 160);
    } catch (e) {
      console.error("covers:", e.message); // a full disk, for example
    }
  }

  return { get, keep };
};
module.exports.pick = pick;
