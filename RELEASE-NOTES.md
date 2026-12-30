## A new Live TV, and a new theme

Live TV has a new guide, a time grid, one search for everything, and favourites you can put in your own order. Most of it was designed and built by **Nadir Bakkali ([@BKNadir](https://github.com/BKNadir))**. Thank you!

![The time grid: channels down, hours across, the picture in the corner](https://raw.githubusercontent.com/lasharor/cleanyourtv-WebOS/main/docs/screenshots/live.jpg)

### Finding something to watch

- **A guide from left to right**: the menu, the categories with their number of channels, then the channels. **Left** goes up a level, **Right** or **OK** goes in. Radio stations have their own place in the menu (pull request 361).
- **A time grid** (the Guide key, or TV guide in the menu): channels down, hours across, a line at now, and the channel you watch in the corner (361).
- **It follows your theme**: colours, focus ring, typeface, corners and speed. The panels are flat, which is lighter for the TV (361).

![The guide: the categories, and the channels with what is on](https://raw.githubusercontent.com/lasharor/cleanyourtv-WebOS/main/docs/screenshots/release-live-guide.jpg)

### One search for everything

- Press **Red** in the guide and type: channels, programmes that are on now or later, radio stations and, with an Xtream account, films and series, each with its number of results (363).
- **Much less memory** for a search in a big film list: 105 MB at most instead of 405 MB for 110,000 made-up films, measured on a computer with the Node.js version of webOS 5 and 6 (363).

![Search: the programmes found, in order of time](https://raw.githubusercontent.com/lasharor/cleanyourtv-WebOS/main/docs/screenshots/release-live-search.jpg)

### While you watch

- **Left** and **Right** open the programmes of the channel in the banner, with a description. The colour keys that do something are shown there too (361).
- **Yellow** opens the new options: audio language, subtitles, quality, sleep timer and more, with icons and the current choice beside each (361, 362).
- **0** on its own goes back to the channel you watched before (361).
- **A channel that only plays when it is opened another way** now starts that way at once, instead of failing first each time. The TV remembers it for a day (361).

![The banner with the programmes of the channel](https://raw.githubusercontent.com/lasharor/cleanyourtv-WebOS/main/docs/screenshots/release-live-banner.jpg)

![The options while watching](https://raw.githubusercontent.com/lasharor/cleanyourtv-WebOS/main/docs/screenshots/release-live-options.jpg)

### Favourites in your order

- **Move a favourite** on the TV (Favourites > Yellow > **Move**) or on the phone page, in the new **Favourites** tab (364).
- **Numbers only for favourites**, off by default: your favourites are 1, 2, 3… and the digits of the remote go to them (364).
- **Leave out the channels that are only a title**, such as `=== SPORT ===`, off by default. The phone page lists which ones it found (364).

The last two are on the phone page (Yellow while watching > **Manage channels and VOD**), under **Options**.

### Films and series (Xtream accounts)

- **Posters across the whole screen**, with the plot, the year and the length of the selected title above them (361).
- **Favourite films and series**: press **Green** on a title (366).
- **Continue watching** has one entry per series, which moves on to the next episode. **Blue** takes a title out (366).
- **OK** still goes on where you stopped. **Start from the beginning** is new, under Yellow (366).
- Subtitles of a film are also found while another player on the TV is open (366).

![Films as posters, with the selected one above](https://raw.githubusercontent.com/lasharor/cleanyourtv-WebOS/main/docs/screenshots/release-live-films.jpg)

### A new theme: Modern

Deep blue and violet glass, a glass dock at the bottom and places for cards. Choose it under **Customise** > **Theme** (362, by [@BKNadir](https://github.com/BKNadir)).

![Home with the Modern theme](https://raw.githubusercontent.com/lasharor/cleanyourtv-WebOS/main/docs/screenshots/release-modern.jpg)

### Fixed on Home

Both by **[@Molier](https://github.com/Molier)**, who measured them on an OLED55G45LW (webOS 24). Thank you!

- **The clock is right sooner** when you come back to Home (356).
- **The app grid no longer opens slower the longer Home is up** with a theme that has scenes: an extra full-screen layer stayed behind each time the scenes changed (355).

### Good to know

- **Left and Right in the guide** used to change the tab. They now go between the menu, the categories and the channels.
- **Search always looks everywhere.** Searching only the category you are in is gone.
- The TV guide add-on for LG's own tuner has the same new look. Update it to 1.0.7 under **Add-ons**.
- The new texts were translated with the help of AI. If one reads wrongly in your language, please tell us.

### Not yet tried on a real TV

@BKNadir tried an earlier build of the new Live TV on an OLED C2. The version in this release was changed after that and was tested automatically and in a browser, not on a TV. webOS 5 and 6 were not tried. If something is odd, please open an issue and attach the Share log report.

The channels, programmes and films in the pictures are made up.
