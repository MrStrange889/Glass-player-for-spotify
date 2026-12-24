// The settings sheet: the player, lyrics and pictures, keyboard shortcuts, and how Glass Player is
// connected to Spotify.
(function () {
  const S = GP.S;
  const g = window.glass;
  const root = document.getElementById("settings");
  const btn = document.getElementById("settingsBtn");
  const redraw = []; // called when a setting changes

  // Text always goes in as text.
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === "class") el.className = v;
      else if (k.startsWith("on") || k in el) el[k] = v;
      else el.setAttribute(k, v);
    }
    el.append(...kids.filter((x) => x !== null && x !== undefined));
    return el;
  }
  const label = (text) => h("div", { class: "st-label" }, h("span", {}, text));
  function toggle(key, text, hint) {
    const el = h("button", { class: "st-switch", type: "button", role: "switch" }, h("span", { class: "st-switch-text" }, h("b", {}, text), hint ? h("small", {}, hint) : null), h("i", { "aria-hidden": "true" }));
    el.onclick = () => g.setSetting(key, !S.settings[key]);
    redraw.push(() => {
      el.classList.toggle("on", !!S.settings[key]);
      el.setAttribute("aria-checked", String(!!S.settings[key]));
    });
    return el;
  }
  function choice(key, name, items) {
    const buttons = items.map(([id, text]) => {
      const b = h("button", { type: "button", class: "st-choice", onclick: () => g.setSetting(key, id) }, text);
      redraw.push(() => {
        b.classList.toggle("on", S.settings[key] === id);
        b.setAttribute("aria-pressed", String(S.settings[key] === id));
      });
      return b;
    });
    return h("div", { class: "set-row" }, h("span", {}, name), h("div", { class: "st-choices", role: "group", "aria-label": name }, ...buttons));
  }

  // ---------- keyboard shortcuts ----------
  const keyList = h("div", { class: "set-keys" });
  const keyNote = h("small", { role: "status" });
  const keyReset = h("button", { type: "button", class: "st-pill" }, "Back to the originals");
  let info = null; // { on, actions: [{ id, label, accel, ok }] }
  let capturing = null; // the action waiting for a key press
  let note = "";

  const pretty = (accel) => accel.replace("Control", "Ctrl").replace("Super", "Win").split("+");
  // Physical key -> Electron's name for it. Only keys that are the same on every keyboard layout.
  function keyName(code) {
    let m;
    if ((m = code.match(/^Key([A-Z])$/)) || (m = code.match(/^Digit(\d)$/)) || (m = code.match(/^Arrow(\w+)$/))) return m[1];
    if ((m = code.match(/^Numpad(\d)$/))) return "num" + m[1];
    if (/^F([1-9]|1\d|2[0-4])$/.test(code)) return code;
    return ["Space", "Home", "End", "PageUp", "PageDown", "Insert", "Delete"].includes(code) ? code : null;
  }
  function showKeys() {
    if (!info) return;
    keyList.classList.toggle("dim", !info.on);
    const focus = keyList.contains(document.activeElement) && document.activeElement.dataset.id;
    keyList.replaceChildren(...info.actions.map((a) => {
      const waiting = capturing === a.id, taken = info.on && !a.ok && !waiting;
      const key = h("button", { type: "button", class: "set-key" + (waiting ? " listening" : "") + (taken ? " taken" : ""), onclick: () => (waiting ? stop() : start(a.id)) });
      key.dataset.id = a.id;
      key.setAttribute("aria-label", `${a.label}: ${a.accel.replace(/\+/g, " ")}${taken ? ", used by another app" : ""}`);
      key.title = taken ? "Another app is using this one. Click to pick different keys." : "Click to change";
      if (waiting) key.append("Press keys\u2026");
      else for (const part of pretty(a.accel)) key.append(h("kbd", {}, part));
      return h("div", { class: "set-row" }, h("span", {}, a.label), key);
    }));
    if (focus) {
      const again = keyList.querySelector(`[data-id="${focus}"]`);
      if (again) again.focus({ preventScroll: true });
    }
    const taken = info.on && info.actions.some((a) => !a.ok);
    keyNote.textContent = note || (!info.on ? "Shortcuts are off." : taken ? "The ones in red are used by another app. Click one to change it." : "Click a shortcut to change it.");
  }
  function start(id) {
    capturing = id;
    note = "Press the new keys, or Esc to cancel.";
    g.captureShortcut(true); // the shortcuts pause, so the key press reaches this window
    showKeys();
  }
  function stop(message) {
    if (!capturing) return;
    capturing = null;
    note = message || "";
    g.captureShortcut(false);
    showKeys();
  }
  window.addEventListener("keydown", async (e) => {
    if (!capturing) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") return stop();
    if (/^(Control|Alt|Shift|Meta)/.test(e.code)) return; // wait for the main key
    const key = keyName(e.code);
    const mods = [e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean);
    if (!key) note = "Use a letter, number, arrow or F key.";
    else if (!/^F\d/.test(key) && !mods.some((m) => m !== "Shift")) note = "Add Ctrl or Alt, so normal typing doesn't set it off.";
    else {
      const id = capturing;
      capturing = null;
      const r = await g.setShortcut(id, [...mods, key].join("+"));
      note = r.ok ? "Saved." : r.error;
    }
    showKeys();
  }, true);
  window.addEventListener("blur", () => stop());
  keyReset.onclick = () => {
    stop();
    note = "Back to the original shortcuts.";
    g.resetShortcuts();
  };
  g.on("shortcuts", (i) => {
    if (info && info.on !== i.on) note = ""; // "Saved." says nothing about shortcuts that are off
    info = i;
    showKeys();
  });

  // ---------- connection ----------
  const linkTitle = h("b", {});
  const linkText = h("small", {});
  const linkCard = h("div", { class: "set-link" }, h("i", { "aria-hidden": "true" }), h("span", { class: "st-switch-text" }, linkTitle, linkText));
  let link = "waiting";
  function showLink() {
    const live = !!(S.caps && S.caps.extension);
    linkCard.classList.toggle("on", live || !!S.connected);
    linkTitle.textContent = live ? "Connected through Spicetify" : S.connected ? "Connected through Windows" : "Waiting for Spotify";
    linkText.textContent = live
      ? "Likes, the artist's albums, Spotify's own lyrics and quick search are on."
      : link === "busy"
        ? "Everything works through Windows' media controls. The Spicetify link is in use by an older Glass Player; close that one and this one picks it up by itself."
        : "Uses Windows' own media controls, so it works with any Spotify. If you use Spicetify, the optional extension adds likes and albums (see the README).";
  }
  g.on("link", (s) => {
    link = s;
    showLink();
  });
  GP.on("caps", showLink);
  GP.on("connected", showLink);

  // ---------- the page ----------
  const monitors = choice("monitor", "Show on", [["main", "Main monitor"], ["other", "Other monitor"]]);
  monitors.classList.add("two-monitors");
  root.append(
    h("div", { class: "lib-head" },
      h("button", { type: "button", class: "tb", title: "Back to the player (Esc)", "aria-label": "Back to the player", onclick: () => GP.sheet(null), innerHTML: '<svg viewBox="0 0 24 24"><path d="M5.5 9.5L12 16l6.5-6.5" /></svg>' }),
      h("div", { class: "lib-title" }, "Settings")),
    h("div", { class: "st-panels" }, h("div", { class: "st-panel set-panel" },
      h("div", { class: "set-col" },
        label("Player"),
        toggle("playerOnTop", "Player always on top"),
        toggle("miniOnTop", "Small player always on top"),
        toggle("glowHideFullscreen", "Step aside for games and videos", "Lyrics, effects and the small player hide while something is full screen"),
        toggle("launchAtLogin", "Start with Windows"),
        choice("glass", "Glass", [["clear", "Clear"], ["frosted", "Frosted"]]),
        monitors,
        label("Lyrics and pictures"),
        toggle("romanise", "Punjabi and Hindi in English letters", "Songs in other languages stay as they are"),
        toggle("lrclibFallback", "Look up lyrics on LRCLIB", "Sends the title and artist of the song"),
        toggle("songPictures", "Look up covers for song lists", "Asks Deezer for albums and Spotify for artists. Covers for links you add, and those the extension finds, always come from Spotify")),
      h("div", { class: "set-col" },
        label("Keyboard shortcuts"),
        toggle("shortcutsOn", "Work in any app", "Also while you're in a game"),
        keyList,
        h("div", { class: "set-foot" }, keyNote, keyReset),
        label("Connection to Spotify"),
        linkCard)))
  );

  const isOpen = () => root.classList.contains("open");
  btn.onclick = () => GP.sheet(isOpen() ? null : "settings");
  document.addEventListener("sheet", (e) => {
    const on = e.detail === "settings";
    btn.classList.toggle("on", on);
    note = "";
    if (!on) stop();
    else showKeys();
  });
  GP.on("settings", () => {
    if (S.shortcuts) {
      info = S.shortcuts; // came with the first answer
      delete S.shortcuts;
      showKeys();
    }
    if (typeof S.link === "string") {
      link = S.link;
      delete S.link;
      showLink();
    }
    redraw.forEach((fn) => fn());
  });
})();
