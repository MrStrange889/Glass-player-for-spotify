// Gives the windows a small, safe API to talk to the main process.
const { contextBridge, ipcRenderer } = require("electron");

const channels = [
  "state", "lyrics", "beats", "colors", "art", "albums", "connected", "caps", "link", "settings", "library", "songs", "played", "volume",
  "shortcuts", "sleep", "audio", "audio-wanted", "glow-active", "calm", "stage", "monitors", "lyrics-preview", "lyrics-edit", "lyrics-box", "open-sheet",
];
const send = (channel) => (...args) => ipcRenderer.send(channel, ...args);
const ask = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld("glass", {
  on: (channel, fn) => {
    if (channels.includes(channel)) ipcRenderer.on(channel, (_e, payload) => fn(payload));
  },
  snapshot: ask("snapshot"),
  cmd: send("cmd"),
  setSetting: send("set-setting"),
  window: send("player-window"),
  stage: send("stage"),
  sleep: send("sleep"),
  // songs, playlists and pictures
  refreshLibrary: send("refresh-library"),
  playItem: send("play-item"),
  playAlbum: send("play-album"),
  picture: ask("picture"),
  songLists: ask("song-lists"),
  loadSongs: send("load-songs"),
  playSong: send("play-song"),
  search: ask("search"),
  playResult: send("play-result"),
  addLink: ask("add-link"),
  removeLink: send("remove-link"),
  tileCover: send("tile-cover"),
  // lyrics on the desktop
  previewLyrics: send("lyrics-preview"),
  lyricsEdit: send("lyrics-edit"),
  lyricsMove: send("lyrics-move"),
  // shortcuts
  setShortcut: ask("set-shortcut"),
  resetShortcuts: send("reset-shortcuts"),
  captureShortcut: send("capture-shortcut"),
  // only listened to from the effects window
  sendAudio: send("audio"),
  trayImage: send("tray-image"),
});
