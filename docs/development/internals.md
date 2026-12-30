# Internals

## The pieces

| Piece | Runs as | Notes |
|---|---|---|
| The **service** (`helper.js` and modules) | Node.js, root, started by the boot script | Listens on `127.0.0.1:8765`; bridges the web pages to `luna-send` (LG's service bus), serves app icons, runs Live TV, notifications, voice, the manager API and the input hook. |
| The **launcher** (`app/index.html`) | A web app in LG's web runtime, mounted as LG's Home | Reads apps and settings from the service. |
| **Manager**, **picker**, **notify** | Web apps installed from the package | The picker and notify apps are hidden; the service starts them. |
| The **input hook** | Injected into LG's input processes | Runs a command when a bound remote key is pressed. |

## The service

`helper/helper.js` only wires the parts together. Each part is a module with `create(ctx)` that returns its name, the paths it answers
(`paths` or a `prefix`), `handle(req, res, path, body)` and an optional `start()`. A part that fails to load is left out and listed at
`GET /api/service`; the others keep working.

| Module | What it is |
|---|---|
| `paths.js` | Every place on the TV the service reads or writes; the tests move them with environment variables. |
| `config.js` | The settings in `config.json`. `config.update(source, fn)` reads, changes and writes in one step, so two parts never overwrite each other's settings; every change of an option, a learned key or the Input-key mode is logged with its source (`config: options.inputKey true -> false (manager)`), which shows up in Share log. |
| `tvprofile.js` | Everything that differs between TVs: the Input key's default mode, the notification window type, whether the firmware is in `compat.json`, whether LG's Home is a supported kind, how Home is taken over (`homeTakeover`) and which services are restarted after the app manager (`afterSam`), and whether the launcher may ask for the remote back after a wake (`wakeRefocus`, webOS 26: `POST /api/refocus` starts the picker with `{"focusonly":true}` for a moment, `picker.makeRefocus`). The service saves it in `tv.json` (`GET /api/tv`); the setup script asks the same rules (`node tvprofile.js get notifyWindow --sdk 10.2.2`). |
| `exec.js`, `luna.js`, `fetch.js` | The one way to start a program (time limits without Node's own `timeout` option, which can abort Node 8; a child that Node 8 aborts right after forking it, before the program runs, is started again, up to three times), to call `luna-send`, and to download (redirects, gzip, size and time limits, dropped connections). |
| `server.js`, `web.js` | The HTTP server with the origin rules, and small reply helpers. |
| `apps.js`, `running.js` | The app list, icons, usage, launching and the launcher's own settings; the running apps to close (Back on Home). |
| `screensaver.js` | The page that replaces LG's screen saver: its photos from the wallpaper library, opening it over an idle launcher, and closing it. |
| `inputkey.js`, `inputhook.js`, `picker.js` | The Input key: the hook in LG's input processes, the key binds, the Inputs picker. |
| `book.js` | The launcher's book: opening a page (`POST /api/book/open`, the launcher waits on `GET /api/book/open`), which page shows (`POST /api/book/page`, the launcher reports it), so the Home key (learned in the manager, else 773) is bound in LG's input service only while one shows (`inputhook.js`, `scripts/bookhome.sh`); see [Add-ons](addons.md#pages-home-is-page-1-of-a-book). |
| `manager.js`, `updates.js`, `debloat.js` | The manager's API, updates from GitHub releases with rollback, switching the debloat. |
| `notify.js`, `notifyapi.js` | One feature each. |
| `addons.js`, `addons-bundled/` | Add-ons: loads the folders that have an `addon.json` (those that ship in `addons-bundled/`, Live TV among them, and those installed from the catalog), isolates the ones that fail, serves their pages and installs from the catalog (`docs/development/addons.md`). |
| `zram.js` | Compressed memory: switches the kernel's zram swap on with the size in `options.zram` at every start of the service, and on or off from the launcher (`/api/zram`). |
| `scenes.js` | Scenes from an add-on: the scenes of the first running add-on that provides `scenes` (the Seasons add-on), for the couch scenes of the launcher, and their photos. |
| `wallpapers.js` | Wallpapers: the photo library (uploads, with an index, and the photo sources that add-ons provide), the phone page on port 8791 and the Immich sync. |
| `../addons/catalog/phoneremote/` (`service.js`, `ws.js`, `remotekeys.js`, `page.js`, `devicename.js`, `tvname.js`, `src/`) | Phone remote (a catalog add-on, not part of the package): pairing and tokens, the WebSocket the phone keeps open (our own RFC 6455 server and client, port 8799), the key adapter into the TV (pointer socket, input method, audio), the phone page, the first guess for a device's name (the router's name for it), and the add-on's page on the TV (pairing and the paired phones). |
| `third-party/qrcode-generator/` | The QR code generator an add-on's page may load as `/addon/qrcode.js` (the package puts it beside the helper files; `addons.js` serves it): one copy in the repository. |
| `addons-bundled/androidbox/` (`service.js`, `adbclient.js`, `page.js`) | The bundled add-on androidbox (answers `/api/androidbox`): Apps that open on an Android box: the settings and the launch hook, our own ADB client (packets, key, sign-in, one shell command; no `adb` program), and the phone page on port 8793. |
| `cardcatalog.js` | Downloadable cards: reads `cards/index.json` from GitHub, installs a card (a `card.json` without code) into `cardpacks/<id>/` only when every file matches its hash, removes it, serves its picture; the cards feature lists the installed ones as card types `x-<id>` and `/api/apps` hands them to the launcher (`docs/development/cards.md`). |
| `keynames.js` | The names of the remote's buttons (`KEY_AMAZON` → "Prime Video"): the table of LG's key names, the codes seen on a real TV, and reading a press from LG's system log (`/var/log/messages`) while a button is learned. A label only. |
| `remap.js` | Key remapping, off until `remapOn` is set in `config.json` (nothing is bound or injected while it is off): the buttons saved there (`remap`), their actions (app, input, Live TV, Home, Inputs list), learning a button and running it when `scripts/remapkey.sh` calls `/api/remap/fire`. The binds are written by `inputhook.js`. |
| `cards.js`, `weather.js` | Cards: the shape check of the cards the launcher saves, the phone page on port 8792 where their options are typed, and the weather card's Open-Meteo requests (kept 30 minutes). |
| `addons-bundled/icons/` | The App icons add-on (a bundled add-on, see `docs/development/addons.md`): a picture of your own per app in `icons/` (Icon) or `icons/tile/` (Full tile; the app's own files are never touched), the phone page on port 8794 where it is chosen with a preview and the sizes that fit the theme's tiles, and the reset; `apps.js` sends the picture first on `/icon/<app id>` and marks the app with `iv` (and `it` for Full tile) in `/api/apps`. |
| `theme.js`, `themeschema.js` | Themes: `themeschema.js` holds every setting a theme can make, the checks and how a theme becomes CSS variables; `theme.js` reads themes from GitHub and keeps them on the TV. |
| `voice.js`, `answers.js` | Voice: the microphone, the recogniser, the phone setup page; `answers.js` asks Home Assistant, a language model or your server; `haaudio.js` sends the audio to Home Assistant's Assist pipeline over its WebSocket API (`wsclient.js`, a copy of the phone remote's client) when `voice.stt` is `ha`. |
| `selfupdate.js`, `sharelog.js` | Programs the manager runs when the service is not running. |

## The pages

The launcher and the manager are built from source files: `app/src` and `manager/src` hold `index.html` with `@include` lines and the
CSS and script files they name. `node tools/build-pages.js` writes `app/index.html` and `manager/app/index.html`, the single files
the TV loads; the built files are committed, so an update and the theme preview read them as before. The picker and the notification
card are small and stay single files.

## How the launcher becomes Home

1. `10-cleanyourtv-home` runs at boot and starts the service. Run from `init.d` it starts itself again in the background and ends at
   once: the Homebrew Channel clears its failsafe flag only when every boot script has ended (and 10 s more), and after LG's maintenance
   reboot in standby (`PowerOnReason` `rebootByARRegular`) the TV goes back to standby about 60 s after it started, sometimes fully off,
   so a slow boot script made the next start a failsafe one. `boot-unfinished` in the service folder stands in for the failsafe for the
   takeover: it exists while a boot runs the script, and a boot that finds it (the TV went down in the middle) starts only the service
   and keeps LG's Home until the next boot. `bootstrap.sh` runs the script in the foreground as before.
2. `stage-home.sh` builds a directory holding the launcher plus an `appinfo.json` derived from this TV's own stock Home (saved in
   `backup/home-appinfo.orig.json` the first time), switched to the web type.
3. `tvprofile.js` decides the way from the stock Home's kind (`homeTakeover`):
    - `mount` (flutter or web Home, webOS 24 and newer): the script **bind-mounts** that directory over
      `/usr/palm/applications/com.webos.app.home` and has the system app manager (`sam`) read the new Home. `rescan-home.sh` does that
      without a restart: `sam` scans every app folder again when `locales.UI` of `localeInfo` changes (`SettingsSubscriber` compares
      only that key), so the script sets it to the bare language (`jtool.js localetemp`, `it-IT` to `it`) for a moment and back, and
      waits until `getAppInfo` reports Home with the type of the mounted `appinfo.json`. The language to put back is written to
      `locale-ui.restore` first; each boot runs `rescan-home.sh restore`. The boot script then stops LG's Home that still runs (its
      own program, or one `sam` preloads around the rescan) and launches Home if Home or nothing is in front; an HDMI input stays
      on screen. Where the rescan does not change what `sam` reports (or `home-rescan-off` exists), it restarts `sam` as before and
      launches Home again; on webOS before 7 and with a native Home, `after-sam.sh` then restarts the services that keep talking to
      the old app manager (`afterSam`). On the stand-in way sam is not restarted, so `after-sam.sh` does not run; `hdmi-plane.sh` (`hdmiPlane`, webOS 6) restarts `webapp-mgr` once early in the boot when the TV came up on a live HDMI input (issue 255).
    - `standin` (native Home, webOS 5 to 23): `jtool.js exe` finds LG's Home program in the stock `appinfo.json` and the script
      bind-mounts `home-standin.sh` over it, then stops LG's running Home once. `sam` is not restarted and keeps LG's Home manifest,
      so it starts the stand-in for Home. The stand-in sends `wam-launch.json` (written by `stage-home.sh` with `jtool.js wamlaunch`) to
      `com.palm.webappmanager/launchApp`, which opens the directory from step 2 as `com.webos.app.home`, and holds a registration
      with `sam` so the Home key sends it `relaunch`. Without registration, `sam` restarts the stand-in on the Home key, which opens
      the launcher the same way. A registration that ends while `sam` is up (issue 354, seen after hours on webOS 5.6.2) is made again
      with the same method; after five failed tries the stand-in ends, so `sam` starts it afresh on the next Home key. When `sam` starts the stand-in only to preload Home (`"reason":"preload"`, seen on webOS 4.5 about
      15 seconds after LG's Home is stopped), it registers but opens nothing, so the launcher does not cover the input on screen;
      the first Home key opens it. `/tmp/cleanyourtv-home-standin` holds the program's path while it is mounted; `reload-home.sh`,
      `undo-home.sh`, the debloat hook and the manager's status read it. If `webapp-mgr` does not list the launcher within 30
      seconds, `undo-home.sh temp` brings LG's Home back. That check starts about 3 seconds after the mount when Home is in the
      foreground; when the TV started on an input or another app, it waits until Home is first asked for (the stand-in leaves
      `/tmp/cleanyourtv-home-asked`; a preload does not count) or the app manager reports Home in the foreground without it (a stand-in
      that does not run), so a broken stand-in still brings LG's Home back. `home-method` holding `mount` forces the first way.
      The way and LG's Home program are kept in `home-takeover` (`standin /usr/bin/com.webos.app.home`). At the next boot, when that
      file is newer than LG's Home as it came, `tvprofile.js` and `home-method` and the launcher is staged as it is (no file in `app/`
      newer than `home-overlay.staged`, which `stage-home.sh` touches, so after an update of the launcher the slow way stages it first), the stand-in is mounted
      as the first step, before the service and the five Node.js starts of the steps above, so the Home key opens LG's Home for a
      shorter time after a boot (issue 125); the rest follows as before. The mount way does the same with `home-takeover` holding
      `mount`: under the same conditions (and with `home-overlay/appinfo.json` in place) `stage-home.sh` and `tvprofile.js` are
      skipped and the launcher is mounted and read at once, about 2 seconds sooner on the tested TV; the boot log says `mounting
      without staging` then. `stage-home.sh` copies only the launcher files that
      changed, so a boot does not write the launcher (with the photos of the seasons, several MB) again while the TV is still busy. The boot log says `known from an earlier boot` then, and its
      first line `boot script started` shows when the Homebrew Channel ran the script.
      LG's app manager restarts when the TV goes to standby (the remote's power key with Quick Start on). The new one does not know
      the stand-in as Home, while `webapp-mgr` still has the launcher open as `com.webos.app.home`, so it takes that for Home and
      nothing comes to the front at power on or on the Home key (a black screen with only the pointer). The stand-in sees its
      registration end with `com.webos.applicationManager is not running`, waits until the app manager answers again, has
      `webapp-mgr` close the launcher and ends, so the new app manager starts the stand-in afresh the next time Home is launched.
      The stand-in also follows the power state, as LG's own Home program does for its setting Home Auto Launch (General > Home
      Settings, `homeAutoLaunch`): the boot manager only starts the last input when the TV comes back from standby. When the state
      turns `Active` after `Active Standby` or `Suspend`, the setting is on and an input (or nothing) is in front, the stand-in launches
      Home; an app the TV was turned on with stays in front.
      `bootstrap.sh verify` does the same once: when the launcher does not come up after a stand-in setup (a TV with CRIU never runs
      the stand-in, issues 72 and 84; `criu` in `tvprofile.js` records it but does not decide), it writes `home-method` `mount`, runs the boot
      script again and checks again; the rollback removes the file only if the setup wrote it.
   `drop_airplay_crash` (in `10-cleanyourtv-home`) belongs to the rescan: `: > /tmp/cleanyourtv-rescan.stamp` comes before `rescan-home.sh`,
   and after it (and again every 5 seconds for 15 seconds) every `RDXDErr2_LunaExecutable*` file in `/tmp/var/log/reports/librdx` that is
   newer than the stamp and whose crash dump (gzip) has `Cmdline: /usr/palm/applications/airplay/LunaExecutable` is removed. The language
   change makes that LG service abort; the report makes `tvpowerd` reboot (`rebootToSuspend`, `rebootByFault`) at the next power-off instead
   of suspending (issue 302). Other reports are left. Checked on an OLED65G26LA (webOS 25): without the removal a standby of 90 s ends in a
   cold boot, with it the TV suspends and wakes (`Suspend -> Active`).
4. A **watchdog** (`watchdog.sh`, one per boot, started by the boot script also while LG's Home is selected) asks the service every 10
   seconds. When the service has stopped, it starts it again (also while LG's Home is back after a fallback, but not while
   `bootstrap.sh` runs), notes that in `/tmp/cleanyourtv-boot.log` and adds the log of the run that ended to
   `/tmp/cleanyourtv-helper.crash.log` (the last 400 lines; Share log includes it). A service that stops again at once is started less
   often (after 10, 20 ... up to 120 seconds). If the service stays unreachable for about a minute while our launcher is Home, it
   restores LG's Home until the next reboot. On the stand-in way it also checks the screen: when the TV is on (power state `Active`)
   and no app is in front for two checks in a row, it ends the stand-in, has `webapp-mgr` close the launcher and the app manager
   launch Home; when the screen is still empty after two such tries, it restores LG's Home until the next reboot. When the app
   manager lists Home as running while no stand-in runs (a restart of the app manager can end the stand-in too, and then the Home
   key does nothing), it closes the launcher after two checks, and opens Home again if Home was in front. An update stops the watchdog and the boot script starts the one from the new files; it
   ends by itself when CleanYourTV is uninstalled (`helper.js` gone). It also keeps a **black box**: every 30 seconds one line in
   `blackbox.log` in the service folder (on the TV's storage, so it survives a reset) with the free memory and swap, the load, the
   app in front and the busiest processes, below 64 KB. At the start of a boot the box of the boot before becomes `blackbox.last.log`,
   headed by the reason the TV gave for this start (`tvpower/power/getPowerOnReason`, `cpuAbnormal` after a reset), so what happened
   just before an unexpected reset can be read afterwards (issue 112). Share log includes both.

Nothing is written under `/usr`: the mount disappears at reboot. `DISABLE` in `/media/developer/cleanyourtv` makes the script skip it.

## How the screen saver is replaced

`20-cleanyourtv-screensaver` does the same for the app the TV starts when it is idle, `com.webos.app.screensaver` ([Screen saver](../screensaver.md)),
only while the manager's switch has written `SCREENSAVER-ON` (off by default):

- `stage-screensaver.sh` builds `$D/screensaver-overlay`: the page from `screensaver/app` and an `appinfo.json` derived from the stock
  screen saver (`backup/screensaver-appinfo.orig.json`), type `web` while it keeps the stock `defaultWindowType` (`screenSaver`, the only
  one `tvpowerd` counts; `jtool.js saver`). It compares the page *and* the generated manifest before it copies anything, so an update
  that changes the derived manifest is staged as well.
- `10-cleanyourtv-home` calls it, with `prepare`, only in its folder-mount way and only while `SCREENSAVER-ON` is there, right before
  the app manager reads the folders again (`rescan-home.sh`, or `systemctl restart sam`): one rescan or restart reads both folders. `20-` never restarts the app manager itself and is not a boot script
  of its own (no link in `init.d`); run any other way it does nothing.
- `tvprofile.js` `saverTakeover`: `mount` where LG's screen saver is a Flutter, QML or web app; `none` where it is a native program,
  which this version does not replace. `screensaver.js` `supported()` adds the Home side: the Home takeover has to be the folder mount
  (or `home-method` holding `mount`), since the Home stand-in does no app manager restart. The manager shows "not available on this TV
  yet" elsewhere.
- `helper/screensaver.js` serves the page its photos and closes it: on `POST /api/screensaver/dismiss`, and by itself when the TV is
  `Active` again without "Screen Saver" in `processing` while the page is still listed, after the page's first minute and at two
  readings in a row (a page left behind would keep the remote). It also opens the page over an idle
  launcher when `tvpowerd` did not, and the launcher tells it about every key (`POST /api/screensaver/active`): "Home in front" alone
  is not "idle".

## Updates and rollback

- **Launcher.** The manager downloads `frontend-<version>.tgz` and its `.sha256`, checks the list of files in the archive (only
  `app/...`), unpacks, checks `version.json`, swaps it in (the old one becomes `app.prev`), reloads Home and waits up to 40 seconds
  for the new launcher to report that it started. If it does not, the previous launcher is swapped back.
- **Service.** The manager downloads the package, installs it with the system's app installer and runs `bootstrap.sh update`,
  which keeps the running files in `backup/service-prev.tgz`, copies the new ones, restarts the service and waits for it to answer
  with the new version. If it does not, the previous files are restored.
- **Dev builds.** Same flows, from the pre-release `dev`; the commit in a `BUILD` file is how two builds with one version number are told apart.

## Older webOS versions

webOS 5 and 6 ship Node.js 8, and webOS 6 has Chromium 79.

- `helper/netcompat.js` supplies `URL`, `URLSearchParams`, `crypto.randomInt`, `mkdir -p` and the `http(s).get(url, options)` form.
- What differs between versions is decided in `helper/tvprofile.js`: the picker is started on demand and the notification window is an
  `overlay` before webOS 25 (SDK 10); LG's native Home (webOS 5 to 23) is taken over by the stand-in, without restarting the app
  manager. The table is in [Tested TVs](../tested-tvs.md#what-differs-between-webos-versions).
- The pages do not use flex `gap`, which Chromium before 84 ignores: spacing between flex children is a sibling margin
  (`.row > * + * { margin-left: 22px; }`). Grid `gap` is fine from Chromium 66. The focus ring of a tile is a `::before` with its own
  radius, because Chromium before 94 draws an `outline` as a rectangle.
- The service accepts the `file://<appId>-webos` origin that webOS 6 apps send, for our own apps and the Home slot only.
- `scripts/reload-home.sh` restarts `webapp-mgr` on webOS 6, where a relaunch alone keeps the old page.

!!! note "Checked by reports, not by the maintainer"
    The maintainer's TV runs webOS 25. webOS 5, 6 and 23 are known from reports ([Tested TVs](../tested-tvs.md)). Every change is
    checked under Node 8.12.0 and in Chromium 68 and 79 (`sh tools/check.sh --chromium`), not on a TV of those versions.

## Things that were tried

!!! info "A native launcher"
    A launcher written in C with SDL2 (so it draws on the GPU without the web runtime) was built and run as LG's Home on a
    webOS 25 TV. It worked, started quickly and used about as much memory and CPU as the web launcher, but LG's compositor shows
    "Do you want to exit the app?" when Back is pressed in a native app, and setting a key mask on the window did not stop it. It
    is kept on the `native-launcher` branch for reference and is not part of the project.
