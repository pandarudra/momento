# Contributing to Momento

Bug reports, ideas, themes, docs and code are all welcome. By taking part you agree to the [code of conduct](CODE_OF_CONDUCT.md).

## Report a bug or suggest something

Look through the [open issues](https://github.com/pandarudra/momento/issues) first, then [open a new one](https://github.com/pandarudra/momento/issues/new/choose). Report security problems privately, as [SECURITY.md](SECURITY.md) explains.

For anything bigger than a small fix, open an issue before writing code, so nobody's work goes to waste.

## Set up

1. Fork the repository and clone your fork.
2. Install [Node](https://nodejs.org) 22 or newer, [Rust](https://rustup.rs) and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.
3. Start the desktop app:

   ```bash
   npm install
   npm run dev
   ```

If you only want to change the interface, you can skip Rust and [run it in a browser](README.md#run-it). The floating window, linked folders and file watching exist only in the desktop app.

`npm run dev` uses the same library and settings as an installed Momento.

## Make a change

The README shows [where things are](README.md#where-things-are) and [how to make a theme](README.md#make-a-theme).

- **Keep `web/` plain.** It is HTML, CSS and ES modules, with no framework, build step or runtime dependencies.
- **Keep all colors in `web/css/themes.css`**, and check your change in a light and a dark theme.
- **Make it work from the keyboard**, and give icon-only buttons a label.
- **Never move, change or delete someone's music files.** Momento only links to them.
- **Send nothing to the internet** beyond what YouTube songs need.
- **Never commit songs or API keys.** `storage/` is ignored by git for this reason.

## Check it

```bash
npm run verify
npm run prepare:desktop
cargo test --manifest-path src-tauri/Cargo.toml
```

`npm run verify` needs no installed packages. The other two matter only if you changed something in `src-tauri/`. GitHub runs all three on every pull request.

If you changed the theme colors, the island, the icons, the sliders or the fonts, also run `npm run site` and commit the result. The landing page in `docs/` uses copies of them.

If you fixed a bug in the logic, add a check that fails without your fix, in `scripts/verify-momento.mjs` or next to the Rust code.

## Open a pull request

- Keep it to one change.
- Say what it does and why, and how you tested it. Add a screenshot if it changes how something looks.
- Add a line under "Unreleased" in [CHANGELOG.md](CHANGELOG.md) if people using the app would notice it.

Your contribution is published under the project's [MIT license](LICENSE).
