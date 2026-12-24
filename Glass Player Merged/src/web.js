// Everything Glass Player ever asks the internet for goes through here, and only to these places.
// Runs in the main process.
const { net, session } = require("electron");

const HOSTS = [
  "lrclib.net", // lyrics
  "api.deezer.com", // album covers for the song lists
  "open.spotify.com", // names and pictures of playlists and artists
];
const PICTURES = /(^|\.)(scdn\.co|spotifycdn\.com|dzcdn\.net)$/;
const MAX = 8e6; // bytes

function allowed(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.port && (HOSTS.includes(u.hostname) || PICTURES.test(u.hostname));
  } catch (e) {
    return false;
  }
}

// Every request is looked at before it leaves, also the ones a site sends us on to.
let guarded = false;
function guard() {
  if (guarded) return;
  session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, (d, done) => done({ cancel: !allowed(d.url) }));
  guarded = true;
}

async function get(url) {
  if (!allowed(url)) throw new Error("not one of our sources");
  guard();
  const res = await net.fetch(url, { headers: { "User-Agent": "GlassPlayer/2.0" }, credentials: "omit", signal: AbortSignal.timeout(15000) });
  if (Number(res.headers.get("content-length")) > MAX) throw new Error("too big");
  return res;
}

async function picture(url) {
  const res = await get(url);
  if (!res.ok) throw new Error("HTTP " + res.status);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX) throw new Error("too big");
  return data;
}

module.exports = { fetch: get, picture, allowed };
