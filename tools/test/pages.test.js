// The pages that run on the TV (launcher, manager, picker, notification card): nothing newer than Chromium 68 (webOS 5), and fixes that
// must not come back.
const fs = require('fs'),
  path = require('path'),
  vm = require('vm');
const { root, ok, run } = require('./lib');

run(async () => {
  const cardsSource = fs.readFileSync(path.join(root, 'app', 'src', 'js', 'cards.js'), 'utf8');
  const mdiScripts = [];
  let mdiRedraws = 0;
  const mdiContext = {
    window: {},
    document: {
      createElement: tag => ({ tag }),
      head: { appendChild: script => mdiScripts.push(script) },
    },
    tickCards: () => mdiRedraws++,
    lineSvg: () => 'domain icon',
  };
  vm.runInNewContext(cardsSource.slice(cardsSource.indexOf('var HA_ICON'), cardsSource.indexOf("/* an entity's state")), mdiContext);
  const homePage = fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8');
  ok(!/<script[^>]+src=["']mdi-glyphs\.js/.test(homePage), 'the launcher does not load the MDI map at startup');
  mdiContext.haGlyph();
  ok(!mdiScripts.length, 'an entity without an icon does not request the MDI map');
  const pending = mdiContext.haGlyph('mdi:cat');
  mdiContext.haGlyph('mdi:water');
  ok(
    mdiScripts.length === 1 && mdiScripts[0].tag === 'script' && mdiScripts[0].src === 'mdi-glyphs.js',
    'concurrent icon lookups request the bundled map only once'
  );
  ok(mdiContext.haIcon('sensor', pending) === 'domain icon', 'the domain icon is shown while the map is loading');
  mdiContext.window.HA_MDI = { 'mdi:cat': 123 };
  mdiScripts[0].onload();
  ok(
    mdiRedraws === 1 && mdiContext.haIcon('sensor', mdiContext.haGlyph('mdi:cat')).indexOf('&#123;') >= 0,
    'loading the map redraws cards and makes the glyph available'
  );
  ok(mdiContext.haIcon('sensor', mdiContext.haGlyph('mdi:unknown')) === 'domain icon', 'unknown glyphs keep the domain icon');
  let dimmed = false,
    timer,
    delay,
    keydown;
  const idleContext = {
    document: {
      body: {
        classList: {
          add: () => {
            dimmed = true;
          },
          remove: () => {
            dimmed = false;
          },
        },
      },
      addEventListener: (event, fn) => {
        if (event === 'keydown') keydown = fn;
      },
    },
    setTimeout: (fn, ms) => {
      timer = fn;
      delay = ms;
      return 1;
    },
    clearTimeout: () => {
      timer = null;
    },
  };
  vm.runInNewContext(cardsSource.slice(cardsSource.indexOf('var cardsIdleMinutes'), cardsSource.indexOf('/* OLED care:')), idleContext);
  for (const minutes of [3, 5, 10]) {
    idleContext.setCardsIdleMinutes(minutes);
    ok(delay === minutes * 60000 && typeof timer === 'function', 'card dimming uses the selected delay');
  }
  timer();
  ok(dimmed, 'cards dim when the timer expires');
  idleContext.setCardsIdleMinutes(10);
  ok(dimmed, 'unchanged settings do not wake dimmed cards');
  keydown();
  ok(!dimmed && timer, 'a key press wakes cards and restarts the timer');
  idleContext.setCardsIdleMinutes(0);
  ok(!dimmed && !timer, 'switching off card dimming cancels the timer');
  const stackContext = { document: { documentElement: { dir: 'ltr' } } };
  vm.createContext(stackContext);
  vm.runInContext(
    cardsSource.slice(cardsSource.indexOf('function fitCardStacks'), cardsSource.indexOf('/* the clock tick: cards')),
    stackContext
  );
  const stackSlots = [150, 375, 600].map((top, index) => ({ id: 's' + index, stack: 'side', t: top + 'px', h: '209px' }));
  const stackCards = [392, 114, 114].map((height, index) => ({
    _slot: 's' + index,
    _stack: 'side',
    _card: { type: 'ha-entities' },
    offsetHeight: height,
    style: {},
    getAttribute: () => 'right',
  }));
  stackContext.fitCardStacks(stackCards, stackSlots);
  ok(
    stackCards.map(card => card.style.top).join(',') === '150px,558px,688px' && stackCards.every(card => card.style.transform === ''),
    'a tall card above two short cards keeps its size when the whole stack fits'
  );
  // Dim inactive cards: the timer ran on while Home was hidden (the TV in standby), so after switching the TV on the cards were dimmed until
  // a key was pressed. Home shown again or relaunched starts them bright, and the minutes count from then.
  {
    const cardsSrc = fs.readFileSync(path.join(root, 'app', 'src', 'js', 'cards.js'), 'utf8');
    const part = cardsSrc.slice(cardsSrc.indexOf('var cardsIdleMinutes'), cardsSrc.indexOf('/* OLED care'));
    const on = {},
      cls = {},
      timers = [];
    const sb = {
      document: {
        hidden: false,
        addEventListener: (n, f) => (on[n] = on[n] || []).push(f),
        body: { classList: { add: c => (cls[c] = true), remove: c => delete cls[c] } },
      },
      setTimeout: f => timers.push(f) && timers.length,
      clearTimeout: () => timers.splice(0),
    };
    vm.runInNewContext(part + ';setCardsIdleMinutes(3);', sb);
    timers.splice(0).forEach(f => f());
    ok(cls['cards-idle'], 'the cards dim after their idle minutes');
    sb.document.hidden = true;
    (on.visibilitychange || []).forEach(f => f());
    ok(cls['cards-idle'], 'Home hidden (standby) leaves them as they are');
    sb.document.hidden = false;
    (on.visibilitychange || []).forEach(f => f());
    ok(!cls['cards-idle'] && timers.length === 1, 'Home shown again (the TV switched on) shows the cards bright and counts again');
    timers.splice(0).forEach(f => f());
    (on.webOSRelaunch || []).forEach(f => f());
    ok(!cls['cards-idle'], 'a relaunch of Home (the Home key) does the same');
  }
  // webOS 26: after a wake the launcher is shown without the focus and asks the service for the remote (POST /api/refocus), twice at most
  {
    const inputSrc = fs.readFileSync(path.join(root, 'app', 'src', 'js', 'input.js'), 'utf8');
    const fn = inputSrc.slice(inputSrc.indexOf('var wakeTries'), inputSrc.indexOf("document.addEventListener('webOSRelaunch'"));
    const wake = async (focusAfter, hidden) => {
      const asked = [];
      let focus = false;
      const timers = [];
      const sb = {
        document: { hidden: !!hidden, hasFocus: () => focus },
        setTimeout: f => timers.push(f),
        logLine: () => {},
        api: p => {
          asked.push(p);
          if (asked.length >= focusAfter) focus = true;
          return Promise.resolve({ done: true });
        },
      };
      vm.runInNewContext(fn + ';checkWakeFocus(true);', sb);
      for (let i = 0; i < 10 && timers.length; i++) {
        timers.shift()();
        await new Promise(r => setImmediate(r));
      }
      return asked;
    };
    let asked = await wake(1);
    ok(asked.length === 1 && asked[0] === '/api/refocus', 'a launcher shown without the focus after a wake asks for the remote once');
    asked = await wake(99);
    ok(asked.length === 2, 'and once more when that did not help, never more');
    const focused = [];
    vm.runInNewContext(fn + ';checkWakeFocus(true);', {
      document: { hidden: false, hasFocus: () => true },
      setTimeout: f => f(),
      logLine: () => {},
      api: p => (focused.push(p), Promise.resolve({ done: true })),
    });
    ok(!focused.length, 'a launcher that has the focus asks nothing');
    asked = await wake(1, true);
    ok(asked.length === 0, 'nor one that is hidden');
  }
  // manager > an add-on > Open page: Home is launched with {page: id} and turns to it, also to a page switched out of the book
  {
    const addonsSrc = fs.readFileSync(path.join(root, 'app', 'src', 'js', 'addons.js'), 'utf8'),
      inputSrc = fs.readFileSync(path.join(root, 'app', 'src', 'js', 'input.js'), 'utf8');
    const pagerSrc = addonsSrc.slice(addonsSrc.indexOf('var addonBar'), addonsSrc.indexOf("window.addEventListener('message'"));
    const wantSrc = inputSrc.slice(inputSrc.indexOf('var seenParams'), inputSrc.indexOf('/* webOS 26: when the TV wakes'));
    const addon = (id, inBook, claims) => ({
      id,
      name: id,
      status: 'running',
      enabled: true,
      page: '/addon/' + id + '/index.html',
      tile: { label: id, placement: 'book' },
      inBook,
      claims: claims || [],
      order: 0,
    });
    const reply = { addons: [addon('weather', true), addon('phoneremote', false, ['back'])] };
    const homeStyle = { visibility: 'visible' };
    const sb = {
      api: () => ({ then: ok1 => (ok1(reply), { then: f => f() }) }),
      rebuild: () => {},
      $: () => ({ style: homeStyle }),
      cfg: {},
      LOC: '',
      API: '',
      closeMenus: () => {},
      inputsMenu: () => {},
      liveOn: () => false,
      LIVE: {},
      webOSSystem: { launchParams: '{}' },
      JSON,
    };
    vm.runInNewContext(
      pagerSrc +
        ';PAGER.draw = function () {};this.P = PAGER;' +
        wantSrc +
        ';this.want = wantInputs;this.shown = pageOnShow;this.watchOpen = watchOpen;',
      sb
    );
    const P = sb.P;
    P.load();
    ok(
      P.index('weather') === 1 && P.index('phoneremote') === 2 && P.index('nope') === -1,
      'a page out of the book can be opened, after the last one'
    );
    ok(sb.PAGES.length === 1, 'but it is not a page of the book (the strip and the number buttons leave it out)');
    ok(P.url(P.find('phoneremote')).indexOf('/addon/phoneremote/index.html?') === 0, 'its address is its own page');
    const went = [];
    P.go = (id, params, instant) => went.push([id, params, instant]);
    P.on = true;
    P.id = 'phoneremote';
    ok(P.claims('back') && !P.claims('digits'), 'its claims count while it shows');
    sb.webOSSystem.launchParams = JSON.stringify({ page: 'phoneremote' });
    sb.want({ then: f => f() });
    ok(
      went.length === 1 && went[0][0] === 'phoneremote' && went[0][2] === true,
      'Home launched with {page: id} turns to that page at once'
    );
    went.length = 0;
    sb.webOSSystem.launchParams = JSON.stringify({ page: 'nope' });
    sb.want({ then: f => f() });
    ok(!went.length, 'an add-on without a page is ignored');
    // webOS shows Home about a second before webOSRelaunch, with the new launchParams already set: a new {page} turns at the show
    went.length = 0;
    sb.webOSSystem.launchParams = JSON.stringify({ keepAlive: true, page: 'phoneremote' });
    sb.shown();
    ok(went.length === 1 && went[0][0] === 'phoneremote', 'Home shown with a new {page} turns to it before the relaunch arrives');
    sb.shown();
    ok(went.length === 1, 'shown again with the same parameters (an app closed): no second turn');
    sb.want({ then: f => f() });
    went.length = 0;
    sb.shown();
    ok(!went.length, 'nor after the relaunch handled them');
    sb.webOSSystem.launchParams = JSON.stringify({ keepAlive: true });
    sb.shown();
    ok(!went.length, 'Home shown without a page does not turn');
    // each open (its t) turns once: the relaunch webOS delivers late does not turn again after you left the page
    sb.webOSSystem.launchParams = JSON.stringify({ keepAlive: true, page: 'phoneremote', t: 5000 });
    sb.shown();
    ok(went.length === 1, 'an open with a t turns at the show');
    sb.want({ then: f => f() });
    ok(went.length === 1, 'and its relaunch, late or not, does not turn again');
    sb.webOSSystem.launchParams = JSON.stringify({ keepAlive: true, page: 'phoneremote', t: 6000 });
    sb.want({ then: f => f() });
    ok(went.length === 2, 'a newer open turns again');
    // the service tells the launcher of an open at once (GET /api/book/open), before webOS delivers the relaunch
    const replies = [
      { id: 'phoneremote', t: 9000, fresh: true },
      { id: 'phoneremote', t: 9500, fresh: false },
    ];
    const asked = [];
    sb.api = p => {
      asked.push(p);
      const r = replies.shift();
      return { then: f => (r ? f(r) : null) };
    };
    sb.openSince = 8000;
    went.length = 0;
    sb.watchOpen();
    ok(
      asked[0] === '/api/book/open?since=8000' && asked[1] === '/api/book/open?since=9000',
      'the launcher waits for opens, one after another'
    );
    ok(went.length === 1 && went[0][0] === 'phoneremote', 'an open the service reports turns the page at once');
    ok(asked[2] === '/api/book/open?since=9500' && went.length === 1, 'an open older than 10 s (fresh false) is not acted on');
    sb.webOSSystem.launchParams = JSON.stringify({ keepAlive: true, page: 'phoneremote', t: 9000 });
    sb.want({ then: f => f() });
    ok(went.length === 1, 'the relaunch of that open, when webOS delivers it, does not turn again');
    ok(
      /PAGER\.on && !\(p && \(p\.live \|\| p\.page\)\)\) PAGER\.home\(\)/.test(inputSrc),
      'a relaunch with {page: id} does not first turn back to Home'
    );
    const menuSrc = fs.readFileSync(path.join(root, 'manager', 'src', 'js', 'menu.js'), 'utf8');
    ok(
      /label: 'Open page'[\s\S]{0,700}api\('\/api\/book\/open', \{ id: a1\.id \}\)/.test(menuSrc),
      'the manager offers Open page and launches Home with {page: id}'
    );
    const vi = menuSrc.indexOf("label: 'Let the voice assistant act on the TV'");
    ok(
      vi > 0 && /vReady = \(va\.providers \|\| \[\]\)\.some\(/.test(menuSrc) && !/va\.hasKey/.test(menuSrc.slice(vi - 700, vi + 1500)),
      'the voice-acts switch needs any usable AI provider (a server of yours too), not only OpenRouter'
    );
  }
  // the name of an add-on's page comes in English from its addon.json, like every text of the service: the page strip on Home and the
  // add-on's top bar button show it in the TV's language (in Swedish the strip read Hem, Live TV, Phone remote)
  {
    const addonsSrc = fs.readFileSync(path.join(root, 'app', 'src', 'js', 'addons.js'), 'utf8'),
      clockSrc = fs.readFileSync(path.join(root, 'app', 'src', 'js', 'clock.js'), 'utf8');
    const pagerSrc = addonsSrc.slice(addonsSrc.indexOf('var addonBar'), addonsSrc.indexOf("window.addEventListener('message'"));
    const barSrc = clockSrc.slice(clockSrc.indexOf('function barLabel'), clockSrc.indexOf('function clockOpts'));
    const node = () => ({
      style: { setProperty() {} },
      kids: [],
      setAttribute() {},
      addEventListener() {},
      appendChild(k) {
        this.kids.push(k);
      },
    });
    const strip = node();
    const SV = { Home: 'Hem', 'Live TV': 'Live-TV', 'Phone remote': 'Telefonfjärrkontroll' };
    const sb = {
      $: id => (id === 'pagestrip' ? strip : null),
      document: { createElement: node },
      t: s => (Object.prototype.hasOwnProperty.call(SV, s) ? SV[s] : s),
      svg: () => '',
      themeStrip: null,
      JSON,
    };
    vm.runInNewContext(pagerSrc + barSrc + ';this.P = PAGER;this.bar = barLabel;', sb);
    sb.PAGES = [
      { id: 'iptv', label: 'Live TV', icon: 'tv' },
      { id: 'phoneremote', label: 'Phone remote', icon: 'devphone' },
      { id: 'dnscheck', label: 'DNS', icon: 'globe' },
    ];
    sb.P.draw();
    const names = strip.kids.map(e => e.kids[1].textContent).join(', ');
    ok(
      names === 'Hem, Live-TV, Telefonfjärrkontroll, DNS',
      'the page strip shows the pages in the TV language, a name with no translation as it is: ' + names
    );
    ok(
      sb.bar({ action: 'addon', addon: 'phoneremote', label: 'Phone remote' }) === 'Telefonfjärrkontroll',
      "and so does an add-on's top bar button"
    );
    ok(sb.bar({ app: 'com.example.app', label: 'Phone remote' }) === 'Phone remote', 'a button you added keeps the name it has');
  }
  // issue 346: the D-pad reaches the page strip (Down from the last row, Left and Right between the pills, OK turns, Up or Back leave), and
  // the pills show a ring for the pointer and the focus
  {
    const addonsSrc = fs.readFileSync(path.join(root, 'app', 'src', 'js', 'addons.js'), 'utf8'),
      inputSrc = fs.readFileSync(path.join(root, 'app', 'src', 'js', 'input.js'), 'utf8'),
      themeSrc = fs.readFileSync(path.join(root, 'app', 'src', 'js', 'theme.js'), 'utf8'),
      cssSrc = fs.readFileSync(path.join(root, 'app', 'src', 'css', 'addons.css'), 'utf8');
    const pagerSrc = addonsSrc.slice(addonsSrc.indexOf('var addonBar'), addonsSrc.indexOf("window.addEventListener('message'"));
    const mk = () => ({
      className: 'pg',
      classList: {
        toggle(n, on) {
          const l = this.owner.className.split(' ').filter(x => x && x !== n);
          if (on) l.push(n);
          this.owner.className = l.join(' ');
        },
      },
    });
    const pills = [mk(), mk(), mk()];
    pills.forEach(e => (e.classList.owner = e));
    const strip = {
      style: { display: 'flex' },
      childNodes: pills,
      anchor: 'bottom',
      getAttribute: n => (n === 'data-anchor' ? strip.anchor : null),
    };
    const focused = [];
    const sb = {
      $: id => (id === 'pagestrip' ? strip : null),
      PAGES: [{ id: 'iptv' }, { id: 'weather' }],
      LOOSE: [],
      rows: [[{ classList: { remove() {} } }], [{ classList: { remove() {} } }]],
      r: 1,
      c: 0,
      setFocus: (nr, nc) => focused.push([nr, nc]),
      JSON,
    };
    vm.runInNewContext(pagerSrc + ';this.P = PAGER;', sb);
    sb.PAGES = [{ id: 'iptv' }, { id: 'weather' }]; // the script declares its own, empty list
    const P = sb.P,
      went = [];
    P.go = id => went.push(id);
    P.id = '';
    ok(P.stripShown(), 'the strip can be reached when it shows and a page is in the book');
    strip.style.display = 'none';
    ok(!P.stripShown(), 'a hidden strip cannot be reached');
    strip.style.display = 'flex';
    P.stripEnter();
    ok(P.stripI === 0 && /\bf\b/.test(pills[0].className), 'entering puts the focus on the pill of the page that shows (Home)');
    ok(
      P.stripKey(39) && P.stripI === 1 && /\bf\b/.test(pills[1].className) && !/\bf\b/.test(pills[0].className),
      'Right moves to the next pill'
    );
    P.stripKey(39);
    P.stripKey(39);
    ok(P.stripI === 2, 'Right stops at the last pill');
    P.stripKey(37);
    P.stripKey(37);
    P.stripKey(37);
    ok(P.stripI === 0, 'Left stops at the first pill');
    P.stripKey(39);
    ok(
      P.stripKey(13) && went.length === 1 && went[0] === 'iptv' && P.stripI === -1,
      'OK turns to the page of that pill and leaves the strip'
    );
    P.stripEnter();
    ok(P.stripKey(38) && P.stripI === -1 && focused.length === 2 && focused[1][0] === 1, 'Up leaves the strip for the tile it came from');
    P.stripEnter();
    ok(P.stripKey(461) && P.stripI === -1, 'Back leaves the strip');
    ok(!/\bf\b/.test(pills.map(e => e.className).join(' ')), 'no pill keeps the ring after leaving');
    strip.anchor = 'top';
    P.stripEnter();
    ok(P.stripKey(38) === true && P.stripI >= 0 && P.stripKey(40) && P.stripI === -1, 'a strip at the top is left with Down, not Up');
    ok(
      /PAGER\.stripI >= 0/.test(inputSrc) && /PAGER\.stripEnter\(\)/.test(inputSrc) && /rows\.length - 1/.test(inputSrc),
      'input.js hands the keys to the strip and enters it from the last row'
    );
    ok(
      /if \(k === 13 && !PAGER\.on\) \{[^}]*downEnter = true;[^}]*swallowUp = true;/.test(inputSrc),
      'OK held on the Home pill does not open the tile that gets the focus back'
    );
    const goSrc = addonsSrc.slice(addonsSrc.indexOf('  go: function'), addonsSrc.indexOf('  home: function'));
    ok(/if \(PAGER\.stripI >= 0\) setFocus\(r, c\)/.test(goSrc), 'a colour key pressed in the strip gives the focus back to the tile');
    ok(/PAGER\.stripLeave\(\)/.test(themeSrc), 'a tile taking the focus (the pointer over it) takes it back from the strip');
    ok(/#pagestrip \.pg\.f,\s*#pagestrip \.pg:hover/.test(cssSrc), 'a pill shows a ring for the focus and for the pointer');
  }
  const pages = [
    'app',
    'manager/app',
    'picker/app',
    'notify/app',
    'screensaver/app',
    'helper/addons-bundled/iptv/page',
    'addons/catalog/tuner/page',
  ].map(d => path.join(root, d, 'index.html'));
  // the cards that bring a page of their own run on the TV too
  fs.readdirSync(path.join(root, 'cards', 'catalog')).forEach(id => {
    ['card.html', id + '.js'].forEach(f => {
      const file = path.join(root, 'cards', 'catalog', id, f);
      if (fs.existsSync(file)) pages.push(file);
    });
  });
  // the pages of the cards of add-ons (the weather drawer) are held to the same rules
  ['drawer.html', 'drawer.js', 'drawer.css'].forEach(f =>
    pages.push(path.join(root, 'addons', 'catalog', 'weather', 'cards', 'forecast', f))
  );
  const rules = [
    [/\?\?|\?\.[A-Za-z_\[(]/, 'optional chaining or ??'],
    [/\|\|=|&&=/, 'logical assignment'],
    [
      /\.(flat|flatMap|matchAll|replaceAll|findLast)\(|\.at\(-?\d|\bObject\.fromEntries\b|\bPromise\.(allSettled|any)\b|\bglobalThis\b|\bstructuredClone\b|\bAbortSignal\.timeout\b/,
      'a function newer than Chromium 68',
    ],
    [
      /\baspect-ratio\s*:|:is\(|:where\(|:has\(|\binset\s*:|:focus-visible|\bcontainer-type|color-mix\(|\b\d+d?v?[sd]vh\b|@layer\b/,
      'CSS newer than Chromium 68',
    ],
  ];
  const bad = [];
  for (const f of pages)
    fs.readFileSync(f, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        for (const r of rules) if (r[0].test(line)) bad.push(path.relative(root, f) + ':' + (i + 1) + ' ' + r[1]);
      });
  ok(!bad.length, 'the pages use nothing newer than Chromium 68' + (bad.length ? ':\n  ' + bad.join('\n  ') : ''));
  // the scripts must be ES5: Chromium 68 knows most of ES2015, but a slip there is a page that stays blank on webOS 5 only
  const acorn = require(path.join(root, 'tools', 'vendor', 'acorn.js'));
  for (const f of pages) {
    const html = fs.readFileSync(f, 'utf8'),
      re = /<script>([\s\S]*?)<\/script>/g;
    let m,
      err = '';
    while ((m = re.exec(html))) {
      try {
        acorn.parse(m[1], { ecmaVersion: 5 });
      } catch (e) {
        err = e.message;
      }
    }
    ok(!err, 'the script of ' + path.relative(root, f) + ' is ES5' + (err ? ': ' + err : ''));
  }
  // flex "gap" is ignored before Chromium 84, and the script that once added the spacing after each redraw made lists jump and left old
  // text behind on webOS 5 (issues 4, 8, 13): flex children are spaced with sibling margins
  const gapBad = [];
  for (const f of pages) {
    const t = fs.readFileSync(f, 'utf8'),
      re = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    while ((m = re.exec(t))) {
      if (/display:\s*(inline-)?flex/.test(m[2]) && /(^|[;\s])(row-|column-)?gap\s*:/.test(m[2]))
        gapBad.push(path.relative(root, f) + ': ' + m[1].trim().split('\n').pop());
    }
  }
  ok(!gapBad.length, 'no flex container uses gap (a sibling margin instead)' + (gapBad.length ? ':\n  ' + gapBad.join('\n  ') : ''));
  // the centred app grid (grid.align center) is a flex row: #grid's own gap does not apply there on Chromium 68 and 79, so the tiles
  // are spaced with margins and that gap is switched off for it (the check above only sees one rule at a time)
  const home = fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8'),
    rule = sel => {
      const out = [],
        re = /([^{}]+)\{([^{}]*)\}/g;
      let m;
      while ((m = re.exec(home))) if (m[1].trim().split('\n').pop().trim() === sel) out.push(m[2]);
      return out.join(';');
    };
  ok(
    /margin:\s*0 calc\(var\(--gap-x\) \/ 2\) var\(--gap-y\)/.test(rule('[data-galign="center"] #grid .tile')) &&
      /(^|[;\s])gap:\s*0/.test(rule('[data-galign="center"] #grid')),
    'the centred app grid spaces its tiles with margins (flex gap is ignored on webOS 5 and 6)'
  );
  ok(
    !fs.existsSync(path.join(root, 'shared', 'flexgap.js')) && !/flexgap/.test(fs.readFileSync(path.join(root, 'ipk', 'build.py'), 'utf8')),
    'no script adds the spacing after a redraw'
  );
  ok(
    !/\.tile\.f\s*\{[^}]*outline/.test(fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8')) &&
      /\.tile\.f::before\s*\{[^}]*border-radius:/.test(fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8')) &&
      /\.tile\.fill\.f\s*\{\s*box-shadow:\s*0 0 0 var\(--ring-w\)/.test(fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8')),
    'the focus ring has its own rounded corners (an outline is a rectangle before Chromium 94), also on tiles that crop their picture'
  );
  const built = require(path.join(root, 'tools', 'build-pages.js'));
  for (const p of built.PAGES) ok(built.fresh(p), p[1] + ' is built from ' + p[0] + ' (run: node tools/build-pages.js)');

  // A glass card stands on the blurred scene, so its second line (the days of the forecast, the episode under a title) was the first
  // thing to go: --ink2 dims it to 62% of the ink, which is thin over a photo. On glass it is nearly as bright as the first line, and
  // the edge of the card is drawn stronger, so the card is still a card on a scene that is dark everywhere (a night sky).
  const homeCss = fs.readFileSync(path.join(root, 'app', 'src', 'css', 'home.css'), 'utf8'),
    glassCard = (homeCss.match(/^\[data-cards="glass"\] \.card-frame \{([^}]*)\}/m) || [])[1] || '';
  ok(
    /--ink2:\s*rgba\(255,\s*255,\s*255,\s*0\.8[0-9]?\)/.test(glassCard),
    'the second line of a glass card is bright enough to read over a photo: ' + (glassCard.match(/--ink2:[^;]*/) || ['(not set)'])[0]
  );
  ok(
    /inset 0 0 0 1px rgba\(255, 230, 238, 0\.3[0-9]?\)/.test(glassCard) && /0 10px 34px rgba\(0, 0, 0, 0\.[45][0-9]?\)/.test(glassCard),
    'and its edge and shadow keep the card a shape on a dark scene'
  );
  // the large app name is cut at its box (for the ellipsis), and its line is lower than its letters: the tails of g and y were cut off.
  // The box has room above and below, and margins of the same size keep the name where it was.
  const nameCss = (homeCss.match(/^#name \{([^}]*)\}/m) || [])[1] || '',
    room = /padding:\s*([\d.]+)em 0 ([\d.]+)em;/.exec(nameCss) || [],
    back = /margin:\s*-([\d.]+)em 0 -([\d.]+)em;/.exec(nameCss) || [];
  ok(
    room[1] >= 0.15 && room[2] >= 0.15 && room[1] === back[1] && room[2] === back[2],
    'the app name above the dock has room for g, y and accents, and stays where it was'
  );
  // A card page that draws its own panel (the weather forecast, stocks, Spotify) stood as a panel in a panel on glass cards: the launcher's
  // panel the size of the place, and the card's own the size of its content inside it. A page that says surface "own" gets no panel of
  // the launcher and no blurred scene behind it, and fills its place.
  const ownCard = (homeCss.match(/^\[data-cards="glass"\] \.card-frame\.card-own \{([^}]*)\}/m) || [])[1] || '',
    ownFrame = (homeCss.match(/^\[data-cards="glass"\] \.card-frame\.card-own > iframe,[^{]*\{([^}]*)\}/m) || [])[1] || '';
  ok(
    /background:\s*none/.test(ownCard) && /box-shadow:\s*none/.test(ownCard) && /padding:\s*0/.test(ownCard),
    'a card page with its own panel gets no glass panel of the launcher'
  );
  ok(/left:\s*0 !important/.test(ownFrame) && /width:\s*100% !important/.test(ownFrame), 'and its page fills the place');
  const cardsJs = fs.readFileSync(path.join(root, 'app', 'src', 'js', 'cards.js'), 'utf8'),
    scenesJs = fs.readFileSync(path.join(root, 'app', 'src', 'js', 'scenes.js'), 'utf8');
  ok(/classList\.toggle\('card-own', pk\.surface === 'own'\)/.test(cardsJs), 'the launcher marks such a card from its declaration');
  ok(/if \(!g \|\| \/\\bcard-own\\b\/\.test\(el\.className\)\)/.test(scenesJs), 'and puts no blurred scene behind it');
  // a long device name (HDMI-CEC) is the second line of a chip in the Inputs picker: the line could not shrink, so it was painted outside the
  // card, over the next ones (issue 19). It wraps onto a second line now, ends in an ellipsis there when that is not enough, and the card
  // reserves the two lines so every card's icon and port sit at the same height.
  const pickerPage = fs.readFileSync(path.join(root, 'picker', 'app', 'index.html'), 'utf8'),
    cssRule = (css, sel) => (css.match(new RegExp(sel.replace(/\./g, '\\.') + '\\s*\\{([^}]*)\\}')) || [])[1] || '',
    chipSt = cssRule(pickerPage, '.chip .st'),
    chipTx = cssRule(pickerPage, '.chip .tx');
  ok(
    /-webkit-line-clamp:\s*2/.test(chipSt) &&
      /overflow:\s*hidden/.test(chipSt) &&
      /min-height:\s*2\.4em/.test(chipSt) &&
      !/white-space:\s*nowrap/.test(chipSt) &&
      /text-align:\s*center/.test(chipSt) &&
      /width:\s*100%/.test(chipTx) &&
      /overflow:\s*hidden/.test(cssRule(pickerPage, '.chip')),
    'a long input name stays inside its card in the Inputs picker, on two lines'
  );
  // the favourite star and the menus' right-hand text both had the class st: the star's width squeezed the menu text into a column
  // the Live TV page is a page of its own now (the iptv add-on); the star styles are in it
  const launcher =
    fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8') +
    fs.readFileSync(path.join(root, 'helper', 'addons-bundled', 'iptv', 'page', 'index.html'), 'utf8');
  ok(
    !/(^|\n)\s*\.st\s*\{/.test(launcher) && /svg\.st\s*\{\s*width:\s*26px/.test(launcher),
    "the favourite star is styled as svg.st, so the menu's .st text keeps its natural width"
  );
  // the manager's build() declares variables with var, which shadow a global of the same name in the whole function: a card catalog called cc
  // was undefined in build() because the channel screen has a local cc, and Get more cards did nothing
  const mdir = path.join(root, 'manager', 'src', 'js');
  const msrc = fs.readdirSync(mdir).map(n => [n, fs.readFileSync(path.join(mdir, n), 'utf8')]);
  const menu = msrc.filter(x => x[0] === 'menu.js')[0][1];
  const from = menu.indexOf('function build() {'),
    to = menu.indexOf("/* the debloat's four groups");
  const locals = {};
  menu.slice(from, to).replace(/\bvar\s+([^;]*?);/g, (m, list) => {
    list.replace(/(?:^|,)\s*([A-Za-z_$][\w$]*)\s*(?=\s*(?:=|,|$))/g, (m2, n) => (locals[n] = 1));
    return m;
  });
  const globals = {};
  msrc.forEach(x => {
    const text = x[0] === 'menu.js' ? menu.slice(0, from) + menu.slice(to) : x[1];
    text.replace(/^(?:var|function)\s+([A-Za-z_$][\w$]*)/gm, (m, n) => (globals[n] = 1));
    text.replace(/^var\s+[^;]*;/gm, m => m.replace(/(?:^var|,)\s*([A-Za-z_$][\w$]*)\s*(?=\s*[=,;])/g, (m2, n) => (globals[n] = 1)));
  });
  const shadow = Object.keys(locals).filter(n => globals[n]);
  ok(!shadow.length, "no variable of the manager's build() has the name of a global of the manager: " + shadow.join(', '));
  // issue 109: webOS 25 froze a live stream without a 'waiting' event, so nothing reloaded it. A watchdog on the picture time does, is stopped with the
  // video, starts afresh with every variant, and the one reload of a stall is given back after half a minute of playing
  const live = fs.readFileSync(path.join(root, 'helper', 'addons-bundled', 'iptv', 'src', 'js', 'live.js'), 'utf8');
  ok(
    /progressT = setInterval\(watchProgress, 1000\)/.test(live) &&
      /function watchProgress\(\) \{\s*if \(!started \|\| pend \|\| !video \|\| !o\.on/.test(live) &&
      /Date\.now\(\) - lastProgressAt >= STALL_MS/.test(live) &&
      /clearInterval\(progressT\)/.test(live) &&
      /started = false;\s*lastTime = -1;\s*lastProgressAt = 0;/.test(live) &&
      /healthyT = setTimeout\(function \(\) \{\s*reloads = 0;\s*\}, 30000\)/.test(live),
    'Live TV reloads a stream whose picture time stops without a waiting event (issue 109)'
  );
  // issue 224: webOS 25 left the video paused and ended, which the watchdog skipped: pause and ended now reload it, ended also in the watchdog
  ok(
    /function watchProgress\(\) \{\s*if \(!started \|\| pend \|\| !video \|\| !o\.on \|\| document\.hidden\) return;\s*[^]*?if \(video\.ended\) \{\s*lastProgressAt = Date\.now\(\);\s*stalled\(\);/.test(
      live
    ) &&
      /v\.addEventListener\('pause', function \(\) \{\s*if \(!o\.on \|\| !started \|\| pend \|\| failed \|\| document\.hidden\) return;[^]*?v\.paused[^]*?stalled\(\);[^]*?, 1500\)/.test(
        live
      ) &&
      /v\.addEventListener\('ended', function \(\) \{\s*if \(video === v && o\.on && started && !pend && !failed\) stalled\(\);/.test(live),
    'Live TV reloads a stream the TV leaves paused or ended (issue 224)'
  );
  // the text of an add-on on the Add-ons tab was cut off at the bottom of the screen (Weather forecast): it sits in a box of six lines and, when
  // longer, drifts up by itself (the remote cannot scroll it), with a fade at the cut edge; only transform animates
  const lst = msrc.filter(x => x[0] === 'list.js')[0][1];
  const mcss = fs.readFileSync(path.join(root, 'manager', 'src', 'css', 'manager.css'), 'utf8');
  ok(
    /box\.className = 'abt'/.test(lst) &&
      /aboutScroll\(box, txt\)/.test(lst) &&
      /clearTimeout\(abTimer\)/.test(lst) &&
      /'transform ' \+/.test(lst) &&
      /#info \.abt \{\s*max-height: 270px;\s*overflow: hidden;/.test(mcss) &&
      /#info \.abt\.ov \{\s*-webkit-mask-image/.test(mcss),
    "an add-on's long text on the Add-ons tab stays in its box and scrolls by itself"
  );
  // Experimental > Preloaded apps: the State row steps only through the modes this TV uses (PR 149)
  const mm = fs.readFileSync(path.join(root, 'manager', 'src', 'js', 'menu.js'), 'utf8');
  ok(
    /var states = \['off'\]\.concat\(\s*preSet\.modes\.filter\(function \(m\) \{\s*return seen\[m\];/.test(mm),
    'the preload State row offers only the modes the TV itself uses'
  );
  // a card of an add-on: its declared drawer and settings actions are the launcher's (the sheet and the settings panel)
  const rd = f => fs.readFileSync(path.join(root, ...f.split('/')), 'utf8');
  const wcards = rd('app/src/js/cards.js'),
    winput = rd('app/src/js/input.js'),
    wmgr = rd('manager/src/js/input.js');
  ok(
    /function cardBtnRoute/.test(wcards) && /csSettings\(/.test(wcards) && /csOpen\(el\)/.test(wcards) && /CS\.on/.test(winput),
    'the declared settings and drawer actions of a card open the generic panel and sheet (cardBtnRoute)'
  );
  ok(
    !fs.existsSync(path.join(root, 'app', 'src', 'js', 'wxdrawer.js')) &&
      !/x-forecast|wxdrawer|\bwxd\b|\bWXD\b|wxq|wxMenu|wxSet/i.test(
        ['js/cards.js', 'js/menus.js', 'js/input.js', 'js/cardsheet.js', 'js/cardsettings.js', 'css/cardsheet.css']
          .map(p => rd('app/src/' + p))
          .concat([rd('helper/cards.js'), rd('helper/apps.js')])
          .join('\n')
      ),
    'the launcher has no code of the weather add-on (no wxdrawer, no x-forecast, no wx names)'
  );
  ok(
    /p\.open === 'cardspair'/.test(wmgr) && /openCardsPair\(\)/.test(wmgr),
    "the manager opens the cards' phone page (QR code) at once when asked"
  );
  // the card sheet host: wired into the launcher, generic (no word of any one card)
  const cshtml = rd('app/src/index.html'),
    csjs = rd('app/src/js/cardsheet.js'),
    cscss = rd('app/src/css/cardsheet.css');
  ok(
    /@include js\/cardsheet\.js/.test(cshtml) && /@include css\/cardsheet\.css/.test(cshtml) && /<div id="cs"><\/div>/.test(cshtml),
    'the launcher includes the card sheet (script, style and its element)'
  );
  ok(
    /CS\.on/.test(winput) && /csKey\(k, e\)/.test(winput) && /csClose\(\)/.test(winput),
    'the keys go to the card sheet while it is open, and a relaunch closes it'
  );
  ok(!/weather|wx|forecast/i.test(csjs) && !/weather|wx|forecast/i.test(cscss), 'the card sheet names no card (it is generic)');
  ok(/e\.source !== CS\.frame\.contentWindow/.test(csjs), 'the card sheet listens only to its own frame');

  // issue 311: an input the TV lists without a port number shows its own label, never "HDMI undefined"; HDMI ports look as before
  const portless = { id: 'TV', appId: 'com.webos.app.livetv', label: 'TV' },
    hdmi2 = { id: 'HDMI_2', appId: 'com.webos.app.hdmi2', port: 2, label: 'HDMI 2', hdmiPlugIn: false },
    named3 = { id: 'HDMI_3', appId: 'com.webos.app.hdmi3', port: 3, label: 'Console', hdmiPlugIn: true, activate: true },
    devices = [portless, hdmi2, named3];
  const picker = rd('picker/app/index.html'),
    pickSb = { t: s => s };
  vm.runInNewContext(picker.slice(picker.indexOf('var liveOn=true;'), picker.indexOf('function setData(')), pickSb);
  const chips = pickSb.buildInputs(devices);
  ok(
    chips[0].label === 'TV' && chips[0].sub === '' && !chips[0].dim && chips[0].id === 'com.webos.app.livetv',
    'picker: an input without a port shows its label, no port and no "Nothing connected"'
  );
  ok(
    JSON.stringify(chips[1]) ===
      JSON.stringify({ id: 'com.webos.app.hdmi2', icon: 'hdmi', label: 'HDMI 2', sub: 'Nothing connected', dim: true, active: false }) &&
      JSON.stringify(chips[2]) ===
        JSON.stringify({ id: 'com.webos.app.hdmi3', icon: 'hdmi', label: 'Console', sub: 'HDMI 3 · Connected', dim: false, active: true }),
    'picker: HDMI ports look as before'
  );
  ok(
    !/undefined/.test(JSON.stringify(pickSb.buildInputs([{ appId: 'x.y' }]))),
    'picker: an entry with neither port nor label shows no "undefined"'
  );
  const wmenus = rd('app/src/js/menus.js');
  let inputRows = null;
  const menuSb = {
    t: s => s,
    api: () => ({ then: f => f({ devices }) }),
    openMenu: (title, items) => (inputRows = items),
    launch: () => {},
    inputMenu: () => {},
  };
  vm.runInNewContext(wmenus.slice(wmenus.indexOf('function inputsMenu('), wmenus.indexOf('/* The Bluetooth button')), menuSb);
  menuSb.inputsMenu();
  const rows = inputRows.map(r => ({ label: r.label, sub: r.sub, dim: !!r.dim, hold: !!r.hold }));
  ok(
    JSON.stringify(rows[0]) === JSON.stringify({ label: 'TV', sub: '', dim: false, hold: false }),
    'launcher: an input without a port shows its label, no port, and cannot be pinned as an HDMI port'
  );
  ok(
    JSON.stringify(rows.slice(1)) ===
      JSON.stringify([
        { label: 'HDMI 2', sub: '', dim: true, hold: true },
        { label: 'Console', sub: 'HDMI 3 · Connected · Active', dim: false, hold: true },
      ]),
    'launcher: HDMI ports look as before'
  );
  ok(!/undefined/.test(JSON.stringify(inputRows.map(r => [r.label, r.sub]))), 'launcher: no "undefined" in the Inputs list');
});
