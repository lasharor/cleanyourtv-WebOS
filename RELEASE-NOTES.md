## Live TV: Xtream Codes, films, series, radio and a fuller player

This release is mostly Live TV, contributed by **Nadir Bakkali ([@BKNadir](https://github.com/BKNadir))** in pull requests 297 and 298, who also tested it on an LG OLED C2 (webOS 22) with a real Xtream Codes account. Thank you.

### What your provider gave you

- **Xtream Codes accounts** (server, user name, password) are read through the provider's API instead of one huge M3U list. Channels, favourites and recents keep their keys, and the M3U is used when the API does not answer.
- **Stalker / Ministra portals with a MAC address** can be set up on the setup page. This has only been tried against a test portal, not a real one.
- **Manage your content** is a page for your phone or computer (Yellow menu, the manager app's Live TV screen, or right after the setup). Hide categories of channels, films and series, order the categories, hide or star single channels, and have new provider categories start hidden. A parental PIN can lock categories; it is a child lock, not a security boundary.

### Films, series and radio

- New **Radio**, **Movies** and **Series** tabs in the guide, with search that works where you are, seasons, pause, seeking, and resume from where you stopped.
- **Next episode** starts after a 10 second countdown, and **Continue watching** sits at the top of Movies and Series.
- **Replay** for channels whose provider keeps past programmes (Blue in the guide).

### A fuller player

- **Audio language** and **Subtitles**, including the subtitles inside an MKV film, which the TV's player draws itself. Your choice is remembered.
- A **sleep timer** (15 to 120 minutes) and colour-key hints in the guide and the banner.
- On webOS 5 and 6, which have no language-name support, tracks are now named in English from a built-in list (found by the Node 8 check on pull request 298).

### Other changes

- German, Italian and Swedish translations are at 100 percent (pull request 299).
- Live TV checks for the Node 8.12 and Chromium 68 rules were added (pull request 300).
- The Discord invite link was updated.

### Not yet tried on a real TV

Next episode, Continue watching and the parental PIN were tested in a headless browser only. A Stalker portal, radio stations on a real account, MKV films and webOS 5 and 6 were not tried on a TV. Please report anything odd in an issue, with the Share log report attached.

The picture format option from the first version of pull request 298 was left out on purpose: it needed a TV-wide picture setting, which CleanYourTV does not change.
