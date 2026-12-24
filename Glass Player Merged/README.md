# Glass Player

A see-through player for Spotify on Windows, with lyrics on your desktop, light effects that move to the music, and a full-screen show. It works with ordinary Spotify: no extra login and nothing to change in Spotify itself. If you use [Spicetify](https://spicetify.app), an optional extension adds a few extras.

![The player, with the album cover in the middle and the controls below it](docs/player.jpg)

| Your library | Look studio |
|---|---|
| ![Playlists and artists shown as covers](docs/library.jpg) | ![Choosing a vibe, with a live preview](docs/look-studio.jpg) |

| Stage | Desktop lyrics | Small player |
|---|---|---|
| ![The full-screen show](docs/stage.jpg) | ![Lyrics over the desktop](docs/lyrics.jpg) | ![The small player](docs/mini.jpg) |

This version brings two versions of Glass Player together. The other files in this repository are MrStrange889's own version for ordinary Spotify, and it works by itself. Pick whichever you like, but run one at a time. See [what's new](CHANGES.md) for everything that was added and fixed.

## What it does

**The player**
- **3D song deck:** drag the covers, scroll over them or click a side card to change song. Click the front cover to play or pause.
- Shuffle, repeat, a seek bar drawn as a sound wave, and a volume slider that changes only Spotify.
- A spinning record behind the cover, which you can switch off.
- **Small player:** double-click the name at the top left, or use its button. It can stay on top of other windows.
- **Sleep timer:** the moon button pauses the music after this song, or in 15, 30 or 60 minutes.
- The icon by the clock turns into the album cover, with a ring that beats along.

**Your music**
- **Your library:** the four-squares button shows your Spotify playlists and artists as covers. Open one to see its songs, search in it, sort it, play it or shuffle it.
- Paste a playlist, album or artist link to add it, or drag one in from Spotify.
- **Song search:** type in the box at the bottom and press Enter to play the top result.

**Looks**
- **Look studio:** the sparkle button. Pick one of nine vibes (Chill, Party, Go nuts, Storm, Deep space, Inferno, Romance, Vaporwave, Just edges), press **Surprise me**, or build your own and save it. You can keep 12 looks.
- **22 desktop effects**, such as Liquid edge, Aurora, Skyline, Neon rain, Fireworks and Cover burst. They follow the real sound. Most have their own slider for how much you see.
- **Auto VJ** picks a mix for each song and adds more when it gets loud.
- **Fine-tune** sets how hard the effects react to the beat, their speed, how far the edge light comes in and on which sides. Choose **Light** detail on a slower PC.
- Colours come from the album cover, a ready-made set, or three you choose.

**Lyrics on your desktop**
- They light up as they're sung, flow with colour, bounce or stand still, with ten fonts, six styles and seven entrances.
- **Drag it anywhere** in the Look studio puts them where you like. Scroll to resize them, and drag the sides to change the width.
- If they're early or late, shift them with **Timing**.
- Punjabi and Hindi lyrics can be shown in English letters.
- Clicks go straight through them, so they're never in the way.

**Stage**
- A full-screen show with nine scenes, lyrics and effects. Open it with the button next to the sparkle.

**Out of your way**
- While a game or video is full screen, the lyrics, effects and small player step aside, and everything draws less often to save power.
- With two monitors, one button moves the player, lyrics and effects to the other one.

## Install

You need Windows 10 or 11 (64-bit), the Spotify desktop app, and [Node.js](https://nodejs.org) 22.12 or newer. The version Node.js recommends on its site is fine.

1. **Get the files.** On the main page of this repository, choose **Code**, then **Download ZIP**. Right-click the ZIP and choose **Extract All**.
2. **Open this folder.** In what you extracted, open the folder called **Glass Player Merged**. You're in the right one if you see `install-extension.ps1`. The files outside that folder are the other version.
3. **Open a command window there.** Click the address bar at the top of the folder window, type `cmd` and press Enter.
4. **Install the parts it needs.** Type this and press Enter:
   ```
   npm install
   ```
5. **Start it for the first time:**
   ```
   npm start
   ```
   The first start downloads Electron, the program it runs on, so it can take a while.
6. Play something in Spotify. Glass Player connects by itself.

**From then on, double-click `Glass Player.vbs`.** It doesn't need the command window. This only works after step 5 has been done once. Windows may ask if you're sure, because the file came from the internet.

- **To quit:** right-click the icon by the clock and choose **Quit Glass Player**. The X on the player only hides it.
- **To start it with your PC:** open Settings (the button with two sliders) and turn on **Start with Windows**.
- **Coming from an older Glass Player?** Its settings are copied over the first time you start this one, apart from **Start with Windows**, and the old files aren't changed. Quit the old one first, or you'll see everything twice.
- **To remove it:** turn off **Start with Windows**, quit it, and delete this folder. Its settings are in a separate folder: type `%APPDATA%` in the address bar of a folder window and delete `glass-player-duo` there.

## Ordinary Spotify, or with Spicetify

**You don't need Spicetify.** Everything listed above works without it. Glass Player uses Windows' own media controls, the same ones the media keys on a keyboard use.

[Spicetify](https://spicetify.app) is a separate project that changes the Spotify app itself. If you already use it, or want to, the extension in this folder adds:

| | Ordinary Spotify | With the extension |
|---|---|---|
| Like and unlike songs | No | Yes |
| Browse the artist's albums and singles | No | Yes, with the button to the left under the covers |
| Lyrics | From LRCLIB | From Spotify first, then LRCLIB. The next song's are ready early |
| Punjabi and Hindi in English letters | On your desktop | Also in Spotify's own lyrics |
| Song search | Reads Spotify's search page, which takes a few seconds | Quick, without touching Spotify's window |
| Volume | Spotify's row in the Windows volume mixer | Spotify's own slider |
| Colours | From the album cover | Spotify's own picks for the cover too |

Buttons for things you don't have stay hidden. If the extension goes away, for example because you removed it, Glass Player carries on through Windows by itself.

### Adding the extension

1. Install Spicetify from [its own site](https://spicetify.app) and check that it works.
2. Open a command window in this folder (step 3 above), type this and press Enter:
   ```
   powershell -ExecutionPolicy Bypass -File install-extension.ps1
   ```
3. It copies the extension and turns it on. Then it asks before the last step, because applying it **restarts Spotify**. If you say no, run `spicetify apply` when it suits you.

To check, open **Settings** in Glass Player. Under **Connection to Spotify** it should say **Connected through Spicetify**. An older Glass Player that's still open keeps that connection to itself, so close it. This one then connects within a minute.

To take the extension out again, run these two. The second one restarts Spotify.
```
spicetify config extensions glassbridge.js-
spicetify apply
```

## Shortcuts

**In any app.** You can change these in **Settings**, or turn them all off with **Work in any app**. One that's shown in red is already used by another app.

| Keys | What they do |
|---|---|
| Ctrl + Alt + K | Play or pause |
| Ctrl + Alt + Right | Next song |
| Ctrl + Alt + Left | Previous song, or back to the start of this one |
| Ctrl + Alt + Up / Down | Volume up / down |
| Ctrl + Alt + P | Show or hide the small player |
| Ctrl + Alt + G | Next vibe |
| Ctrl + Alt + L | Like or unlike the song (only with the extension) |

**In the player**

| Keys | What they do |
|---|---|
| Space | Play or pause |
| Left / Right | Previous / next song |
| Up / Down | Volume |
| M | Mute |
| L | Open or close your library |
| / or Ctrl + F | Search |
| Esc | Go back |

**On the stage**

| Keys | What they do |
|---|---|
| 1 to 9 | Choose a scene |
| 0 | Change scenes automatically |
| Space, Left, Right | Play or pause, previous, next |
| L | Lyrics on or off |
| E | Effects on or off |
| H | Hide everything but the picture |
| Esc | Leave |

## Privacy

There's no account, no tracking and no server of ours. These are the only places the app contacts:

| Where | What it asks for | What it sends | Turn it off |
|---|---|---|---|
| `lrclib.net` | Lyrics and the length of the song | Title and artist | **Look up lyrics on LRCLIB** |
| `api.deezer.com` | Album covers for song lists and search results | Title and first artist | **Look up covers for song lists** |
| `open.spotify.com` | Artist photos, and the name and picture of a link you add | The artist's Spotify ID, or that link | **Look up covers for song lists** (photos). Links are only looked up when you add one |
| `scdn.co` and `spotifycdn.com` (Spotify), `dzcdn.net` (Deezer) | The pictures themselves | Nothing extra | The same switch. Covers for links you add, and all covers the extension finds, still come from Spotify |

Both switches are in **Settings**. As with any website, these services can see your internet address.

**Sound.** The effects follow what your PC is playing. Glass Player listens only while a song plays, and the sound is never saved or sent anywhere. It doesn't use your microphone or record your screen.

**The extension.** It runs inside Spotify and asks Spotify's own servers (`spclient.wg.spotify.com` and `api-partner.spotify.com`) for lyrics, albums and search results, using the login Spotify already has. It also uses Spicetify's own functions for the cover's colours and the song's beats. Your login is never passed to Glass Player. The two talk over a connection that stays on your PC (`127.0.0.1`, port 47830), and web pages can't use it.

**What's kept on your PC**, in `%APPDATA%\glass-player-duo`:
- your settings, saved looks and shortcuts
- the names of your playlists and artists, and the links you added
- the song lists you've opened
- small covers of songs you've played or seen in a list, and artist photos
- Electron's own working files

The extension keeps one thing inside Spotify: whether lyrics should be shown in English letters.

## Good to know

- **Your library needs Spotify in English**, with its library list visible. Glass Player reads it from Spotify's window the way a screen reader does, and presses Play there. A big Spotify update could break this. It works the same way with the extension. If you have a very long library, only the part Spotify has loaded may show up. You can add anything else by pasting its link.
- **Some songs may be missing from a list.** Songs that have been removed from Spotify can't be shown. Glass Player tells you how many there are. Songs that are greyed out in Spotify do show up. If you click one, Spotify goes on to the next song, and Glass Player tells you.
- **Spotify's window may move for a moment.** If it's minimised, it's shown behind your other windows while your library, a list or a search is read, and then minimised again. If it jumps to the front, the window you were using gets the focus back.
- **Word timing is a guess.** Lyrics come with a time for each line, not for each word.
- **Still quiet at 100%?** If Spotify was turned down in the Windows volume mixer, it stays turned down there when the extension takes over. That includes turning it down in Glass Player before then. Raise it in the Windows volume mixer.
- **The seek bar can be off** without the extension, because Windows sometimes reports the length of the next song. When LRCLIB knows the song, its length is used instead.
- **Frosted glass** needs Windows 11 (22H2 or newer). **Clear** works on both.
- **Too much movement?** Turn off **Animation effects** in Windows' accessibility settings and Glass Player gets calmer too.

## How it works

You don't need this part to use it.

- `main.js` runs the windows, the tray icon, the shortcuts and the settings.
- `media-bridge.ps1` reads what's playing from Windows' media controls and sends play, pause and skip. `AppVolume.cs` changes Spotify's volume.
- `spotify-library.ps1` reads playlists and songs from Spotify's window through Windows accessibility.
- `spicetify/glassbridge.js` is the optional extension. `install-extension.ps1` joins it with `src/romanise.js`, which writes Punjabi and Hindi in English letters.
- `src/link.js` joins the two connections. While the extension is connected it's in charge, and each command goes to only one of them.
- `src/catalog.js` lists every effect, colour, vibe and lyric style. `src/fx.js` draws the effects on the graphics card, and `src/glow.js` listens to the sound.
- `src/look.js` is the Look studio, `src/stage.js` and `src/stage-scenes.js` are the full-screen show, and `src/library.js` is your library.
- `src/web.js` is the only way out to the internet, with the list of allowed places.

## Credits

- [@Dev-Devloper-Ctrl](https://github.com/Dev-Devloper-Ctrl): original idea and first version
- [@MrStrange889](https://github.com/MrStrange889): version for ordinary Spotify

Lyrics come from [LRCLIB](https://lrclib.net), and covers for song lists from [Deezer](https://www.deezer.com). Built with [Electron](https://www.electronjs.org), [Koffi](https://koffi.dev) and [ws](https://github.com/websockets/ws). The optional extension runs on [Spicetify](https://spicetify.app).

## Licence

[MIT](LICENSE). You can use, change and share it, as long as you keep the names and the licence text with it.

---

This is a fan project. It isn't made, endorsed by or connected to Spotify.
