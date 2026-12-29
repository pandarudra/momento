<img src="web/icon.png" width="96" alt="" />

# Momento

A music player for the songs you own. It plays the audio files on your computer, works without internet, and turns into a small Dynamic Island on top of your other windows when you switch away.

<p>
  <a href="https://pandarudra.github.io/momento/#download"><img src="docs/assets/buttons/mac.svg" height="46" alt="Download for Mac" /></a>
  <a href="https://pandarudra.github.io/momento/#download"><img src="docs/assets/buttons/windows.svg" height="46" alt="Download for Windows" /></a>
  <a href="https://pandarudra.github.io/momento/#download"><img src="docs/assets/buttons/linux.svg" height="46" alt="Download for Linux" /></a>
</p>

Free. All versions are on the [releases page](https://github.com/pandarudra/momento/releases/latest).

![Momento's home screen](docs/assets/shots/midnight.webp)

- **Seven themes**: Midnight, Minimal, Calm, Cover (follows the album art), Vinyl, Cassette and Black
- **Dynamic Island** in three sizes, always on top on the desktop
  - Close the window and it stays, with the music still playing. Open it to full size and choose Quit Momento to stop, or turn this off in Settings.
  - On Linux the app runs through XWayland so the island can stay centred on top. Set `GDK_BACKEND=wayland` to turn that off.
- **Your files stay put**: adding music links to it. Move or rename a song, or the folder it is in, and Momento finds it again
- **Library**: albums, artists, playlists, favorites, play counts, search, queue
- **Formats**: MP3, FLAC, WAV, OGG, M4A, AAC, Opus. Titles and covers are read from MP3 (ID3v2) tags; other formats show their file name
- **No account, no tracking, no internet**

## Run it

Desktop app. Needs [Node](https://nodejs.org), [Rust](https://rustup.rs) and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/):

```bash
npm install
npm run dev
```

In a browser, no install needed:

```bash
npx serve . -l 8000   # then open http://localhost:8000/web/
```

Serve the project root, not `web/`. Use a server that supports range requests, as `serve` does; Python's `http.server` doesn't, so seeking won't work with it.

To have songs load by themselves in the browser, put them in `storage/` and run `npm run manifest`. Both are ignored by git.

## How songs are linked

The desktop app never moves, copies or deletes your music. It keeps a list in `library.json`, in the app's data folder (Settings shows where), readable only by your user account. Each entry holds the file's path and a fingerprint: its size plus a hash of three slices of the audio.

- **Linked folders are watched.** Songs you put in them show up, usually within a second.
- **A song that goes missing is searched for** by fingerprint: first near where it was, then in your home folder and on other drives, for up to 30 seconds. Hidden folders and the trash are skipped.
- **A song that can't be found stays listed** as "File not found", with its favorites and playlists, until you point to it or remove it.
- **The same recording is listed once**, even if you have several copies.

## Make a theme

1. Copy a block in [`web/css/themes.css`](web/css/themes.css) and change its colors.
2. Add a line for it in [`web/js/themes.js`](web/js/themes.js).
3. Run `npm run verify`. It fails if any text in the theme is too faint to read.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Desktop app |
| `npm run build` | Installers for the system you're on |
| `npm run verify` | Checks playback logic, tags, themes and contrast |
| `cargo test` in `src-tauri/` | Checks linking, moving and finding songs |
| `npm run manifest` | Lists the songs in `storage/` for browser mode |
| `npm run icons` | Rebuilds app icons from `src-tauri/app-icon.png` |
| `npm run site` | Copies shared styles and the island into the landing page |

## Where things are

```
web/            the app: plain HTML, CSS and ES modules, no build step
  css/themes.css      every color
  css/playback.css    sliders, play button and the island
  js/components/island-view.js   the island, used by all four places it appears
src-tauri/      desktop shell
  src/library.rs      links to songs, and follows them when they move
  src/lib.rs          windows, dialogs and the local audio server
docs/           landing page
scripts/        the commands above
```

## Release

1. If you forked this, set `data-repo` in [`docs/index.html`](docs/index.html) to your `user/repository`.
2. Push a tag such as `v1.0.0`. GitHub Actions builds for Mac, Windows and Linux into a draft release.
3. Publish the draft. The landing page's download buttons find the files by themselves.

To host the landing page: repository Settings, Pages, deploy from `main` and `/docs`.

## License

[MIT](LICENSE). The bundled Archivo typeface is under the [SIL Open Font License](web/fonts/Archivo-OFL.txt).
