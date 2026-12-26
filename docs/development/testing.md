# Testing and CI

## All checks in one command

```sh
sh tools/check.sh
```

runs everything a push or a release needs:

1. the tests in `tools/test` under **Node.js 8.12.0**, the version webOS 5 and 6 ship (downloaded once from nodejs.org, checksum
   verified, cached in `~/.cache/cleanyourtv`);
2. the same tests under the Node.js of your computer, when it is another version;
3. a check that the launcher and the manager pages are built from their sources (`node tools/build-pages.js --check`), and that
   `addons/index.json` matches the catalog pages it lists (when it does not, the check names `node tools/addon-index.js`).

With `--chromium` it also runs the launcher, the manager and the Inputs picker in **Chromium 68 and 79**, the browser engines of
webOS 5 and 6 (`tools/oldchrome.js`, headless, against a stand-in service): a page that throws a script error there or does not draw
its tiles, rows or inputs fails the check. The engines are Chromium snapshots from Google's storage, checked against pinned SHA-256
sums (about 100 MB each, downloaded once). `CYTV_SHOTS=<folder>` keeps a screenshot of every page per engine; CI keeps them as an
artifact of each run.

Nothing leaves your machine apart from the downloads. One area of tests on its own: `node tools/test.js live` (the names are
the files in `tools/test` without `.test.js`), or `node tools/test/live.test.js`.

## Types, lint and formatting

`package.json` lists the development tools: TypeScript, ESLint and Prettier. None of them is shipped; the service and the pages have no
dependencies. After `npm install` once, `tools/check.sh` (or `node tools/lint.js`) also runs:

- **TypeScript** on the service (`helper/*.js`), from the code and its JSDoc comments, without compiling anything (`tsconfig.json`).
  It found a missing `http` import in the voice setup page that no test had reached.
- **ESLint** on the service, the bundled and catalog add-ons' services, the scripts and the tools, and on the script of every page
  the TV loads, as ES5 with the TV's globals (`eslint.config.js`): a name that is used but never defined, a variable declared twice,
  unreachable code, and the Node 8.12 rules below.
- **Prettier** in check mode. `npm run format` formats the code and rebuilds the pages.

### The rules for Node 8.12 and Chromium 68

[AGENTS.md](https://github.com/lasharor/cleanyourtv-WebOS/blob/dev/AGENTS.md) rule 3 is checked by machine, so a pull request that
breaks it fails before it reaches a TV:

| Rule | Checked by |
|---|---|
| No `??` or `?.` in anything that runs under Node | ESLint parses those files as ES2018 (`eslint.config.js`); `service.test.js` also looks for them in the service files |
| No `fs.rmSync`, `fs.cpSync`, `fs.promises`, `fs/promises`, `mkdirSync({recursive})`, `crypto.randomInt`, `http(s).get(url, options)`, global `URL`, no `timeout` option on an asynchronous child process | ESLint (`no-restricted-*` in `eslint.config.js`), on `helper/` (also the bundled add-ons), the catalog add-ons' own files, the scripts and the tools; `helper/netcompat.js`, which provides the replacements, is the one file allowed to name them. Samples of each, in each kind of file, are in `scripts.test.js`. `service.test.js` has line-based copies of most of them for the service files |
| Page scripts are ES5 | ESLint on the script of every built page (`ecmaVersion: 5`); `pages.test.js` and `scripts.test.js` parse the pages' and the cards' scripts with acorn as ES5 |
| No flex `gap` | `pages.test.js` (the launcher's and the manager's styles) and `scripts.test.js` (every stylesheet and page style in the repository) |
| Only `transform` and `opacity` animate | `scripts.test.js`: a `transition` or `@keyframes` on another property fails, except the few listed there from before the check existed (they should be fixed, and removed from the list) |

Not checked by machine: that a Node 10+ method is absent from a path no test runs (the tests under Node 8.12.0 and, with
`--chromium`, Chromium 68 and 79 are the net for those), and a `timeout` option passed in a variable instead of an object written in
the call.

## The tests

Each file in `tools/test` is a small program that prints one line per check (`ok` or `FAIL`) and runs in a fresh process with its own
temporary folder; `helper/paths.js` points the service's folders there. Local servers stand in for GitHub, playlists, Home Assistant
and the TV's own services.

| File | What it checks |
|---|---|
| `api.test.js` | Starts the real service (`helper/helper.js`) with a stand-in for `luna-send` and calls every route of the [service API](../api.md). The replies must equal `tools/test/golden/api.json`, recorded from version 1.5.16: a change inside the service cannot change what the launcher, the manager and the scripts see. Record again (`--record`) only when a change of the API is intended. |
| `service.test.js` | Every service file parses and loads; nothing needs a Node newer than 8.12 (optional chaining, `fs.rmSync`, the `timeout` option of an asynchronous child process, ...); TV paths only in `paths.js`. |
| `pages.test.js` | The page scripts are ES5 (parsed with a vendored copy of acorn), nothing in the pages is newer than Chromium 68, and the built pages match their sources. |
| `tvprofile.test.js` | The per-TV decisions for webOS 5, 6.5, 25 and 26 and an unknown TV, from the service and from the shell. |
| `scripts.test.js` | The shell scripts parse; an update keeps the options the user chose; the setup asks `tvprofile.js`; the debloat's `/etc/hosts` fallback; the Node 8 lint rules on samples; no flex `gap`, only `transform` and `opacity` animate and ES5 browser scripts across the repository. |
| `manager.test.js` | Options, keys and the Input-key modes in the manager API; the settings store and its change log. |
| `remap.test.js` | Key remapping: a saved button's action and the on/off switch, the hook's binds (removed with the key and with the switch), the Android-box add-on path, the stand-in Home parameters, codes typed with a leading zero, and learning a button. |
| `updates.test.js` | Update checks against a stand-in for the GitHub API: stable and test channels, builds of one version, a dropped connection. |
| `fetch.test.js`, `netcompat.test.js`, `diag.test.js` | The HTTP client (redirects, gzip, limits, dropped connections, time limits), the Node 8 compatibility layer, starting programs. |
| `live.test.js`, `theme.test.js`, `voice.test.js`, `notifyapi.test.js`, `picker.test.js` | One feature each. |

A fix needs a test that fails without it, whenever the bug can be reproduced without a TV.

## Pages

The built pages are plain HTML files, so they can be opened in a desktop Chrome with a small mock of the service on
`127.0.0.1:8765` and driven with scripted key events (`tools/theme-preview.mjs` does this for the home screen). That is how the launcher, Live TV and manager screens are checked before they
go to a TV. The mock needs to answer `/api/apps`, `/api/live/*` and `/api/manager/*` with the shapes in [Service API](../api.md).

!!! note "What cannot be checked on a computer"
    Playback of real streams, the TV's remote and pointer, the on-screen keyboard and anything that depends on LG's compositor
    need a TV.

## Timings on a TV

The launcher, the Inputs picker, the Input key and Live TV write short `perf` lines to the service log: how long the launcher takes to
draw (from the saved layout, and with the service's answer), how long from the Input key to the picker on screen, and how long from
choosing a channel to moving picture. After using the TV for a while,

```sh
sh tools/perf-tv.sh <tv-ip>
```

prints them (read-only, over SSH). `tools/oldchrome.js` prints the launcher's time in Chromium 68 and 79 on your computer, which is
only a rough comparison: a TV is slower.

## Continuous integration

| Workflow | When | What |
|---|---|---|
| `dev-build.yml` | Every push to `dev`, and after each release | Runs `tools/check.sh --chromium`, builds the package with the commit in a `BUILD` file and publishes it as the pre-release `dev` |
| `release.yml` | Daily at 04:00 Amsterdam time, or by hand | When the package changed since the last release: checks, raises the version (`tools/release.sh`), moves `main` to `dev`, publishes `v<version>` |
| `checks.yml` | Pull requests and pushes to any branch but `dev` | Runs `tools/check.sh --chromium` and builds the package |
| `docs.yml` | Pushes that touch the documentation, and after a release that changed it | Builds this site; deploys it to GitHub Pages from `main` |

The dev build appears in the manager app's **Update channel** list; see [Dev builds](../managing.md#dev-builds).

## Documentation

```sh
python3 -m venv .venv && . .venv/bin/activate
pip install zensical
zensical serve      # http://localhost:8000, rebuilds on change
zensical build --clean
```
