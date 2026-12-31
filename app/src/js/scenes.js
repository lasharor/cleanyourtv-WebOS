/* ---------- Scenes and the glass clock (theme: effects.scenes "couch"/"custom", clock.style "glass", cards.style "glass") ----------
   After couch-tv (github.com/Seagey/couch-tv, MIT): five landscapes that take turns behind Home, a large glass clock (Antonio, its fill a
   blurred copy of the scene, a thin rim and a sheen), and in four scenes the scenery cut out of the photo and drawn over the clock, so
   the peaks stand in front of the digits. The files are shipped with the launcher (app/scene-*.jpg, scene-*-fg.webp,
   scene-*-glass.jpg, antonio.woff2). Only the scene on screen and the next one are drawn (.ready); a swap is an opacity cross-fade.
   Glass cards (cards.style) are filled with the same blurred copy, placed where the card is, so no live blur is needed (the GPU is weak).
   Without scenes the glass clock stands alone with a white frosted fill.
   Custom scenes (effects.scenes "custom"): a theme brings its own images; they are served by the helper at /api/theme/scene/<id>/<file>.
   Per-scene clock and date position are set as CSS variables on each scene element; .s-custom in home.css reads them.
   Day and evening: the launcher works out whether the sun is down (daynight.js) and says so in the request, so an add-on can answer
   with photos of the evening instead of photos of the day. It asks again as soon as the sun goes down or comes up. The photos of such
   an add-on are not dimmed after 10 pm (body.nightpix), because an evening photo is already an evening photo.
   Where the TV is comes from a weather card, or from the city this TV's time zone names, which the service looks up with the same
   search the weather card uses. Nothing of this needs Home Assistant.
   Following the sun (effects.sceneSun): the five landscapes are not shown in turn but by the part of the day they belong to, Dawn in
   the morning twilight, Waterline and Fog through the day, Golden hour in the evening and Night after dark; the ones of the part it is
   now still take turns among themselves. After couch-tv's "Follow the sun" (MIT).
   Scenes of an add-on (with the couch scenes): an add-on that provides "scenes" (the Seasons add-on, helper/scenes.js) can bring other
   photos for the couch scenes. The launcher asks POST /api/scenes {cc} (the TV's country) when the theme starts the couch scenes and
   every 30 minutes; a list comes back only when such an add-on runs, and then its photos take the place of the five landscapes, drawn
   as custom scenes (no cut-out, a darker shade at the top) with the photographer in the bottom corner. Without one nothing changes. */
var SCENES = (function () {
  /* part: which part of the day each landscape belongs to, for a theme that follows the sun (effects.sceneSun) */
  var COUCH = [
    { id: 'night', fg: true, part: 'dark' },
    { id: 'golden', fg: true, part: 'evening' },
    { id: 'water', fg: false, water: 0.55, part: 'day' } /* the clock sits on the water: under the line a blurred reflection */,
    { id: 'fog', fg: true, part: 'day' },
    { id: 'dawn', fg: true, part: 'dawn' },
  ];
  var sunScenes = false /* the theme's effects.sceneSun: the landscape follows the sun */,
    wxScenes = false /* the theme's effects.sceneWeather: the weather falls over the scene */,
    wasDark = null /* whether the sun was down when the add-on was last asked */,
    addonLib = null /* the scenes of an add-on, as custom scenes, or null */,
    addonKey = '',
    addonAt = 0,
    lastTh = null;
  /* the TV's country (its country setting, else the region of its language): an add-on can choose its scenes by it */
  function country() {
    var c = '';
    try {
      var w = window.webOSSystem && window.webOSSystem.country ? window.webOSSystem : window.PalmSystem;
      var j = w && w.country ? (typeof w.country === 'string' ? JSON.parse(w.country) : w.country) : null;
      c = (j && (j.smartServiceCountry || j.country)) || '';
    } catch (e) {}
    if (!c) {
      var m = /[-_]([A-Za-z]{2,3})$/.exec((window.webOSSystem && window.webOSSystem.locale) || navigator.language || '');
      c = m ? m[1] : '';
    }
    return String(c).toUpperCase();
  }
  /* The weather over the scene (effects.sceneWeather): rain, drizzle, snow, fog or a thunderstorm falls over the photo while the
     weather says so (weatherfx.js). The weather is the one a weather card already shows; with no card the launcher asks the service
     for the weather of the place the TV stands, when it knows one.
     where the TV is, for the sun's own hours: the place of a weather card, else the city this TV's time zone names, asked of the
     service once (it has the same search the weather card uses). {lat: NaN, lon: NaN} while neither is known: the clock decides. */
  var zonePlace = null,
    zoneAsked = false;
  function place() {
    var p = typeof wxPlace === 'function' ? wxPlace() : null;
    if (p) return p;
    if (!zonePlace) askZone();
    return zonePlace || { lat: NaN, lon: NaN };
  }
  function askZone() {
    if (zoneAsked) return;
    var c = zoneCity();
    if (!c) return;
    zoneAsked = true;
    api('/api/scenes/place', { q: c }).then(
      function (r) {
        if (!r || !r.place || !isFinite(r.place.lat) || !isFinite(r.place.lon)) return;
        zonePlace = { lat: r.place.lat, lon: r.place.lon };
        /* the first scene was chosen while only the clock was known, which has the sun up from 6 am: now that the place is here,
           the hour is asked again. Before sunrise in winter that is the difference between a sunlit photo and one of the evening. */
        if (on) {
          askAddon(true);
          weatherFx();
          if (lastTh && lastTh.scenes && lastTh.scenes.sun) show(nextFrom(cur));
        }
      },
      function () {
        zoneAsked = false; /* no network yet: asked again at the next tick */
      }
    );
  }
  /* is the sun down? (daynight.js: the weather of the place of a weather card, else the sun from its coordinates, else the clock) */
  function night() {
    return nightNow({ date: new Date(), weatherDay: weatherDay(WX_LAST), lat: place().lat, lon: place().lon });
  }
  /* the weather to draw over the scene, '' for none. The weather card's own weather is used when there is one; with no card the
     service is asked for the weather of the place the TV stands (wthFor keeps it for ten minutes), the same place the sun is worked
     out from. Nothing of this needs Home Assistant. */
  function fxNow() {
    if (!on || !wxScenes) return '';
    if (!WX_LAST || !WX_LAST.now) {
      var p = place();
      if (typeof wthFor === 'function' && isFinite(p.lat) && isFinite(p.lon)) wthFor({ lat: p.lat, lon: p.lon });
      return '';
    }
    return WEATHERFX.fxFor(WX_LAST.now.code);
  }
  function weatherFx() {
    try {
      WEATHERFX.set(fxNow());
    } catch (e) {}
  }
  /* the scenes of an add-on: asked when the couch scenes start and every 30 minutes (sooner while an add-on has none ready yet), and
     again as soon as the sun goes down or comes up, so photos of the evening take the place of the photos of the day */
  function askAddon(force) {
    if (!force && Date.now() - addonAt < (addonKey === 'none' ? 60000 : 1800000)) return;
    addonAt = Date.now();
    api('/api/scenes', { cc: country(), day: !night() }).then(
      function (r) {
        var l =
          r && r.addon && r.scenes && r.scenes.length
            ? r.scenes.map(function (x) {
                return {
                  id: 'x-' + x.id,
                  image: r.addon + '/' + x.id + '/image',
                  glass: r.addon + '/' + x.id + '/glass',
                  credit: x.credit || '',
                  darkSky: !!x.darkSky,
                  addon: true,
                };
              })
            : null;
        /* an add-on's photos of the evening carry the hour themselves, so the scene is not dimmed on top of them */
        document.body.classList.toggle('nightpix', !!l && night());
        var k = l ? JSON.stringify(l) : 'none';
        if (k === addonKey) return;
        addonKey = k;
        addonLib = l;
        if (lastTh) apply(lastTh);
      },
      function () {}
    );
  }
  /* the photographer of a scene of an add-on, in the bottom corner (as Wallpapers does for an Unsplash photo) */
  function credit(s) {
    var c = $('scredit');
    if (!c) {
      c = document.createElement('div');
      c.id = 'scredit';
      $('homepage').appendChild(c);
    }
    c.textContent = on && s && s.credit ? t('Photo: %s').replace('%s', s.credit) : '';
    c.style.display = c.textContent ? 'block' : 'none';
  }
  var lib = COUCH /* active scene list */,
    custom = false /* whether lib comes from the theme */,
    customBase = ''; /* URL prefix for custom scene images */
  var FROST_W = 480,
    FROST_H = 270; /* the size the frosted backdrop is drawn at (drawFrost) */
  var box = null,
    frost = null,
    solo = null,
    els = [],
    cur = 0,
    timer = 0,
    sceneAge = 0 /* seconds the scene has been on */,
    shownHm = '',
    on = false,
    secs = 20,
    fontIn = false;
  function glassOn() {
    return document.body.getAttribute('data-cstyle') === 'glass';
  }
  function cardsGlass() {
    return document.body.getAttribute('data-cards') === 'glass';
  }
  /* the time for the glass clock: as the clock shows it, without AM/PM (the digits are the picture) */
  function hm() {
    return timeText()
      .replace(/\s*[AaPp]\.?\s?[Mm]\.?/, '')
      .trim();
  }
  /* destroy the scenes DOM so build() recreates it with the new lib */
  function reset() {
    if (box) {
      if (box.parentNode) box.parentNode.removeChild(box);
      box = null;
      if (frost && frost.parentNode) frost.parentNode.removeChild(frost); /* build() makes a new one */
      frost = null;
      els = [];
      cur = 0;
    }
  }
  function build() {
    if (box) return;
    box = document.createElement('div');
    box.id = 'scenes';
    els = lib.map(function (s) {
      var el = document.createElement('div');
      el.className = 'scene ' + (custom ? 's-custom' + (s.addon ? ' s-addon' : '') : 's-' + s.id);
      el.innerHTML =
        '<img class="sbg" alt=""><div class="shade"></div><div class="gclock"></div>' +
        (s.water ? '<div class="gclock under"></div>' : '') +
        (s.fg || s.front ? '<img class="fg" alt="">' : '') +
        '<div class="late"></div>';
      box.appendChild(el);
      return el;
    });
    document.body.insertBefore(box, document.body.firstChild);
    /* frosted glass behind the app grid (cards.style glass): the blurred scene instead of the dark layer */
    frost = document.createElement('canvas');
    frost.width = FROST_W;
    frost.height = FROST_H;
    frost.id = 'sglass';
    $('view').parentNode.insertBefore(frost, $('view')); /* #view is inside #homepage, not the body */
  }
  function fillOf(s) {
    if (!s) return '';
    if (custom) return 'url("' + customBase + s.glass + '")';
    return 'url("scene-' + s.id + '-glass.jpg")';
  }
  /* the digits, and the fill placed so the blurred scene lines up with the screen behind them */
  function drawClock(el, s, text) {
    var cs = el.querySelectorAll('.gclock');
    for (var k = 0; k < cs.length; k++) {
      var c = cs[k];
      c.innerHTML = '<span class="fill"></span><span class="sheen"></span><span class="rim"></span>';
      for (var j = 0; j < 3; j++) c.childNodes[j].textContent = text;
      var f = c.firstChild;
      if (s) {
        f.style.backgroundImage = fillOf(s);
        f.style.backgroundPosition = -(c.offsetLeft + f.offsetLeft) + 'px ' + -(c.offsetTop + f.offsetTop) + 'px';
      }
    }
    if (s && s.water && cs.length > 1) {
      /* above the waterline sharp, below it the reflection; the clips reach past the box on the open sides */
      var line = 1080 * s.water - cs[0].offsetTop,
        out = '-50%';
      cs[0].style.clipPath = 'inset(' + out + ' ' + out + ' ' + (cs[0].offsetHeight - line) + 'px ' + out + ')';
      cs[1].style.clipPath = 'inset(' + line + 'px ' + out + ' ' + out + ' ' + out + ')';
    }
  }
  function setCssVars(el, s) {
    /* per-scene clock/date position for custom scenes; .s-custom reads these */
    el.style.setProperty('--scene-clock-top', (s.clock && s.clock.top != null ? s.clock.top : 150) + 'px');
    el.style.setProperty('--scene-clock-size', (s.clock && s.clock.size != null ? s.clock.size : 400) + 'px');
    el.style.setProperty('--scene-date-top', (s.date && s.date.top != null ? s.date.top : 96) + 'px');
  }
  function ready(i) {
    var s = lib[i],
      el = els[i];
    if (!el.classList.contains('ready')) {
      if (custom) {
        el.querySelector('.sbg').src = customBase + s.image;
        if (s.front) el.querySelector('.fg').src = customBase + s.front;
        setCssVars(el, s);
      } else {
        el.querySelector('.sbg').src = 'scene-' + s.id + '.jpg';
        if (s.fg) el.querySelector('.fg').src = 'scene-' + s.id + '-fg.webp';
      }
      el.classList.add('ready');
    }
    if (glassOn()) drawClock(el, s, shownHm || hm());
    else {
      var cs = el.querySelectorAll('.gclock');
      for (var k = 0; k < cs.length; k++) cs[k].textContent = '';
    }
  }
  function sceneClass(id) {
    var b = document.body;
    lib.forEach(function (s) {
      b.classList.remove('scene-' + s.id);
    });
    b.classList.remove('scene-custom');
    b.classList.remove('scene-dark-sky');
    if (id) {
      b.classList.add(custom ? 'scene-custom' : 'scene-' + id);
      if (lib[cur] && lib[cur].darkSky) b.classList.add('scene-dark-sky');
    }
  }
  function show(i) {
    var prev = cur;
    cur = i;
    ready(i);
    els[i].classList.add('on');
    if (prev !== i) els[prev].classList.remove('on');
    /* the date moves with the clock and the glass of the cards follows the scene, halfway through the fade */
    setTimeout(function () {
      sceneClass(lib[cur].id);
      credit(lib[cur]);
      if (custom) {
        var s = lib[cur];
        document.body.style.setProperty('--scene-date-top', (s.date && s.date.top != null ? s.date.top : 96) + 'px');
      }
      glassCards();
    }, 700);
    /* after the fade: the old scene is no longer drawn, the next one gets ready */
    setTimeout(function () {
      var next = nextFrom(cur);
      els.forEach(function (el, k) {
        if (k !== cur && k !== next) el.classList.remove('ready', 'on');
      });
      ready(next);
    }, 2000);
  }
  /* the scene after this one. With a theme that follows the sun, the landscapes of another part of the day are passed over, and the
     ones of this part take turns among themselves as they always did; nothing matches (a theme's own scenes, an add-on's photos,
     which follow the sun themselves) and they all take turns */
  function nextFrom(i) {
    if (sunScenes && lib === COUCH) {
      var want = dayPart({ date: new Date(), weatherDay: weatherDay(WX_LAST), lat: place().lat, lon: place().lon });
      var pool = [];
      for (var k = 0; k < lib.length; k++) if (lib[k].part === want) pool.push(k);
      if (pool.length) {
        for (var j = 0; j < pool.length; j++) if (pool[j] > i) return pool[j];
        return pool[0];
      }
    }
    return (i + 1) % lib.length;
  }
  /* a new full-screen photo costs a few frames, so the scene does not change while the arrow keys are in use: looked at every second */
  function arm() {
    clearInterval(timer);
    sceneAge = 0;
    if (on && !document.hidden)
      timer = setInterval(function () {
        if (++sceneAge < secs || (lastMove > 0 && performance.now() - lastMove < 3000)) return;
        sceneAge = 0;
        show(nextFrom(cur));
      }, 1000);
  }
  /* the theme decides: scenes on or off, how long each stays, the glass clock with or without them */
  function apply(th) {
    lastTh = th;
    var wantCouch = !!(th && th.scenes && th.scenes.set === 'couch');
    var wantCustom = !!(th && th.scenes && th.scenes.set === 'custom' && th.scenes.lib && th.scenes.lib.length);
    var want = wantCouch || wantCustom;
    secs = (th && th.scenes && th.scenes.secs) || 20;
    sunScenes = !!(th && th.scenes && th.scenes.sun);
    wxScenes = !!(th && th.scenes && th.scenes.weather);

    if (wantCouch) askAddon(false);
    var wantAddon = wantCouch && !!addonLib;
    /* rebuild the scene list when switching mode or theme */
    var newCustom = wantCustom || wantAddon;
    var newLib = wantCustom ? th.scenes.lib : wantAddon ? addonLib : COUCH;
    var libChanged =
      newCustom !== custom ||
      newLib.length !== lib.length ||
      newLib.some(function (s, i) {
        return s.id !== lib[i].id;
      });
    if (libChanged) {
      reset();
      lib = newLib;
      custom = newCustom;
      customBase = wantCustom ? API + '/api/theme/scene/' + th.scenes.id + '/' : wantAddon ? API + '/api/scenes/photo/' : '';
    }

    on = want;
    document.body.classList.toggle('scenes-on', want);
    if (want) {
      build();
      box.style.display = '';
      if (!els[cur].classList.contains('on')) show(cur);
      else ready(cur);
      sceneClass(lib[cur].id);
    } else {
      if (box) box.style.display = 'none';
      sceneClass('');
      credit(null);
    }
    soloClock();
    arm();
    glassCards();
    weatherFx();
  }
  /* the glass clock without scenes: one clock with a white frosted fill */
  function soloClock() {
    var want = glassOn() && !on;
    if (want && !solo) {
      solo = document.createElement('div');
      solo.id = 'gsolo';
      solo.innerHTML = '<div class="gclock"></div>';
      $('top').parentNode.insertBefore(solo, $('top'));
    }
    if (solo) {
      solo.style.display = want ? '' : 'none';
      if (want) drawClock(solo, null, shownHm || hm());
    }
  }
  /* the clock tick: the digits only change once a minute */
  function tick() {
    var h = new Date().getHours();
    document.body.classList.toggle('late', h >= 22 || h < 6);
    var dark = night();
    if (dark !== wasDark) {
      wasDark = dark;
      if (on && lastTh && lastTh.scenes && lastTh.scenes.set === 'couch') askAddon(true); /* other photos for the other half of the day */
    }
    if (on && sunScenes && lib === COUCH) {
      var want = nextFrom(cur);
      if (lib[cur].part !== lib[want].part) show(want); /* the sun moved on to another part of the day */
    }
    if (on && lastTh && lastTh.scenes && lastTh.scenes.set === 'couch') askAddon(false);
    weatherFx();
    if (!glassOn()) return;
    var x = hm();
    if (x === shownHm && fontIn) return;
    shownHm = x;
    if (on)
      els.forEach(function (el, i) {
        if (el.classList.contains('ready')) drawClock(el, lib[i], x);
      });
    if (solo && solo.style.display !== 'none') drawClock(solo, null, x);
  }
  /* the frosted scene behind the app grid, drawn small and stretched by the GPU: as a CSS background it was rastered at the screen's
     full resolution (4K on a TV with devicePixelRatio 2) each time the grid opened, which made it stutter. It is blurred already, so
     the small size does not show. Until the picture is there, or when it cannot be loaded, the dark tint alone is behind the grid. */
  function drawFrost(g) {
    var el = frost;
    if (!el || el._url === g || (!g && !el._url)) return;
    var cx = el.getContext('2d');
    if (!cx) return;
    el._url = g;
    function paint(im) {
      cx.clearRect(0, 0, FROST_W, FROST_H);
      if (im) cx.drawImage(im, 0, 0, FROST_W, FROST_H);
      var gr = cx.createLinearGradient(0, 0, 0, FROST_H);
      gr.addColorStop(0, 'rgba(16,14,26,0.34)');
      gr.addColorStop(1, 'rgba(16,14,26,0.46)');
      cx.fillStyle = gr;
      cx.fillRect(0, 0, FROST_W, FROST_H);
      el._painted = !!im;
    }
    if (!g) {
      cx.clearRect(0, 0, FROST_W, FROST_H);
      el._painted = false;
      return;
    }
    if (!el._painted) paint(null);
    var im = new Image();
    im.onload = function () {
      if (el === frost && el._url === g) paint(im);
    };
    im.onerror = function () {
      if (el !== frost || el._url !== g) return;
      paint(null);
      el._url = ''; /* the next call tries again */
    };
    im.src = g.slice(5, -2); /* fillOf gives url("...") */
  }
  /* glass cards: the blurred scene behind each card, lined up with the screen; without scenes the CSS gives a plain frosted panel */
  function glassCards() {
    var cards = $('cards');
    if (!cards) return;
    var els2 = cards.children,
      g = cardsGlass() && on ? fillOf(lib[cur]) : '';
    drawFrost(g);
    for (var i = 0; i < els2.length; i++) {
      var el = els2[i];
      if (!/\bcard-(weather|ha-|frame\b)/.test(el.className)) continue;
      /* a card page that draws its own panel (card-own) gets no blurred scene behind it */
      if (!g || /\bcard-own\b/.test(el.className)) {
        el.style.backgroundImage = '';
        el.style.backgroundSize = '';
        el.style.backgroundPosition = '';
        continue;
      }
      var r = el.getBoundingClientRect();
      /* dark enough for white text on a light scene too (a hazy sky, snow) */
      el.style.backgroundImage = 'linear-gradient(rgba(16,14,26,0.50),rgba(16,14,26,0.42)),' + g;
      el.style.backgroundSize = '100% 100%,1920px 1080px';
      el.style.backgroundPosition = '0 0,' + -Math.round(r.left) + 'px ' + -Math.round(r.top) + 'px';
    }
  }
  /* the clock's typeface must be in before the glass is measured */
  try {
    if (document.fonts && document.fonts.load)
      document.fonts.load('300 100px "CYTV Clock"').then(function () {
        fontIn = true;
        shownHm = '';
        tick();
        if (on) ready(cur);
      });
    else fontIn = true;
  } catch (e) {
    fontIn = true;
  }
  return {
    apply: apply,
    tick: tick,
    glassCards: glassCards,
    shown: function () {
      arm();
      glassCards();
      weatherFx();
      WEATHERFX.shown();
    },
    hidden: function () {
      clearInterval(timer);
      WEATHERFX.hidden();
    },
  };
})();
