# Glass Player for Spotify

A see-through player for Spotify on Windows, with lyrics on your desktop, effects that move to the music, and a full-screen show.

## There are two versions. Pick one:

| | **Glass Player** | **Glass Player Merged** |
|---|---|---|
| | ![Glass Player](docs/player.jpg) | ![Glass Player Merged](Glass%20Player%20Merged/docs/player.jpg) |
| **Best if you** | want the simple one | want more to play with, or use Spicetify |
| **Works with** | Ordinary Spotify | Ordinary Spotify, and Spicetify if you have it |
| **Effects** | 15 | 22, with a slider for almost every one |
| **Lyrics on your desktop** | Yes | Yes, and you can drag and resize them |
| **Your library, song search, full-screen show** | Yes | Yes |
| **Shortcuts that work in any app** | No | Yes, and you can change them |
| **Like button, artist albums, Spotify's own lyrics** | No | Yes, with Spicetify |
| **Made by** | [@MrStrange889](https://github.com/MrStrange889) | [@Dev-Devloper-Ctrl](https://github.com/Dev-Devloper-Ctrl) and [@MrStrange889](https://github.com/MrStrange889) |
| **Download** | **[⬇ Download Glass Player](https://github.com/MrStrange889/Glass-player-for-spotify/releases/download/v1.0/Glass-Player-Windows.zip)** | **[⬇ Download Glass Player Merged](https://github.com/MrStrange889/Glass-player-for-spotify/releases/download/merged-v2.0/Glass-Player-Merged-Windows.zip)** |
| **Read more** | [Further down this page](#glass-player-normal-spotify) | [Its own page](Glass%20Player%20Merged/README.md) and [what's new](Glass%20Player%20Merged/CHANGES.md) |

**Not sure?** Both work with ordinary Spotify, and you can try one and switch later. Just don't run both at the same time, or you'll see everything twice.

### How to install (the same for both)

1. Click one of the downloads above. It's a ZIP file of about 150 MB.
2. Right-click the ZIP and choose **Extract All**. It won't run from inside the ZIP.
3. Open the folder that comes out and double-click **Glass Player.vbs**.
4. Play something in the Spotify desktop app.

You don't need to install anything else. Windows may warn you that the publisher is unknown, because neither version is signed.

> Please don't use the green **Code** button to download. That gives you both versions as source code, which needs extra steps before it runs.

---

# Glass Player (normal Spotify)

A copy of Glass Player that works with ordinary Spotify, including the Microsoft Store version. No Spicetify and no login: it uses Windows' own media controls, the same ones your keyboard's media keys use.

![The player](docs/player.jpg)

![Your library](docs/library.jpg)

| Look studio | Stage |
|---|---|
| ![Look studio](docs/look-studio.jpg) | ![Stage](docs/stage.jpg) |

## Install (Windows 10 or 11, 64-bit)

1. Download `Glass-Player-Windows.zip` from **Releases** on this page.
2. Right-click it and choose **Extract All**. It won't run from inside the zip.
3. Open the folder and double-click `Glass Player.vbs`. Then play something in the Spotify desktop app.

Nothing else needs installing. Windows may warn that the publisher is unknown, because the app isn't signed.

**To quit or change settings:** right-click the tray icon by the clock.
**To remove it:** quit it, then delete the folder. Its settings are in `%APPDATA%\glass-player-normal-spotify`. If you turned on "Start with Windows", turn that off first.

### Run it from the source

With [Node.js](https://nodejs.org) installed, run `npm install` and then `npm start` in this folder.

## Privacy

- It listens to your PC's sound to make the effects move. The sound is never saved or sent anywhere.
- The title and artist of each song are sent to [LRCLIB](https://lrclib.net) to find lyrics. You can turn that off in the tray menu.
- The title and artist of songs in the lists you open or search are sent to [Deezer](https://www.deezer.com)'s public catalogue to find their covers, and artist photos come from Spotify's website. Each picture is looked up once and then kept on your PC. You can turn that off in the tray menu.
- When you add a playlist link, that link is looked up on Spotify's website.
- Your settings and saved song lists stay on your PC.

## What it does

- Glass player with the cover, play/pause, next, previous, shuffle, repeat and a seek bar
- **3D song deck:** drag the covers left or right, scroll over them, use the arrow keys, or click a side card to change song. Click the front cover to play or pause.
- **Your library:** the four-squares button (or L) shows your Spotify playlists and artists as covers. Open one to see its songs with their album covers, then click a song to play it. **Play** starts the whole list and **Shuffle** plays it in a random order. You can search inside a list, change its order, and go through it with the up and down keys. In a wide window your library stays on the left. The search box at the top covers playlists, artists and every song list you've opened. Lists are saved; use the round arrow to read one again. You can also paste a playlist or album link, or drag one in from Spotify.
- **Volume:** changes only Spotify, through its row in the Windows volume mixer.
- **Look studio:** the sparkle button. Pick a vibe (Chill, Party, Go nuts, Storm, Deep space, Inferno, Romance, Vaporwave, Just edges), press **Surprise me**, or choose every effect, colour and lyric style yourself and save it as your own look. A live preview shows the result.
- **Desktop effects:** 15 of them, all driven by the real sound. **Auto VJ** picks a different mix for each song.
- **Desktop lyrics:** they fill in as they're sung, flow with colour, bounce, slam, fly in and more. The word timing is an estimate, because lyrics only come with a time for each line.
- **Stage:** a full-screen show with nine scenes. Keys: 1-9 scene, 0 auto, L lyrics, E effects, H hide everything, Esc leave.
- **Song search:** type in the box at the bottom (or press `/`) and press Enter to play the top result.
- **Small player:** double-click the name at the top left, or use the button.
- **Record:** the button under the covers shows or hides the spinning record.
- **Sleep timer:** the moon button pauses the music later.
- **Keys:** Space plays or pauses, left/right change song, up/down change the volume, M mutes, L opens your library, Esc goes back.
- Synced desktop lyrics, with Punjabi and Hindi shown in English letters
- **Game mode:** while a game or video is full screen on either monitor, everything draws less often to save power.
- **Two monitors:** the screen-with-arrow button moves the player, lyrics and effects to your other monitor. The tray menu has it too, under **Show on**.
- A tray icon that shows the cover

## What's different from the original

These were removed: the artist's other albums, the like button, and changing lyrics inside Spotify itself. The like button's place is now a repeat button.

## How it works

- `src/catalog.js` lists every effect, colour, vibe and lyric style. `src/fx.js` draws the effects (WebGL2), `src/glow.js` listens to the sound, `src/look.js` is the Look studio, `src/stage*.js` is the full-screen show.
- `media-bridge.ps1` reads Spotify's media session and sends it commands. `main.js` starts and stops it.
- `spotify-library.ps1` handles playlists and songs. Your library is read from Spotify's own window through Windows accessibility, the way a screen reader does it, and Glass Player presses the Play button there. This needs Spotify in English, with its library list visible. If Spotify is minimized, it is shown behind your other windows for a moment while a list is read. A big Spotify update could break it.
- `src/covers.js` finds album covers and artist photos and keeps them in the settings folder. A song without a clear match gets a plain tile instead of a wrong cover.
- `src/lrclib.js` picks lyrics from [LRCLIB](https://lrclib.net). Only the song title and artist are sent. You can turn this off in the tray menu.
- Windows sometimes reports the length of the next song in the queue. When LRCLIB knows the song, its length is used instead. When it doesn't, the seek bar can be off.

---

This is a fan project. It isn't made or endorsed by Spotify.

## Credits

- Original idea and first version: [@Dev-Devloper-Ctrl](https://github.com/Dev-Devloper-Ctrl)
- Version for normal Spotify: [@MrStrange889](https://github.com/MrStrange889)
