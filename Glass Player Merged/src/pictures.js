// Pictures next to songs and artists. main.js finds them (see covers.js); here they're asked for only
// when their place comes into view, and remembered while the player is open.
GP.pictures = (function () {
  const known = new Map(); // id -> data: URL, or "" when there is none
  const asked = new Map(); // id -> promise
  const wanted = new WeakMap(); // element -> { what, show }
  const idOf = (w) => (w.artistId ? "@" + w.artistId : !w.title ? "#" + w.image : `${w.title}|${(w.artist || "").split(/, | & /)[0]}`.toLowerCase());

  // what: a song { title, artist, len, image }, { artistId } or { image }. image is an address on
  // Spotify's picture servers, which the extension gives with its answers.
  function ask(what) {
    const id = idOf(what);
    if (known.has(id)) return Promise.resolve(known.get(id));
    if (!asked.has(id)) {
      const { title, artist, len, artistId, image } = what;
      asked.set(id, window.glass.picture(artistId ? { artistId } : title ? { title, artist, len, url: image } : { url: image }).catch(() => "").then((url) => {
        asked.delete(id);
        known.set(id, url || "");
        if (!url) setTimeout(() => known.delete(id), 60000); // it may just have been offline
        return url || "";
      }));
    }
    return asked.get(id);
  }

  const watch = new IntersectionObserver((seen) => {
    for (const e of seen) {
      if (!e.isIntersecting) continue;
      watch.unobserve(e.target);
      const { what, show } = wanted.get(e.target);
      ask(what).then((url) => url && show(url));
    }
  }, { scrollMargin: "240px" });

  // Shows the picture as an <img> inside el, on top of whatever is already there.
  function into(el, what) {
    const put = (url, fade) => {
      const img = document.createElement("img");
      img.src = url;
      img.alt = "";
      img.draggable = false;
      if (fade) img.className = "arrive";
      el.prepend(img);
      el.classList.add("has-pic");
    };
    const now = known.get(idOf(what));
    if (now) return put(now);
    wanted.set(el, { what, show: (url) => put(url, true) });
    watch.observe(el);
  }

  let on;
  GP.on("settings", () => {
    const was = on;
    on = (GP.S.settings || {}).songPictures !== false;
    if (was !== undefined && was !== on) known.clear();
  });
  return { ask, into };
})();
