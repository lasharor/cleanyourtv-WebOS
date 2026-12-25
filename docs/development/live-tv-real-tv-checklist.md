# Real-TV checklist: Live TV with Xtream, films, series, radio, portals and Manage your content

The changes of pull request 297 (Xtream Codes, films, series and radio, portals with a MAC address, **Manage your content**, search)
are covered by tests against stand-in servers (`tools/test/live.test.js`), but nobody has run them on a TV yet. This is the list for a
person with a TV, a provider account and a phone. [Live TV](../live-tv.md) describes the features; this page only says what to try and
what you should see.

Nothing on this page was run on a real TV by the person or program that wrote it.

## Before you start

- Note the TV's model, webOS version and, from **Share log**, the Node.js version. Test one TV on **webOS 5 or 6 (Node.js 8.12)** and,
  if you can, one on **webOS 24 or 25 (Node.js 16)**: the two behave differently in places (see the last section).
- Install the build to try: the [dev build](../managing.md#dev-builds) or the release candidate.
- You need: an **Xtream Codes** account (live channels, films, series and, if the provider has them, radio stations and a channel
  with Replay), the same provider's **M3U** address, and, for the portal checks, a **Stalker / Ministra** portal with the MAC
  address registered with it. Skip the sections you have no account for and say so in your report.
- **Never post** a playlist address, user name, password, access key, MAC address or portal address. They are in the address of every
  request. Write "Xtream, provider A" instead. **Share log** masks what it can, but read it before you post it.
- Reset between sections where it says so: manager app > **Live TV** > **Remove the playlist** (this also clears what you hid).

## How to report

For each numbered check write **pass**, **fail** (what you saw instead) or **skipped**. When something fails, attach **Share log**
(manager app > **Updates & Home** > **Share log**: scan the QR code with the phone, **Copy**) taken right after the failure, and a photo
of the screen if it shows an error text. Say which TV and webOS version.

## 1. Setting up (Xtream, M3U, portal)

1. Open Live TV for the first time. **Expect:** an address and a 6-digit code.
2. On the phone, open the address, enter the code. **Expect:** a choice of three kinds of access: Xtream Codes, an M3U address, a
   portal and a MAC address.
3. Choose **Xtream Codes**, type the server, user name and password, save. **Expect:** the page goes on to **Manage your content**
   without asking for the code again; on the TV the channels appear within a minute or so.
4. Remove the playlist (manager app > **Live TV** > **Remove the playlist**) and set it up again with a whole
   `get.php?username=…&password=…` address in the server field. **Expect:** the same channels as in check 3.
5. Remove the playlist and set up with the **M3U** address. **Expect:** channels appear; there are no Movies or Series tabs unless
   the M3U carries them as plain channels.
6. **Failure looks like:** the TV stays on the code screen after saving, the channel list is empty, or the page says the provider
   did not answer. Attach Share log.

## 2. Xtream live channels and the M3U fallback

1. With the Xtream setup, open the guide (OK). **Expect:** the tabs **All channels**, **Favourites**, **Recent**, then one per
   category; the channel list opens in a few seconds, not after a long wait. (An M3U that lists every film and episode can take
   minutes or time out: that is what the API way avoids.)
2. Press Green on a channel to make it a favourite, watch another one, then leave Live TV and come back. **Expect:** the favourite
   is in **Favourites**, the other in **Recent**.
3. Switch to the **M3U** setup of the same provider (check 1.5), find the same channel and note whether it is a favourite. **Expect:**
   the favourite is still marked: a channel has the same key in both ways. If it is not, report it.
4. Optional, from a shell on the TV: set the Xtream address with `"xtream": false` (see [Live TV](../live-tv.md#films-and-series-xtream-codes)).
   **Expect:** the M3U is read as before and there are no Movies or Series tabs.
5. Make the API fail if you can (for example a wrong port in the server field, saved by mistake) and open Live TV. **Expect:** the
   channels still come from the M3U, or a clear error, not a black screen.
6. Play a channel, then press Up/Down quickly several times. **Expect:** the picture changes only when the keys have paused; a
   provider that allows one connection does not refuse the channel you stop on.

## 3. Radio

Off for now (stations have no sound on webOS 10), so skip this part.

1. With an account that has radio stations (or a playlist with `radio="true"`), open the guide. **Expect:** a **Radio** tab after
   **Recent**.
2. Play a station. **Expect:** the banner stays on the screen, sound plays; Up/Down steps through stations only. On a TV channel,
   Up/Down steps through TV channels only.
3. **Failure looks like:** sound but a black screen with no banner, or Up/Down jumping between a station and a TV channel.

## 4. Films and series

1. Open **Movies**. **Expect:** the provider's categories; nothing is read before this (the first open can take a few seconds).
   Press OK on a category, then on a film. **Expect:** the film plays; the right side showed the plot, year, genre and length.
2. While it plays: OK or Play/Pause pauses and plays; Left/Right (or Rewind/Forward) jumps back 10 s / forward 30 s; Up/Down show the
   banner with time played and length. **Expect:** all of that works and the picture follows the seek. Note whether seeking works
   on every film or only on some (it depends on the server).
3. Press Back. **Expect:** you return to the list the film was chosen from; the live channel plays again behind it. Open the same
   film again. **Expect:** it starts where you left it, and the list shows a badge.
4. Watch a film past 95% of its length and leave it. **Expect:** it leaves **Continue watching** (counts as seen); a half-watched one
   stays, at the top of **Movies**, latest first.
5. Open **Series**, OK on a series. **Expect:** its seasons, then one OK further a season's episodes (a series of one season lists
   episodes at once). Play an episode. **Expect:** it plays like a film. Back goes up one level at a time.
6. Let an episode run to the end. **Expect:** after a 10-second countdown the next episode starts (the first of the next season
   after the last of one); **OK** starts it at once; **Back** stops and returns to the list.
7. Play films in a format the TV may not know (an MKV on webOS 5 or 6, for example). **Expect:** it plays, or the screen says the
   format is not supported. **Failure looks like:** a black screen with sound, a frozen picture, or no message at all.
8. Search: press Red in **Movies**, type a word, **Expect:** results from the level you are in; press Red again while typing to widen it
   to every channel, then to channels, films and series together; the guide's title says where it looks. OK on a series found this way
   opens its episodes in **Series**; a film plays and Back returns to the results.

## 5. Stalker / Ministra portal with a MAC address

1. Set up with a **portal and a MAC address**. **Expect:** the setup page lists this TV's own MAC addresses; after saving, channels
   and their genres appear as tabs, in the portal's order.
2. Play a channel. **Expect:** it plays. Each channel's stream address is asked for when it starts (the portal's addresses expire),
   so a channel may take a second longer than an Xtream one.
3. Leave the TV on the same channel (or in the guide) for the time the portal keeps a session (try an hour, or until the provider
   logs you out), then play another channel. **Expect:** it plays after at most a short delay: the TV starts a new session when the
   old one has expired. **Failure looks like:** every channel refusing to play until Live TV is reopened.
4. Type a MAC address that is not six pairs of letters and digits. **Expect:** the page says what a MAC address looks like. Then use
   a well-formed one the provider does not know (change one digit) and save. **Expect:** a message that the portal refused it, not an
   empty list that looks like success.
5. **Films and series of a portal are not read yet**; there should be no Movies or Series tab with a portal. Report if there is one.

## 6. Manage your content (the phone page)

1. Open it: Yellow while watching > **Manage channels and VOD**, or manager app > **Live TV** > **Manage channels and VOD**. **Expect:**
   a QR code, an address and a code; right after the setup there is no code to type.
2. On the phone, untick a category of channels. Press Back on the TV code screen. **Expect:** that category's channels are gone
   from the tabs, **All channels**, Up/Down and the channel numbers, which count from 1 again.
3. Untick a category of **Movies** and one of **Series**. **Expect:** they are gone from those tabs; a search no longer finds their
   titles.
4. Move a channel category up or down. **Expect:** the order of the tabs follows. Hide one channel and star another from the ▸ list.
   **Expect:** the first is gone, the second is in **Favourites**.
5. Use **Hide what is listed** after searching for a word. **Expect:** everything that matches is hidden in one press; **Show what
   is listed** brings them back.
6. Tick the option to open the guide on **Favourites**, and the option that new categories start hidden. **Expect:** Live TV opens on
   **Favourites**; a category the provider adds later is marked **New** and hidden until shown.
7. Leave the page open: **Expect:** three minutes before the 15 minutes end it offers **Add 5 minutes**; pressing it several times
   never goes beyond two hours from now. After the time is up the page stops answering.
8. Enter a wrong code five times at the address. **Expect:** the page closes. Open it again from the TV; **expect** it works.
9. Restart the TV. **Expect:** what you hid is still hidden. Then **Remove the playlist** and set it up again: **expect** everything
   is shown again.

## 7. Guide and Replay (if the account has them)

1. Open the guide on a channel with a guide. **Expect:** now and next in the banner, the schedule in the guide.
2. On a channel that the provider records (the guide shows a **Replay** badge), press Blue in the guide. **Expect:** past programmes,
   newest first; OK plays one; seeking works where the server allows it; Back returns to the list.

## 8. Differences between TVs

Run sections 1 to 6 on a **webOS 5 or 6** TV (Node.js 8.12, Chromium 68 or 79) and, if possible, on a **webOS 24 or 25** TV (Node.js 16).
Note in particular:

1. **First open of a large account:** how long the channel list and the first category take. A slow TV can time out on an M3U that
   lists every film; the Xtream way should not.
2. **Memory:** with a very large account, does Live TV or the rest of the TV become slow or restart the launcher after some minutes?
   (The sysinfo add-on, **TV status**, shows memory.)
3. **Text and layout:** no text running off its row, the red **Search** hint beside the clock, the colour squares at the bottom of
   the guide, in the TV's language.
4. **Playback formats:** an MKV film on webOS 5 and 6 versus webOS 25.
5. **Addresses on the TV itself:** a playlist or portal address that points at the TV (`localhost`, `127.0.0.1`, its own address)
   is refused with a message, not played.

Send the result of every section, the TV model and webOS version to the pull request or to the issue about the release. Do not
send addresses, names, passwords, keys or MAC addresses.
