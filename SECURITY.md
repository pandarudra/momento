# Security

## Report a problem

Please don't open a public issue. [Report it privately on GitHub](https://github.com/pandarudra/momento/security/advisories/new) instead, with:

- what someone could do with it
- the steps to make it happen
- your Momento version and operating system

Fixes go into the latest release. Older versions are not updated.

## Where to look

These parts matter most:

- **The local audio server** (`src-tauri/src/lib.rs`). It listens only on `127.0.0.1` and should serve only songs in the library, and only to the app itself.
- **Song files.** Tags and covers come from files that could be made by anyone.
- **YouTube.** Titles and links come from outside. The optional Google API key is stored unencrypted in the app's data folder and should be sent only to Google.
- **Your music.** Momento should never move, change or delete a song.
