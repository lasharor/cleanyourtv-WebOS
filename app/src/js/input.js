/* ---------- input: tap OK to open, hold OK for options ---------- */

/* ---------- the screen saver only opens itself over an idle launcher ---------- */
/* helper/screensaver.js opens the screen saver page after two quiet minutes on Home, to cover the times tvpowerd does not fire. It
   cannot see the remote, so the launcher reports its keys; without a word from the launcher the service never opens the page by
   itself (LG's Home in front, or a launcher from before this), which is why a TV being used with its remote is never covered.
   One request per five seconds at most: a held direction key sends nothing extra. */
var seenT = 0;
function seenActivity() {
  var now = Date.now();
  if (now - seenT < 5000) return;
  seenT = now;
  try {
    var x = new XMLHttpRequest();
    x.open('POST', API + '/api/screensaver/active', true);
    x.send('{}');
  } catch (e) {}
}
document.addEventListener('visibilitychange', function () {
  if (!document.hidden) seenActivity();
});
seenActivity();

var lastMove = 0,
  snapT = 0,
  downT = 0,
  held = false,
  downEnter = false,
  swallowUp = false,
  pressT = 0,
  lastKey = 0,
  lastMX = -1,
  lastMY = -1,
  lastEnter = 0,
  menuHold = null;
function hit(e) {
  e.addEventListener('mousedown', function () {
    held = false;
    clearTimeout(pressT);
    pressT = setTimeout(function () {
      held = true;
      options(e);
    }, 650);
  });
  e.addEventListener('mouseup', function () {
    clearTimeout(pressT);
  });
  e.addEventListener('click', function () {
    if (moving) {
      stopMoving();
      return;
    }
    if (held) {
      held = false;
      return;
    }
    var p = posOf(e); /* the focus goes to what was clicked, so the highlight shows what opens */
    if (p && !(p[0] === r && p[1] === c)) setFocus(p[0], p[1]);
    act(e);
  });
}
function options(e) {
  if (e._a && !e._a.sys) appMenu(e._a);
  else if (e._o && !e._o.fixed) barMenu(e._o);
}

/* A push or overlay grid starts outside the visible Home layout. The pointer cannot hover a tile there, so crossing the empty edge below
   the dock opens the first row, just like Down. Once the grid is open, crossing a row edge moves between rows and back to the dock. */
var pointerEdgeFocus = false;
function pointerRowMove(ev, dy) {
  if (!(TH.push || TH.overlay) || !rows[r] || !rows[r][c]) return false;
  if (r === 1 && dy > 0 && rows[2] && rows[2].length) {
    var dockBox = $('dock').getBoundingClientRect();
    if (ev.clientY > dockBox.bottom + 8) {
      pointerEdgeFocus = true;
      setFocus(2, mapCol(rows[1].length, rows[2].length, c));
      return true;
    }
  }
  if (r >= 2 && dy > 0 && r < rows.length - 1 && rows[r + 1] && rows[r + 1].length) {
    var rowBox = rows[r][c].getBoundingClientRect();
    if (ev.clientY > rowBox.bottom + 8) {
      pointerEdgeFocus = true;
      setFocus(r + 1, mapCol(rows[r].length, rows[r + 1].length, c));
      return true;
    }
  }
  if (r >= 2 && dy < 0) {
    var currentBox = rows[r][c].getBoundingClientRect(),
      up = r === 2 ? 1 : r - 1;
    if (ev.clientY < currentBox.top - 8 && rows[up] && rows[up].length) {
      pointerEdgeFocus = true;
      setFocus(up, mapCol(rows[r].length, rows[up].length, c));
      return true;
    }
  }
  return false;
}

/* Pointer focus follows real pointer movement only: a tile sliding under a still cursor, a cursor jitter when
   the remote is picked up, or a pointer move right after a button press must not steal the focus. The first move after a button press
   needs 24 px; after that every move of 4 px or more counts, so a cursor that comes to rest over a tile always focuses it (before, a
   cursor nudged less than 24 px over a tile left the focus elsewhere, while a click opened the tile under it). The first position after
   the pointer shows counts at once (pointerShow); the first one after the page loads is only noted. */
var pointerLive = false;
function pointerMoved(x, y) {
  if (lastMX < 0) {
    lastMX = x;
    lastMY = y;
    return pointerLive;
  }
  if (Math.abs(x - lastMX) + Math.abs(y - lastMY) < (pointerLive ? 4 : 24)) return false;
  lastMX = x;
  lastMY = y;
  pointerLive = true;
  return true;
}
/* webOS says when the pointer shows and hides (cursorStateChange, detail.visibility): it hides when a button is pressed and shows when
   the remote is moved. While it is hidden, pointer events are not the user's (a tile sliding under it). Where it shows comes with the
   next move, a moment after the event (an LG G5 puts it back in the middle of the screen, not where it hid): that move focuses what is
   under it at any distance, as on LG's own Home, and every move after that counts. A TV that does not send the event keeps the 1.5 s
   after a button press instead. */
var cursorEvents = false,
  pointerShown = true,
  pointerShownAt = 0; /* when it last showed: a turn of the wheel shows it, and that notch comes a moment after (menus.js wheelHome) */
function pointerShow(on) {
  cursorEvents = true;
  pointerShown = !!on;
  if (!on) return;
  pointerShownAt = Date.now();
  pointerLive = true;
  lastMX = -1;
}
document.addEventListener('cursorStateChange', function (ev) {
  pointerShow(ev.detail && ev.detail.visibility);
});
document.addEventListener('mousemove', function (ev) {
  seenActivity(); /* the pointer of the remote: the TV is being used */
  if (stack.length || LIVE.on || PAGER.on || CS.on) return;
  if (cursorEvents ? !pointerShown : Date.now() - lastKey < 1500) return;
  var dy = lastMX < 0 ? 0 : ev.clientY - lastMY;
  if (!pointerMoved(ev.clientX, ev.clientY)) return;
  var el = ev.target.closest ? ev.target.closest('.tile,.pill,.card-btn') : null,
    p = el && posOf(el);
  if (p) {
    pointerEdgeFocus = false;
    if (!(p[0] === r && p[1] === c)) setFocus(p[0], p[1]);
  } else pointerRowMove(ev, dy);
});

/* The Magic Remote's wheel click is a mouse click while the pointer is visible. After an edge crossing, the pointer itself is still in
   the empty edge rather than over the focused tile, so let that one blank click open the tile selected by the crossing. */
function pointerEdgeClick(ev) {
  if (!pointerEdgeFocus || stack.length || LIVE.on || PAGER.on || CS.on || moving) return false;
  var el = ev.target.closest ? ev.target.closest('.tile,.pill,.card-btn') : null;
  if (el) {
    pointerEdgeFocus = false;
    return false;
  }
  if (!rows[r] || !rows[r][c]) return false;
  pointerEdgeFocus = false;
  act(rows[r][c]);
  ev.preventDefault();
  return true;
}
document.addEventListener('click', pointerEdgeClick);

function pointerKeyPress(k) {
  /* 1536 and 1537 describe the pointer showing and hiding; they are not remote button presses. */
  if (k === 1536 || k === 1537) return;
  pointerEdgeFocus = false;
  lastKey = Date.now();
  pointerLive = false;
}
document.addEventListener('keydown', function (e) {
  var k = e.keyCode;
  seenActivity();
  /* a right-to-left layout: Left moves to what is on the left, which is the next tile in the row (Live TV keeps left-to-right) */
  if (rtl() && !LIVE.on && (k === 37 || k === 39)) k = 76 - k;
  pointerKeyPress(k);
  /* a card's sheet has the keys while it is open (it undoes the swap above itself) */
  if (CS.on) {
    csKey(k, e);
    return;
  }
  /* a city typed in a card's settings: OK searches, Back closes the field, the rest types */
  if (e.target && e.target.id === 'csq') {
    if (k === 13) csFind(CSQ_TYPE, e.target.value);
    if (k === 13 || k === 461 || k === 27) {
      csSearchEnd();
      e.preventDefault();
    }
    return;
  }
  if (PAGER.on) {
    PAGER.key(e);
    return;
  }
  if (LIVE.on) {
    LIVE.key(e);
    return;
  }
  if (!stack.length && !moving && PAGES.length && PAGER.pageKey(e)) return; /* the number and colour buttons turn the page */
  if (moving) {
    if (k === 13 || k === 461 || k === 27 || k === 8) {
      stopMoving();
      e.preventDefault();
      return;
    }
    if (k >= 37 && k <= 40) {
      handleMoveKey(k);
      e.preventDefault();
      return;
    }
  }
  if (stack.length) {
    if (k === 13) {
      if (downEnter && Date.now() - lastEnter < 1500) {
        lastEnter = Date.now();
        e.preventDefault();
        return;
      }
      downEnter = true;
      lastEnter = Date.now();
      swallowUp = true;
      /* a row with a hold action (an input in the Inputs list) opens on release; held, it shows its options */
      var mm = stack[stack.length - 1],
        it = mm.items[mm.idx];
      if (it && it.hold) {
        menuHold = it;
        held = false;
        clearTimeout(downT);
        downT = setTimeout(function () {
          held = true;
          it.hold();
        }, 650);
        e.preventDefault();
        return;
      }
    }
    if (menuKey(k)) e.preventDefault();
    return;
  }
  /* the page strip has the focus (issue 346): its keys first */
  if (PAGER.stripI >= 0) {
    if (PAGER.stripKey(k)) {
      if (k === 13 && !PAGER.on) {
        /* OK on Home, where we are: the focus is on a tile now, and the rest of this press (OK held repeats) must not open it */
        downEnter = true;
        lastEnter = Date.now();
        swallowUp = true;
      }
      e.preventDefault();
      return;
    }
  } else if (PAGES.length && PAGER.stripShown() && k === (PAGER.stripTop() ? 38 : 40) && r === (PAGER.stripTop() ? 0 : rows.length - 1)) {
    PAGER.stripEnter();
    e.preventDefault();
    return;
  }
  if ((TH.overlay || TH.push) && r >= 2 && (k === 461 || k === 27 || k === 8)) {
    setFocus(1, Math.min(c, rows[1].length - 1));
    e.preventDefault();
    return;
  } /* Back closes the grid overlay */
  if (k === 461 || k === 27 || k === 8) {
    runningMenu();
    e.preventDefault();
    return;
  } /* Back on the home screen: the running apps */
  var len = rows[r].length;
  if (k >= 37 && k <= 40) {
    var tn = performance.now();
    if (e.repeat || tn - lastMove < 90) {
      document.body.classList.add('snap');
      clearTimeout(snapT);
      snapT = setTimeout(function () {
        document.body.classList.remove('snap');
      }, 180);
    }
    lastMove = tn;
  }
  if (k === 37 && c > 0) setFocus(r, c - 1);
  else if (k === 39 && c < len - 1) setFocus(r, c + 1);
  else if (k === 38 && r > 0) setFocus(r - 1, vertCol(r, r - 1, len, rows[r - 1].length, c));
  else if (k === 40 && r < rows.length - 1) setFocus(r + 1, vertCol(r, r + 1, len, rows[r + 1].length, c));
  else if (k === 13) {
    /* webOS repeats keydown while OK is held, sometimes without e.repeat: only the first one starts the hold timer */
    if (!downEnter || Date.now() - lastEnter > 1500) {
      downEnter = true;
      held = false;
      clearTimeout(downT);
      var t = rows[r][c];
      t.classList.add('press');
      downT = setTimeout(function () {
        held = true;
        t.classList.remove('press');
        options(t);
      }, 650);
    }
    lastEnter = Date.now();
  } else return;
  e.preventDefault();
});
document.addEventListener('keyup', function (e) {
  if (e.keyCode !== 13) return;
  lastKey = Date.now();
  clearTimeout(downT);
  var pr = document.querySelector('.press');
  if (pr) pr.classList.remove('press');
  if (menuHold) {
    var was = held;
    menuHold = null;
    swallowUp = false;
    downEnter = false;
    held = false;
    if (!was) pickMenu();
    return;
  }
  if (swallowUp) {
    swallowUp = false;
    downEnter = false;
    return;
  }
  if (downEnter && !held) act(rows[r][c]);
  downEnter = false;
  held = false;
});
/* Some TVs (an OLED48C16LA, webOS 6, issue 26) hide the Home window for a moment right after a launch with {live:true}, then show
   it again with a relaunch of plain {keepAlive:true}. For 5 s after such a launch, neither closes Live TV. A Home key press is also a
   relaunch with {keepAlive:true} (webOS 25), so that relaunch is only ignored after such a hide. */
var liveGuard = 0,
  liveBlip = false;
function guarded() {
  return LIVE.on && Date.now() < liveGuard;
}
/* the Guide button goes to the TV guide add-on (LG tuner) when it is on, else to Live TV's guide: the two do not depend on each other */
/* the app that was in front when the Guide button was pressed (guidekey.sh passes it as "from"): Back in the guide returns to it */
var guideFrom = '';
function noteGuideFrom(p) {
  guideFrom = p && /^[A-Za-z0-9._-]{3,80}$/.test(p.from || '') && p.from !== 'com.webos.app.home' ? p.from : '';
}
function guidePage() {
  for (var i = 0; i < PAGES.length; i++) if (PAGES[i].guide) return PAGES[i].id;
  return '';
}
/* launching Home with {inputs:true} opens the Inputs list; {page:<add-on id>} turns to that add-on's page, in the book or not (manager > Open page) */
/* The launch parameters handled last. webOS shows Home (visibilitychange) about a second before it delivers webOSRelaunch, and
   launchParams already hold the new ones then: a {page} that is new turns the page at the show (pageOnShow), and the relaunch that
   follows finds the page open. Parameters that did not change are left to the relaunch: Home shown again by closing an app keeps
   the parameters of its last launch. */
var seenParams = '';
/* the t of the last open handled (POST /api/book/open sends it with the launch and on GET /api/book/open): each open turns once, so the
   relaunch webOS delivers late (40 s seen) does not turn to the page again after you left it */
var pageT = 0;
function turnTo(id, t) {
  if (typeof t === 'number') {
    if (t <= pageT) return false;
    pageT = t;
  }
  if (PAGER.index(id) <= 0) return false;
  closeMenus();
  PAGER.go(id, null, true);
  return true;
}
/* The service tells the launcher of an open at once (GET /api/book/open waits for one): Home's own relaunch and visibility events can
   come seconds late, while its requests are answered. Only opens made after this launcher started count. */
var openSince = Date.now();
function watchOpen() {
  api('/api/book/open?since=' + openSince).then(
    function (r) {
      if (r && typeof r.t === 'number' && r.t > openSince) {
        openSince = r.t;
        if (r.id && r.fresh && !turnTo(r.id, r.t) && PAGER.index(r.id) < 0)
          /* an add-on the launcher does not know yet (switched on a moment ago) */
          PAGER.load().then(function () {
            if (PAGER.index(r.id) > 0) {
              closeMenus();
              PAGER.go(r.id, null, true);
            }
          });
      }
      watchOpen();
    },
    function () {
      setTimeout(watchOpen, 5000);
    }
  );
}
function pageOnShow() {
  var raw = webOSSystem.launchParams || '',
    p = {};
  if (raw === seenParams) return;
  seenParams = raw;
  try {
    p = JSON.parse(raw || '{}');
  } catch (e) {}
  if (!p || p.inputs || typeof p.page !== 'string') return;
  turnTo(p.page, p.t);
}
function wantInputs(pages) {
  if (pages) seenParams = webOSSystem.launchParams || '';
  var p = {};
  try {
    p = JSON.parse(webOSSystem.launchParams || '{}');
  } catch (e) {}
  /* the Guide button, or a page to open: which pages there are is known once the add-on pages are loaded */
  if (p && (p.guide || p.page) && !p.inputs && pages) {
    $('homepage').style.visibility = 'hidden'; /* no flash of the dashboard on the way to the guide */
    pages.then(function () {
      wantInputs();
      if (!PAGER.on) $('homepage').style.visibility = 'visible';
    });
    return;
  }
  if (p && p.inputs) {
    closeMenus();
    inputsMenu();
  } else if (p && typeof p.page === 'string') {
    turnTo(p.page, p.t);
  } else if (p && p.guide && guidePage()) {
    noteGuideFrom(p);
    closeMenus();
    PAGER.go(guidePage(), null, true);
  } else if (p && p.live && liveOn()) {
    closeMenus();
    liveGuard = Date.now() + 5000;
    liveBlip = false;
    LIVE.enter(!!p.guide);
  }
}
/* webOS 26: when the TV wakes, LG's boot manager relaunches Home with {boot:true}, but the compositor sends it no keyboard: the page
   is shown without the focus and every key is lost until Back is held. Then the service lets the picker take the remote for a moment
   and give it back (POST /api/refocus, only on TVs that need it); tried twice at most. */
var wakeTries = 0;
function checkWakeFocus(first) {
  if (first) wakeTries = 0;
  setTimeout(
    function () {
      if (document.hidden || document.hasFocus() || wakeTries >= 2) return;
      wakeTries++;
      logLine('launcher shown without the remote after a wake (' + wakeTries + ')');
      api('/api/refocus', {})
        .then(function (r) {
          if (r && r.done) checkWakeFocus(false);
        })
        .catch(function () {});
    },
    first ? 800 : 1500
  );
}
/* Home shown again: the screen still shows what it did when it was left. The reload keeps the page busy for most of a second, so it
   starts after two animation frames, when the new time is on screen */
function reloadAfterPaint() {
  requestAnimationFrame(function () {
    requestAnimationFrame(function () {
      load();
      refreshSoon();
    });
  });
}
document.addEventListener('webOSRelaunch', function () {
  var p = {};
  try {
    p = JSON.parse(webOSSystem.launchParams || '{}');
  } catch (e) {}
  csClose();
  logLine('launcher relaunch ' + JSON.stringify(p).slice(0, 120) + (LIVE.on ? ' (live on)' : ''));
  if (p && p.boot) checkWakeFocus(true);
  if (p && p.guide && guidePage() && PAGER.on && PAGER.id === guidePage()) {
    noteGuideFrom(p);
    PAGER.send({ cytv: 'guide' });
    return;
  } /* the Guide button while the TV guide is open */
  if (LIVE.on && p && p.guide && liveOn()) {
    LIVE.toggleGuide();
    return;
  } /* the Guide button while Live TV is open */
  if (guarded() && liveBlip && p && p.keepAlive && !p.inputs && !p.live) {
    liveBlip = false;
    LIVE.resume();
    return;
  }
  csSearchEnd();
  if (PAGER.on && !(p && (p.live || p.page))) PAGER.home(); /* Home pressed: back to the first page */
  tick();
  reloadAfterPaint();
  wantInputs(PAGER.load());
});
document.addEventListener('visibilitychange', function () {
  if (document.hidden) {
    if (guarded()) {
      liveBlip = true;
      logLine('launcher hidden right after a Live TV launch: Live TV stays on');
      return;
    }
    WALL.hidden();
    stopMoving(); /* leaving Home while a tile is moved keeps where it is now */
    SCENES.hidden();
    if (LIVE.on) LIVE.exit();
    closeRunningMenu();
  } else if (guarded()) LIVE.resume();
  else {
    /* hidden in those 5 s and only shown again later: the TV really went elsewhere */
    if (liveBlip && LIVE.on) LIVE.exit();
    liveBlip = false;
    pageOnShow(); /* before the refresh below, which keeps the page busy for most of a second */
    tick(); /* else the old time stays until the next quarter minute */
    reloadAfterPaint();
    WALL.shown();
    SCENES.shown();
    if (PAGER.on) PAGER.report(); /* back on a page: the Home key is bound again at once (the service may have restarted meanwhile) */
  }
});

function clockText(el, value) {
  if (el.textContent !== value) el.textContent = value;
}
function tick() {
  var d = new Date();
  try {
    clockText($('time'), d.toLocaleTimeString(LOC, clockOpts()));
    clockText($('date'), d.toLocaleDateString(LOC, { weekday: 'long', day: 'numeric', month: 'long' }));
  } catch (e) {
    clockText($('time'), ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2));
  }
  /* greeting line (shown only when the theme turns clock.greeting on, with the stacked layout) */
  var g = $('greet');
  if (g) {
    var h = d.getHours();
    clockText(g, h < 12 ? t('Good morning') : h < 18 ? t('Good afternoon') : t('Good evening'));
  }
  tickCards();
  SCENES.tick();
}
setInterval(tick, 15000);
tick();
