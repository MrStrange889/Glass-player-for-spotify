// Search a song and play it. Songs from playlists you've opened show straight away. Spotify's own
// results follow: at once with the extension, a few seconds later when they're read from its window.
(function () {
  const S = GP.S;
  const g = window.glass;
  const $ = (id) => document.getElementById(id);
  const input = $("searchText");
  const panel = $("results");
  // Spotify slows down when its window is asked too often; the extension doesn't mind.
  const wait = (q) => (S.caps.extension ? 260 : q.length < 4 ? 900 : 450);

  let text = ""; // what the list belongs to
  let mine = []; // matches from your own playlists: { song, item }
  let found = null; // Spotify's results, null while they're on their way
  let error = "";
  let sel = 0;
  let typing = null; // timer
  let turn = 0; // only the newest search may answer
  let eager = false; // Enter was pressed before there was anything to play
  let starting = null; // song being started
  let giveUp = null;
  let lists = {};
  const saved = new Map(); // text -> results, so going back is instant

  const plain = (s) => (s || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const isOpen = () => panel.classList.contains("open");
  const rows = () => [...mine, ...(found || []).map((song) => ({ song }))];

  function open(on) {
    panel.classList.toggle("open", on);
    $("search").classList.toggle("open", on);
    input.setAttribute("aria-expanded", String(on));
  }

  // ---------- your own playlists ----------
  function look(q) {
    const words = plain(q).split(/\s+/).filter(Boolean);
    const out = [];
    const had = new Set();
    for (const item of [...(S.library || []), ...(S.settings.links || [])]) {
      const list = lists[item.uri || `${item.name}|${item.info}`];
      for (const song of (list && list.items) || []) {
        const all = plain(song.title + " " + song.artist);
        if (song.off || had.has(all) || !words.every((w) => all.includes(w))) continue; // off: Spotify can't play it now
        had.add(all);
        out.push({ song, item });
        if (out.length === 3) return out;
      }
    }
    return out;
  }

  // ---------- searching ----------
  function changed() {
    const q = input.value.trim();
    $("search").classList.toggle("filled", !!input.value);
    if (q === text && isOpen() && !error) return; // only a space more: the search goes on
    clearTimeout(typing);
    turn++;
    eager = false;
    starting = null;
    error = "";
    text = q;
    sel = 0;
    if (q.length < 2) {
      mine = [];
      found = null;
      return open(false);
    }
    mine = look(q);
    found = saved.get(plain(q)) || null;
    if (!found) typing = setTimeout(ask, wait(q));
    render();
    open(true);
  }

  async function ask() {
    clearTimeout(typing);
    typing = null;
    const mineNow = ++turn;
    const q = text;
    error = "";
    found = null;
    render();
    let r;
    try {
      r = await g.search(q);
    } catch (e) {
      r = { ok: false, error: "The search didn't work. Try again." };
    }
    if (mineNow !== turn || r.replaced) return;
    if (r.ok) {
      found = r.items || [];
      if (found.length) {
        saved.set(plain(q), found);
        if (saved.size > 30) saved.delete(saved.keys().next().value);
      }
    } else {
      found = [];
      error = r.error || "The search didn't work. Try again.";
    }
    render();
    if (eager && rows().length) play(0);
    eager = false;
  }

  // ---------- list ----------
  const make = (cls, words) => {
    const el = document.createElement("div");
    el.className = cls;
    if (words !== undefined) el.textContent = words;
    return el;
  };
  function row(entry, i) {
    const el = make("result" + (i === sel ? " sel" : ""));
    el.setAttribute("role", "option");
    el.setAttribute("aria-selected", String(i === sel));
    el.id = "result" + i;
    const art = make("r-art");
    GP.pictures.into(art, entry.song);
    const words = make("r-text");
    words.append(make("r-name", entry.song.title), make("r-artist", entry.item ? `${entry.song.artist} \u00b7 ${entry.item.name}` : entry.song.artist));
    el.append(art, words, make("r-time", entry.song.len || ""));
    if (starting === entry.song) el.classList.add("starting");
    el.onpointermove = () => i !== sel && select(i);
    el.onclick = () => play(i);
    return el;
  }
  function message(cls, words) {
    const el = make("empty " + cls);
    el.append(make("", words));
    return el;
  }
  function render() {
    const out = [];
    if (mine.length) {
      out.push(make("r-head", "In your playlists"));
      mine.forEach((m, i) => out.push(row(m, i)));
    }
    if (found && found.length) {
      if (mine.length) out.push(make("r-head", "On Spotify"));
      found.forEach((song, i) => out.push(row({ song }, mine.length + i)));
    } else if (error) {
      const el = message("bad", error);
      const again = document.createElement("button");
      again.className = "pill";
      again.textContent = "Try again";
      again.onclick = () => {
        ask();
        input.focus();
      };
      el.append(again);
      out.push(el);
    } else if (found) {
      out.push(message("", `Nothing found for \u201c${text}\u201d.`));
    } else {
      out.push(make("r-head loading", eager ? "Playing the top result when it's found\u2026" : "Searching Spotify\u2026"));
      for (let i = 0; i < (mine.length ? 2 : 4); i++) {
        const el = make("result ghost-row");
        el.style.setProperty("--i", i);
        const words = make("r-text");
        words.append(make("r-name"), make("r-artist"));
        el.append(make("r-art"), words);
        out.push(el);
      }
    }
    const top = panel.scrollTop;
    panel.replaceChildren(...out);
    panel.scrollTop = top;
    panel.setAttribute("aria-busy", String(!found));
    $("search").classList.toggle("busy", !found && !error && text.length > 1);
  }
  function select(i) {
    const old = $("result" + sel);
    if (old) {
      old.classList.remove("sel");
      old.setAttribute("aria-selected", "false");
    }
    sel = i;
    const el = $("result" + sel);
    if (!el) return;
    el.classList.add("sel");
    el.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", el.id);
  }

  // ---------- playing ----------
  function play(i) {
    const entry = rows()[i];
    if (!entry || starting) return;
    starting = entry.song;
    select(i);
    const el = $("result" + i);
    if (el) el.classList.add("starting");
    if (entry.item) g.playSong(entry.item, entry.song);
    else g.playResult(text, entry.song);
    clearTimeout(giveUp);
    giveUp = setTimeout(() => failed("Spotify took too long to start it. Try again."), 25000);
  }
  function failed(why) {
    if (!starting) return;
    clearTimeout(giveUp);
    starting = null;
    render();
    const el = message("bad", why);
    panel.prepend(el);
    panel.scrollTop = 0;
    open(true);
  }
  g.on("played", (m) => {
    if (!starting) return; // that was the playlist shelf
    if (!m.ok) return failed(m.error || "Spotify didn't start it.");
    clearTimeout(giveUp);
    starting = null;
    reset();
    if (document.activeElement === input) input.blur();
  });
  function reset() {
    clearTimeout(typing);
    turn++;
    input.value = text = "";
    mine = [];
    found = null;
    error = "";
    eager = false;
    open(false);
    $("search").classList.remove("filled", "busy");
  }

  // ---------- keys and mouse ----------
  input.addEventListener("input", changed);
  input.addEventListener("focus", async () => {
    if (text.length > 1) open(true);
    lists = (await g.songLists()) || {};
  });
  input.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    const all = rows().length;
    if (e.key === "Escape") {
      e.preventDefault(); // one step at a time: first the list, then the text
      if (isOpen()) {
        if (eager) {
          eager = false; // you've changed your mind about playing it
          render();
        }
        open(false);
      } else {
        reset();
        input.blur();
      }
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen() && text.length > 1) open(true);
      if (!all) return;
      select((sel + (e.key === "ArrowDown" ? 1 : all - 1)) % all);
      $("result" + sel).scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (all) return play(sel);
      if (error || (found && text.length > 1)) return ask();
      if (text.length < 2) return;
      eager = true;
      if (typing) ask();
      else render();
    }
  });
  $("searchClear").onclick = () => {
    starting = null;
    reset();
    input.focus();
  };
  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest("#search")) open(false);
  });
  document.addEventListener("sheet", () => open(false));
  document.addEventListener("mini", () => open(false));
  document.addEventListener("keydown", (e) => {
    const find = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f";
    const slash = e.key === "/" && !e.ctrlKey && !/^(INPUT|TEXTAREA)$/.test(e.target.tagName);
    if ((!find && !slash) || document.body.classList.contains("mini")) return;
    const sheet = document.querySelector(".sheet.open");
    if (sheet && sheet.id !== "library") return;
    e.preventDefault();
    // In a narrow window an open playlist takes the place of the library, with a box of its own.
    const box = !sheet ? input : $("find").offsetParent ? $("find") : $("findSong");
    box.focus();
    box.select();
  });
})();
