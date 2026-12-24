// The playlist screen: your Spotify library as covers, and the songs of the one you open.
(function () {
  const S = GP.S;
  const g = window.glass;
  const $ = (id) => document.getElementById(id);
  let tab = "All";
  let sort = "list";
  let starting = null; // { key, from }: a tile waiting for its first song, so it can borrow that cover
  let startingSong = null; // the song you just picked, until it plays
  let noteTimer = null;
  let lists = {}; // key -> { items, at, complete, gone, counted }
  let current = null; // playlist or artist whose songs are open
  let busy = null; // key of the list being read
  let partial = null; // songs read so far

  const keyOf = (i) => i.uri || `${i.name}|${i.info}`;
  const isArtist = (i) => /^artist/i.test(i.info || "");
  const isLiked = (i) => /^liked songs$/i.test(i.name);
  const plain = (s) => (s || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const make = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const PLAY = '<svg viewBox="0 0 24 24" class="fill"><path d="M8 5v14l11-7z" /></svg>';
  const NOTE = '<svg viewBox="0 0 24 24"><path d="M9 17.5V6l10-2v11.5" /><circle cx="6.7" cy="17.5" r="2.3" /><circle cx="16.7" cy="15.5" r="2.3" /></svg>';

  // Swaps the children only when they're different, so nothing flickers or loses the keyboard.
  function fill(el, nodes) {
    if (el.children.length === nodes.length && nodes.every((n, i) => n === el.children[i])) return;
    const focus = el.contains(document.activeElement) ? document.activeElement : null;
    const top = el.scrollTop;
    el.replaceChildren(...nodes);
    el.scrollTop = top;
    if (focus && el.contains(focus)) focus.focus({ preventScroll: true });
  }

  // Scrolls only this list. (scrollIntoView also moves whatever is around it, up to the whole window.)
  function bring(list, el, middle) {
    if (!el) return;
    const l = list.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (middle) list.scrollTop += r.top - l.top - (l.height - r.height) / 2;
    else if (r.top < l.top + 4) list.scrollTop += r.top - l.top - 4;
    else if (r.bottom > l.bottom - 24) list.scrollTop += r.bottom - l.bottom + 24;
  }

  function note(text, ms) {
    clearTimeout(noteTimer);
    if (text) $("note").textContent = text;
    $("note").classList.toggle("show", !!text);
    if (text && ms) noteTimer = setTimeout(() => note(""), ms);
  }

  // ---------- opening and closing ----------
  const isOpen = () => $("library").classList.contains("open");
  const open = (on) => GP.sheet(on ? "library" : null);
  document.addEventListener("sheet", (e) => {
    const on = e.detail === "library";
    $("libraryBtn").classList.toggle("on", on);
    if (!on) return;
    enter();
    render();
    if (current) toPlaying();
    g.refreshLibrary();
  });
  $("libraryBtn").onclick = () => open(!isOpen());
  $("libClose").onclick = () => open(false);
  let entering = null;
  function enter() {
    clearTimeout(entering);
    $("tiles").classList.add("enter"); // the tiles flip in, but only when you come here or change tab
    entering = setTimeout(() => $("tiles").classList.remove("enter"), 900);
  }

  // ---------- covers of playlists and artists ----------
  function hue(text) {
    let h = 0;
    for (const c of text) h = (h * 31 + c.codePointAt(0)) % 360;
    return h;
  }
  const colors = (item) => {
    if (isLiked(item)) return ["#5b3df5", "#c9f2e4"];
    const h = hue(item.name);
    return [`hsl(${h} 62% 52%)`, `hsl(${(h + 50) % 360} 60% 26%)`];
  };
  const picture = (url) => {
    const img = make("img");
    img.src = url;
    img.alt = "";
    img.draggable = false;
    return img;
  };
  const mixes = new Map(); // key -> { from, urls }: the covers a playlist's tile is made of
  async function mixOf(item) {
    const key = keyOf(item);
    const list = lists[key];
    if (!list || !list.items.length) return [];
    const had = mixes.get(key);
    if (had && had.from === list) return had.urls;
    const urls = new Set();
    for (const song of list.items.slice(0, 10)) {
      const url = await GP.pictures.ask(song);
      if (url) urls.add(url);
      if (urls.size === 4) break;
    }
    const out = urls.size === 4 ? [...urls] : [...urls].slice(0, 1);
    if (out.length) mixes.set(key, { from: list, urls: out });
    return out;
  }
  // Fills el with the picture for this item and calls ready(url) with one to take colours from.
  function artInto(el, item, ready) {
    const [a, b] = colors(item);
    el.style.background = `linear-gradient(145deg, ${a}, ${b})`;
    el.append(make("span", "letter", isLiked(item) ? "\u2665" : [...item.name.trim()][0] || "?"));
    const show = (urls) => {
      if (!urls.length) return;
      el.querySelectorAll("img").forEach((i) => i.remove());
      el.prepend(...urls.map(picture));
      el.classList.add("has-pic");
      el.classList.toggle("mix", urls.length === 4);
      if (ready) ready(urls[0]);
    };
    if (isLiked(item)) return;
    const own = item.image || (S.settings.covers || {})[keyOf(item)];
    const id = isArtist(item) && (S.settings.artistIds || {})[item.name];
    const mix = !isArtist(item) && !item.image && mixes.get(keyOf(item));
    if (mix && mix.from === lists[keyOf(item)]) return show(mix.urls);
    if (own) show([own]);
    if (id) GP.pictures.ask({ artistId: id }).then((url) => url && show([url]));
    else if (!isArtist(item) && !item.image) mixOf(item).then(show);
  }

  // ---------- your library ----------
  const songsOf = (item) => (lists[keyOf(item)] || { items: [] }).items;
  const maker = (item) => ((item.info || "").split(/\s*\u2022\s*/)[1] || "").trim();
  const kind = (item) => (item.info || "Playlist").split(/\s*\u2022\s*/)[0];
  const tiles = new Map(); // key -> { is, el }
  function tile(item, i) {
    const key = keyOf(item);
    const is = JSON.stringify([item, songsOf(item).length, (lists[key] || {}).at, (S.settings.artistIds || {})[item.name], !!(S.settings.covers || {})[key], S.settings.songPictures]);
    let had = tiles.get(key);
    if (!had || had.is !== is) tiles.set(key, (had = { is, el: newTile(item) }));
    had.el.style.setProperty("--i", Math.min(i, 16));
    had.el.classList.toggle("sel", !!current && keyOf(current) === key);
    return had.el;
  }
  function newTile(item) {
    const el = make("div", "tile" + (isArtist(item) ? " round" : "") + (item.on ? " on-air" : ""));
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", `${item.name}, ${kind(item)}`);
    el.title = item.name;
    const art = make("div", "tile-art");
    artInto(art, item);
    const words = make("div", "tile-words");
    words.append(make("div", "tile-name", item.name));
    const n = songsOf(item).length;
    if (!isArtist(item)) words.append(make("div", "tile-sub", [n ? count(n, "song") : "", isLiked(item) ? "" : maker(item)].filter(Boolean).join(" \u00b7 ") || kind(item)));
    const play = make("button", "tile-play");
    play.title = "Play " + item.name;
    play.setAttribute("aria-label", play.title);
    play.innerHTML = PLAY;
    play.onclick = (e) => {
      e.stopPropagation();
      playAll(item);
    };
    art.append(play, bars());
    el.append(art, words);
    if (item.uri) {
      const x = make("button", "tile-x", "\u00d7");
      x.title = "Remove from Glass Player";
      x.setAttribute("aria-label", `Remove ${item.name} from Glass Player`);
      x.onclick = (e) => {
        e.stopPropagation();
        if (current && keyOf(current) === keyOf(item)) current = null;
        g.removeLink(item.uri);
      };
      el.append(x);
    }
    el.onclick = () => openSongs(item);
    el.onkeydown = (e) => {
      if (e.key === "Enter" && e.target === el) openSongs(item);
    };
    return el;
  }

  const heads = {};
  const head = (name, n) => {
    const el = (heads[name] = heads[name] || make("div", "lib-section"));
    el.textContent = name;
    el.append(make("span", "", n));
    return el;
  };
  function render() {
    if (!isOpen()) return;
    const all = [...(S.library || []), ...(S.settings.links || [])];
    if (current) current = all.find((i) => keyOf(i) === keyOf(current)) || current;
    const q = plain($("find").value.trim());
    const lib = $("library").classList;
    lib.toggle("in-songs", !!current);
    lib.toggle("finding", !!q);
    $("findClear").classList.toggle("show", !!q);
    for (const b of $("tabs").children) {
      b.classList.toggle("on", b.dataset.tab === tab);
      b.setAttribute("aria-selected", String(b.dataset.tab === tab));
    }
    // Searching covers everything: playlists, artists and every song list you've opened.
    const shown = q ? all.filter((i) => plain(i.name).includes(q)) : all;
    const playlists = shown.filter((i) => !isArtist(i));
    const artists = shown.filter(isArtist);
    const nodes = [];
    let i = 0;
    if (playlists.length && (q || current || tab !== "Artists")) nodes.push(head("Playlists", playlists.length), ...playlists.map((p) => tile(p, i++)));
    if (artists.length && (q || current || tab !== "Playlists")) nodes.push(head("Artists", artists.length), ...artists.map((p) => tile(p, i++)));
    const found = [];
    const had = new Set(); // a song that's in several lists shows once
    if (q) for (const item of all) for (const s of songsOf(item)) {
      const words = plain(s.title + " " + s.artist);
      if (found.length === 100 || had.has(words) || !words.includes(q)) continue;
      had.add(words);
      found.push(songRow(s, item, true));
    }
    if (found.length) nodes.push(head("Songs", found.length === 100 ? "100+" : found.length), ...found);
    fill($("tiles"), nodes);
    const unread = !q && S.connected && !all.length; // Spotify is open, but its library couldn't be read
    $("emptyText").textContent = q
      ? "Nothing found. Songs show up here once you've opened their playlist."
      : unread
        ? "Nothing here yet. Open Spotify's window and make sure Your Library is showing there. Spotify needs to be in English."
        : S.connected ? "Nothing here yet. Paste a link below to add one." : "Nothing here yet. Keep Spotify open so your library can be read.";
    $("emptyAgain").hidden = !unread;
    $("libraryEmpty").style.display = nodes.length ? "none" : "";
    if (current) showSongs();
  }
  for (const b of $("tabs").children) b.onclick = () => {
    tab = b.dataset.tab;
    $("tiles").scrollTop = 0;
    enter();
    render();
  };
  $("find").oninput = () => {
    current = null; // from the side list, searching looks through everything again
    $("tiles").scrollTop = 0;
    render();
  };
  $("findClear").onclick = () => {
    $("find").value = "";
    render();
    $("find").focus();
  };
  let looking = null; // after "Try again", until it's time to say how that went
  $("emptyAgain").onclick = () => {
    if (looking) return;
    note("Looking in Spotify\u2026", 9000);
    g.refreshLibrary(true);
    looking = setTimeout(() => {
      looking = null;
      if (isOpen() && !$("emptyAgain").hidden) note("Your library still couldn't be read. Is Spotify's window open?", 8000);
    }, 8000);
  };
  GP.on("library", () => {
    if (looking && (S.library || []).length) {
      looking = clearTimeout(looking);
      note("");
    }
    render();
  });
  GP.on("connected", render);
  GP.on("settings", render);
  g.songLists().then((l) => {
    lists = l || {};
    render();
  });

  // ---------- playing ----------
  const trackUri = () => S.state && S.state.track && S.state.track.uri;
  const isPlaying = (s) => {
    const t = S.state && S.state.track;
    return !!t && t.name === s.title && s.artist.includes(t.artist.split(", ")[0]);
  };
  function playAll(item, shuffle) {
    starting = { key: keyOf(item), from: trackUri() };
    note(`Starting ${item.name}\u2026`, 15000);
    mixed = !!shuffle;
    g.playItem(item);
  }
  // Spotify remembers shuffle for each playlist, so it can only be checked once this one plays.
  let mixed = false;
  function mixUp() {
    mixed = false;
    setTimeout(() => {
      if (!S.state || S.state.shuffle) return;
      g.cmd("shuffle");
      setTimeout(() => g.cmd("next"), 500); // or it would always begin with the first song
    }, 1200);
  }
  function playSong(item, song) {
    if (song.off) return note(`Spotify can't play \u201c${song.title}\u201d right now.`, 4000);
    if (isPlaying(song)) return g.cmd("toggle");
    mixed = false;
    starting = (S.settings.covers || {})[keyOf(item)] ? null : { key: keyOf(item), from: trackUri() };
    startingSong = song;
    markRows();
    note(`Starting ${song.title}\u2026`, 15000);
    g.playSong(item, song);
  }
  $("songsPlay").onclick = () => playAll(current);
  $("songsShuffle").onclick = () => playAll(current, true);

  g.on("played", (m) => {
    startingSong = null;
    markRows();
    if (m.ok) {
      note("");
      if (mixed) mixUp();
      if (isOpen() && !m.song && !current) open(false);
    } else {
      starting = null;
      mixed = false;
      note(m.error || "Spotify didn't start it.", 6000);
    }
  });

  // ---------- songs of one playlist or artist ----------
  let rows = new Map(); // the rows on show, so they can be used again
  function songRow(song, item, showList) {
    const id = `${showList ? keyOf(item) : ""}|${song.n}|${song.title}|${song.artist}|${!!song.off}`;
    if (rows.has(id)) return rows.get(id);
    const row = make("button", "song");
    row.song = song;
    row.tabIndex = showList ? 0 : -1;
    const art = make("span", "song-art");
    art.innerHTML = NOTE;
    GP.pictures.into(art, song);
    const mark = make("span", "song-mark");
    mark.innerHTML = PLAY;
    mark.append(bars());
    art.append(mark);
    const text = make("span", "song-text");
    text.append(make("span", "song-title", song.title), make("span", "song-artist", showList ? `${song.artist} \u00b7 ${item.name}` : song.artist));
    if (song.off) {
      row.classList.add("off");
      row.setAttribute("aria-disabled", "true"); // it still answers a click, by saying why
      text.lastChild.prepend(make("span", "song-off", "Not available"), " ");
    }
    row.append(make("span", "song-n", song.n), art, text, make("span", "song-len", song.len));
    row.onclick = () => playSong(item, song);
    rows.set(id, row);
    markRow(row);
    return row;
  }
  function markRow(row) {
    row.classList.toggle("now", isPlaying(row.song));
    row.classList.toggle("starting", row.song === startingSong);
  }
  function markRows() {
    for (const row of rows.values()) markRow(row);
  }

  function openSongs(item) {
    current = item;
    $("find").value = "";
    $("findSong").value = "";
    sort = "list";
    rows = new Map();
    $("songs").replaceChildren();
    render();
    showHero();
    $("songs").scrollTop = 0;
    const saved = lists[keyOf(item)];
    if (!saved || !saved.complete) load(); // also finishes a list that was cut short
    showSongs();
    toPlaying();
    bring($("tiles"), $("tiles").querySelector(".tile.sel"));
    $("songs").focus({ preventScroll: true });
  }
  function closeSongs() {
    current = null;
    rows = new Map();
    enter();
    render();
  }
  function load() {
    busy = keyOf(current);
    g.loadSongs(current);
  }
  $("songsBack").onclick = closeSongs;
  $("songsRefresh").onclick = () => {
    if (busy) return;
    load();
    showSongs();
  };

  g.on("songs", (m) => {
    partial = m.done ? null : m;
    if (m.done) {
      if (busy === m.key) busy = null;
      if (m.error) note(m.error, 8000);
      if (m.items.length || m.gone > 0) lists[m.key] = { items: m.items, at: Date.now(), complete: m.complete, gone: m.gone, counted: m.counted };
    }
    if (!isOpen()) return;
    if (m.done) {
      render(); // the tile knows its songs now
      if (current && keyOf(current) === m.key) showHero();
    } else if (current && keyOf(current) === m.key) showSongs();
  });

  let heroOf = "";
  function showHero() {
    const item = current;
    $("songsName").textContent = item.name;
    $("findSong").placeholder = `Find in ${item.name}`;
    const art = make("div", "tile-art" + (isArtist(item) ? " round" : ""));
    const paint = (url) => {
      const ctx = $("heroBg").getContext("2d");
      const draw = (img) => {
        if (current !== item) return;
        ctx.imageSmoothingQuality = "high";
        ctx.filter = "saturate(1.5) brightness(0.72)"; // dark enough for white words on any cover
        if (img) ctx.drawImage(img, 0, 0, 9, 9);
        else {
          const fade = ctx.createLinearGradient(0, 0, 9, 9);
          colors(item).forEach((c, i) => fade.addColorStop(i, c));
          ctx.fillStyle = fade;
          ctx.fillRect(0, 0, 9, 9);
        }
      };
      if (!url) return draw(null);
      const img = new Image();
      img.onload = () => draw(img);
      img.src = url;
    };
    if (heroOf !== keyOf(item)) paint(null);
    heroOf = keyOf(item);
    artInto(art, item, paint);
    $("songsArt").replaceChildren(art);
  }

  const seconds = (len) => (len || "").split(":").reduce((n, p) => n * 60 + Number(p), 0);
  function howLong(items) {
    const min = Math.round(items.reduce((n, s) => n + seconds(s.len), 0) / 60);
    return min < 60 ? `${min} min` : `${Math.floor(min / 60)} hr ${min % 60} min`;
  }
  const by = (what) => (a, b) => what(a).localeCompare(what(b), undefined, { sensitivity: "base", numeric: true }) || a.n - b.n;
  const SORTS = {
    list: ["Playlist order", (a, b) => a.n - b.n],
    title: ["Title", by((s) => s.title)],
    artist: ["Artist", by((s) => s.artist)],
    short: ["Shortest first", (a, b) => seconds(a.len) - seconds(b.len) || a.n - b.n],
  };
  // What's missing from this list, and why. Nothing shows for lists of an older version that may well be
  // whole (counted: false), and how many are gone is only known when a list was read to the end.
  const notices = make("div", "notices");
  notices.setAttribute("role", "status");
  $("songsBack").parentElement.after(notices);
  function goneText(item, n) {
    const [are, they] = n === 1 ? ["is", "it isn't"] : ["are", "they aren't"];
    const what = isLiked(item) ? `${n} of your liked songs` : `${count(n, "song")} ${isArtist(item) ? "by this artist" : /^album/i.test(item.info || "") ? "on this album" : "in this playlist"}`;
    return `${what} ${are} no longer on Spotify, so ${they} shown.`;
  }
  let noticed = "";
  function showNotices(item, list) {
    const cut = !!list && list.complete === false && list.counted !== false;
    const gone = list && list.complete !== false && list.gone > 0 ? Math.round(list.gone) : 0;
    const is = JSON.stringify([gone && goneText(item, gone), cut]);
    if (is === noticed) return;
    noticed = is;
    const out = [];
    if (gone) out.push(make("div", "notice", goneText(item, gone)));
    if (cut) {
      const again = make("button", "pill", "Try again");
      again.onclick = () => {
        $("songs").focus({ preventScroll: true }); // this button is about to go
        $("songsRefresh").click();
      };
      const el = make("div", "notice");
      el.append(make("span", "", "Some songs are missing here, because the list couldn't be read to the end."), again);
      out.push(el);
    }
    notices.replaceChildren(...out);
  }
  function showSongs() {
    if (!current || !isOpen()) return;
    const key = keyOf(current);
    const saved = lists[key];
    const reading = busy === key;
    const mine = partial && partial.key === key ? partial : null;
    const items = (saved && saved.items) || (mine && mine.items) || [];
    const q = plain($("findSong").value.trim());
    const shown = (q ? items.filter((s) => plain(s.title + " " + s.artist).includes(q)) : items.slice()).sort(SORTS[sort][1]);
    const about = [isLiked(current) ? "" : maker(current) || kind(current)];
    if (reading) about.push(mine && mine.total > 0 ? `reading ${mine.items.length} of ${mine.total}\u2026` : "reading from Spotify\u2026");
    else if (items.length) about.push(count(items.length, isArtist(current) ? "popular song" : "song"), howLong(items));
    else about.push("no songs");
    $("songsCount").textContent = about.filter(Boolean).join(" \u00b7 ");
    $("songsRefresh").classList.toggle("spin", reading);
    showNotices(current, reading ? null : saved);
    $("library").classList.toggle("sorted", sort !== "list" || !!q);
    if (shown.length) {
      fill($("songs"), shown.map((s) => songRow(s, current)));
      for (const row of $("songs").children) markRow(row);
      if (![...$("songs").children].some((r) => r.tabIndex === 0)) $("songs").firstChild.tabIndex = 0;
    } else if (reading) {
      $("songs").replaceChildren(...Array.from({ length: 7 }, (_, i) => {
        const el = make("div", "song ghost");
        el.style.setProperty("--i", i);
        const text = make("span", "song-text");
        text.append(make("span", "song-title"), make("span", "song-artist"));
        el.append(make("span", "song-n"), make("span", "song-art"), text);
        return el;
      }));
    } else {
      const none = saved && saved.gone > 0 && saved.complete !== false ? "There are no other songs here." : "No songs could be read. Use the round arrow to try again.";
      $("songs").replaceChildren(make("div", "songs-none", q ? `No song here matches \u201c${$("findSong").value.trim()}\u201d.` : none));
    }
  }
  $("findSong").oninput = () => {
    $("songs").scrollTop = 0;
    showSongs();
  };
  // Brings the song that's on into view.
  function toPlaying() {
    bring($("songs"), $("songs").querySelector(".song.now"), true);
  }

  // ---------- order ----------
  const menu = $("sortMenu");
  menu.append(...Object.keys(SORTS).map((id) => {
    const b = make("button", "", SORTS[id][0]);
    b.dataset.sort = id;
    b.onclick = () => {
      sort = id;
      menu.classList.remove("open");
      $("songs").scrollTop = 0;
      showSongs();
    };
    return b;
  }));
  $("songsSort").onclick = () => {
    menu.firstChild.textContent = current && isArtist(current) ? "Most popular" : SORTS.list[0];
    for (const b of menu.children) b.classList.toggle("on", b.dataset.sort === sort);
    menu.classList.toggle("open");
  };
  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest("#sortMenu, #songsSort")) menu.classList.remove("open");
  });

  // ---------- the song that's on: marked, with bars that follow the sound ----------
  function bars() {
    const el = make("span", "eq");
    el.append(make("i"), make("i"), make("i"));
    return el;
  }
  let lastUri = null;
  GP.on("state", () => {
    if (trackUri() === lastUri) return;
    lastUri = trackUri();
    markRows();
  });
  const BIN = [2, 11, 24];
  const tall = [0.5, 0.9, 0.65];
  let turn = 0;
  g.on("audio", (a) => {
    if (!isOpen() || !GP.playing() || turn++ % 2) return; // about 15 times a second is plenty
    for (let i = 0; i < 3; i++) {
      tall[i] += (Math.max(0.2, Math.min(1, (a.bins[BIN[i]] || 0) * 1.25)) - tall[i]) * 0.6;
      $("library").style.setProperty("--e" + i, tall[i].toFixed(2));
    }
  });

  // A tile without its own picture takes the cover of the first song it plays.
  GP.on("art", () => {
    const a = S.art;
    if (!starting || !a || a.uri === starting.from) return;
    const { key } = starting;
    starting = null;
    const img = new Image();
    img.onload = () => {
      const c = make("canvas");
      c.width = c.height = 160;
      c.getContext("2d").drawImage(img, 0, 0, 160, 160);
      g.tileCover(key, c.toDataURL("image/jpeg", 0.82));
    };
    img.src = a.dataUrl;
  });

  // ---------- keys ----------
  // Esc goes back one step at a time.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !isOpen()) return;
    if (menu.classList.contains("open")) menu.classList.remove("open");
    else if (current && $("findSong").value) {
      $("findSong").value = "";
      showSongs();
    } else if (current) closeSongs();
    else if ($("find").value) {
      $("find").value = "";
      render();
    } else return;
    e.preventDefault();
  }, true);
  // L opens and closes the library.
  document.addEventListener("keydown", (e) => {
    if (e.key.toLowerCase() !== "l" || e.ctrlKey || e.altKey || e.metaKey || e.repeat || e.target.tagName === "INPUT") return;
    if (!document.body.classList.contains("mini") && !$("look").classList.contains("open")) open(!isOpen());
  });
  // Up and down go through the songs, Enter plays.
  $("libSongs").addEventListener("keydown", (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
    const typing = e.target === $("findSong");
    const list = [...$("songs").querySelectorAll("button.song")];
    if (typing && e.key === "Enter" && list.length) return playSong(current, (list.find((r) => !r.song.off) || list[0]).song);
    if (!step || !list.length || e.target.closest("#sortMenu")) return;
    e.preventDefault();
    const at = list.indexOf(document.activeElement);
    if (typing && step < 0) return;
    if (at === 0 && step < 0) return $("findSong").focus();
    const to = at < 0 ? Math.max(0, typing ? 0 : list.findIndex((r) => r.classList.contains("now"))) : Math.max(0, Math.min(list.length - 1, at + step));
    for (const r of list) r.tabIndex = -1;
    list[to].tabIndex = 0;
    list[to].focus({ preventScroll: true });
    bring($("songs"), list[to]);
  });

  // ---------- adding links: paste one, or drag a playlist in from Spotify ----------
  async function add(text) {
    note("Looking it up\u2026");
    const r = await g.addLink(text);
    note(r.ok ? `Added ${r.name}` : r.error, 4000);
    if (r.ok) {
      $("link").value = "";
      tab = "All";
      render();
    }
  }
  $("link").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.value.trim()) add(e.target.value.trim());
  });
  document.addEventListener("dragover", (e) => e.preventDefault());
  document.addEventListener("drop", (e) => {
    e.preventDefault();
    const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
    if (!text) return;
    const take = () => {
      current = null;
      open(true);
      add(text.trim().split(/\s+/)[0]);
    };
    if (!document.body.classList.contains("mini")) return take();
    // The small player has no library, so a link brings back the full one. Anything else is let go.
    if (!/spotify/i.test(text)) return;
    document.addEventListener("mini", take, { once: true });
    g.window("mini");
  });
})();
