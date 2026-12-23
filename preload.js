// Gives the windows a small, safe API to talk to the main process.
const { contextBridge, ipcRenderer } = require("electron");

const channels = ["state", "lyrics", "beats", "colors", "art", "connected", "settings", "glow-active", "library", "played", "volume", "lyrics-preview", "songs", "sleep", "audio", "audio-wanted", "stage", "calm"];

contextBridge.exposeInMainWorld("glass", {
  snapshot: () => ipcRenderer.invoke("snapshot"),
  on: (channel, fn) => {
    if (channels.includes(channel)) ipcRenderer.on(channel, (_e, payload) => fn(payload));
  },
  cmd: (action, value) => ipcRenderer.send("cmd", action, value),
  setSetting: (key, value) => ipcRenderer.send("set-setting", key, value),
  refreshLibrary: () => ipcRenderer.send("refresh-library"),
  playItem: (item) => ipcRenderer.send("play-item", item),
  picture: (what) => ipcRenderer.invoke("picture", what),
  songLists: () => ipcRenderer.invoke("song-lists"),
  loadSongs: (item) => ipcRenderer.send("load-songs", item),
  playSong: (item, song) => ipcRenderer.send("play-song", item, song),
  search: (text) => ipcRenderer.invoke("search", text),
  playResult: (text, song) => ipcRenderer.send("play-result", text, song),
  sendAudio: (data) => ipcRenderer.send("audio", data),
  stage: (on) => ipcRenderer.send("stage", !!on),
  sleep: (value) => ipcRenderer.send("sleep", value),
  addLink: (text) => ipcRenderer.invoke("add-link", text),
  removeLink: (uri) => ipcRenderer.send("remove-link", uri),
  tileCover: (key, dataUrl) => ipcRenderer.send("tile-cover", key, dataUrl),
  previewLyrics: (on) => ipcRenderer.send("lyrics-preview", !!on),
  window: (action) => ipcRenderer.send("player-window", action),
  trayImage: (dataUrl) => ipcRenderer.send("tray-image", dataUrl),
});
