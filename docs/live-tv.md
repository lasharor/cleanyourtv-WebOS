# Live TV

Plays an IPTV playlist (M3U) from your own provider or server. It does not use LG's tuner, and the project provides no channels
and no playlist.

For the TV's own antenna or cable channels, use LG's Live TV instead: add a **TV** button (**Customise** > **Top buttons** > **Add a button** >
**TV**, offered when the TV has that app) or open **TV** in the Inputs list or picker.

![Live TV guide](screenshots/live.jpg)

## Setting it up

On first use the screen shows an address and a 6-digit code.

1. Open the address on a phone or computer on the same network as the TV.
2. Enter the code.
3. Paste your M3U playlist address (and the XMLTV guide address if the playlist does not carry one).

The page answers only with the code, and five wrong codes close it. It is open for 15 minutes; after saving it goes on to
[Manage your content](#managing-what-shows-from-a-phone-or-computer), which can add time. Closing the code screen on the TV does not
close the page: it ends when its time is up, or with **Remove the playlist**.

From a shell on the TV instead:

```sh
curl -X POST localhost:8765/api/live/settings -d '{"playlistUrl":"http://...","epgUrl":"http://..."}'
```

## What your provider gave you

The setup page (opened from the code on the TV) asks which kind of access you have:

- **Xtream Codes**: the server (`http://server:port`), the user name and the password. A whole `get.php?username=…&password=…`
  address in the server field works too.
- **An M3U playlist address**.
- **A portal and a MAC address** (Stalker / Ministra, as on MAG boxes): the portal address (`http://server:port/c/`) and the MAC
  address registered with the provider. The page shows this TV's own MAC addresses, which some providers register. Channels and their
  genres come from the portal; each stream address is asked for when the channel plays, because the portal's addresses expire. Films
  and series of a portal are not read yet.

The guide address (XMLTV) is optional for all three.

## Managing what shows (from a phone or computer)

A big subscription can list hundreds of categories. **Manage your content** hides the ones you do not watch, from a phone or a
computer instead of the remote:

- On the TV: the Yellow button while watching > **Manage channels and VOD** (or the manager app > Live TV > **Manage channels and
  VOD**) shows a QR code, an address and a code. Right after the setup, the setup page offers **Manage your content** too, without
  the code again.
- **Channels**, **Movies** and **Series** list every category of the provider. Untick one to hide it; the arrows change the order of
  the channel categories; ▸ opens a category to hide one channel or star it as a favourite. **Hide what is listed** and **Show what
  is listed** act on the list as it is filtered: search for `AR|` and hide everything that has it in one press.
- **Favourites** lists them in their order on the TV: type a number or use the arrows to move one, ★ removes it. On the TV: **Favourites**
  in the guide, Yellow > **Move**, Up / Down, then OK (Back puts it back).
- **Options**: leave out the channels that are only a title between the others (`=== SPORT ===`; the page lists which ones), give only the
  favourites a number, open the guide on **Favourites**, and let new categories of the provider start hidden. A category the page has not
  shown before is marked **New**.
- **Numbers only for favourites**: the favourites are 1, 2, 3… in their order, the digits of the remote go to them, and no other channel
  shows a number. A new favourite gets the last number. Radio stations count on their own: the digits go to them while one plays.
- The TV leaves hidden categories and channels out everywhere: the tabs, **All channels**, Up/Down and the channel numbers (which
  count again from 1; without the title channels, the radio stations come after the TV channels, so there are no gaps).
  Changes show when you press Back on the code screen, or the next time Live TV opens.

- **Parental PIN** (under **Options**): set four digits, then the lock button next to a category of **Channels**, **Movies** or **Series**
  locks it. On the TV a locked category shows a lock; opening it, playing one of its channels or opening its Replay asks for the PIN
  on a keypad (the arrows and OK, or the remote's digits). Once given, the PIN holds until Live TV closes. Up/Down and the channel Live TV
  starts on skip locked channels, and the search leaves locked films and series out. Five wrong PINs in a row make the TV wait a minute, and each further wrong one another minute.
  Only a salted hash of the PIN is stored. **Manage channels and VOD**, which can remove the PIN and unlock categories, asks for the PIN
  too (from Live TV on the TV; the manager app's entry for it says so and does not open). It is a lock for children, not a security
  boundary: whoever has a shell on the TV, or the manager app, can still switch Live TV off or **Remove the playlist** (which deletes the
  PIN), and the page of the TV does the locking, so other software on the TV can still read locked channels
  ([Security](security.md#live-tv)).

The page answers only on your network, after the code, for **15 minutes**; three minutes before the end it offers
**Add 5 minutes** (as often as needed, up to two hours ahead). Five wrong codes close it. Closing the code screen on the TV does
not: the page ends when its time is up. What you hide is stored on the TV (`manage.json` in Live TV's folder) and goes away with
**Remove the playlist**.

## Films, series and radio (Xtream Codes)

When the playlist address is an Xtream Codes one (`…/get.php?username=…&password=…`), Live TV reads the account from the same server's
`player_api.php` instead of the M3U:

- **Live channels** come from the API. Its answer holds only the live channels, while the M3U of many accounts also lists every film and
  episode (tens of thousands of lines, which can time out on the TV). Channels keep the key they have in the M3U, so favourites and
  recent channels stay. When the API does not answer, the M3U is read as before.
- **Radio**: stations of the account (and of any playlist that marks them `radio="true"`) are under **Radio** in the menu. A station
  keeps its banner on screen, and Up/Down steps through stations only (TV channels step through TV channels only).
- **Movies** and **Series** are in the menu too, each with the provider's categories; **OK** opens a category, then a film plays, or a
  series lists its seasons (one OK further, a season's episodes; a series of one season lists its episodes at once). **Back**
  goes up a level. Films and series show as posters, with the title, the year,
  the genre, the length and the plot of the selected one above them, over its wide picture when the provider has one. Nothing is
  read until Movies, Series or a category is opened, and an answer is kept for half an hour (the list of every film or series, which a search reads, for three
  minutes).

While a film or an episode plays:

| Key                            | Does                                                                        |
| ------------------------------ | --------------------------------------------------------------------------- |
| OK, Play/Pause                 | Pause / play (the banner stays while paused)                                |
| Left / Right, Rewind / Forward | Back 10 s / forward 30 s                                                    |
| Back, Stop                     | Back to the list it was chosen from; the live channel plays again behind it |
| Up / Down                      | Show the banner (time played and length)                                    |
| Yellow                         | Player menu: audio language, subtitles, sleep timer                         |

The place you left a film or an episode is kept on the TV (the last 60 titles); the list shows it as a badge, and **OK** then asks whether
to resume there or to start from the beginning. **Continue watching**, at the top of **Movies** and of **Series**, lists what was left
half-way, the latest first. A film watched past 95% counts as seen and leaves it. A series has one entry, at the episode you are at; when
that one was seen to its end the entry moves on to the next episode, and after the last one it goes. **Blue**, or Options, takes a title
out of the list (its place is forgotten too).

**Favourite films and series.** **Green** on a film or a series (or on one of its seasons or episodes) adds it to **Favourites**, under
Continue watching, or takes it out again. They are kept on the TV, apart from the favourite channels.

**Next episode.** When an episode ends, also one that was opened from Continue watching, the next one (the next season after the last episode of one) starts after a
10-second countdown: **OK** starts it at once, **Back** stops and goes back to the list.

**Replay.** When the provider keeps past programmes of a channel (`tv_archive` in the Xtream account; the guide shows a **Replay** badge),
**Blue** on that channel in the guide lists them, newest first, for as many days as the server keeps (at most 400 programmes). **OK** plays one like a film (pause,
seek where the server allows it); **Back** returns to the list, then to the channels. The programmes come from the server
(`get_simple_data_table`), not from the XMLTV guide, and the address asked for is the server's `timeshift` one, in the server's own time.
The TV plays films in the formats its own player knows (MP4 almost always, MKV on most models).

To read the M3U of an Xtream address anyway (no films, series or API), set it from a shell with `"xtream": false`:

```sh
curl -X POST localhost:8765/api/live/settings -d '{"playlistUrl":"http://...","xtream":false}'
```

## Turning it off

Live TV is optional. In the manager app, **Live TV** > **Show Live TV** switches it on and off. Off hides it everywhere: the Live TV button and tile in
the launcher, **Live TV** in the Inputs list, and the Guide key takeover (below). LG's own player and guide are used as before.
The playlist and your favourites are kept, so switching it on again brings them back.

LG's own Live TV (the antenna or cable tuner) has its own switch next to it: **Live TV** > **Show LG's own Live TV**. It is on by default. Off
removes the **TV · Tuner** entry from the Inputs list and the Input key list and the **TV** button from the buttons Customise offers, which suits a TV
that only plays a playlist or external boxes. The two switches are independent, so you can show both, one of them, or neither.

## Keys

| Key                  | Watching                                                                                                                                                                                                                                                                                                                                                                           | In the guide (OK)                                                                                                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Up / Down, CH+ / CH- | Next / previous channel of the category it was chosen in (in **Favourites**: the next favourite)                                                                                                                                                                                                                                                                                   | Move; CH+ / CH- page                                                                                                                                                                            |
| Left / Right         | The [programmes of the channel](#the-channel-banner)                                                                                                                                                                                                                                                                                                                               | Left: one level up, to the [categories and the menu](#finding-your-way-in-the-guide); between posters the previous / next one; in the [time grid](#the-time-grid) the previous / next programme |
| Digits               | Jump to a channel number (playlist order, or [only favourites](#managing-what-shows-from-a-phone-or-computer)); 0 on its own: the channel watched before                                                                                                                                                                                                                           | Same                                                                                                                                                                                            |
| OK                   | Open the guide (on a past programme chosen in the banner: Replay)                                                                                                                                                                                                                                                                                                                  | Play the channel (the one already on goes on without loading again; in the time grid, a past programme with Replay plays again)                                                                 |
| Guide                | Open the [time grid](#the-time-grid)                                                                                                                                                                                                                                                                                                                                               | Close the guide                                                                                                                                                                                 |
| Green                | Add / remove favourite                                                                                                                                                                                                                                                                                                                                                             | Add / remove favourite                                                                                                                                                                          |
| Yellow               | Player menu (the rows that apply, in this order: audio language, subtitles, quality, favourite, sleep timer, previous channel, TV guide (the time grid), manage channels and VOD, statistics); the first three and the sleep timer open a list of what there is, with a tick on the one in use. A film or an episode has audio language, subtitles, favourite and sleep timer only | Options: favourite, Replay, filters (a series: all episodes; a film or series: remove from Continue watching)                                                                                   |
| Blue                 | Statistics                                                                                                                                                                                                                                                                                                                                                                         | Replay of the channel, when its server keeps one; a film or series: remove it from Continue watching                                                                                            |
| Red                  |                                                                                                                                                                                                                                                                                                                                                                                    | [Search](#search) everything (the TV's keyboard)                                                                                                                                                |
| Back                 | Open the guide on the channels; twice in a row: return to the launcher (the Home key does it at once)                                                                                                                                                                                                                                                                              | Clear filters and search, bring the time grid back to now, then one level up: the categories, the menu, and out of the guide                                                                    |

The colour keys that do something are shown at the bottom right, at the same place on every page of the guide, each with its coloured frame.
While watching they are in the banner, where Yellow also says whether there is an audio language or subtitles to choose.
In the menu and the categories only Red does something.

Left alone for 20 seconds, the menu, the categories, the channel list and the time grid close on the channel that plays. Films, series,
a search and a replay stay open.

On Home, the row of pages at the bottom (Home, Live TV, ...) can also be reached without the colour keys: press Down from the last row of
tiles, move with Left and Right, and OK turns to that page; Up or Back returns to the tiles (a row at the top of the screen is left with Down).
The Magic Remote pointer highlights a page it hovers over and turns to it on a click.

**Sleep timer.** The Yellow menu also has **Sleep timer** (15, 30, 60, 90 or 120 minutes, then off). A minute before
the end a message counts down, and any key switches the timer off (the TV stays on); at the end the TV turns off (a full power-off, as the manager's power button).
Closing Live TV stops the timer.

**Audio language and subtitles.** When a channel, film or episode carries more than one audio language, or subtitles, the Yellow menu shows
**Audio language** and **Subtitles**; OK steps to the next one (subtitles go Off, then each track, then Off again). The choice is kept and
picked again on the next film or channel that has the same language. Subtitles come from two places: the stream's own text tracks
(HLS), or the tracks inside the file of a film or an episode (MKV). The TV's player does not hand the second kind to the page; it draws
them itself on its own layer, so Live TV asks the service, which switches them on the film's media pipeline (`com.webos.media`
`selectTrack` and `setSubtitleEnable`, as the launcher). Their list is read while the film loads, or from the player's log. Two tracks of
one language (often the forced lines, then every line) are shown as **French 1** and **French 2**. Subtitles burned into the picture
cannot be chosen.

### Finding your way in the guide

The guide has three levels, from left to right. **Left** or **Back** goes up one, **Right** or **OK** goes into what is selected:

1. **The menu**: **Live TV** (the list of channels), **TV guide** (the [time grid](#the-time-grid)), **Movies**, **Series** and **Radio**
   (those you have, see [Films, series and radio](#films-series-and-radio-xtream-codes)), **Search** and **Manage your content**. Back
   here closes the guide.
2. **The categories**. For Live TV: **Favourites** and **Recent** (when there are any), **All channels**, then the categories of your
   playlist with their number of channels. Radio has the same with only stations, and radio stations are left out of Live TV. Movies and
   Series have the provider's categories, with **Continue watching** on top when something was left half-way. What is in the category
   shows beside it as you move.
3. **The content**: channels, films, or a series, its seasons and its episodes. OK plays, or opens a series or a season.

OK while watching opens the guide on the content, at the channel that plays.

The number, the logo, the name and what is on (with how far it is) are shown for each channel, and a badge when it has
[Replay](#films-series-and-radio-xtream-codes). **Options** (Yellow) make the channel a favourite, move it (in Favourites), open its Replay, and narrow the list by
country, language and quality when the playlist names them (for example `NL`, `EN`, `HD`).

The guide opens on the category you last chose a channel from (in **All channels** you
stay in **All channels**), or on the channel's category when that one does not hold the playing channel.

### Search

**Red** anywhere in the guide, or **Search** in the menu, looks through everything: channels, the programme guide, and (with an Xtream
account) films and series. Type on the TV's keyboard; what is found shows while you type, per kind, on the left with its number:

- **The cast** of the selected film or series shows above the posters: the director (the creator of a series), then the actors. **Up** from the
  first row goes into it, **Left** / **Right** move, **OK** lists the films and series of the account with that person, **Back** or **Down**
  returns. The provider gives names only. With a key of [The Movie Database](https://www.themoviedb.org/settings/api) (TMDB; free, entered on
  the phone page under **Options**) there are photos and roles too. The TV then asks TMDB for the title or its TMDB id, or for the person,
  and nothing else; the key stays on the TV and is removed with the playlist. Without a key TMDB is never asked. This product uses the TMDB API
  but is not endorsed or certified by TMDB.
- **Channels** and **Radio**: every word is in the name, the category, the country or the language. Names that start with it come first.
- **Programmes**: what is on now or later, by its title, in order of time (at most 100). The channels that share a guide count once. OK
  plays the channel, also when the programme is on later; a message then says when.
- **Movies** and **Series**: by title (at most 60 of each).
- **Actors and directors**: people by name; OK lists their films and series. Without a TMDB key only the names in the provider's list of series
  are known (its list of films has none).

Programmes, films and series are searched from two letters on. OK or Back closes the keyboard; then Up / Down choose a kind and Right or
OK goes into it. Back from a film or a series returns to the results, and Back from the results to where you were. Case and accents do not
matter. In a [Replay](#films-series-and-radio-xtream-codes) list, Red searches that list only.

### The channel banner

Changing channel shows a banner with the channel, what is on, how long it still takes, what comes next and the time. **Left / Right**
while watching add the programmes around it, with a description, and go through them; **OK** on a past one plays it again when the
channel has [Replay](#films-series-and-radio-xtream-codes), otherwise OK opens the guide. The banner leaves by itself after
a few seconds. The programmes of the two channels above and below are read ahead (from the TV's own service, not from your provider), so
Up and Down show a complete banner at once.

**0** on its own, or **Previous channel** in the player menu, goes back to the channel you watched before (one that played for a few seconds).

### The time grid

**TV guide** in the menu, the Guide key and **TV guide** in the player menu (Yellow while watching) open a grid with the channels down and
the hours across. The channel that plays goes on in the corner.

- **Up / Down** change the channel at the same hour, **Left / Right** go to the previous or next programme and scroll the hours. A red
  line marks now. The top shows the title, the time and the description of the selected programme.
- **OK** plays the channel. On a past programme of a channel with [Replay](#films-series-and-radio-xtream-codes) it plays that
  programme, and **Back** returns to the grid.
- **Back** goes to now first when you have scrolled away from it, then to the categories (Left and Right move through the hours here).

The grid shows what the TV keeps of the XMLTV guide: up to 36 hours ahead, and what was on from an hour before the guide was last read (a day
before it for a channel with Replay). Older programmes are in the channel's **Replay** list (Blue). Radio, Movies, Series and a Replay list are always lists.

### The Guide button

By default the remote's Guide button belongs to LG. In the manager app, **Live TV** > **Learn the Guide key** records the
button's code (it is also in **Input key**, and it is always there, whichever of the two guides below you use); afterwards it opens a
guide over whatever is running, and closes it again when that guide is open. **Clear** gives LG's guide back. The button is only taken
over while a code is learned and a guide is on: the **TV guide (LG tuner)** add-on below, when it is installed and switched on, else the
Live TV guide of your playlist. The two guides are independent (neither needs the other) and share the same guide page. It uses the same
hook as the [Input key](input-key.md).

### A guide for LG's own tuner

Live TV is for your own playlist. If you watch the TV's antenna or cable tuner, the **TV guide (LG tuner)** add-on (manager > Add-ons > Get more)
is a guide for it: a page next to Home, on its own colour button, with the channels of the tuner, what is on now and next, and the schedule of the
channel you select, read from the data LG's own guide uses (which is slow to open on some budget TVs). **OK** on a channel opens LG's Live TV on
it. It has the look of the Live TV guide because it is the same code, built a second time; it works on its own, with Live TV (IPTV) switched off
and with no playlist, and the two do not know of each other. Nothing is read until you open it. The idea and the first version are from
@Tech-Dex (pull request 144, issue 126). How the code is shared: [Add-ons](development/addons.md).

## With the pointer

The Magic Remote's pointer works on every Live TV screen, with the same actions as the keys:

- **Watching:** a click opens the guide, the wheel changes channel, holding a click opens the player menu, and moving the pointer shows what is on.
- **Guide:** pointing at a channel or a poster selects it, a click plays it, the wheel scrolls, a click on the title at the top goes up one
  level, a click on a category or a row of the menu opens it, and holding a click on a channel adds or removes it from the favourites.
- **Time grid:** pointing at a programme selects it, a click on it does what OK does, a click on the channel's name plays the channel.
- **Options and the player menu:** pointing selects a row, a click uses it (on a filter it steps to the next value), and a click outside closes the panel.

## How it plays

- The TV's own player plays **HLS** (`.m3u8`).
- Stepping through channels with Up/Down starts the new channel only when the keys have paused for 180 ms. Channels you skip
  are never requested from your provider, which matters for accounts that allow one connection.
- A channel that only played with a later try (another way to open its address, or another of its streams) starts with that one the next
  time, instead of waiting for the first tries to fail again. The TV remembers this per channel, without the address.
- The player uses one video element for the whole session instead of creating one per channel.
- The guide (XMLTV) is refreshed every six hours (and checked shortly after the service starts), and keeps 36 hours, plus the last day of the channels with Replay.
- The guide address can be an `.xml` or `.xml.gz` file. When the field is empty, the address in the playlist (`url-tvg` or
  `x-tvg-url`) is used; for an Xtream playlist (`…/get.php?username=…&password=…`) it is the provider's `xmltv.php` on the same server.
- A playlist channel gets its programmes from the guide channel with the same `tvg-id`. When there is none, the channel's name is
  compared with the guide channel's names, ignoring case, accents, a leading country code (`PL:`, `NL|`), quality words (`HD`, `FHD`, `4K`)
  and punctuation, so `PL: TVP 1 HD` matches `TVP 1`.
- An Xtream link ending in `.ts` (`…/live/<user>/<password>/<id>.ts`) is played as it is first. The provider's HLS (`.m3u8`) and a
  `.ts` marked as HLS are tried after it, because on webOS 5 and 6 they can stall for 15 seconds before the next try starts.
- When a playlist lists the same channel in several qualities (for example `HD` and `SD`), they are merged into one channel with
  several streams. If one does not start, the next is tried; a stream that stalls is reloaded once.
- When a channel does not play, the screen says why: the server refused it, the stream is gone, it needs DRM, it is not video, or
  it is too slow.
- **Statistics** (Blue) show the resolution, buffer, dropped frames and which stream is playing.

There is no recording, and no pause on live channels (films and episodes have pause and seeking).

## Addresses on the TV itself

The playlist, the guide, a portal and every redirect of theirs must be somewhere else than the TV. `localhost`, `127.0.0.1`, the
TV's own network address and a name that points at one of them are refused, also by the check of a channel that does not play and
for the stream address a portal answers with. A proxy or tuner server therefore has to run on another machine.

## Where it is stored

The playlist address, which usually contains an access key, is stored only on the TV, in
`/media/developer/cleanyourtv/live/`, readable by root only. To clear it:

```sh
curl -X POST localhost:8765/api/live/reset
```

Favourites, recent channels and the failed-channel list are stored in `state.json` in the same folder; what is hidden or locked, and the
hash of the parental PIN, in `manage.json`. Places in films, Continue watching, favourite films and series, the chosen languages
and the way each channel last played are kept by the page itself (its browser storage on the TV).
