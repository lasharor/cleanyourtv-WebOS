/* ---------- Live TV (plays the user's M3U playlist in the TV's own video player) ---------- */
var LIVE_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 130 130"><rect width="130" height="130" fill="#ef4f5f"/><rect x="25" y="36" width="80" height="54" rx="13" fill="none" stroke="#fff" stroke-width="8"/><path d="M58 52 L58 74 L77 63 Z" fill="#fff"/><path d="M48 104 H82" stroke="#fff" stroke-width="8" stroke-linecap="round"/></svg>'
  );
var LIVE = (function () {
  var chans = [],
    groups = [],
    byNum = {},
    byKey = {},
    cur = 0,
    epgNow = {},
    video = null,
    variants = [],
    vi = 0,
    beginT = 0,
    pend = false,
    osdT = 0,
    numT = 0,
    numBuf = '',
    spinT = 0,
    failed = false,
    loaded = false,
    setupT = 0,
    fetchT = 0;
  var streams = [],
    si = 0,
    reloads = 0,
    started = false,
    stallT = 0,
    playedT = 0,
    gen = 0,
    tuneT = 0,
    toastT = 0,
    statsT = 0;
  var S = { fav: [], recent: [], failed: {} },
    F = { cc: '', lang: '', q: '' },
    Q = '',
    fac = { cc: [], lang: [], q: [] },
    searching = false,
    stats = false;
  /* the guide has three levels, from left to right: the menu, the categories of a kind of media (m: 'live', 'movie', 'series', 'radio') and
     what is in a category. col is where the remote is: 'm', 'g' (categories) or 'c' (the content); Left and Back go up one. CT: i the row in
     the categories, mi the row in the menu, n the channels per category, last the category each kind was left at */
  var CT = { i: 0, mi: 0, t: 0, n: null, last: {} };
  var L = { open: false, g: 0, m: 'live', col: 'c', ci: 0, list: [] },
    FP = { open: false, i: 0 },
    M = { open: false, i: 0, items: [] },
    o = { on: false };
  var tuneAt = 0; /* when the channel was chosen, for the timing in perfMark */
  /* the tabs after Recent: Radio (stations of the playlist), Movies and Series (an Xtream account, read from the service a level at a time).
     A film or an episode plays as channel -1 (byNum[-1]), with pause, seeking and the place it was left kept per title. */
  /* what the phone page (Manage your content) changed: rev of the channel list read, the guide on Favourites, the code on screen */
  /* the search goes through everything. Its screen is one of the kinds of media (L.m 'search'): what was found, per kind, takes the place
     of the categories. text is what was typed, q the same folded, rows the results per kind, k the kind that shows, at the row a film or
     a series was chosen from, from where the search was started, busy while the service still looks */
  var SR = { text: '', q: '', rows: {}, k: '', at: 0, from: null, busy: false, t: 0 };
  var loadedRev = -1,
    startFav = false,
    favNum = false /* chosen on the phone page: only the favourites have a number, their place */,
    MG = { open: false, t: 0 };
  /* the people of the selected film or series, above the posters: Up from the first row goes into them, OK looks for a person's films and
     series. on: the remote is there, at person i of title k; data the people per title */
  var PP = { on: false, i: 0, k: '', data: {} };
  var EX = [],
    LB = {},
    LI = {},
    seekTo = 0,
    vodG = -1,
    forceG = -1,
    vodTick = 0,
    osdHeld = false; /* the banner stays up (radio, a paused film) */
  /* Replay (Blue in the guide on a channel whose server keeps past programmes): they are listed in place of the tab's channels */
  var RP = { on: false, ch: null, rows: null, err: '', ci: 0, playing: false },
    libOn = false;
  /* the time grid, the other view of the guide: channels down, hours across. t0 is the left edge, at the moment the selection is on (it
     stays when Up and Down change the channel), data the programmes read per guide id, ch the channel a replay was started from */
  var GSPAN = 9000 /* seconds across the screen */,
    GPAGE = 5400 /* seconds a scroll moves */,
    GR = { view: false, t0: 0, at: 0, data: {}, n: 0, ch: null };
  /* the banner of a TV channel with a guide: at and t0 as in the grid, num the channel it was made for, data the programmes per guide id
     ({at: when they were read, list}); open: the programmes show, after Left or Right; moved: these chose one, so OK is about
     that one */
  var OB = { num: 0, t0: 0, at: 0, open: false, moved: false, data: {}, n: 0 };
  /* the parental lock: categories locked on the phone page ask for the PIN; given once, it holds until Live TV closes */
  var LK = { locks: null, open: false },
    PN = { open: false, v: '', i: 0, fn: null, err: '' },
    PADK = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'];
  /* the next episode after one ends (a countdown), the sleep timer */
  var NX = { on: false, left: 0, t: 0, r: null, seq: null },
    SL = { at: 0, warn: false },
    SLEEPS = [0, 15, 30, 60, 90, 120];
  var START_MS = 15000,
    STALL_MS = 8000;
  function lesc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function layer(id, on) {
    $(id).classList.toggle('on', !!on);
  }
  function msg(h) {
    setHtml($('lv-msg'), h);
    layer('lv-msg', true);
  }
  function toastL(s) {
    var e = $('lv-toast');
    e.textContent = s;
    layer('lv-toast', true);
    clearTimeout(toastT);
    toastT = setTimeout(function () {
      layer('lv-toast', false);
    }, 2200);
  }
  /* A plain .m3u8 address is set as the element's src (the type is not needed); anything else keeps its <source type> variants. */
  function variantsFor(url) {
    var v = [];
    if (/\.m3u8(\?|$)/.test(url)) return [{ src: url, type: '' }];
    /* An Xtream .ts link plays at once as a plain src (1-2 s); the provider's HLS and a typed .ts on webOS 5/6 only stall until START_MS.
       They stay as fallbacks (issues 9 and 13). */
    if (/\/live\/.+\.ts(\?|$)/.test(url)) {
      v.push({ src: url, type: '' });
      v.push({ src: url.replace(/\.ts(\?|$)/, '.m3u8$1'), type: 'application/x-mpegURL' });
      v.push({ src: url, type: 'application/x-mpegURL' });
      return v;
    }
    /* Any other address (often without an extension, e.g. http://host:port/user/pass/8078) also starts as a plain src: typed as HLS
       first it took about 30 s on webOS 5, plain about 2 s (issue 13). HLS stays as the fallback. */
    v.push({ src: url, type: '' });
    v.push({ src: url, type: 'application/x-mpegURL' });
    return v;
  }
  /* A try that does not start costs up to START_MS. The stream and the try a channel played with last time are kept (by its key, no address)
     when they are not the first ones, and come first the next time. */
  var TRIES = {},
    tried = 0; /* streams of the channel that failed since it was chosen */
  try {
    TRIES = JSON.parse(localStorage.getItem('live.tries')) || {};
  } catch (e) {}
  function tryOrder(list, first) {
    return first > 0 && first < list.length ? [list[first]].concat(list.slice(0, first), list.slice(first + 1)) : list;
  }
  function setStream(i, first) {
    si = i;
    variants = tryOrder(variantsFor(streams[i].url), first || 0);
    vi = 0;
  }
  function keepTry(c) {
    if (!c || !c.key || c.num !== cur || !started || !variants[vi]) return;
    var d = variants[vi],
      n = 0,
      old = TRIES[c.key];
    variantsFor(streams[si].url).forEach(function (x, i) {
      if (x.src === d.src && x.type === d.type) n = i;
    });
    if (!si && !n) {
      if (!old) return;
      delete TRIES[c.key];
    } else {
      if (old && old[0] === si && old[1] === n) return;
      delete TRIES[c.key]; /* written again at the end: the oldest goes first */
      TRIES[c.key] = [si, n];
      var ks = Object.keys(TRIES);
      if (ks.length > 200) delete TRIES[ks[0]];
    }
    try {
      localStorage.setItem('live.tries', JSON.stringify(TRIES));
    } catch (e) {}
  }

  /* ---------- what the viewer did (kept in the service) ---------- */
  function isFav(c) {
    var f = libFav(c);
    return f ? !!vodFavs()[f.k] : S.fav.indexOf(c.key) >= 0;
  }
  /* films and series have favourites of their own, kept on this TV like the places in them: {'movie:id' or 'series:id': what a row needs} */
  var VF = null;
  function vodFavs() {
    return VF || (VF = kept('live.vodfav'));
  }
  /* what a row, or the film that plays, is as a favourite; a season or an episode stands for its series */
  function libFav(c) {
    c = (c && c.row) || c;
    var l = c && c.lib,
      x = (l && l.extra) || {};
    if (!l) return null;
    if (l.type === 'movie' || l.type === 'series')
      return { k: l.type + ':' + l.id, type: l.type, id: l.id, n: c.name, l: c.logo, s: l.sub, u: c.url };
    return x.sid ? { k: 'series:' + x.sid, type: 'series', id: x.sid, n: x.sn, l: c.logo, s: '', u: '' } : null;
  }
  /* the favourites that have a number, stations and TV channels apart */
  function favsLike(radio) {
    return S.fav
      .map(function (k) {
        return byKey[k];
      })
      .filter(function (c) {
        return c && isRadio(c) === radio;
      });
  }
  /* the number that is shown with a channel ('' for none), and the channel of a number that was typed */
  function numOf(c) {
    return favNum ? favsLike(isRadio(c)).indexOf(c) + 1 || '' : c.num;
  }
  function byNumber(n) {
    return favNum ? favsLike(!!(byNum[cur] && isRadio(byNum[cur])))[n - 1] : byNum[n];
  }
  /* in the lists of the guide only Favourites is numbered then */
  function numbered() {
    return !favNum || L.g === 1;
  }
  function post(b) {
    api(LIVE_API + '/state', b).catch(function () {});
  }
  function toggleFav(c) {
    var f = libFav(c);
    if (!f && (!c || !c.key)) return;
    var on = !isFav(c);
    if (f) {
      if (on) vodFavs()[f.k] = Object.assign({ at: Date.now() }, f);
      else delete vodFavs()[f.k];
      keep('live.vodfav', VF);
      toastL(t(on ? 'Added to favourites' : 'Removed from favourites'));
      libAgain();
      return;
    }
    S.fav = S.fav.filter(function (k) {
      return k !== c.key;
    });
    if (on && favNum) S.fav.push(c.key); /* last, so the others keep their number */
    else if (on) S.fav.unshift(c.key);
    post({ op: 'fav', key: c.key, on: on });
    toastL(t(on ? 'Added to favourites' : 'Removed from favourites'));
    if (L.open) {
      L.list = listFor(L.g);
      L.ci = Math.max(0, Math.min(L.ci, L.list.length - 1));
      drawList();
    }
  }
  /* moving a favourite (Options > Move): Up and Down take the channel along, OK leaves it there, Back puts it back. fav: how they were */
  var MV = { on: false, fav: null };
  function canMove() {
    return ADDON === 'iptv' && L.g === 1 && L.m !== 'search' && !RP.on && L.list.length > 1;
  }
  function moveFav(d) {
    var a = L.list[L.ci],
      b = L.list[L.ci + d];
    if (!a || !b) return;
    S.fav = S.fav.map(function (k) {
      return k === a.key ? b.key : k === b.key ? a.key : k;
    });
    L.list = listFor(L.g);
    L.ci += d;
    drawList();
    fetchVisible();
  }
  function endMove(keep) {
    if (!MV.on) return;
    MV.on = false;
    if (keep) post({ op: 'order', keys: S.fav });
    else {
      var c = L.list[L.ci];
      S.fav = MV.fav;
      L.list = listFor(L.g);
      L.ci = Math.max(0, L.list.indexOf(c));
    }
    if (L.open) drawList();
  }
  function markPlayed(c) {
    if (!c || !c.key) return;
    S.recent = [c.key]
      .concat(
        S.recent.filter(function (k) {
          return k !== c.key;
        })
      )
      .slice(0, 30);
    post({ op: 'recent', key: c.key });
    if (S.failed[c.key]) {
      delete S.failed[c.key];
      post({ op: 'failed', key: c.key, on: false });
    }
  }

  /* ---------- the player: one <video>, several streams per channel, tuning screen, recovery ---------- */
  /* One <video> element for the whole session: creating and destroying it on every channel change makes the TV rebuild its video plane. */
  var lastTime = -1,
    lastProgressAt = 0 /* when the picture time last moved, for the stall watchdog */,
    progressT = 0,
    healthyT = 0;
  /* Some TVs (webOS 25) freeze a stream without a 'waiting' event, so nothing armed the stall timer (issue 109): a started stream whose
     picture time has not moved for STALL_MS is reloaded by stalled(), as after 'waiting'. When 'waiting' fires first, startVariant() has
     reset 'started' by then and this does nothing. */
  function watchProgress() {
    if (!started || pend || !video || !o.on || document.hidden) return;
    if (cur === -1) {
      /* a film the viewer paused is not a stall; while it plays, its place is kept every 10 s and the banner's time follows */
      if (++vodTick % 10 === 0) saveVodPos();
      if (osdHeld && !video.paused) showOsd(); /* played again (Play on the remote, or play() answering late): the banner goes in 5 s */
      if ($('lv-osd').classList.contains('on')) fillOsd();
      if (video.paused && !video.ended) {
        lastProgressAt = Date.now();
        return;
      }
    }
    /* webOS 25 can leave the element paused and ended (issue 224): a live stream that ended is a stall, not a channel that stopped */
    if (video.ended) {
      lastProgressAt = Date.now();
      stalled();
      return;
    }
    if (lastProgressAt && Date.now() - lastProgressAt >= STALL_MS) {
      lastProgressAt = Date.now();
      stalled();
    }
  }
  function ensureVideo() {
    if (video) return video;
    var v = document.createElement('video');
    v.autoplay = true;
    video = v;
    /* Not every TV fires 'playing' again after 'waiting' (or at all for some streams), so moving picture time counts as playing too */
    function onPlaying() {
      clearTimeout(spinT);
      clearTimeout(stallT);
      lastProgressAt = Date.now();
      layer('lv-spin', false);
      layer('lv-tune', false);
      if (!started) {
        started = true;
        /* after half a minute of playing the one reload a stall gets is available again: a freeze every few hours is not a dead stream */
        clearTimeout(healthyT);
        healthyT = setTimeout(function () {
          reloads = 0;
        }, 30000);
        perfMark('live playing ' + (Date.now() - tuneAt) + ' variant ' + vi + (variants[vi] && variants[vi].type ? ' typed' : ' src'));
        clearTimeout(playedT);
        var c = byNum[cur];
        playedT = setTimeout(function () {
          markPlayed(c);
          keepTry(c);
        }, 3000);
      }
    }
    v.addEventListener('playing', onPlaying);
    /* a film starts where it was left, also after a reload */
    v.addEventListener('loadedmetadata', function () {
      if (seekTo > 0 && cur === -1) {
        try {
          v.currentTime = seekTo;
        } catch (e) {}
      }
      seekTo = 0;
      setTimeout(applyTrackPrefs, 800);
      setTimeout(loadLgSubs, 1200);
    });
    /* tracks can come after the metadata (HLS): the chosen language again, and the banner says the menu has them */
    try {
      if (v.audioTracks && v.audioTracks.addEventListener) v.audioTracks.addEventListener('addtrack', applyTrackPrefs);
      if (v.textTracks && v.textTracks.addEventListener) v.textTracks.addEventListener('addtrack', applyTrackPrefs);
    } catch (e) {}
    v.addEventListener('timeupdate', function () {
      if (v.currentTime !== lastTime) {
        lastTime = v.currentTime;
        if (v.currentTime > 0) onPlaying();
      }
    });
    v.addEventListener('waiting', function () {
      layer('lv-spin', true);
      if (started) {
        clearTimeout(stallT);
        stallT = setTimeout(stalled, STALL_MS);
      }
    });
    /* the TV pausing or ending a live stream by itself (issue 224) is a stall too: reload it unless it is playing again by then */
    v.addEventListener('pause', function () {
      if (!o.on || !started || pend || failed || document.hidden) return;
      if (cur === -1) {
        saveVodPos();
        return;
      }
      clearTimeout(stallT);
      stallT = setTimeout(function () {
        if (video === v && v.paused && !document.hidden && o.on && started && !pend && !failed) stalled();
      }, 1500);
    });
    v.addEventListener('ended', function () {
      if (video === v && o.on && started && !pend && !failed) stalled();
    });
    /* capture: a failing <source> reports on the <source>, and that event does not bubble; an old, removed <source> is ignored */
    v.addEventListener(
      'error',
      function (e) {
        if (e.target === v || e.target.parentNode === v) onError();
      },
      true
    );
    $('lv-stage').appendChild(v);
    progressT = setInterval(watchProgress, 1000);
    return v;
  }
  function release() {
    clearTimeout(spinT);
    clearTimeout(beginT);
    clearTimeout(stallT);
    clearTimeout(playedT);
    clearTimeout(tuneT);
    clearTimeout(healthyT);
    clearInterval(progressT);
    progressT = 0;
    pend = false;
    if (video) {
      try {
        video.pause();
        video.removeAttribute('src');
        while (video.firstChild) video.removeChild(video.firstChild);
        video.load();
      } catch (e) {}
      if (video.parentNode) video.parentNode.removeChild(video);
      video = null;
    }
  }
  function tuneText() {
    var c = byNum[cur];
    return t('Tuning...') + (streams.length > 1 ? '  ' + t('Stream') + ' ' + (si + 1) + '/' + streams.length : '');
  }
  function showTune() {
    var c = byNum[cur];
    $('lv-tune').textContent = (c ? c.name + '  ' : '') + tuneText();
    layer('lv-tune', true);
  }
  function stalled() {
    /* a live stream that stopped: reload it once, then move on */
    if (!video || pend || !started) return;
    if (cur === -1) {
      if (video.ended) {
        vodEnded();
        return;
      }
      if (video.currentTime > 0) seekTo = video.currentTime;
    }
    if (reloads < 1) {
      reloads++;
      startVariant();
    } else onError();
  }
  function onError() {
    if (!video || pend) return;
    if (vi < variants.length - 1) {
      vi++;
      startVariant();
      return;
    }
    if (++tried < streams.length) {
      reloads = 0;
      setStream((si + 1) % streams.length);
      startVariant();
      return;
    } /* the channel's next stream */
    giveUp();
  }
  function startVariant() {
    clearTimeout(spinT);
    clearTimeout(stallT);
    clearTimeout(healthyT);
    pend = false;
    started = false;
    lastTime = -1;
    lastProgressAt = 0;
    var v = ensureVideo(),
      d = variants[vi];
    layer('lv-spin', true);
    showTune();
    while (v.firstChild) v.removeChild(v.firstChild);
    if (!d.type) {
      v.src = d.src;
    } else {
      v.removeAttribute('src');
      var src = document.createElement('source');
      src.src = d.src;
      src.type = d.type;
      v.appendChild(src);
      v.load();
    }
    spinT = setTimeout(function () {
      if (v === video && !started && !failed && !(v.readyState >= 3 && !v.paused)) onError();
    }, START_MS);
  }
  var WHY = {
    refused: 'The server refused the stream: it may be blocked in your country or need special request headers.',
    gone: 'The stream was not found (404): the channel is offline or its address has changed.',
    server: 'The stream server reported an error.',
    notvideo: 'The address answers with a web page, not a video.',
    drm: 'This stream is protected by DRM and cannot be played here.',
    unreachable: 'The stream server cannot be reached.',
    slow: 'The stream is too slow to start.',
    ok: 'The stream answers, but the TV could not play it: probably a format it cannot decode.',
    unknown: 'This channel is not available.',
  };
  function giveUp() {
    clearTimeout(spinT);
    clearTimeout(stallT);
    layer('lv-spin', false);
    layer('lv-tune', false);
    failed = true;
    var c = byNum[cur],
      g = gen;
    if (!c) return;
    if (c.key && !S.failed[c.key]) {
      S.failed[c.key] = Date.now();
      post({ op: 'failed', key: c.key, on: true });
    }
    var head = '<b>' + lesc(c.name) + '</b>',
      tail = '<div class="small">' + t('Press OK to try again.') + '</div>';
    if (!c.key) {
      /* a film or an episode: not in the stored playlist, so the service does not probe it */
      msg(head + '<div>' + t('This video could not be played: the TV may not decode its format.') + '</div>' + tail);
      return;
    }
    msg(head + '<div>' + t('This channel is not available.') + '</div><div class="small">' + t('Checking why...') + '</div>');
    api(LIVE_API + '/probe?key=' + encodeURIComponent(c.key) + '&i=0').then(
      function (r) {
        if (g !== gen || !failed) return;
        msg(head + '<div>' + t(WHY[r.reason] || WHY.unknown) + '</div>' + tail);
      },
      function () {
        if (g === gen && failed) msg(head + '<div>' + t(WHY.unknown) + '</div>' + tail);
      }
    );
  }
  /* defer: while zapping (Up/Down) the new channel starts only once the keys have paused, so skipped channels never reach the provider */
  /* a channel with no stream address (the LG tuner's) is opened by the add-on that brought it (LG's Live TV on that channel), and this page
     steps aside. The guide lists it and shows its programmes like any other channel. */
  function openChannel(c) {
    api(LIVE_API + '/open', { id: c.id }).then(
      function (r) {
        if (r && r.error) toastL(t(r.error));
        else {
          /* a channel of the TV's own tuner has no stream here: it is remembered so the guide opens on it next time */
          try {
            localStorage.setItem('live.tuned', String(c.num));
          } catch (e) {}
          /* LG's Live TV is in front now. The page stays where it is, with the guide closed, so the Guide button finds it ready and opens the
             guide at once instead of going through the launcher's Home first */
          closeList();
        }
      },
      function () {
        toastL(t('The helper is not reachable.'));
      }
    );
  }
  /* the channel to play when the page opens: the last one, or the first that has a stream */
  function firstPlayable(pref) {
    if (byNum[pref] && byNum[pref].url && !isLocked(byNum[pref])) return pref;
    for (var i = 0; i < chans.length; i++) if (chans[i].url && !isLocked(chans[i])) return chans[i].num;
    return 0;
  }
  function play(num, quiet, defer) {
    var c = byNum[num];
    if (!c) return;
    if (num !== -1 && isLocked(c)) {
      askPin(function () {
        play(num, quiet, defer);
      });
      return;
    }
    if (!c.url) return openChannel(c);
    if (cur === -1 && num !== -1) saveVodPos();
    if (num !== -1) seekTo = 0;
    gen++;
    cur = num;
    try {
      if (num !== -1) localStorage.setItem('live.last', String(num));
    } catch (e) {}
    tuneAt = Date.now();
    streams = [{ url: c.url, q: c.q }].concat(c.alt);
    reloads = 0;
    tried = 0;
    failed = false;
    var kept = (c.key && TRIES[c.key]) || [0, 0];
    if (kept[0] < streams.length) setStream(kept[0], kept[1]);
    else setStream(0);
    layer('lv-msg', false);
    clearTimeout(beginT);
    clearTimeout(spinT);
    clearTimeout(stallT);
    clearTimeout(playedT);
    if (defer) {
      pend = true;
      if (video) {
        try {
          video.pause();
        } catch (e) {}
      }
      layer('lv-spin', true);
      showTune();
      beginT = setTimeout(startVariant, defer);
    } else startVariant();
    /* from the TV's own service, not the provider: at once, so the banner is complete while the picture starts */
    loadEpg([c.id]);
    lineFetch(c);
    if (!quiet) showOsd();
    else fillOsd();
  }
  /* a channel that was picked: the one already on goes on as it is, only the banner shows (one that failed, paused or hangs starts again) */
  function watch(num) {
    var on = num === cur && num !== -1 && !failed && video && !isLocked(byNum[num]);
    if (on && (!started || (!video.paused && video.readyState >= 3))) showOsd();
    else play(num);
  }
  function pickStream(i) {
    var c = byNum[cur];
    if (!c || i < 0 || i >= streams.length) return;
    gen++;
    failed = false;
    reloads = 0;
    tried = 0;
    setStream(i);
    layer('lv-msg', false);
    startVariant();
  }

  /* ---------- the banner ---------- */
  function hm(ts) {
    var d = new Date(ts * 1000);
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  function facts(c) {
    var a = [];
    if (c.fl & 8) a.push(t('Radio'));
    if (c.cc) a.push(cname(c.cc));
    if (c.lang) a.push(c.lang);
    if (c.q) a.push(c.q);
    if (c.alt.length) a.push(c.alt.length + 1 + ' ' + t('streams'));
    return a.join('  ·  ');
  }
  function setLogo(url) {
    var lg = $('lv-ologo');
    if (!url) {
      lg.style.display = 'none';
      return;
    }
    lg.style.display = '';
    if (lg.getAttribute('src') === url) return;
    /* the last channel's logo does not stay beside the new name while the new one loads */
    lg.style.visibility = 'hidden';
    lg.onload = function () {
      lg.style.visibility = '';
    };
    lg.src = url;
  }
  /* the programmes of the channel, and of the two on either side: Up and Down then show a complete banner at once */
  function lineFetch(c) {
    if (ADDON !== 'iptv' || c.num === -1) return;
    var i = chans.indexOf(c),
      now = Date.now(),
      ids = chans
        .slice(Math.max(0, i - 2), i + 3)
        .map(function (x) {
          return x.id;
        })
        .filter(function (id) {
          return id && !(OB.data[id] && now - OB.data[id].at < 1800000);
        });
    if (!ids.length) return;
    if (OB.n > 100) {
      OB.data = {};
      OB.n = 0;
    }
    var s = Math.floor(now / 1000);
    api(LIVE_API + '/epg?ids=' + encodeURIComponent(ids.join(',')) + '&from=' + (s - 24 * 3600) + '&to=' + (s + 24 * 3600))
      .then(function (x) {
        ids.forEach(function (id) {
          OB.data[id] = { at: now, list: (x[id] && x[id].list) || [] };
          OB.n++;
        });
        if (byNum[cur] && ids.indexOf(byNum[cur].id) >= 0) fillOsd();
      })
      .catch(function () {});
  }
  function lineList(c) {
    return (c && c.num !== -1 && !(c.fl & 8) && OB.data[c.id] && OB.data[c.id].list) || [];
  }
  function lineNow() {
    var c = byNum[cur];
    OB.num = c ? c.num : 0;
    OB.moved = false;
    OB.at = Math.floor(Date.now() / 1000);
    OB.t0 = half(OB.at);
  }
  /* the banner with the programmes: the one Left and Right are on, and the hours around it */
  function fillLine(c, list) {
    var now = Math.floor(Date.now() / 1000);
    if (!OB.moved && (now >= OB.t0 + 5400 || now < OB.t0)) lineNow();
    if (!OB.moved) OB.at = now;
    var p = gridCell(list, OB.at)[2];
    $('lv-onow').textContent = p ? p[2] : t('No guide data');
    $('lv-onext').textContent = p ? progTime(p, now) + (p[1] <= now && hasReplay(c) ? '  ·  ' + t('Replay') : '') : '';
    $('lv-odesc').textContent = (p && p[3]) || '';
    setHtml($('lv-oline'), gridHours(OB.t0) + '<div class="gline">' + gridCells(c, list, OB, now, true) + '</div>' + gridLine(OB.t0, now));
  }
  function progTime(p, now) {
    return (
      (dayName(p[0]) === t('Today') ? '' : dayName(p[0]) + '  ') +
      hm(p[0]) +
      ' – ' +
      hm(p[1]) +
      (p[0] <= now && now < p[1] ? '  ·  ' + t('%d min left').replace('%d', Math.ceil((p[1] - now) / 60)) : '')
    );
  }
  /* Left and Right while watching: the first press shows the programmes, the next ones go through them */
  function lineStep(d) {
    var c = byNum[cur],
      l = lineList(c);
    if (!l.length) return;
    if (!OB.open || OB.num !== c.num || !$('lv-osd').classList.contains('on')) {
      lineNow();
      OB.open = true;
      return;
    }
    timeStep(OB, l, d, Math.floor(Date.now() / 1000) + 24 * 3600);
    OB.moved = !timeOnNow(OB, l);
  }
  /* OK on a past programme chosen in the banner; false for anything else (OK opens the guide) */
  function lineOk() {
    var c = byNum[cur],
      p = OB.open && OB.moved && c && OB.num === cur && $('lv-osd').classList.contains('on') && gridCell(lineList(c), OB.at)[2];
    if (!p || p[1] > Date.now() / 1000) return false;
    playPast(c, p);
    return true;
  }
  /* the channel watched before this one: S.recent has what played for a few seconds, the latest first */
  function previous() {
    for (var i = 0; i < S.recent.length; i++) {
      var c = byKey[S.recent[i]];
      if (c && c.url && c.num !== cur && !isLocked(c)) return c;
    }
    return null;
  }
  /* the banner: what is on and how long it takes; the programmes around it after Left or Right */
  /* the colour keys while watching: Yellow has the languages when there is something to choose */
  function playKeys(c) {
    var opt = [t('Options')];
    if (audioList().length > 1) opt.push(t('Audio language'));
    if (textList().length) opt.push(t('Subtitles'));
    return keysHtml((c.key || libFav(c) ? [['kg', t('Favourite')]] : []).concat([['ky', opt.join('  ·  ')]]));
  }
  function fillOsd() {
    var c = byNum[cur];
    if (!c) return;
    var line = lineList(c),
      now = Math.floor(Date.now() / 1000),
      tl = OB.open && OB.num === c.num && line.length > 0,
      cl = $('lv-osd').classList;
    cl.toggle('tl', tl);
    cl.toggle('vod', c.num === -1);
    $('lv-oclock').textContent = new Date().toLocaleTimeString(LOC, clockOpts());
    setLogo(c.logo);
    setHtml($('lv-okeys'), playKeys(c));
    if (c.num === -1) {
      fillVodOsd(c);
      return;
    }
    var e = epgNow[c.id] || {},
      p = (line.length && gridCell(line, now)[2]) || e.now,
      nx = p && ((line.length && gridCell(line, p[1])[2]) || e.next),
      sm = c.q ? '   ·   ' + c.q : '';
    $('lv-oname').textContent = [numOf(c), p || tl ? c.name : ''].filter(Boolean).join('   ') + sm;
    $('lv-oafter').textContent = nx && !tl ? t('Next') + '   ' + hm(nx[0]) + '   ' + nx[2] : '';
    if (tl) {
      fillLine(c, line);
      return;
    }
    /* without a guide the channel itself is the title */
    $('lv-onow').textContent = p ? p[2] : c.name;
    $('lv-onext').textContent = p ? progTime(p, now) : '';
    $('lv-odesc').textContent = '';
    $('lv-obar').style.width = p ? pct(p, now) + '%' : '0';
    cl.toggle('nobar', !p);
  }
  function showOsd() {
    fillOsd();
    layer('lv-osd', true);
    clearTimeout(osdT);
    var c = byNum[cur];
    /* radio has no picture; a film the viewer paused shows where it is. A film that is still starting counts as playing: its video is
       paused until the first picture, and the banner would never go. */
    osdHeld = !!(c && (c.fl & 8 || (c.num === -1 && video && video.paused && started && !pend && !failed)));
    if (osdHeld) return;
    osdT = setTimeout(function () {
      layer('lv-osd', false);
      OB.open = false; /* the next one starts small, at now */
    }, 5500);
  }
  function loadEpg(ids, cb) {
    ids = ids.filter(function (i) {
      return i;
    });
    if (!ids.length) {
      cb && cb();
      return;
    }
    api(LIVE_API + '/epg?ids=' + encodeURIComponent(ids.join(',')))
      .then(function (x) {
        for (var k in x) epgNow[k] = x[k];
        if (byNum[cur] && ids.indexOf(byNum[cur].id) >= 0) fillOsd();
        cb && cb();
      })
      .catch(function () {
        cb && cb();
      });
  }
  setInterval(function () {
    if (o.on && byNum[cur]) {
      loadEpg([byNum[cur].id]);
      lineFetch(byNum[cur]);
    }
    if (o.on && L.open && !searching && gridOn()) drawList(true); /* the line of now moves */
  }, 30000);

  /* ---------- the guide: tabs, favourites, recents, filters, search ---------- */
  var full = {};
  /* a country's name, looked up once: the search asks for it for every channel, and Intl.DisplayNames is slow to make */
  var cnames = {};
  function cname(code) {
    if (cnames[code] !== undefined) return cnames[code];
    var name = code;
    try {
      if (window.Intl && Intl.DisplayNames) {
        var n = new Intl.DisplayNames([LOC], { type: 'region' }).of(code);
        if (n && n !== code) name = n;
      }
    } catch (e) {}
    return (cnames[code] = name);
  }
  /* what the search looks in, folded once per channel (or per film) and kept with it: a list can have tens of thousands, and every
     letter typed goes through all of them */
  function chText(c) {
    if (c._f === undefined) c._f = fold(c.name + ' ' + c.cc + ' ' + cname(c.cc || '') + ' ' + c.lang + ' ' + c.cats.join(' '));
    return c._f;
  }
  function rowText(r) {
    if (r._f === undefined) r._f = fold(r.name);
    return r._f;
  }
  function passes(c) {
    if (F.cc && c.cc !== F.cc) return false;
    if (F.lang && c.lang !== F.lang) return false;
    if (F.q && c.q !== F.q) return false;
    return true;
  }
  function baseList(g, radio) {
    if (radio === undefined) radio = L.m === 'radio';
    function ofKind(c) {
      return c && isRadio(c) === radio;
    }
    function known(k) {
      return byKey[k];
    }
    if (g === 1) return S.fav.map(known).filter(ofKind);
    if (g === 2) return S.recent.map(known).filter(ofKind);
    if (g === 0 || exOf(g)) return chans.filter(ofKind); /* every channel, or every station (Movies and Series never reach here) */
    var n = groups[g - gb()];
    return chans.filter(function (c) {
      return ofKind(c) && c.cats.indexOf(n) >= 0;
    });
  }
  function listFor(g) {
    if (RP.on)
      return (RP.rows || []).filter(function (r) {
        return !Q || rowText(r).indexOf(Q) >= 0;
      });
    if (L.m === 'search') return SR.rows[SR.k] || [];
    var x = exOf(g);
    if (x && x.k !== 'radio') return libList(x.k);
    return baseList(g).filter(passes);
  }
  function tabNames() {
    return [t('All channels'), t('Favourites'), t('Recent')]
      .concat(
        EX.map(function (x) {
          var s = LB[x.k];
          return x.name + (s && s.stack.length > 1 ? ' › ' + s.stack[s.stack.length - 1].title : '');
        })
      )
      .concat(groups);
  }
  /* ---------- the menu and the categories, on the left ---------- */
  /* how many TV channels and radio stations there are, in all (n) and per category (g) */
  function countKinds(list) {
    var r = { live: { n: 0, g: {} }, radio: { n: 0, g: {} } };
    list.forEach(function (c) {
      var k = r[c.fl & 8 ? 'radio' : 'live'];
      k.n++;
      c.cats.forEach(function (x) {
        k.g[x] = (k.g[x] || 0) + 1;
      });
    });
    return r;
  }
  function counts() {
    return CT.n || (CT.n = countKinds(chans));
  }
  function exIndex(k) {
    for (var i = 0; i < EX.length; i++) if (EX[i].k === k) return i + 3;
    return 0;
  }
  function isLib() {
    return L.m === 'movie' || L.m === 'series';
  }
  /* the menu of the guide: {k: what it opens, n: its name} */
  function menuRows() {
    var r = [];
    if (counts().live.n || !EX.length) {
      r.push({ k: 'live', n: ADDON === 'iptv' ? t('Live TV') : t('TV guide') });
      if (ADDON === 'iptv') r.push({ k: 'guide', n: t('TV guide') });
    }
    ['movie', 'series', 'radio'].forEach(function (k) {
      if (exIndex(k)) r.push({ k: k, n: EX[exIndex(k) - 3].name });
    });
    r.push({ k: 'search', n: t('Search') });
    if (ADDON === 'iptv') r.push({ k: 'manage', n: t('Manage your content') });
    return r;
  }
  var ICONS = {
    live: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8"/>',
    guide: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 4v16"/>',
    movie: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M10 9l5 3-5 3z"/>',
    series: '<rect x="7" y="7" width="14" height="13" rx="2"/><path d="M3 16V5a2 2 0 0 1 2-2h11"/>',
    radio: '<circle cx="12" cy="12" r="2"/><path d="M7 7a7 7 0 0 0 0 10M17 7a7 7 0 0 1 0 10"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M16 16l5 5"/>',
    manage: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
    audio: '<path d="M4 9.5v5h4l5 4v-13l-5 4zM16.5 9a4.5 4.5 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"/>',
    text: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 15h5M15 15h2M7 11h2M12 11h5"/>',
    stream: '<path d="M12 4l9 4.5-9 4.5-9-4.5zM3 13.5l9 4.5 9-4.5"/>',
    fav: '<path d="M12 3l2.7 5.9 6.3.7-4.7 4.3 1.3 6.3L12 17l-5.6 3.2 1.3-6.3L3 9.6l6.3-.7z"/>',
    prev: '<path d="M9 14L4 9l5-5M4 9h10a5.5 5.5 0 0 1 0 11h-4"/>',
    sleep: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
    stats: '<path d="M5 20v-6M12 20V4M19 20v-9"/>',
    move: '<path d="M12 4v16M8 8l4-4 4 4M8 16l4 4 4-4"/>',
    replay: '<path d="M4 4v5h5M4.6 9A8 8 0 1 1 4 13"/>',
    place: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    play: '<path d="M7 4.5l12 7.5-12 7.5z"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
    away: '<path d="M6 6l12 12M18 6L6 18"/>',
    check: '<path d="M5 12.5l5 5L19.5 7"/>',
    more: '<path d="M9 5l7 7-7 7"/>',
  };
  function icon(k) {
    return '<svg viewBox="0 0 24 24">' + (ICONS[k] || '') + '</svg>';
  }
  /* the panel on the right (Yellow): the same rows while watching and in the lists. A row: {ic: its icon, label, val: what it is at,
     on: a switch, tick: chosen or not (a list to choose from), more: it opens a list, step: Left and Right change it, sep: a line above} */
  function panelHtml(over, title, rows, at) {
    var N = 11,
      from = Math.max(0, Math.min(at - 5, rows.length - N)),
      h = '<div class="mo">' + lesc(over) + '</div><h3>' + lesc(title) + '</h3>';
    for (var i = from; i < Math.min(rows.length, from + N); i++) {
      var r = rows[i];
      h +=
        '<div class="mrow' +
        (i === at ? ' f' : '') +
        (r.sep && i > from ? ' sep' : '') +
        '" data-i="' +
        i +
        '">' +
        (r.tick !== undefined ? '<div class="mk">' + (r.tick ? icon('check') : '') + '</div>' : r.ic ? icon(r.ic) : '') +
        '<div class="ml">' +
        lesc(r.label) +
        '</div>' +
        (r.on !== undefined ? '<div class="sw' + (r.on ? ' on' : '') + '"></div>' : '') +
        (r.val ? '<div class="mv">' + (r.step ? '‹  ' : '') + lesc(r.val) + (r.step ? '  ›' : '') + '</div>' : '') +
        (r.more ? '<div class="mm">' + icon('more') + '</div>' : '') +
        '</div>';
    }
    return h;
  }
  function goMenu() {
    clearTimeout(CT.t);
    L.col = 'm';
    CT.mi = 0;
    menuRows().forEach(function (r, i) {
      if (r.k === (L.m === 'live' && GR.view ? 'guide' : L.m)) CT.mi = i;
    });
    drawList(true);
  }
  /* OK on a row of the menu: a kind of media opens on its categories, the TV guide on the channel that plays */
  function menuPick() {
    var k = menuRows()[CT.mi].k;
    if (k === 'manage') {
      closeList();
      openManage();
    } else if (k === 'search') {
      startSearch();
    } else if (k === 'guide') {
      GR.view = true;
      if (L.m !== 'live') setMedia('live');
      gridNow();
      L.col = 'c';
      drawList();
      fetchVisible();
    } else {
      GR.view = false;
      if (L.m !== k) setMedia(k);
      goCats();
    }
  }
  /* the rows of the panel: {n: name, c: how many, g: the tab} for channels, {n, row} for films and series */
  function catRows() {
    if (L.m === 'search') return foundRows();
    if (isLib())
      return libRoot(L.m).map(function (r) {
        return { n: r.name, row: r };
      });
    var k = counts()[L.m],
      all = L.m === 'radio' ? { n: t('All stations'), c: k.n, g: exIndex('radio') } : { n: t('All channels'), c: k.n, g: 0 };
    return [{ n: t('Favourites'), c: baseList(1).length, g: 1 }, { n: t('Recent'), c: baseList(2).length, g: 2 }, all]
      .concat(
        groups.map(function (n, i) {
          return { n: n, c: k.g[n] || 0, g: i + gb() };
        })
      )
      .filter(function (r) {
        return r.c || r.g === L.g; /* the empty ones stay out, but not the one that is open */
      });
  }
  /* the row of the category that is open */
  function catCur(rows) {
    var st = isLib() && LB[L.m] ? LB[L.m].stack : [];
    for (var i = 0; i < rows.length; i++)
      if (rows[i].k ? rows[i].k === SR.k : rows[i].row ? st[1] && st[1].cid === rows[i].row.lib.id : rows[i].g === L.g) return i;
    return 0;
  }
  function catName() {
    if (isLib()) {
      var st = LB[L.m] ? LB[L.m].stack : [];
      return st.length > 1 ? st[st.length - 1].title : '';
    }
    return L.m === 'radio' && L.g === exIndex('radio') ? t('All stations') : tabNames()[L.g] || '';
  }
  function calm() {
    RP.on = false;
    Q = '';
  }
  function setMedia(k) {
    clearTimeout(CT.t);
    calm();
    CT.last[L.m] = L.g;
    if (LB[k] && LB[k].stack[1] && LB[k].stack[1].found) LB[k].stack.length = 1; /* opened from the search before */
    L.m = k;
    L.g = k === 'live' ? CT.last.live || 0 : (k === 'radio' && CT.last.radio) || exIndex(k);
    L.list = listFor(L.g);
    L.ci = 0;
    CT.i = catCur(catRows());
    drawList();
    fetchVisible();
  }
  function goCats() {
    L.col = 'g';
    CT.i = catCur(catRows());
    drawList(true);
    /* films and series with no category open yet: the one the remote is on shows */
    if (isLib() && libTop(L.m) === LB[L.m].stack[0]) catMove(0);
  }
  /* moves in the panel; the content follows when the keys pause (films and series are asked from the provider, so a little later) */
  function catMove(i) {
    CT.i = Math.max(0, Math.min(i, catRows().length - 1));
    drawCats();
    clearTimeout(CT.t);
    CT.t = setTimeout(
      function () {
        if (L.open && L.col === 'g') catOpen(false);
      },
      isLib() ? 500 : 120
    );
  }
  /* shows the category the panel is on; into: and goes to its content */
  function catOpen(into) {
    clearTimeout(CT.t);
    var r = catRows()[CT.i];
    if (!r) return;
    if (r.row && isLocked(r.row)) {
      if (into)
        askPin(function () {
          catOpen(true);
        });
      else {
        LB[L.m].stack.length = 1; /* the last category's films do not stay beside a locked one */
        L.list = [];
        drawList();
      }
      return;
    }
    if (Q || RP.on) calm();
    if (r.k) {
      if (SR.k !== r.k) L.ci = 0;
      SR.k = r.k;
      L.list = listFor(L.g);
      L.ci = Math.max(0, Math.min(L.ci, L.list.length - 1));
    } else if (r.row) {
      var st = LB[L.m].stack;
      if (!st[1] || st[1].cid !== r.row.lib.id) {
        st.length = 1;
        st.push(catLevel(r.row));
      } else if (!into) st.length = 2;
      L.list = listFor(L.g);
      L.ci = Math.max(0, Math.min(libTop(L.m).ci || 0, L.list.length - 1));
    } else {
      L.g = r.g;
      L.list = listFor(L.g);
      L.ci = Math.max(0, L.list.indexOf(byNum[cur]));
    }
    if (into) L.col = 'c';
    drawList();
    fetchVisible();
  }
  function catLevel(row) {
    var own = row.lib.type !== 'cat'; /* Continue watching and Favourites: libList() fills them */
    return {
      title: row.name,
      cid: row.lib.id,
      req: own ? '' : '/lib?kind=' + row.lib.kind + '&cat=' + encodeURIComponent(row.lib.id),
      rows: own ? [] : null,
      ci: 0,
    };
  }
  /* the menu, or the categories: rows on the left, a window of them when there are many */
  function drawCats() {
    var h = '',
      menu = L.col === 'm',
      rows = menu ? menuRows() : L.col === 'g' ? catRows() : [],
      N = menu ? rows.length : 10,
      at = menu ? CT.mi : catCur(rows),
      f = menu ? CT.mi : CT.i,
      cs = Math.max(0, Math.min(f - 4, rows.length - N)),
      top = isLib() ? libTop(L.m) && LB[L.m].stack[0] : null;
    for (var i = cs; i < Math.min(rows.length, cs + N); i++)
      h +=
        '<div class="cat' +
        (i === f ? ' f' : i === at ? ' on' : '') +
        '" data-c="' +
        i +
        '">' +
        (menu ? '<svg viewBox="0 0 24 24">' + ICONS[rows[i].k] + '</svg>' : '') +
        '<div class="cn">' +
        lesc(rows[i].n) +
        '</div>' +
        (rows[i].row && isLocked(rows[i].row) ? LOCK : '') +
        (rows[i].c === undefined ? '' : '<div class="cc">' + rows[i].c + '</div>') +
        '</div>';
    if (L.col === 'g' && !rows.length && L.m !== 'search')
      h = '<div class="empty">' + lesc(top && !top.rows ? t('Loading...') : top && top.err ? t(top.err) : t('Nothing here.')) + '</div>';
    setHtml($('lv-cats'), h);
  }
  /* the keys on the menu and in the panel; false: not one of theirs */
  /* from the categories to the menu, from what was found to where the search was started */
  function levelUp() {
    if (L.m === 'search') leaveSearch();
    else goMenu();
  }
  /* the keys in the menu and in the categories; false: not one of theirs */
  function catKey(k) {
    var menu = L.col === 'm',
      page = k === 33 || k === 427 ? -9 : k === 34 || k === 428 ? 9 : 0,
      d = k === 38 ? -1 : k === 40 ? 1 : page;
    if (d) {
      if (menu) {
        CT.mi = Math.max(0, Math.min(CT.mi + d, menuRows().length - 1));
        drawCats();
      } else catMove(CT.i + d);
    } else if (k === 13 || k === 39) {
      if (menu) menuPick();
      else catOpen(true);
    } else if (k === 461 || k === 27 || k === 8 || (k === 37 && !menu)) {
      if (!menu) levelUp();
      else if (ADDON !== 'iptv') o.exit(); /* the TV guide of the tuner has no player under it: the launcher goes back to the TV */
      else closeList();
    } else if (k === 403) {
      startSearch();
    } else return k === 37 || k === 404 || k === 405 || k === 406; /* nothing here */
    return true;
  }
  /* the tab the guide opens on: the one the playing channel was chosen from ('0' All channels, '1' Favourites, '2' Recent, 'g:<name>' a
     category) while it still holds the channel, else the channel's first category, else All channels */
  /* ex: the kinds of the tabs after Recent ('radio', 'movie', 'series'; 'x:<kind>' is one of them); the categories come after them */
  function guideTab(tab, groups, c, holds, ex) {
    var g = -1,
      b = 3 + (ex ? ex.length : 0);
    if (/^[012]$/.test(tab)) g = +tab;
    else if (tab.indexOf('x:') === 0 && ex && ex.indexOf(tab.slice(2)) >= 0) g = ex.indexOf(tab.slice(2)) + 3;
    else if (tab.indexOf('g:') === 0 && groups.indexOf(tab.slice(2)) >= 0) g = groups.indexOf(tab.slice(2)) + b;
    if (g >= 0 && holds(g)) return g;
    var gi = c.cats[0] ? groups.indexOf(c.cats[0]) : -1;
    return gi >= 0 ? gi + b : 0;
  }
  /* remembers the tab a channel is chosen from, so the guide opens on it again */
  function keepTab() {
    if (L.m === 'search' || isLib()) return; /* a film leaves the category of the channels as it was */
    if (L.g === 2) zapRec = S.recent.slice();
    try {
      localStorage.setItem('live.tab', L.g < 3 ? String(L.g) : exOf(L.g) ? 'x:' + exOf(L.g).k : 'g:' + groups[L.g - gb()]);
    } catch (e) {}
  }
  /* grid: the time grid (true) or the list (false); left out: as it was, on the way back from a film or a replay */
  function openList(grid) {
    if (grid !== undefined) GR.view = grid && ADDON === 'iptv';
    L.open = true;
    L.col = 'c';
    stir();
    clearTimeout(CT.t);
    if (cur === -1 && forceG < 0) forceG = vodG;
    if (forceG < 0) RP.on = false;
    if (forceG >= 0 && forceG < tabNames().length) {
      /* back from a film: the Movies or Series tab, at the level and row it was chosen from */
      L.g = forceG;
      forceG = -1;
      if (exOf(L.g)) L.m = exOf(L.g).k;
      L.list = listFor(L.g);
      var fx = exOf(L.g),
        fs = fx && fx.k !== 'radio' ? LB[fx.k] : null;
      L.ci = fs ? Math.max(0, Math.min(fs.stack[fs.stack.length - 1].ci || 0, L.list.length - 1)) : 0;
      /* Continue watching has the latest first: what was just watched moved */
      if (fs && fs.stack[fs.stack.length - 1].cid === 'cont' && byNum[-1])
        L.list.forEach(function (r, i) {
          if (r.lib.id === epOf(byNum[-1].row).sid || vodKey(r) === byNum[-1].vod) L.ci = i;
        });
      if (L.m === 'search') L.ci = Math.max(0, Math.min(SR.at, L.list.length - 1));
      if (RP.on) L.ci = Math.max(0, Math.min(RP.ci, L.list.length - 1));
      else if (GR.ch) L.ci = Math.max(0, L.list.indexOf(GR.ch)); /* back from a replay started in the grid */
      GR.ch = null;
      RP.playing = false;
      drawList();
      $('lv').classList.add('gd');
      layer('lv-guide', true);
      fetchVisible();
      return;
    }
    forceG = -1;
    var c = byNum[cur],
      tuned = 0;
    try {
      tuned = +localStorage.getItem('live.tuned') || 0;
    } catch (e) {}
    if (!c && tuned) c = byNum[tuned];
    if (grid && c && isRadio(c)) c = null; /* the time grid is about TV, also while a station plays */
    var tab = '';
    try {
      tab = localStorage.getItem('live.tab') || '';
    } catch (e) {}
    L.m = c && isRadio(c) ? 'radio' : 'live';
    L.g = c
      ? guideTab(
          tab,
          groups,
          c,
          function (g) {
            return !(exOf(g) && L.m === 'live') && listFor(g).indexOf(c) >= 0; /* a TV channel is not in Radio, the tab used last */
          },
          EX.map(function (x) {
            return x.k;
          })
        )
      : 0;
    if (
      !c &&
      groups.length &&
      !chans.some(function (x) {
        return x.url;
      })
    )
      L.g = gb(); /* a guide with no streams (the TV's tuner): its own tab */
    if (L.m === 'radio' && !L.g) L.g = exIndex('radio');
    if (startFav && S.fav.length && listFor(1).length) L.g = 1; /* chosen on the phone page */
    L.list = listFor(L.g);
    L.ci = Math.max(0, L.list.indexOf(c));
    GR.ch = null;
    gridNow();
    drawList();
    $('lv').classList.add('gd');
    layer('lv-guide', true);
    fetchVisible();
  }
  function closeList() {
    PP.on = false;
    /* closed on a category that has the channel on: Up and Down go on in it, and the guide opens on it again */
    if (L.open && L.col === 'c' && !RP.on && cur > 0 && L.list.indexOf(byNum[cur]) >= 0) keepTab();
    L.open = false;
    endMove(true);
    GR.data = {};
    GR.n = 0;
    if (!RP.playing) RP.on = false;
    hideInput();
    FP.open = false;
    layer('lv-filter', false);
    $('lv').classList.remove('gd', 'sm');
    layer('lv-guide', false);
  }
  /* left alone, the guide closes on the channel that plays. Not over films, series, a search or a replay, which are read or chosen at
     leisure, nor over a question (the PIN, a favourite being moved), nor when no channel plays under it. */
  var IDLE = 20000,
    idleT = 0;
  function idleOk() {
    return !!(
      L.open &&
      cur > 0 &&
      started &&
      !failed &&
      !searching &&
      !MV.on &&
      !PN.open &&
      !MG.open &&
      !RP.on &&
      L.m !== 'search' &&
      (L.col === 'm' || !isLib())
    );
  }
  function stir() {
    clearTimeout(idleT);
    idleT = setTimeout(function () {
      if (!o.on || !L.open) return;
      if (idleOk()) closeList();
      else stir();
    }, IDLE);
  }
  function pct(p, now) {
    return Math.max(0, Math.min(100, ((now - p[0]) / (p[1] - p[0])) * 100));
  }
  var STAR = '<svg class="st" viewBox="0 0 24 24"><path d="M12 2l3 7 7 .6-5.3 4.7 1.7 7.2L12 17.8 5.6 21.5l1.7-7.2L2 9.6 9 9z"/></svg>';
  var LOCK =
    '<svg class="st lk" viewBox="0 0 24 24"><path d="M7 10V7a5 5 0 0 1 10 0v3h1a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V11a1 1 0 0 1 1-1h1zm2 0h6V7a3 3 0 0 0-6 0v3z"/></svg>';
  function badges(c) {
    var h = '';
    if (isLocked(c)) return '<div class="bds">' + LOCK + '</div>';
    if (c.lib && (c.lib.type === 'cat' || c.lib.type === 'series' || c.lib.type === 'season' || c.lib.type === 'cont'))
      return '<div class="bds"><span class="bd">›</span></div>';
    if (c.lib && vodPos(vodKey(c))) return '<div class="bds"><span class="bd">' + lesc(clock(vodPos(vodKey(c)))) + '</span></div>';
    if (isFav(c)) h += STAR;
    if (hasReplay(c)) h += '<span class="bd">' + lesc(t('Replay')) + '</span>';
    if (c.fl & 1) h += '<span class="bd w">GEO</span>';
    if (c.fl & 2) h += '<span class="bd w">NOT 24/7</span>';
    if (c.fl & 4) h += '<span class="bd w">HEADERS</span>';
    if (c.key && S.failed[c.key]) h += '<span class="bd w">!</span>';
    return h ? '<div class="bds">' + h + '</div>' : '';
  }
  function filterText() {
    var a = [];
    if (F.cc) a.push(cname(F.cc));
    if (F.lang) a.push(F.lang);
    if (F.q) a.push(F.q);
    if (Q && RP.on) a.push('“' + Q + '”');
    return a.join('  ·  ');
  }
  /* films and series show as posters, everything else as rows */
  function posterOn() {
    var c = L.list[0];
    return (
      !RP.on &&
      (isLib() || L.m === 'search') &&
      !!c &&
      !!c.lib &&
      (/^(movie|series|go|person)$/.test(c.lib.type) || !!(c.lib.extra && c.lib.extra.cont))
    );
  }
  /* how many posters are beside each other: fewer next to the categories */
  function across() {
    return L.col === 'g' ? 4 : 7;
  }
  function drawList(keepWindow) {
    var now = Math.floor(Date.now() / 1000),
      menu = L.col === 'm',
      pan = L.col === 'g',
      grid = gridOn() && L.list.length > 0,
      posters = posterOn(),
      rowsLib = !posters && !pan && !menu && (ADDON !== 'iptv' || RP.on || isLib() || (L.m === 'search' && SR.k === 'prog')),
      cl = $('lv-guide').classList;
    cl.toggle('mn', menu);
    cl.toggle('pan', pan);
    cl.toggle('gr', grid);
    cl.toggle('po', posters && !menu);
    cl.toggle('lb', rowsLib);
    cl.toggle('op', ADDON !== 'iptv' || (!menu && !grid && (posters || rowsLib || isLib() || L.m === 'search')));
    $('lv').classList.toggle('sm', grid); /* the picture goes to the corner of the grid */
    var kind = '';
    menuRows().forEach(function (r) {
      if (r.k === (L.m === 'live' && GR.view ? 'guide' : L.m)) kind = r.n;
    });
    $('lv-gtitle').textContent = menu
      ? ''
      : (searching ? '' : '‹   ') +
        (RP.on
          ? t('Replay') + ' · ' + RP.ch.name
          : L.m === 'search'
            ? (pan ? t('Search') : foundName(SR.k)) + foundText()
            : pan
              ? kind
              : catName() || kind);
    var ft = menu || searching || isLib() ? '' : filterText();
    setHtml($('lv-gtabs'), ft ? '<div class="ctab f">' + lesc(t('Filters') + ': ' + ft) + '</div>' : '');
    $('lv-gclock').textContent = new Date().toLocaleTimeString(LOC, clockOpts());
    var at = L.list[L.ci],
      chan = !pan && !RP.on && !isLib() && !rowsLib && !(at && at.lib && at.lib.type === 'person');
    setHtml(
      $('lv-gkeys'),
      MV.on
        ? '<span>' + lesc(t('Up / Down: move. OK: done. Back: cancel.')) + '</span>'
        : searching
          ? ''
          : keysHtml(
              [['kr', t('Search')]].concat(
                !menu && !pan && (chan || ADDON !== 'iptv' || (at && libFav(at)))
                  ? [
                      ['kg', t('Favourite')],
                      ['ky', t('Options')],
                    ]
                  : [],
                !menu && !pan && inHistory(at) ? [['kb', t('Remove from Continue watching')]] : [],
                !menu && !pan && !RP.on && hasReplay(at) ? [['kb', t('Replay')]] : []
              )
            )
    );
    drawCats();
    if (!posters || pan || menu) {
      drawBack('');
      $('lv-detail').classList.remove('wp');
    }
    if (menu) {
      setHtml($('lv-rows'), '');
      setHtml($('lv-detail'), '');
      return;
    }
    if (posters) {
      drawPosters(keepWindow);
      return;
    }
    var N = grid ? 6 : 7,
      cs = Math.max(0, Math.min(L.ci - 3, L.list.length - N)),
      h = '';
    if (keepWindow && L.cs !== undefined) cs = Math.max(0, Math.min(L.cs, L.list.length - N)); // hovering must not slide the rows under the pointer
    L.cs = cs;
    if (grid) {
      drawGrid(now, cs, N);
      return;
    }
    for (var j = cs; j < Math.min(L.list.length, cs + N); j++) {
      var c = L.list[j],
        e = epgNow[c.id],
        pn = e && e.now;
      h +=
        '<div class="crow' +
        (j === L.ci && !pan ? (MV.on ? ' f mv' : ' f') : '') +
        (c.num && c.num === cur ? ' cur' : '') +
        '" data-j="' +
        j +
        '">' +
        (c.lib || !numbered() ? '' : '<div class="n">' + (L.g >= gb() && c.lg ? c.lg : numOf(c)) + '</div>') +
        '<div class="lg">' +
        (c.logo ? '<img src="' + lesc(c.logo) + '" alt="">' : '') +
        '</div><div class="t"><div class="nm">' +
        lesc(c.name) +
        '</div><div class="nw">' +
        (pn ? '<div class="pbar"><i style="width:' + pct(pn, now) + '%"></i></div>' : '') +
        '<span>' +
        lesc(c.lib ? c.lib.sub : pn ? pn[2] : '') +
        '</span></div></div>' +
        badges(c) +
        '</div>';
    }
    var lx = exOf(L.g),
      lt = lx && lx.k !== 'radio' ? libTop(lx.k) : null;
    if (!L.list.length)
      h =
        '<div class="empty">' +
        lesc(
          t(
            !RP.on && L.m === 'search'
              ? SR.busy
                ? 'Searching...'
                : SR.q
                  ? 'Nothing found.'
                  : ''
              : RP.on && !RP.rows
                ? 'Loading...'
                : RP.on && RP.err
                  ? RP.err
                  : RP.on
                    ? 'Nothing to replay.'
                    : lt && !lt.rows
                      ? 'Loading...'
                      : lt && lt.err
                        ? lt.err
                        : lt
                          ? LB[lx.k].stack.length < 2
                            ? 'Choose a category.'
                            : 'Nothing here.'
                          : L.g === 1 && !S.fav.length
                            ? 'No favourites yet. Press the green button on a channel.'
                            : L.g === 2 && !S.recent.length
                              ? 'Nothing watched yet.'
                              : 'No channels match.'
          )
        ) +
        '</div>';
    setHtml($('lv-rows'), h);
    if (rowsLib) drawDetail();
    else setHtml($('lv-detail'), '');
  }
  /* the posters: the row of the selected one on top, the next one under it */
  function drawPosters(keepWindow) {
    var n = across(),
      pan = L.col === 'g',
      top = pan ? 0 : Math.floor(L.ci / n) * n,
      h = '';
    if (keepWindow && !pan && L.ps !== undefined && L.ps < L.list.length) top = L.ps;
    L.ps = top;
    for (var j = top; j < Math.min(L.list.length, top + n * (pan ? 3 : 2)); j++) {
      var c = L.list[j],
        at = vodPos(vodKey(c));
      h +=
        '<div class="pc' +
        (c.lib.type === 'person' ? ' who' : '') +
        (j === L.ci && !pan && !(PP.on && PP.k === libKey(c)) ? ' f' : '') +
        '" data-j="' +
        j +
        '"><span>' +
        lesc(c.name) +
        '</span>' +
        (c.logo ? '<img src="' + lesc(c.logo) + '" alt="">' : '') +
        (at ? '<b>' + lesc(clock(at)) + '</b>' : '') +
        (isFav(c) ? STAR : '') +
        '</div>';
    }
    setHtml($('lv-rows'), h);
    if (pan) setHtml($('lv-detail'), '');
    else drawDetail();
  }
  /* a picture that does not load leaves the name (a poster) or nothing (a logo) */
  $('lv-rows').addEventListener(
    'error',
    function (ev) {
      if (ev.target.tagName === 'IMG') ev.target.style.display = 'none';
    },
    true
  );
  $('lv-detail').addEventListener(
    'error',
    function (ev) {
      if (ev.target.tagName === 'IMG') ev.target.style.display = 'none';
    },
    true
  );
  /* the wide picture of the selected film or series, behind the posters; faint when there is only the poster */
  function drawBack(url, faint) {
    var im = $('lv-back');
    if ((im.getAttribute('src') || '') === url) return;
    im.className = '';
    if (!url) {
      im.removeAttribute('src');
      return;
    }
    im.onload = function () {
      im.className = faint ? 'on faint' : 'on';
    };
    im.src = url;
  }
  function drawDetail() {
    if (L.col !== 'c') return; /* an answer that comes in while the categories show */
    var c = L.list[L.ci];
    if (c && gridOn()) {
      drawGridDetail(c);
      return;
    }
    if (!c) {
      setHtml($('lv-detail'), '');
      return;
    }
    if (c.lib) {
      drawLibDetail(c);
      return;
    }
    var f = full[c.id],
      now = Math.floor(Date.now() / 1000),
      h = '<div class="dn">' + lesc(c.name) + '</div><div class="dg">' + lesc(facts(c)) + '</div>';
    if (f && f.list && f.list.length) {
      var p = f.list[0],
        live = p[0] <= now;
      h +=
        '<div class="card"><div class="dt">' +
        lesc(hm(p[0]) + ' – ' + hm(p[1])) +
        '</div><div class="dp">' +
        lesc(p[2]) +
        '</div>' +
        (p[3] ? '<div class="dd">' + lesc(p[3]) + '</div>' : '') +
        (live ? '<div class="pbar"><i style="width:' + pct(p, now) + '%"></i></div>' : '') +
        '</div>';
      if (f.list.length > 1) {
        h += '<h3>' + t('Later') + '</h3>';
        for (var i = 1; i < Math.min(5, f.list.length); i++)
          h += '<div class="up"><div class="tm">' + hm(f.list[i][0]) + '</div><div class="tt">' + lesc(f.list[i][2]) + '</div></div>';
      }
    } else h += '<div class="card"><div class="dt">' + lesc(f ? t('No guide data') : '…') + '</div></div>';
    setHtml($('lv-detail'), h);
  }
  function fetchVisible() {
    clearTimeout(fetchT);
    fetchT = setTimeout(function () {
      var cs = Math.max(0, Math.min(L.ci - 3, L.list.length - 7)),
        ids = L.list
          .slice(cs, cs + 7)
          .map(function (c) {
            return c.id;
          })
          .filter(function (i) {
            return i && !(epgNow[i] && (!epgNow[i].now || epgNow[i].now[1] > Date.now() / 1000));
          });
      if (ids.length)
        loadEpg(ids, function () {
          if (L.open) drawList();
        });
      if (gridOn()) {
        gridFetch();
        return;
      }
      var c = L.list[L.ci];
      if (c && c.lib && /^(movie|series|go)$/.test(c.lib.type) && !LI[c.lib.kind + ':' + c.lib.id]) {
        var lk = c.lib.kind + ':' + c.lib.id;
        LI[lk] = { busy: true };
        api(LIVE_API + '/lib/info?kind=' + c.lib.kind + '&id=' + encodeURIComponent(c.lib.id)).then(
          function (x) {
            LI[lk] = x && !x.error ? x : {};
            if (L.open) drawDetail();
          },
          function () {
            LI[lk] = {};
          }
        );
      }
      var pk = posterOn() ? libKey(c) : '';
      if (pk && !PP.data[pk]) {
        PP.data[pk] = [];
        api(
          LIVE_API +
            '/lib/cast?kind=' +
            c.lib.kind +
            '&id=' +
            encodeURIComponent(c.lib.id) +
            '&name=' +
            encodeURIComponent(c.name) +
            '&lang=' +
            encodeURIComponent(LOC || '')
        ).then(
          function (x) {
            PP.data[pk] = (x && x.people) || [];
            if (L.open && libKey(L.list[L.ci]) === pk) drawDetail();
          },
          function () {
            delete PP.data[pk];
          }
        );
      }
      if ($('lv-guide').classList.contains('lb') && c && c.id && !full[c.id])
        api(LIVE_API + '/epg?full=1&ids=' + encodeURIComponent(c.id))
          .then(function (x) {
            full[c.id] = x[c.id] || { list: [] };
            if (L.open) drawDetail();
          })
          .catch(function () {});
    }, 160);
  }
  function relist() {
    if (L.m === 'search' && !RP.on) {
      /* the filters are about channels */
      var f = findChannels(chans.filter(passes), SR.q);
      SR.rows.live = f.live;
      SR.rows.radio = f.radio;
    }
    L.list = listFor(L.g);
    L.ci = 0;
    drawList();
    fetchVisible();
  }

  /* ---------- the time grid ---------- */
  /* channels only: films, series, stations and a channel's Replay keep the list, and so does a search through all of them */
  function gridOn() {
    return GR.view && L.col === 'c' && !RP.on && !exOf(L.g) && L.m === 'live';
  }
  function half(ts) {
    return Math.floor(ts / 1800) * 1800;
  }
  /* what a channel's row has at a moment: [start, end, programme], or [start, end, null] where the guide says nothing. Of two programmes
     that overlap the first one keeps its time. */
  function gridCell(list, at) {
    var end = -Infinity;
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (at < p[0]) return [end, p[0], null];
      if (at < p[1]) return [Math.max(p[0], end), p[1], p];
      end = Math.max(end, p[1]);
    }
    return [end, Infinity, null];
  }
  /* Left (d -1) or Right (d 1) from the moment at, in a window of span seconds that starts at t0: the new {at, t0}. The window scrolls by
     page when the next programme is outside it; a programme longer than the window is scrolled through. lo and hi: the first and the last t0. */
  function gridMove(list, at, t0, d, span, page, lo, hi) {
    var c = gridCell(list, at),
      n;
    if (d > 0) {
      if (c[1] < t0 + span - 1800) return { at: c[1], t0: t0 };
      n = Math.max(t0, Math.min(t0 + page, hi));
      if (c[1] < n + span - (n === hi ? 0 : 1800)) return { at: Math.max(c[1], n), t0: n };
      return { at: Math.max(at, n), t0: n };
    }
    /* the time before the first programme known is not chosen */
    var before = c[0] === -Infinity ? c[0] : gridCell(list, c[0] - 1)[0];
    if (c[0] > t0) return { at: before === -Infinity ? at : Math.max(before, t0), t0: t0 };
    n = Math.min(t0, Math.max(t0 - page, lo));
    if (n === t0) return { at: at, t0: t0 };
    return { at: c[0] <= n ? n : before === -Infinity ? c[0] : Math.max(before, n), t0: n };
  }
  function gridNow() {
    GR.at = Math.floor(Date.now() / 1000);
    GR.t0 = half(GR.at);
  }
  function gridAway() {
    var now = Date.now() / 1000;
    return now < GR.t0 || now >= GR.t0 + GSPAN;
  }
  function gridList(c) {
    return (GR.data[c.id] && GR.data[c.id].list) || [];
  }
  /* Left or Right for st ({t0, at}: the grid, or the banner), to at most the moment end */
  function timeStep(st, l, d, end) {
    var now = Math.floor(Date.now() / 1000),
      lo = Math.min(half(now), l.length ? half(l[0][0]) : Infinity),
      m = gridMove(l, st.at, st.t0, d, GSPAN, GPAGE, lo, half(end) - GSPAN);
    st.t0 = m.t0;
    st.at = m.at;
    /* on what is on now the selection is at now, so Up and Down go to what is on now too */
    if (timeOnNow(st, l)) st.at = now;
  }
  function timeOnNow(st, l) {
    var c = gridCell(l, st.at),
      now = Math.floor(Date.now() / 1000);
    return c[0] <= now && now < c[1] && now >= st.t0 && now < st.t0 + GSPAN;
  }
  function gridStep(d) {
    timeStep(GR, gridList(L.list[L.ci]), d, Math.floor(Date.now() / 1000) + 36 * 3600);
  }
  /* the pointer on a programme that starts, or shows from, at */
  function gridAt(at) {
    var c = gridCell(gridList(L.list[L.ci]), at),
      now = Math.floor(Date.now() / 1000);
    GR.at = c[0] <= now && now < c[1] && !gridAway() ? now : at;
  }
  /* a past programme: plays again when the channel has Replay */
  function playPast(c, p) {
    var go = function () {
      GR.ch = c;
      pick(replayRows(c, [p])[0]);
    };
    if (!hasReplay(c)) toastL(t('This channel has no replay.'));
    else if (isLocked(c)) askPin(go);
    else go();
  }
  /* OK: a past programme of a channel with Replay plays again, anything else opens the channel */
  function gridPick() {
    var c = L.list[L.ci],
      p = c && gridCell(gridList(c), GR.at)[2];
    if (!p || p[1] > Date.now() / 1000) pick(c);
    else playPast(c, p);
  }
  function gridFetch() {
    var now = Math.floor(Date.now() / 1000),
      ids = L.list
        .slice(L.cs, L.cs + 7)
        .map(function (c) {
          return c.id;
        })
        .filter(function (id) {
          return id && !GR.data[id];
        });
    if (!ids.length) return;
    if (GR.n > 300) {
      GR.data = {}; /* a long walk through a big playlist: start again rather than keep it all */
      GR.n = 0;
    }
    api(LIVE_API + '/epg?ids=' + encodeURIComponent(ids.join(',')) + '&from=' + (now - 24 * 3600) + '&to=' + (now + 40 * 3600))
      .then(function (x) {
        if (!L.open) return;
        ids.forEach(function (id) {
          GR.data[id] = x[id] || { list: [] };
          GR.n++;
        });
        if (gridOn()) drawList(true);
      })
      .catch(function () {});
  }
  function gridX(t0, ts) {
    return ((ts - t0) / GSPAN) * 100;
  }
  function gridHours(t0) {
    var h = '<div class="ghead"><div class="gday">' + lesc(dayName(t0)) + '</div><div class="gline">';
    for (var k = t0; k < t0 + GSPAN; k += 1800) h += '<span style="left:' + gridX(t0, k) + '%">' + hm(k) + '</span>';
    return h + '</div></div>';
  }
  function gridLine(t0, now) {
    return now >= t0 && now < t0 + GSPAN ? '<div class="gnow"><i style="left:' + gridX(t0, now) + '%"></i></div>' : '';
  }
  /* the programmes of a channel in the window of st ({t0, at}); sel: this row has the selection */
  function gridCells(c, l, st, now, sel) {
    var t1 = st.t0 + GSPAN,
      h = '';
    for (var at = st.t0; at < t1; ) {
      var e = gridCell(l, at),
        p = e[2],
        a = Math.max(e[0], st.t0),
        b = Math.min(e[1], t1),
        name = '';
      /* a programme of a few minutes has no room for its name: it shows when it is selected */
      if (p) name = b - a >= 600 ? p[2] : '';
      else if (b - a >= 3600) name = c.id && !l.length && !GR.data[c.id] ? '…' : t('No guide data');
      h +=
        '<div class="gc' +
        (sel && st.at >= e[0] && st.at < e[1] ? ' f' : '') +
        (!p ? ' no' : e[1] <= now ? ' past' : e[0] <= now ? ' live' : '') +
        (name ? '' : ' sm') +
        '" data-at="' +
        a +
        '" style="left:' +
        gridX(st.t0, a) +
        '%;width:' +
        (gridX(st.t0, b) - gridX(st.t0, a)) +
        '%"><div>' +
        lesc(name) +
        '</div></div>';
      at = b;
    }
    return h;
  }
  function drawGrid(now, cs, n) {
    var h = gridHours(GR.t0);
    for (var j = cs; j < Math.min(L.list.length, cs + n); j++) {
      var c = L.list[j],
        sel = j === L.ci;
      h +=
        '<div class="grow' +
        (sel ? (MV.on ? ' f mv' : ' f') : '') +
        (c.num === cur ? ' cur' : '') +
        '" data-j="' +
        j +
        '"><div class="gch"><div class="n">' +
        (numbered() ? numOf(c) : '') +
        '</div>' +
        (c.logo ? '<img class="lg" src="' + lesc(c.logo) + '" alt="">' : '') +
        '<div class="nm">' +
        lesc(c.name) +
        '</div>' +
        (isLocked(c) ? LOCK : isFav(c) ? STAR : '') +
        '</div><div class="gline">' +
        gridCells(c, gridList(c), GR, now, sel) +
        '</div></div>';
    }
    setHtml($('lv-rows'), h + gridLine(GR.t0, now));
    drawGridDetail(L.list[L.ci]);
  }
  /* the strip above the grid: the selected programme */
  function drawGridDetail(c) {
    var e = gridCell(gridList(c), GR.at),
      p = e[2],
      now = Date.now() / 1000;
    setHtml(
      $('lv-detail'),
      '<div class="dn">' +
        lesc(p ? p[2] : c.name) +
        '</div><div class="dg">' +
        (p ? lesc(c.name + '   ·   ' + progTime(p, Math.floor(now))) : lesc(c.id && !GR.data[c.id] ? '…' : t('No guide data'))) +
        (p && p[1] <= now && hasReplay(c) ? '<span class="bd">' + lesc(t('Replay')) + '</span>' : '') +
        '</div>' +
        (p && p[3] ? '<div class="dd">' + lesc(p[3]) + '</div>' : '')
    );
  }

  /* ---------- Radio, Movies and Series: the tabs after Recent ---------- */
  function gb() {
    return 3 + EX.length; /* the first category tab */
  }
  function exOf(g) {
    return g >= 3 && g < gb() ? EX[g - 3] : null;
  }
  function isRadio(c) {
    return !!(c.fl & 8);
  }
  function clock(s) {
    s = Math.max(0, Math.floor(s || 0));
    var h = Math.floor(s / 3600),
      m = Math.floor((s % 3600) / 60),
      x = s % 60;
    return (h ? h + ':' + ('0' + m).slice(-2) : m) + ':' + ('0' + x).slice(-2);
  }
  /* a row of the Movies or Series tab looks like a channel to the guide (no number, no key), with what it is in lib */
  function libRow(kind, type, id, name, logo, sub, url, extra) {
    return {
      num: '',
      id: '',
      name: name,
      logo: logo || '',
      url: url || '',
      key: '',
      cc: '',
      lang: '',
      q: '',
      fl: 0,
      cats: [],
      alt: [],
      lib: { kind: kind, type: type, id: id, sub: sub || '', extra: extra || null },
    };
  }
  /* each tab keeps the levels it was opened to: categories, a category's films or series, a series' episodes */
  function libTop(k) {
    var s = LB[k] || (LB[k] = { stack: [{ title: '', req: '/lib?kind=' + k, rows: null, ci: 0 }] });
    return s.stack[s.stack.length - 1];
  }
  function libRows(kind, r) {
    if (r.cats)
      return r.cats.map(function (c) {
        return libRow(kind, 'cat', c[0], c[1], '', '', '');
      });
    if (r.items)
      return r.items.map(function (i) {
        return libRow(
          kind,
          kind === 'series' ? 'series' : 'movie',
          i[0],
          i[1],
          i[2],
          [i[4], i[3] ? '★ ' + i[3] : ''].filter(Boolean).join('  ·  '),
          i[5]
        );
      });
    if (r.episodes) {
      var eps = r.episodes.map(function (e) {
        var se = (e[0] ? 'S' + e[0] + ' ' : '') + 'E' + e[1];
        return libRow(kind, 'ep', String(e[3]).split('/').pop(), e[2] || se, r.cover, se + (e[5] ? '  ·  ' + e[5] : ''), e[3], {
          plot: e[4],
          season: e[0],
        });
      });
      /* several seasons: a row per season first, its episodes one OK further (they come in season order) */
      var seasons = [];
      eps.forEach(function (ep) {
        var n = ep.lib.extra.season,
          last = seasons[seasons.length - 1];
        if (!last || last.n !== n) seasons.push((last = { n: n, eps: [] }));
        last.eps.push(ep);
      });
      if (seasons.length < 2) return eps;
      return seasons.map(function (x) {
        var name = x.n ? t('Season') + ' ' + x.n : t('Specials');
        return libRow(kind, 'season', String(x.n), name, r.cover, x.eps.length + ' ' + t('episodes'), '', {
          eps: x.eps,
          plot: r.plot || '',
        });
      });
    }
    return [];
  }
  /* the seasons and episodes of a series know which one it is */
  function ofSeries(rows, sid, name) {
    rows.forEach(function (r) {
      r.lib.extra.sid = sid;
      r.lib.extra.sn = name;
      if (r.lib.extra.eps) ofSeries(r.lib.extra.eps, sid, name);
    });
    return rows;
  }
  function seriesLevel(sid, name) {
    return { title: name, sid: sid, req: '/lib/info?kind=series&id=' + encodeURIComponent(sid), rows: null, ci: 0 };
  }
  function libList(k) {
    var top = libTop(k);
    if (!top.rows) {
      libLoad(k);
      return [];
    }
    if (top.cid === 'cont') top.rows = contRows(k);
    else if (top.cid === 'fav') top.rows = favRows(k);
    return LB[k].stack.length > 1 ? top.rows : []; /* the categories themselves are in the panel */
  }
  /* the categories of Movies or Series, with what was left half-way, newest first, on top */
  function libRoot(k) {
    libTop(k);
    var rows = LB[k].stack[0].rows || [],
      own = [];
    if (contRows(k).length) own.push(libRow(k, 'cont', 'cont', t('Continue watching')));
    if (favRows(k).length) own.push(libRow(k, 'fav', 'fav', t('Favourites')));
    return own.concat(rows);
  }
  /* the favourite films or series, the latest first */
  function favRows(kind) {
    var all = vodFavs();
    return Object.keys(all)
      .filter(function (k) {
        return all[k].type === kind;
      })
      .sort(function (a, b) {
        return all[b].at - all[a].at;
      })
      .map(function (k) {
        var f = all[k];
        return libRow(kind, f.type, f.id, f.n, f.l, f.s, f.u);
      });
  }
  /* what was left half-way: films, and one row per series (where it is). An episode kept by an older version does not say its series: it
     has a row of its own */
  function contRows(kind) {
    var all = vodAll(),
      meta = vodMeta(),
      pre = kind + ':',
      out = [];
    Object.keys(meta).forEach(function (k) {
      var m = meta[k];
      if (k.indexOf(pre) !== 0 || !all[k] || !m || !m.u || m.sid) return;
      out.push([m.at || 0, libRow(kind, kind === 'series' ? 'ep' : 'movie', k.slice(pre.length), m.n, m.l, m.s, m.u, { cont: true })]);
    });
    var ser = kind === 'series' ? kept('live.vodser') : {};
    Object.keys(ser).forEach(function (sid) {
      var x = ser[sid];
      out.push([x.at, libRow(kind, 'go', sid, x.sn, x.l, x.s + '  ·  ' + x.n, x.u, { sid: sid, sn: x.sn, ep: x.ep, n: x.n, s: x.s })]);
    });
    return out
      .sort(function (a, b) {
        return b[0] - a[0];
      })
      .slice(0, 40)
      .map(function (x) {
        return x[1];
      });
  }
  /* the episodes of the series being watched, in order (every season when the series has several): the next one plays at the end */
  function epSeq(k) {
    var st = LB[k] ? LB[k].stack : [],
      top = st[st.length - 1],
      up = st[st.length - 2];
    if (top && top.cid === 'cont') return null; /* what was left half-way is not a series */
    return episodes(up && up.rows && up.rows.length && up.rows[0].lib.type === 'season' ? up.rows : (top && top.rows) || []);
  }
  function episodes(rows) {
    var seq = [];
    rows.forEach(function (x) {
      if (x.lib.type === 'season') seq = seq.concat(x.lib.extra.eps);
      else if (x.lib.type === 'ep') seq.push(x);
    });
    return seq;
  }
  /* a series in Continue watching: its episode, with the ones after it. Without an answer the episode plays on its own. */
  function playSeries(c, fresh) {
    var x = c.lib.extra;
    if (x.busy) return;
    x.busy = true;
    function go(rows) {
      x.busy = false;
      if (!L.open || L.list[L.ci] !== c) return;
      var seq = episodes(rows),
        r = seq.filter(function (e) {
          return e.lib.id === x.ep;
        })[0];
      keepTab();
      closeList();
      playVod(r || libRow(c.lib.kind, 'ep', x.ep, x.n, c.logo, x.s, c.url, { sid: x.sid, sn: x.sn }), r ? seq : null, fresh);
    }
    api(LIVE_API + seriesLevel(x.sid).req).then(
      function (r) {
        go(r && !r.error ? ofSeries(libRows(c.lib.kind, r), x.sid, x.sn) : []);
      },
      function () {
        go([]);
      }
    );
  }
  function openLevel(k, level) {
    LB[k].stack.push(level);
    Q = '';
    L.list = listFor(L.g);
    L.ci = 0;
    drawList();
    fetchVisible();
  }
  /* a film or an episode with a place: go on from there, or start again; go(fresh) plays it */
  function askStart(c, go) {
    var at = vodPos(vodKey(c)),
      rows = [
        {
          ic: 'play',
          label: t('Resume from') + ' ' + clock(at),
          fn: function () {
            go(false);
          },
        },
        {
          ic: 'replay',
          label: t('Start from the beginning'),
          fn: function () {
            go(true);
          },
        },
      ];
    if (!at) return go(false);
    if (c.lib.type === 'go') rows.push(allEpisodes(c));
    FP = { open: true, i: 0, title: c.name, rows: rows };
    drawFilter();
    layer('lv-filter', true);
  }
  function allEpisodes(c) {
    return {
      ic: 'list',
      label: t('All episodes'),
      fn: function () {
        libTop(c.lib.kind).ci = L.ci;
        openLevel(c.lib.kind, seriesLevel(c.lib.id, c.name));
      },
    };
  }
  function libLoad(k) {
    var top = libTop(k);
    if (top.rows || top.busy) return;
    top.busy = true;
    top.err = '';
    function done() {
      top.busy = false;
      var x = exOf(L.g);
      if (L.open && x && x.k === k && libTop(k) === top) {
        L.list = listFor(L.g);
        L.ci = Math.max(0, Math.min(L.ci, L.list.length - 1));
        drawList();
        fetchVisible();
        if (L.col === 'g' && LB[k].stack.length === 1) catMove(CT.i);
      }
    }
    api(LIVE_API + top.req).then(
      function (r) {
        if (!r || r.error) {
          top.err = (r && r.error) || 'No answer';
          top.rows = [];
        } else top.rows = top.sid ? ofSeries(libRows(k, r), top.sid, top.title) : libRows(k, r);
        done();
      },
      function () {
        top.err = 'The helper is not reachable.';
        top.rows = [];
        done();
      }
    );
  }
  /* OK on a row: into a category or a series, or play a film or an episode */
  function pick(ch) {
    if (!ch) return;
    if (isLocked(ch)) {
      askPin(function () {
        pick(ch);
      });
      return;
    }
    if (ch.lib && ch.lib.type === 'person') {
      findPerson([ch.lib.id, ch.name]);
      return;
    }
    if (ch.lib && ch.lib.type === 'prog') {
      /* a past programme: the server gives its address, it plays like a film */
      var px = ch.lib.extra,
        at = L.ci;
      api(LIVE_API + '/replay/play?key=' + encodeURIComponent(px.key) + '&start=' + px.s + '&end=' + px.e).then(
        function (r) {
          if (!r || !r.url) return toastL(t((r && r.error) || 'No answer'));
          RP.ci = at;
          RP.playing = true;
          closeList();
          ch.url = r.url;
          playVod(ch);
        },
        function () {
          toastL(t('The helper is not reachable.'));
        }
      );
      return;
    }
    if (ch.lib && ch.lib.type === 'air') {
      /* a programme found in the guide: its channel; one that is on later says when */
      var ap = ch.lib.extra.p;
      pick(ch.lib.extra.c);
      if (!L.open && ap[0] > Date.now() / 1000) toastL(ap[2] + ': ' + progTime(ap, Date.now() / 1000));
      return;
    }
    if (L.m === 'search') SR.at = L.ci;
    if (!ch.lib) {
      keepTab();
      closeList();
      watch(ch.num);
      return;
    }
    var k = ch.lib.kind;
    if (L.m === 'search' && ch.lib.type === 'series') {
      /* a series that was found opens in Series, on top of a level that leads back to the search */
      L.m = k;
      L.g = exIndex(k);
      libTop(k);
      LB[k].stack.length = 1;
      LB[k].stack.push({ title: t('Search'), req: '', rows: [], ci: 0, found: true });
    }
    var s = LB[k];
    if (L.m !== 'search') libTop(k).ci = L.ci;
    if (ch.lib.type === 'season') {
      /* the episodes of one season, already read with the series */
      openLevel(k, { title: s.stack[s.stack.length - 1].title + ' · ' + ch.name, req: '', rows: ch.lib.extra.eps, ci: 0 });
      return;
    }
    if (ch.lib.type === 'cat' || ch.lib.type === 'series') {
      openLevel(k, ch.lib.type === 'cat' ? catLevel(ch) : seriesLevel(ch.lib.id, ch.name));
      return;
    }
    askStart(ch, function (fresh) {
      if (ch.lib.type === 'go') return playSeries(ch, fresh);
      keepTab();
      closeList();
      playVod(ch, ch.lib.type === 'ep' ? epSeq(k) : null, fresh);
    });
  }
  /* Back in Movies or Series goes up a level first (a season, a series); from a category's list it goes to the panel */
  function libBack() {
    var x = exOf(L.g);
    if (!x || x.k === 'radio' || !LB[x.k] || LB[x.k].stack.length < 3) return false;
    LB[x.k].stack.pop();
    if (libTop(x.k).found) {
      LB[x.k].stack.pop();
      L.m = 'search';
      L.g = 0;
      L.list = listFor(0);
      L.ci = Math.max(0, Math.min(SR.at, L.list.length - 1));
      drawList();
      fetchVisible();
      return true;
    }
    L.list = listFor(L.g);
    L.ci = Math.max(0, Math.min(libTop(x.k).ci || 0, L.list.length - 1));
    drawList();
    fetchVisible();
    return true;
  }
  function libKey(c) {
    return c && c.lib && /^(movie|series|go)$/.test(c.lib.type) ? c.lib.kind + ':' + c.lib.id : '';
  }
  function people(c) {
    return (posterOn() && PP.data[libKey(c)]) || [];
  }
  /* the cast of the selected title, six beside each other */
  function peopleHtml(c) {
    var list = people(c),
      n = 6,
      on = PP.on && PP.k === libKey(c),
      from = on ? Math.max(0, Math.min(PP.i - 2, list.length - n)) : 0,
      h = '';
    for (var i = from; i < Math.min(list.length, from + n); i++) {
      var p = list[i],
        role = p[4] === 'director' ? t('Director') : p[4] === 'creator' ? t('Creator') : p[2];
      h +=
        '<div class="pp' +
        (on && i === PP.i ? ' f' : '') +
        '" data-p="' +
        i +
        '"><div class="ph">' +
        lesc(initials(p[1])) +
        (p[3] ? '<img src="' + lesc(p[3]) + '" alt="">' : '') +
        '</div><div class="pt"><div class="pn">' +
        lesc(p[1]) +
        '</div>' +
        (role ? '<div class="pr">' + lesc(role) + '</div>' : '') +
        '</div></div>';
    }
    return h ? '<div class="pps">' + h + '</div>' : '';
  }
  function initials(name) {
    var w = name.split(/\s+/);
    return (w[0].charAt(0) + (w.length > 1 ? w[w.length - 1].charAt(0) : '')).toUpperCase();
  }
  /* the keys in the row of people; false: the remote is not there */
  function peopleKey(k) {
    var c = L.list[L.ci],
      list = people(c);
    if (PP.on && (PP.k !== libKey(c) || !list.length)) PP.on = false;
    if (!PP.on) {
      if (k !== 38 || !list.length || L.ci >= across()) return false;
      PP.on = true;
      PP.i = 0;
      PP.k = libKey(c);
    } else if (k === 37) {
      if (PP.i > 0) PP.i--;
    } else if (k === 39) {
      if (PP.i < list.length - 1) PP.i++;
    } else if (k === 13) {
      findPerson(list[PP.i]);
      return true;
    } else if (k === 40 || k === 461 || k === 27 || k === 8) PP.on = false;
    else if (k !== 38) {
      PP.on = false; /* the colour keys do what they do on the poster */
      return false;
    }
    drawList(true);
    return true;
  }
  /* what the account has with a person in it: a search of its own, on top of where it was asked from. p: [TMDB id or 0, name] */
  function findPerson(p) {
    var from = { m: L.m, g: L.g, ci: L.ci, col: L.col, st: isLib() ? LB[L.m].stack.slice() : null, sr: L.m === 'search' ? SR : null };
    clearTimeout(SR.t);
    clearTimeout(CT.t);
    PP.on = false;
    if (L.m !== 'search') CT.last[L.m] = L.g;
    SR = { text: p[1], q: 'person:' + (p[0] || p[1]), rows: {}, k: '', at: 0, from: from, busy: true, t: 0, person: String(p[0] || p[1]) };
    L.m = 'search';
    L.g = 0;
    L.col = 'g';
    L.ci = 0;
    showFound();
    searchFetch();
  }
  function drawLibDetail(c) {
    var inf = LI[c.lib.kind + ':' + c.lib.id] || null,
      vod = posterOn(),
      plot = (c.lib.extra && c.lib.extra.plot) || (inf && inf.plot) || '',
      cover = (inf && inf.cover) || c.logo,
      pos = vodPos(vodKey(c)),
      cast = peopleHtml(c),
      line = [
        c.lib.type === 'prog' || c.lib.type === 'air' ? c.lib.extra.ch : '',
        c.lib.sub,
        (inf && inf.genre) || '',
        (inf && inf.duration) || '',
        pos ? t('Resume from') + ' ' + clock(pos) : '',
      ].filter(Boolean);
    $('lv-detail').classList.toggle('wp', !!cast);
    setHtml(
      $('lv-detail'),
      '<div class="dn">' +
        lesc(c.name) +
        '</div><div class="dg">' +
        lesc(line.join('   ·   ')) +
        '</div>' +
        (plot ? '<div class="dd">' + lesc(plot) + '</div>' : '') +
        cast +
        (!posterOn() && cover && c.lib.type !== 'prog' && c.lib.type !== 'air' ? '<img class="lbc" src="' + lesc(cover) + '" alt="">' : '')
    );
    if (c.lib.type === 'person') drawBack('');
    else if (posterOn() && vod) drawBack((inf && inf.back) || cover || '', !(inf && inf.back));
  }

  /* a film or an episode: channel -1, its place kept on this TV (at most 60 titles) */
  function vodKey(r) {
    return r.lib ? r.lib.kind + ':' + (r.lib.type === 'go' ? r.lib.extra.ep : r.lib.id) : r.vod || '';
  }
  function kept(name) {
    try {
      return JSON.parse(localStorage.getItem(name) || '{}') || {};
    } catch (e) {
      return {};
    }
  }
  function keep(name, v) {
    try {
      localStorage.setItem(name, JSON.stringify(v));
    } catch (e) {}
  }
  function vodAll() {
    return kept('live.vodpos');
  }
  function vodMeta() {
    return kept('live.vodmeta');
  }
  function vodPos(k) {
    var p = k ? vodAll()[k] : 0;
    return p > 0 ? p : 0;
  }
  /* c: the film or episode, kept with its place so that Continue watching can list it (name, picture, address) */
  function vodKeep(k, secs, c) {
    var all = vodAll(),
      meta = vodMeta(),
      had = meta[k];
    delete all[k];
    delete meta[k];
    if (secs > 0) {
      all[k] = Math.floor(secs);
      if (c) meta[k] = { n: c.name, l: c.logo || '', u: c.url, s: c.sub || '', at: Date.now(), sid: epOf(c.row).sid };
      else if (had) meta[k] = had;
    }
    var ks = Object.keys(all);
    while (ks.length > 60) delete all[ks.shift()];
    Object.keys(meta).forEach(function (m) {
      if (!all[m]) delete meta[m];
    });
    keep('live.vodpos', all);
    keep('live.vodmeta', meta);
  }
  /* the series an episode belongs to: {sid, sn} (its id and name), or nothing */
  function epOf(r) {
    return (r && r.lib && r.lib.type === 'ep' && r.lib.extra) || {};
  }
  /* where each series is, for Continue watching: the episode that plays, or the one after it when it was seen to its end */
  function seriesAt(c, seen) {
    var r = c.row,
      sid = epOf(r).sid,
      seq = c.seq || [];
    if (!sid) return;
    if (seen) r = seq[seq.indexOf(r) + 1];
    var all = kept('live.vodser');
    delete all[sid];
    if (r) all[sid] = { sn: epOf(r).sn, ep: r.lib.id, n: r.name, l: r.logo, s: r.lib.sub, u: r.url, at: Date.now() };
    var ks = Object.keys(all);
    while (ks.length > 60) delete all[ks.shift()];
    keep('live.vodser', all);
  }
  /* is it in Continue watching (or has a place in it), and taking it out */
  function inHistory(c) {
    if (!c || !c.lib || /^(prog|air|cat|cont|fav)$/.test(c.lib.type)) return false;
    return c.lib.type === 'go' || vodPos(vodKey(c)) > 0 || (c.lib.type === 'series' && !!kept('live.vodser')[c.lib.id]);
  }
  function forget(c) {
    if (!inHistory(c)) return;
    var all = kept('live.vodser'),
      sid = c.lib.type === 'series' ? c.lib.id : (c.lib.extra || {}).sid,
      at = all[sid];
    if (at && (c.lib.type !== 'ep' || at.ep === c.lib.id)) {
      vodKeep(c.lib.kind + ':' + at.ep, 0);
      delete all[sid];
      keep('live.vodser', all);
    }
    vodKeep(vodKey(c), 0);
    toastL(t('Removed from Continue watching'));
    libAgain();
  }
  /* the list again after a favourite or a place changed; the categories when nothing is left in it */
  function libAgain() {
    if (!L.open) return;
    L.list = listFor(L.g);
    L.ci = Math.max(0, Math.min(L.ci, L.list.length - 1));
    if (!L.list.length && L.col === 'c' && isLib()) {
      LB[L.m].stack.length = 1;
      goCats();
      return;
    }
    drawList();
    fetchVisible();
  }
  function saveVodPos() {
    var c = byNum[-1];
    if (cur !== -1 || !c || !video || !started) return;
    var d = video.duration,
      ct = video.currentTime;
    if (!(ct > 30)) return; /* too early to be worth a place; one kept from before stays, so the title stays in Continue watching */
    var seen = d > 0 && isFinite(d) && ct > d * 0.95;
    vodKeep(c.vod, seen ? 0 : ct, c);
    seriesAt(c, seen);
  }
  /* fresh: from the start, also when a place was kept */
  function playVod(r, seq, fresh) {
    saveVodPos();
    api(LIVE_API + '/subtitles/watch', {}).catch(function () {}); /* the service reads the file's subtitles while it loads */
    vodG = L.g;
    var k = vodKey(r);
    byNum[-1] = {
      num: -1,
      id: '',
      name: r.name,
      logo: r.logo,
      url: r.url,
      key: '',
      cc: '',
      lang: '',
      q: '',
      fl: 0,
      cats: [],
      alt: [],
      vod: k,
      sub: r.lib ? r.lib.sub : '',
      row: r,
      seq: seq || null,
    };
    play(-1);
    seekTo = fresh ? 0 : vodPos(k); /* after play(), which forgets the place of a live channel */
  }
  /* Back while a film plays, or its end: the last live channel again, under the tab the film was chosen from */
  function leaveVod() {
    saveVodPos();
    var last = 0;
    try {
      last = parseInt(localStorage.getItem('live.last'), 10) || 0;
    } catch (e) {}
    var n = firstPlayable(last);
    forceG = vodG;
    if (n) play(n, true);
    else {
      try {
        video.pause();
      } catch (e) {}
      cur = 0;
    }
    openList();
  }
  function vodEnded() {
    var c = byNum[-1];
    started = false;
    if (c) {
      vodKeep(c.vod, 0);
      seriesAt(c, true);
    }
    var i = c && c.seq ? c.seq.indexOf(c.row) : -1,
      nx = i >= 0 ? c.seq[i + 1] : null;
    if (nx) startNext(nx, c.seq);
    else leaveVod();
  }
  /* the next episode: 10 seconds to stop it (Back) or start it at once (OK) */
  function startNext(r, seq) {
    clearInterval(NX.t);
    NX = {
      on: true,
      left: 10,
      r: r,
      seq: seq,
      t: setInterval(function () {
        if (--NX.left <= 0) nextNow();
        else drawNext();
      }, 1000),
    };
    drawNext();
  }
  function drawNext() {
    msg(
      '<b>' +
        lesc(t('Next episode')) +
        '</b><div>' +
        lesc(NX.r.name) +
        '</div><div class="small">' +
        lesc(t('Starts in %d s. OK: now. Back: stop.').replace('%d', NX.left)) +
        '</div>'
    );
  }
  function stopNext() {
    clearInterval(NX.t);
    NX.on = false;
    layer('lv-msg', false);
  }
  function nextNow() {
    var r = NX.r,
      seq = NX.seq;
    stopNext();
    var x = exOf(vodG),
      top = x && LB[x.k] ? LB[x.k].stack[LB[x.k].stack.length - 1] : null;
    if (top && top.rows && top.rows.indexOf(r) >= 0) top.ci = top.rows.indexOf(r); /* Back then lands on it */
    playVod(r, seq);
  }
  function vodToggle() {
    if (!video) return;
    try {
      if (video.paused) {
        var r = video.play();
        if (r && r.catch) r.catch(function () {});
      } else video.pause();
    } catch (e) {}
    setTimeout(showOsd, 50);
  }
  function vodSeek(d) {
    if (!video || !started) return;
    var n = video.currentTime + d,
      len = video.duration;
    if (len > 0 && isFinite(len)) n = Math.min(n, len - 1);
    try {
      video.currentTime = Math.max(0, n);
    } catch (e) {}
    showOsd();
  }
  function fillVodOsd(c) {
    var len = video ? video.duration : 0,
      ct = video ? video.currentTime : 0,
      known = len > 0 && isFinite(len);
    $('lv-osd').classList.toggle('nobar', !known);
    $('lv-oname').textContent = c.sub || '';
    $('lv-onow').textContent = c.name;
    $('lv-onext').textContent = (video && video.paused ? '❚❚  ' : '') + clock(ct) + (known ? ' / ' + clock(len) : '');
    $('lv-oafter').textContent = '';
    $('lv-obar').style.width = known ? Math.min(100, (ct / len) * 100) + '%' : '0';
    $('lv-odesc').textContent = t('Left / Right: back 10 s, forward 30 s. OK: pause.');
  }

  /* search: the TV's own keyboard types into an input; the list follows what is typed */
  function fold(s) {
    s = String(s || '').toLowerCase();
    try {
      s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    } catch (e) {}
    return s;
  }
  /* Red, or Search in the menu: everything is searched, from wherever it was pressed. In a Replay list it narrows that list. */
  function startSearch() {
    if (!RP.on) {
      clearTimeout(CT.t);
      if (L.m !== 'search') {
        CT.last[L.m] = L.g;
        SR.from = { m: L.m, g: L.g, ci: L.ci, col: L.col, st: isLib() ? LB[L.m].stack.slice() : null };
        F = { cc: '', lang: '', q: '' };
        L.m = 'search';
        L.g = 0;
        setFound('');
      }
      L.col = 'g';
    }
    searching = true;
    var i = $('lv-search');
    i.value = RP.on ? Q : SR.text;
    i.placeholder = t('Search');
    i.style.display = 'block';
    i.focus();
    if (RP.on) relist();
    else showFound();
  }
  function hideInput() {
    searching = false;
    $('lv-search').style.display = 'none';
    $('lv-search').blur();
  }
  /* the keyboard is done: the remote goes to the kinds that were found; into (OK): to the results at once when there is only one */
  function endSearch(into) {
    if (!searching) return;
    hideInput();
    if (!L.open) return;
    if (RP.on) relist();
    else if (!SR.q) leaveSearch();
    else if (into && !SR.busy && catRows().length === 1) catOpen(true);
    else showFound();
  }
  function leaveSearch() {
    var f = SR.from || { m: 'live', g: 0, ci: 0, col: 'm' };
    clearTimeout(SR.t);
    clearTimeout(CT.t);
    if (f.sr) {
      /* a person, looked for from a search: back in that one */
      SR = f.sr;
      L.col = f.col;
      L.ci = f.ci;
      if (SR.busy) searchFetch();
      showFound();
      return;
    }
    setFound('');
    if (f.st) LB[f.m].stack = f.st; /* a series that was found may have taken its place */
    L.m = f.m;
    L.g = f.g;
    L.col = f.col;
    L.list = listFor(L.g);
    L.ci = Math.max(0, Math.min(f.ci, L.list.length - 1));
    if (f.col === 'm') {
      goMenu();
      menuRows().forEach(function (r, i) {
        if (r.k === 'search') CT.mi = i;
      });
      drawCats();
      return;
    }
    CT.i = catCur(catRows());
    drawList();
    fetchVisible();
  }
  function foundName(k) {
    if (k === 'live') return t('Channels');
    if (k === 'person') return t('Actors and directors');
    return k === 'prog' ? t('Programmes') : exIndex(k) ? EX[exIndex(k) - 3].name : t('Search');
  }
  function foundText() {
    return SR.text ? '   “' + SR.text + '”' : '';
  }
  function foundRows() {
    return ['live', 'prog', 'movie', 'series', 'person', 'radio']
      .filter(function (k) {
        return SR.rows[k] && SR.rows[k].length;
      })
      .map(function (k) {
        return { n: foundName(k), c: SR.rows[k].length, k: k };
      });
  }
  /* channels and stations that have every word: those with a name that starts with the first one, those with the words in the name, and
     those that are in a category, country or language called so */
  function findChannels(list, q) {
    var words = q.split(/\s+/),
      r = { live: [[], [], []], radio: [[], [], []] };
    list.forEach(function (c) {
      var x = chText(c),
        rank = x.indexOf(words[0]) === 0 ? 0 : 1;
      for (var i = 0; i < words.length; i++) {
        var at = x.indexOf(words[i]);
        if (at < 0) return;
        if (at >= c.name.length) rank = 2;
      }
      r[c.fl & 8 ? 'radio' : 'live'][rank].push(c);
    });
    return { live: [].concat.apply([], r.live), radio: [].concat.apply([], r.radio) };
  }
  function setFound(text) {
    SR.text = text;
    SR.q = fold(text);
    SR.rows = {};
    SR.k = '';
    SR.at = 0;
    SR.busy = false;
    SR.person = '';
    if (SR.q) SR.rows = findChannels(chans.filter(passes), SR.q);
  }
  /* draws what there is so far; the kind that shows stays, unless it has nothing */
  function showFound() {
    if (!L.open || L.m !== 'search' || RP.on) return;
    var rows = catRows();
    if (rows.length && !(SR.rows[SR.k] || []).length) {
      SR.k = rows[0].k;
      L.ci = 0;
    }
    L.list = listFor(0);
    L.ci = Math.max(0, Math.min(L.ci, L.list.length - 1));
    CT.i = catCur(rows);
    drawList(true);
    fetchVisible();
  }
  /* the programmes, films and series, from the service, one after the other */
  function searchFetch() {
    clearTimeout(SR.t);
    var q = SR.q,
      jobs = [];
    if (ADDON === 'iptv' && !SR.person) jobs.push('prog');
    if (exIndex('movie')) jobs.push('movie', 'series');
    if (exIndex('movie') && !SR.person) jobs.push('person');
    if (q.length < 2 || !jobs.length) return;
    SR.busy = true;
    function next() {
      if (q !== SR.q) return;
      var kind = jobs.shift();
      if (!kind) {
        SR.busy = false;
        showFound();
        return;
      }
      api(
        LIVE_API +
          (kind === 'prog' ? '/search?q=' : '/lib/search?kind=' + kind + '&q=') +
          encodeURIComponent(SR.person ? '' : q) +
          (SR.person ? '&person=' + encodeURIComponent(SR.person) : '') +
          (kind !== 'prog' ? '&lang=' + encodeURIComponent(LOC || '') + (LK.open ? '&unlocked=1' : '') : '')
      ).then(function (r) {
        if (q !== SR.q) return;
        SR.rows[kind] = ((r && r.items) || []).map(kind === 'prog' ? airRow : kind === 'person' ? whoRow : filmRow).filter(Boolean);
        showFound();
        next();
      }, next);
      function filmRow(i) {
        var role = i[7] === 'director' ? t('Director') : i[7] === 'creator' ? t('Creator') : i[7];
        return libRow(kind, kind, i[0], i[1], i[2], [i[4], i[3] ? '★ ' + i[3] : '', role].filter(Boolean).join('  ·  '), i[5]);
      }
      function whoRow(i) {
        return libRow('person', 'person', i[0] || '', i[1], i[2], i[3]);
      }
    }
    SR.t = setTimeout(next, 450);
  }
  /* a programme found in the guide, with its channel */
  function airRow(i) {
    var c = byNum[i[0]],
      p = i.slice(1);
    return (
      c &&
      libRow('air', 'air', c.key + '@' + p[0], p[2], c.logo, progTime(p, Math.floor(Date.now() / 1000)) + '  ·  ' + c.name, '', {
        c: c,
        p: p,
        plot: p[3],
      })
    );
  }
  $('lv-search').addEventListener('input', function () {
    var v = this.value.trim();
    if (RP.on) {
      Q = fold(v);
      relist();
      return;
    }
    if (fold(v) === SR.q) return;
    setFound(v);
    searchFetch();
    L.ci = 0;
    showFound();
  });

  /* filters */
  function fvals(k) {
    return [''].concat(fac[k]);
  }
  /* the Options panel of the guide (Yellow): what can be done with the channel, then how the list looks. Only the rows that apply. */
  function filterRows() {
    var c = L.col === 'c' ? L.list[L.ci] : null,
      r = [];
    if (FP.rows) return FP.rows; /* a question (askStart) */
    if (isLib() || (c && libFav(c))) {
      /* films and series: the channel filters have nothing to do here */
      if (c && libFav(c)) r.push({ k: 'fav', ic: 'fav', label: t('Favourite'), on: isFav(c) });
      if (c && c.lib.type === 'go') r.push(allEpisodes(c));
      if (inHistory(c))
        r.push({
          ic: 'away',
          label: t('Remove from Continue watching'),
          fn: function () {
            forget(c);
          },
        });
      return r;
    }
    if (c && c.key) r.push({ k: 'fav', ic: 'fav', label: t('Favourite'), on: isFav(c) });
    if (c && canMove()) r.push({ k: 'move', ic: 'move', label: t('Move'), go: true });
    if (c && hasReplay(c)) r.push({ k: 'replay', ic: 'replay', label: t('Replay'), more: true, go: true });
    if (fac.cc.length) r.push({ k: 'cc', ic: 'place', label: t('Country'), val: F.cc ? cname(F.cc) : t('All'), step: true, sep: true });
    if (fac.lang.length) r.push({ k: 'lang', ic: 'audio', label: t('Language'), val: F.lang || t('All'), step: true });
    if (fac.q.length) r.push({ k: 'q', ic: 'stream', label: t('Quality'), val: F.q || t('All'), step: true });
    if (F.cc || F.lang || F.q) r.push({ k: 'clear', ic: 'away', label: t('Clear filters'), go: true });
    return r;
  }
  /* OK (or a click) on a row: does it, or steps to its next value */
  function filterDo(r) {
    if (r.fn) {
      FP = { open: false, i: 0 };
      layer('lv-filter', false);
      r.fn();
    } else if (r.k === 'move') {
      FP.open = false;
      layer('lv-filter', false);
      MV = { on: true, fav: S.fav.slice() };
      drawList();
    } else if (r.k === 'replay') {
      FP.open = false;
      layer('lv-filter', false);
      askReplay(L.list[L.ci]);
    } else if (r.k === 'clear') {
      F = { cc: '', lang: '', q: '' };
      relist();
      FP.i = 0;
      drawFilter();
    } else stepFilter(r.k, 1);
  }
  function openFilter() {
    FP = { open: false, i: 0 };
    if (!filterRows().length) return;
    FP.open = true;
    drawFilter();
    layer('lv-filter', true);
  }
  function drawFilter() {
    var c = L.col === 'c' ? L.list[L.ci] : null;
    setHtml($('lv-filter'), panelHtml(t('Options'), FP.title || (c && c.name) || catName(), filterRows(), FP.i));
  }
  function stepFilter(k, d) {
    if (k === 'fav') {
      toggleFav(L.list[L.ci]);
      if (L.col === 'c' && L.list.length) drawFilter();
      else {
        FP.open = false; /* it was the last one of the list */
        layer('lv-filter', false);
      }
      return;
    }
    var v = fvals(k),
      i = v.indexOf(F[k]);
    i = (i + d + v.length) % v.length;
    F[k] = v[i];
    relist();
    drawFilter();
  }
  function filterKey(k) {
    if (k === 38) {
      if (FP.i > 0) FP.i--;
    } else if (k === 40) {
      if (FP.i < filterRows().length - 1) FP.i++;
    } else if (k === 37 || k === 39) {
      var r = filterRows()[FP.i];
      if (r && !r.go && !r.fn) stepFilter(r.k, k === 37 ? -1 : 1);
      return;
    } else if (k === 13) {
      filterDo(filterRows()[FP.i]);
      return;
    } else if (k === 405 || k === 461 || k === 27 || k === 8) {
      FP.open = false;
    }
    if (!FP.open) {
      layer('lv-filter', false);
      drawList();
      return;
    }
    drawFilter();
  }

  /* the player menu (Yellow while watching) */
  /* a row that opens the list of its choices */
  function menuList(k, label, val, sep) {
    return {
      ic: k,
      label: label,
      val: val,
      more: true,
      sep: sep,
      fn: function () {
        M.page = k;
        M.items = menuChoices(k);
        M.i = 0;
        M.items.forEach(function (r, i) {
          if (r.tick) M.i = i;
        });
        drawMenu();
      },
    };
  }
  function menuChoice(label, tick, pick) {
    return {
      label: label,
      tick: !!tick,
      fn: function () {
        pick();
        menuBack();
      },
    };
  }
  function menuChoices(k) {
    if (k === 'audio')
      return audioList().map(function (x) {
        return menuChoice(x.name, x.on, function () {
          pickAudio(x.i);
        });
      });
    if (k === 'text') {
      var l = textList(),
        any = l.some(function (x) {
          return x.on;
        });
      return [
        menuChoice(t('Off'), !any, function () {
          pickText(-1);
        }),
      ].concat(
        l.map(function (x) {
          return menuChoice(x.name, x.on, function () {
            pickText(x.i);
          });
        })
      );
    }
    if (k === 'stream')
      return streams.map(function (s, i) {
        return menuChoice(streamName(i), i === si, function () {
          pickStream(i);
        });
      });
    var left = SL.at ? sleepLeft() : 0,
      near = 0;
    SLEEPS.forEach(function (m) {
      if (!near && left && m >= left) near = m;
    });
    return SLEEPS.map(function (m) {
      return menuChoice(m ? m + ' ' + t('min') : t('Off'), m === near, function () {
        setSleep(m);
      });
    });
  }
  function streamName(i) {
    return t('Stream') + ' ' + (i + 1) + (streams[i].q ? '  ' + streams[i].q : '');
  }
  /* from a list of choices back to the menu, on the row it came from */
  function menuBack() {
    var k = M.page;
    M.page = '';
    M.items = menuItems();
    M.i = 0;
    M.items.forEach(function (r, i) {
      if (r.ic === k) M.i = i;
    });
    drawMenu();
  }
  function menuItems() {
    var c = byNum[cur],
      it = [],
      au = audioList(),
      su = textList(),
      film = cur === -1,
      onOf = function (l) {
        return l.filter(function (x) {
          return x.on;
        })[0];
      };
    /* a film or an episode always has both rows, also with one language or no subtitles ('…' while they are looked for) */
    if (au.length > 1 || (film && au.length)) it.push(menuList('audio', t('Audio language'), (onOf(au) || au[0]).name));
    if (su.length) it.push(menuList('text', t('Subtitles'), onOf(su) ? onOf(su).name : t('Off')));
    else if (film) it.push({ ic: 'text', label: t('Subtitles'), val: LGS.gen === gen && LGS.tries > 3 ? '—' : '…', fn: function () {} });
    if (streams.length > 1) it.push(menuList('stream', t('Quality'), streams[si].q || t('Stream') + ' ' + (si + 1)));
    if (c && (c.key || libFav(c)))
      it.push({
        ic: 'fav',
        label: t('Favourite'),
        on: isFav(c),
        fn: function () {
          toggleFav(c);
          drawMenu();
        },
      });
    it.push(menuList('sleep', t('Sleep timer'), SL.at ? sleepLeft() + ' ' + t('min') : t('Off')));
    if (film) return it; /* the rest is about channels */
    var pv = previous();
    if (pv)
      it.push({
        ic: 'prev',
        label: t('Previous channel'),
        val: pv.name,
        sep: true,
        fn: function () {
          M.open = false;
          layer('lv-menu', false);
          play(pv.num);
        },
      });
    if (ADDON === 'iptv' && !(c && isRadio(c)))
      it.push({
        ic: 'guide',
        label: t('TV guide'),
        sep: !pv,
        fn: function () {
          M.open = false;
          layer('lv-menu', false);
          openList(true);
        },
      });
    if (ADDON === 'iptv')
      it.push({
        ic: 'manage',
        label: t('Manage channels and VOD'),
        fn: function () {
          M.open = false;
          layer('lv-menu', false);
          openManage();
        },
      });
    it.push({
      ic: 'stats',
      label: t('Statistics'),
      on: !!stats,
      fn: function () {
        setStats(!stats);
        drawMenu();
      },
    });
    return it;
  }
  function drawMenu() {
    var was = (M.items[M.i] || {}).ic,
      name = byNum[cur] ? byNum[cur].name : '';
    if (M.page) M.items = menuChoices(M.page);
    else {
      M.items = menuItems();
      /* the languages of a film can come while the menu is open: the row that is selected stays so */
      M.items.forEach(function (r, i) {
        if (was && r.ic === was) M.i = i;
      });
    }
    M.i = Math.max(0, Math.min(M.i, M.items.length - 1));
    var over = { audio: t('Audio language'), text: t('Subtitles'), stream: t('Quality'), sleep: t('Sleep timer') }[M.page];
    setHtml($('lv-menu'), panelHtml(over ? '‹   ' + over : t('Options'), name, M.items, M.i));
  }
  function openMenu() {
    M = { open: true, i: 0, items: [], page: '' };
    drawMenu();
    layer('lv-osd', false); /* the panel stands over its right side */
    layer('lv-menu', true);
  }
  function closeMenu() {
    M.open = false;
    layer('lv-menu', false);
    if (osdHeld) showOsd(); /* a paused film shows where it is */
  }
  function menuKey(k) {
    if (k === 38) {
      if (M.i > 0) M.i--;
    } else if (k === 40) {
      if (M.i < M.items.length - 1) M.i++;
    } else if (k === 13 || (k === 39 && M.items[M.i].more)) {
      M.items[M.i].fn();
      return;
    } else if (M.page && (k === 37 || k === 461 || k === 27 || k === 8)) {
      menuBack();
      return;
    } else if (k === 405 || k === 461 || k === 27 || k === 8) {
      closeMenu();
      return;
    } else return;
    drawMenu();
  }

  /* statistics (Blue while watching): what the TV tells a web page about the picture */
  function statsText() {
    var v = video;
    if (!v) return '';
    var q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null,
      ahead = 0;
    try {
      if (v.buffered && v.buffered.length) ahead = v.buffered.end(v.buffered.length - 1) - v.currentTime;
    } catch (e) {}
    return (
      (v.videoWidth ? v.videoWidth + '×' + v.videoHeight : 'no picture') +
      '\n' +
      t('buffer') +
      ' ' +
      ahead.toFixed(1) +
      ' s\n' +
      (q ? t('frames') + ' ' + q.totalVideoFrames + ', ' + t('dropped') + ' ' + q.droppedVideoFrames + '\n' : '') +
      t('Stream') +
      ' ' +
      (si + 1) +
      '/' +
      streams.length +
      (reloads ? '  (' + t('reloaded') + ')' : '')
    );
  }
  function setStats(on) {
    stats = on;
    clearInterval(statsT);
    layer('lv-stats', on);
    if (on) {
      $('lv-stats').textContent = statsText();
      statsT = setInterval(function () {
        $('lv-stats').textContent = statsText();
      }, 1000);
    }
  }

  function digit(d) {
    /* 0 on its own: the channel watched before (no channel number starts with it) */
    if (d === 0 && !numBuf) {
      var pv = previous();
      if (pv) play(pv.num);
      else showOsd();
      return;
    }
    numBuf += d;
    if (numBuf.length > 5) numBuf = numBuf.slice(-5);
    var typed = byNumber(parseInt(numBuf, 10));
    $('lv-numin').textContent = numBuf + (typed ? '   ' + typed.name : '');
    layer('lv-numin', true);
    clearTimeout(numT);
    numT = setTimeout(function () {
      var c = byNumber(parseInt(numBuf, 10));
      numBuf = '';
      layer('lv-numin', false);
      if (c) watch(c.num);
      else if (favNum) toastL(t('No favourite has this number'));
      else showOsd();
    }, 1800);
  }
  /* a row of colour keys: [class, what it does] */
  /* ---------- the parental lock ---------- */
  function isLocked(c) {
    if (!LK.locks || LK.open || !c) return false;
    if (c.lib) return c.lib.type === 'cat' && (LK.locks[c.lib.kind] || []).indexOf(c.name) >= 0;
    var l = LK.locks.live || [];
    return (c.cats || []).some(function (g) {
      return l.indexOf(g) >= 0;
    });
  }
  function askPin(fn) {
    PN = { open: true, v: '', i: 0, fn: fn, err: '' };
    drawPin();
    layer('lv-pin', true);
  }
  function drawPin() {
    var h = '<b>' + lesc(t('Enter the PIN')) + '</b><div class="dots">';
    for (var i = 0; i < 4; i++) h += '<i' + (i < PN.v.length ? ' class="on"' : '') + '></i>';
    h += '</div><div class="err">' + lesc(PN.err) + '</div><div class="pad">';
    PADK.forEach(function (k, j) {
      h += '<div class="pk' + (j === PN.i ? ' f' : '') + '" data-p="' + j + '">' + (k === 'del' ? '⌫' : k === 'ok' ? '✓' : k) + '</div>';
    });
    setHtml($('lv-pin'), h + '</div>');
  }
  function closePin() {
    PN.open = false;
    layer('lv-pin', false);
  }
  function pinPress(k) {
    if (k === 'del') PN.v = PN.v.slice(0, -1);
    else if (k !== 'ok' && PN.v.length < 4) PN.v += k;
    PN.err = '';
    drawPin();
    if (PN.v.length === 4 && (k === 'ok' || k.length === 1)) pinSend();
  }
  function pinSend() {
    api(LIVE_API + '/pin', { pin: PN.v }).then(
      function (r) {
        if (!PN.open) return;
        if (r && r.ok) {
          LK.open = true;
          LK.pin = PN.v; /* kept in memory until Live TV closes: the Manage page asks the service for it again */
          var fn = PN.fn;
          closePin();
          if (L.open) drawList();
          if (fn) fn();
          return;
        }
        PN.v = '';
        PN.err = t((r && r.error) || 'Wrong PIN');
        drawPin();
      },
      function () {
        PN.v = '';
        PN.err = t('The helper is not reachable.');
        drawPin();
      }
    );
  }
  function pinKey(k) {
    if (k >= 48 && k <= 57) return pinPress(String(k - 48));
    if (k >= 96 && k <= 105) return pinPress(String(k - 96));
    if (k === 37 && PN.i % 3) PN.i--;
    else if (k === 39 && PN.i % 3 < 2) PN.i++;
    else if (k === 38 && PN.i > 2) PN.i -= 3;
    else if (k === 40 && PN.i < 9) PN.i += 3;
    else if (k === 13) return pinPress(PADK[PN.i]);
    else if (k === 461 || k === 27 || k === 8) return closePin();
    drawPin();
  }

  /* ---------- Replay: the past programmes of a channel ---------- */
  function hasReplay(c) {
    return !!(c && !c.lib && c.cu && c.key && libOn);
  }
  function dayName(ts) {
    var d = new Date(ts * 1000);
    if (d.toDateString() === new Date().toDateString()) return t('Today');
    if (d.toDateString() === new Date(Date.now() - 86400000).toDateString()) return t('Yesterday');
    try {
      return d.toLocaleDateString(LOC, { weekday: 'short', day: 'numeric', month: 'short' });
    } catch (e) {
      return d.toDateString();
    }
  }
  function replayRows(c, items) {
    return items.map(function (p) {
      return libRow('replay', 'prog', c.key + '@' + p[0], p[2], c.logo, dayName(p[0]) + '  ' + hm(p[0]) + ' – ' + hm(p[1]), '', {
        plot: p[3] || '',
        s: p[0],
        e: p[1],
        key: c.key,
        ch: c.name,
      });
    });
  }
  function askReplay(c) {
    if (!hasReplay(c)) return;
    if (isLocked(c))
      askPin(function () {
        openReplay(c);
      });
    else openReplay(c);
  }
  function openReplay(c) {
    RP = { on: true, ch: c, rows: null, err: '', ci: 0, playing: false };
    Q = '';
    L.list = [];
    L.ci = 0;
    drawList();
    api(LIVE_API + '/replay?key=' + encodeURIComponent(c.key)).then(
      function (r) {
        if (!RP.on || RP.ch !== c) return;
        RP.rows = r && r.items ? replayRows(c, r.items) : [];
        RP.err = r && r.error ? t(r.error) : '';
        if (L.open) relist();
      },
      function () {
        if (!RP.on || RP.ch !== c) return;
        RP.rows = [];
        RP.err = t('The helper is not reachable.');
        if (L.open) relist();
      }
    );
  }
  function closeReplay() {
    var c = RP.ch;
    RP = { on: false, ch: null, rows: null, err: '', ci: 0, playing: false };
    Q = '';
    L.list = listFor(L.g);
    L.ci = Math.max(0, L.list.indexOf(c));
    drawList();
    fetchVisible();
  }

  /* ---------- the sleep timer ---------- */
  function sleepLeft() {
    return SL.at ? Math.max(1, Math.ceil((SL.at - Date.now()) / 60000)) : 0;
  }
  /* the next choice: the first step past what is left, then off */
  function setSleep(min) {
    SL.at = min ? Date.now() + min * 60000 : 0;
    if (SL.warn) layer('lv-msg', false);
    SL.warn = false;
  }
  setInterval(function () {
    if (!SL.at) return;
    var ms = SL.at - Date.now();
    if (ms <= 0) {
      setSleep(0);
      api('/api/power/off', {}).catch(function () {});
      return;
    }
    if (ms <= 60000 && o.on) {
      SL.warn = true;
      msg(
        '<b>' +
          lesc(t('Sleep timer')) +
          '</b><div class="small">' +
          lesc(t('The TV turns off in %d s. Press any key to keep watching.').replace('%d', Math.ceil(ms / 1000))) +
          '</div>'
      );
    }
  }, 1000);

  function keysHtml(list) {
    return list
      .map(function (k) {
        return '<span><i class="' + k[0] + '">' + lesc(k[2] || '') + '</i>' + lesc(k[1]) + '</span>';
      })
      .join('');
  }

  /* audio languages and subtitles of what plays, when the TV's player lists more than one (video.audioTracks, video.textTracks). The
     language chosen is kept and chosen again on the next film or channel that has it. */
  /* language names when the browser has no Intl.DisplayNames (Chromium before 81: webOS 5 and 6), each in its own language so that
     no translation is needed; three-letter codes (ISO 639-2, both forms) lead to the two-letter one */
  var LANG_NAMES = {
      ar: 'العربية',
      bg: 'Български',
      ca: 'Català',
      cs: 'Čeština',
      da: 'Dansk',
      de: 'Deutsch',
      el: 'Ελληνικά',
      en: 'English',
      es: 'Español',
      et: 'Eesti',
      fa: 'فارسی',
      fi: 'Suomi',
      fr: 'Français',
      he: 'עברית',
      hi: 'हिन्दी',
      hr: 'Hrvatski',
      hu: 'Magyar',
      id: 'Bahasa Indonesia',
      it: 'Italiano',
      ja: '日本語',
      ko: '한국어',
      lt: 'Lietuvių',
      lv: 'Latviešu',
      nl: 'Nederlands',
      no: 'Norsk',
      pl: 'Polski',
      pt: 'Português',
      ro: 'Română',
      ru: 'Русский',
      sk: 'Slovenčina',
      sl: 'Slovenščina',
      sr: 'Српски',
      sv: 'Svenska',
      th: 'ไทย',
      tr: 'Türkçe',
      uk: 'Українська',
      vi: 'Tiếng Việt',
      zh: '中文',
    },
    LANG_3 = {
      ara: 'ar',
      bul: 'bg',
      cat: 'ca',
      ces: 'cs',
      cze: 'cs',
      dan: 'da',
      deu: 'de',
      ger: 'de',
      ell: 'el',
      gre: 'el',
      eng: 'en',
      spa: 'es',
      est: 'et',
      fas: 'fa',
      per: 'fa',
      fin: 'fi',
      fra: 'fr',
      fre: 'fr',
      heb: 'he',
      hin: 'hi',
      hrv: 'hr',
      hun: 'hu',
      ind: 'id',
      ita: 'it',
      jpn: 'ja',
      kor: 'ko',
      lit: 'lt',
      lav: 'lv',
      nld: 'nl',
      dut: 'nl',
      nor: 'no',
      nob: 'no',
      pol: 'pl',
      por: 'pt',
      ron: 'ro',
      rum: 'ro',
      rus: 'ru',
      slk: 'sk',
      slo: 'sk',
      slv: 'sl',
      srp: 'sr',
      swe: 'sv',
      tha: 'th',
      tur: 'tr',
      ukr: 'uk',
      vie: 'vi',
      zho: 'zh',
      chi: 'zh',
    };
  function langName(code) {
    var c = String(code || '')
      .toLowerCase()
      .split(/[-_]/)[0];
    c = LANG_3[c] || c;
    try {
      if (window.Intl && Intl.DisplayNames) {
        var n = new Intl.DisplayNames([document.documentElement.lang || 'en'], { type: 'language' }).of(c);
        if (n && n.toLowerCase() !== c) return n;
      }
    } catch (e) {}
    return LANG_NAMES[c] || String(code).toUpperCase();
  }
  function trackName(tr, i, base) {
    // the language first; a label only when it says something (MP4 files carry "SoundHandler" and the like)
    var lab = (tr && tr.label) || '',
      code = (tr && tr.language) || '',
      l = '';
    if (/handler|iso media|^track ?\d*$/i.test(lab)) lab = '';
    if (code && code !== 'und') l = langName(code);
    if (lab && lab.toLowerCase() !== l.toLowerCase()) l = l ? l + ' (' + lab + ')' : lab;
    return l ? l.charAt(0).toUpperCase() + l.slice(1) : base + ' ' + (i + 1);
  }
  function audioList() {
    var a = video && video.audioTracks,
      out = [];
    if (!a || !a.length) return out;
    for (var i = 0; i < a.length; i++)
      out.push({ i: i, lang: a[i].language || '', name: trackName(a[i], i, t('Track')), on: !!a[i].enabled });
    return out;
  }
  /* the subtitles of the video element (HLS); else those inside the file (an MKV's), which the TV's player draws itself: the service
     lists them and switches them (LGS, for the stream playing: gen) */
  var LGS = { gen: -1, tracks: [], on: -1, tries: 0 };
  function textList() {
    var tt = video && video.textTracks,
      out = [];
    if (tt && tt.length)
      for (var i = 0; i < tt.length; i++)
        if (tt[i].kind === 'subtitles' || tt[i].kind === 'captions')
          out.push({ i: i, lang: tt[i].language || '', name: trackName(tt[i], i, t('Subtitles')), on: tt[i].mode === 'showing' });
    if (out.length || LGS.gen !== gen) return out;
    return lgNames(LGS.tracks).map(function (x) {
      return { i: x.i, lang: x.lang, name: x.name, on: LGS.on === x.i, lg: true, nth: x.nth };
    });
  }
  /* two tracks of one language (often the forced lines, then every line) are told apart by a number */
  function lgNames(list) {
    var count = {},
      seen = {};
    list.forEach(function (x) {
      count[x.lang] = (count[x.lang] || 0) + 1;
    });
    return list.map(function (x, j) {
      var n = (seen[x.lang] = (seen[x.lang] || 0) + 1),
        base = trackName({ language: x.lang }, j, t('Subtitles'));
      return { i: x.i, lang: x.lang, nth: n, name: count[x.lang] > 1 ? base + ' ' + n : base };
    });
  }
  function loadLgSubs() {
    var g = gen;
    api(LIVE_API + '/subtitles').then(
      function (r) {
        if (g !== gen) return;
        LGS = { gen: g, tracks: (r && r.tracks) || [], on: r && r.on >= 0 ? r.on : -1, tries: LGS.gen === g ? LGS.tries + 1 : 1 };
        /* the player's log can come a moment after the picture: asked again a few times */
        if (!LGS.tracks.length && LGS.tries < 4) setTimeout(loadLgSubs, 2500);
        else applyTrackPrefs();
        if (M.open) drawMenu();
      },
      function () {}
    );
  }
  function pickAudio(i) {
    var a = video && video.audioTracks;
    if (!a) return;
    for (var j = 0; j < a.length; j++) a[j].enabled = j === i;
    try {
      localStorage.setItem('live.alang', a[i].language || '');
    } catch (e) {}
  }
  function pickText(i) {
    /* -1: no subtitles */
    var tl = textList();
    if (tl.length && tl[0].lg) {
      var pk = null;
      tl.forEach(function (x) {
        if (x.i === i) pk = x;
      });
      LGS.on = i;
      api(LIVE_API + '/subtitles', { track: i }).then(
        function (r) {
          if (r && r.error) toastL(t(r.error));
        },
        function () {}
      );
      try {
        localStorage.setItem('live.slang', pk ? pk.lang + (pk.nth > 1 ? '#' + pk.nth : '') : 'off');
      } catch (e) {}
      return;
    }
    var tt = video && video.textTracks;
    if (!tt) return;
    for (var j = 0; j < tt.length; j++)
      if (tt[j].kind === 'subtitles' || tt[j].kind === 'captions') tt[j].mode = j === i ? 'showing' : 'disabled';
    try {
      localStorage.setItem('live.slang', i < 0 ? 'off' : tt[i].language || '');
    } catch (e) {}
  }
  /* once the tracks are known: the language chosen before, when this one has it */
  function applyTrackPrefs() {
    var al = '',
      sl = '';
    try {
      al = localStorage.getItem('live.alang') || '';
      sl = localStorage.getItem('live.slang') || '';
    } catch (e) {}
    var a = audioList(),
      x;
    for (x = 0; x < a.length; x++) if (al && a[x].lang === al && !a[x].on) pickAudio(a[x].i);
    var tl = textList();
    if (sl === 'off') {
      if (
        tl.some(function (k) {
          return k.on;
        })
      )
        pickText(-1);
    } else if (sl) {
      /* 'fr#2': the second French track (of the file's subtitles); else the first of that language */
      var want = sl.split('#'),
        nth = +(want[1] || 1),
        hit = null,
        first = null;
      for (x = 0; x < tl.length; x++)
        if (tl[x].lang === want[0]) {
          if (!first) first = tl[x];
          if ((tl[x].nth || 1) === nth) hit = tl[x];
        }
      hit = hit || first;
      if (hit && !hit.on) pickText(hit.i);
    }
    if ($('lv-osd').classList.contains('on')) fillOsd(); /* its legend says what there is to choose */
  }

  /* Manage your content: a code and a QR code for the phone page; the TV reads its channels again once the page changed them */
  function openManage() {
    /* with a PIN set, the page that can remove it asks for it first */
    if (LK.locks && !LK.pin) return askPin(openManage);
    api(LIVE_API + '/manage', LK.pin ? { pin: LK.pin } : {}).then(function (p) {
      if (!p || !p.url) {
        toastL(t((p && p.error) || 'The helper is not reachable.'));
        return;
      }
      MG.open = true;
      clearTimeout(osdT);
      layer('lv-osd', false); /* the banner would cover the code */
      msg(
        '<b>' +
          t('Manage channels and VOD') +
          '</b><div id="lv-qr"></div><div>' +
          t('Scan the code, or open this address on your phone or computer:') +
          '</div><b>' +
          lesc(p.url) +
          '</b><div>' +
          t('and enter this code:') +
          '</div><b>' +
          lesc(p.code) +
          '</b><div class="small">' +
          t('Hide categories and channels, choose favourites and the order. The page stays open 15 minutes; it can add more time.') +
          '</div><div class="small">' +
          t('Press Back when you are done.') +
          '</div>'
      );
      drawQr($('lv-qr'), p.url);
      clearInterval(MG.t);
      MG.t = setInterval(function () {
        if (!MG.open || !o.on) {
          clearInterval(MG.t);
          return;
        }
        api(LIVE_API + '/status').then(function (s) {
          if (MG.open && !s.pairing) closeManage(); /* the session ended on the phone side */
        });
      }, 3000);
    });
  }
  function closeManage() {
    MG.open = false;
    clearInterval(MG.t);
    layer('lv-msg', false);
    api(LIVE_API + '/status').then(function (s) {
      if (s.rev !== undefined && s.rev !== loadedRev) boot(); /* hidden categories or a new order: read the channels again */
    });
  }
  function drawQr(box, url) {
    if (!box || typeof qrcode !== 'function') return;
    try {
      var q = qrcode(0, 'M');
      q.addData(url);
      q.make();
      var n = q.getModuleCount(),
        cell = Math.max(4, Math.floor(320 / (n + 8))),
        cv = document.createElement('canvas'),
        size = cell * (n + 8),
        g;
      cv.width = cv.height = size;
      g = cv.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, size, size);
      g.fillStyle = '#000';
      for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (q.isDark(r, c)) g.fillRect((c + 4) * cell, (r + 4) * cell, cell, cell);
      cv.className = 'qr';
      box.appendChild(cv);
    } catch (e) {}
  }
  function setup() {
    api(LIVE_API + '/pair', {}).then(function (p) {
      msg(
        '<b>' +
          t('Set up Live TV') +
          '</b><div>' +
          t('Open this address on your phone or computer:') +
          '</div><b>' +
          lesc(p.url) +
          '</b><div>' +
          t('and enter this code:') +
          '</div><b>' +
          lesc(p.code) +
          '</b><div class="small">' +
          t(
            'Then enter what your provider gave you: Xtream Codes, an M3U address or a portal and MAC address. This page closes by itself.'
          ) +
          '</div>' +
          '<div class="small">' +
          t('This plays your own playlist, not the TV\u2019s tuner. For antenna or cable, add a TV button in Customise.') +
          '</div>'
      );
      clearInterval(setupT);
      setupT = setInterval(function () {
        if (!o.on) {
          clearInterval(setupT);
          return;
        }
        api(LIVE_API + '/status').then(function (s) {
          if (s.configured) {
            clearInterval(setupT);
            boot();
          }
        });
      }, 2500);
    });
  }
  function facets() {
    function top(k) {
      var n = {};
      chans.forEach(function (c) {
        if (c[k]) n[c[k]] = (n[c[k]] || 0) + 1;
      });
      return Object.keys(n)
        .sort(function (a, b) {
          return n[b] - n[a] || (a < b ? -1 : 1);
        })
        .slice(0, 40);
    }
    fac = {
      cc: top('cc'),
      lang: top('lang'),
      q: ['SD', 'HD', 'FHD', '4K'].filter(function (q) {
        return chans.some(function (c) {
          return c.q === q;
        });
      }),
    };
  }
  function boot() {
    msg('<div>' + t('Loading channels...') + '</div>');
    api(LIVE_API + '/status')
      .then(function (s) {
        if (!s.configured) {
          setup();
          return;
        }
        var tries = 0;
        (function load() {
          if (!o.on) return;
          api(LIVE_API + '/channels').then(function (x) {
            if (!x.channels.length) {
              if (++tries > 40) {
                msg('<div>' + lesc(s.error || 'No channels') + '</div>');
                return;
              }
              setTimeout(load, 2000);
              return;
            }
            groups = x.groups;
            chans = x.channels.map(function (r) {
              return {
                num: r[0],
                id: r[1],
                name: r[2],
                group: r[3],
                logo: r[4],
                url: r[5],
                key: r[6] || '',
                cc: r[7] || '',
                lang: r[8] || '',
                q: r[9] || '',
                fl: r[10] || 0,
                cats: r[11] || (r[3] ? [r[3]] : []),
                alt: (r[12] || []).map(function (a) {
                  return { url: a[0], q: a[1] };
                }),
                lg: r[13] || '' /* the number a source has for the channel itself (the TV's tuner), shown in the tab of its group */,
                cu: r[14] || 0 /* the days of Replay the server keeps */,
              };
            });
            byNum = {};
            byKey = {};
            chans.forEach(function (c) {
              byNum[c.num] = c;
              if (c.key) byKey[c.key] = c;
            });
            EX = [];
            CT.n = null;
            CT.last = {};
            LB = {};
            LI = {};
            loadedRev = x.rev === undefined ? -1 : x.rev;
            PP.data = {}; /* a key for photos may have come */
            startFav = !!x.startFav;
            favNum = !!x.favNum;
            libOn = !!x.lib;
            LK.locks = x.locks || null;
            RP = { on: false, ch: null, rows: null, err: '', ci: 0, playing: false };
            if (chans.some(isRadio)) EX.push({ k: 'radio', name: t('Radio') });
            if (x.lib) {
              EX.push({ k: 'movie', name: t('Movies') });
              EX.push({ k: 'series', name: t('Series') });
            }
            loaded = true;
            facets();
            var last = 0;
            try {
              last = parseInt(localStorage.getItem('live.last'), 10);
            } catch (e) {}
            api(LIVE_API + '/state')
              .then(
                function (st) {
                  S = { fav: st.fav || [], recent: st.recent || [], failed: st.failed || {} };
                },
                function () {}
              )
              .then(function () {
                layer('lv-msg', false);
                var first = firstPlayable(last);
                if (first) play(first);
                /* nothing to play (a guide of channels the add-on opens): the guide is all there is to show */
                if (guideNext || !first) {
                  openList(guideNext);
                  guideNext = false;
                }
              });
          });
        })();
      })
      .catch(function () {
        msg('<div>' + t('The helper is not reachable.') + '</div>');
        setTimeout(function () {
          if (o.on) boot();
        }, 3000);
      });
  }
  /* what Up and Down go through while watching: the category the channel was chosen in (Favourites stay Favourites), as the guide opens on
     it. A channel that is not in it (typed, found by a search) goes on in its own category. Recent keeps the order it had when the channel
     was chosen: zapping changes it. */
  var zapRec = null;
  function zapList(c) {
    var radio = !!c && isRadio(c),
      tab = '';
    function list(g) {
      if (g !== 2) return baseList(g, radio);
      if (!zapRec) zapRec = S.recent.slice();
      return zapRec
        .map(function (k) {
          return byKey[k];
        })
        .filter(function (x) {
          return x && isRadio(x) === radio;
        });
    }
    if (!c) return baseList(0, false);
    try {
      tab = localStorage.getItem('live.tab') || '';
    } catch (e) {}
    if (!tab && startFav) tab = '1';
    var own = false,
      g = guideTab(
        tab,
        groups,
        c,
        function (n) {
          own = !(exOf(n) && !radio) && list(n).indexOf(c) >= 0;
          return own;
        },
        EX.map(function (x) {
          return x.k;
        })
      );
    if (!own) {
      try {
        localStorage.setItem('live.tab', g < 3 ? String(g) : 'g:' + groups[g - gb()]);
      } catch (e) {}
    }
    return list(g);
  }
  function step(d) {
    var c = byNum[cur],
      l = zapList(c),
      i = l.indexOf(c),
      n = l.length;
    /* only channels that have a stream; radio stations among themselves, TV channels among themselves */
    for (var k = 0; k < n; k++) {
      i = (i + d + n) % n;
      if (l[i] === c) break;
      if (l[i].url && !isLocked(l[i])) {
        play(l[i].num, false, 180);
        return;
      }
    }
    if (c) showOsd(); /* the only one there */
  }
  var guideNext = false;
  o.enter = function (guide) {
    o.on = true;
    guideNext = !!guide;
    $('lv').classList.add('on');
    if (loaded && byNum[cur]) {
      api(LIVE_API + '/status').then(function (s) {
        if (o.on && s.rev !== undefined && s.rev !== loadedRev) boot(); /* changed on the phone page while Live TV was closed */
      });
      play(cur);
      if (guideNext) {
        guideNext = false;
        openList(true);
      }
    } else boot();
  };
  /* playback the TV paused while it hid the window for a moment (see liveGuard in input.js) */
  o.resume = function () {
    if (o.on && video && video.paused) {
      try {
        var r = video.play();
        if (r && r.catch) r.catch(function () {});
      } catch (e) {}
    }
  };
  o.toggleGuide = function () {
    if (!loaded) return;
    if (L.open) closeList();
    else {
      M.open = false;
      layer('lv-menu', false);
      openList(true);
    }
  };
  o.exit = function () {
    saveVodPos();
    if (NX.on) stopNext();
    closePin();
    setSleep(0);
    LK.open = false; /* the PIN is asked again next time */
    MG.open = false;
    clearInterval(MG.t);
    o.on = false;
    closeList();
    M.open = false;
    layer('lv-menu', false);
    setStats(false);
    full = {};
    release();
    clearTimeout(osdT);
    clearTimeout(numT);
    clearTimeout(toastT);
    clearInterval(setupT);
    layer('lv-osd', false);
    layer('lv-numin', false);
    layer('lv-msg', false);
    layer('lv-spin', false);
    layer('lv-tune', false);
    layer('lv-toast', false);
    $('lv').classList.remove('on');
    if (o.leave) o.leave(); /* the page asks the launcher to close its frame (js/start.js) */
  };
  /* Back while watching opens the channels; a second press right after leaves (the Home key leaves at once). backAt: when the list was
     opened that way, 0 once another key was pressed */
  var backAt = 0;
  function backOut() {
    if (ADDON !== 'iptv') {
      o.exit();
      return;
    }
    openList(false);
    backAt = Date.now();
    toastL(t('Press Back again to leave'));
  }
  o.key = function (e) {
    var k = e.keyCode,
      again = Date.now() - backAt < 2200;
    if (!e.repeat) backAt = 0;
    stir();
    if (again && L.open && (k === 461 || k === 27 || k === 8)) {
      e.preventDefault();
      if (!e.repeat) o.exit();
      return;
    }
    if (SL.warn) {
      /* the sleep timer is about to turn the TV off: any key keeps it on */
      e.preventDefault();
      setSleep(0);
      toastL(t('Sleep timer') + ': ' + t('Off'));
      return;
    }
    if (searching) {
      /* the input has the keys; only Enter and Back are ours */
      if (k === 13) {
        e.preventDefault();
        endSearch(true);
      } else if (k === 461 || k === 27 || k === 403) {
        e.preventDefault();
        endSearch();
      }
      return;
    }
    e.preventDefault();
    if (!loaded) {
      if (k === 461 || k === 27 || k === 8) o.exit();
      return;
    }
    if (MG.open) {
      if (k === 461 || k === 27 || k === 8 || k === 13) closeManage();
      return;
    }
    if (PN.open) {
      pinKey(k);
      return;
    }
    if (NX.on) {
      if (k === 13) nextNow();
      else if (k === 461 || k === 27 || k === 8 || k === 413) {
        stopNext();
        leaveVod();
      }
      return;
    }
    if (FP.open) {
      filterKey(k);
      return;
    }
    if (M.open) {
      menuKey(k);
      return;
    }
    if (MV.on) {
      if (k === 38) moveFav(-1);
      else if (k === 40) moveFav(1);
      else if (k === 13) endMove(true);
      else if (k === 461 || k === 27 || k === 8) endMove(false);
      return;
    }
    if (L.open) {
      var n7 = 7;
      if (L.col !== 'c' && catKey(k)) return;
      if (L.col === 'c' && peopleKey(k)) return;
      var pc = posterOn() ? across() : 0;
      if (k === 38) {
        if (L.ci >= (pc || 1)) L.ci -= pc || 1;
      } else if (k === 40) {
        if (!pc && L.ci < L.list.length - 1) L.ci++;
        else if (pc && Math.floor(L.ci / pc) < Math.floor((L.list.length - 1) / pc)) L.ci = Math.min(L.ci + pc, L.list.length - 1);
      } else if (k === 33 || k === 427) {
        L.ci = Math.max(0, L.ci - (pc ? 2 * pc : n7));
      } else if (k === 34 || k === 428) {
        L.ci = Math.max(0, Math.min(L.list.length - 1, L.ci + (pc ? 2 * pc : n7)));
      } else if ((k === 37 || k === 39) && gridOn() && L.list.length) {
        gridStep(k === 37 ? -1 : 1);
      } else if (k === 39) {
        if (!pc || L.ci >= L.list.length - 1) return;
        L.ci++;
      } else if (k === 37) {
        /* a poster to the left, else the level above */
        if (pc && L.ci % pc) L.ci--;
        else {
          if (RP.on) closeReplay();
          else if (!libBack()) goCats();
          return;
        }
      } else if (k === 13) {
        if (L.list[L.ci]) {
          if (gridOn()) gridPick();
          else pick(L.list[L.ci]);
          return;
        }
      } else if (k === 458) {
        closeList();
        return;
      } else if (k === 404) {
        toggleFav(L.list[L.ci]);
        return;
      } else if (k === 405) {
        openFilter();
        return;
      } else if (k === 403) {
        startSearch();
        return;
      } else if (k === 406) {
        if (inHistory(L.list[L.ci])) forget(L.list[L.ci]);
        else if (!RP.on) askReplay(L.list[L.ci]);
        return;
      } else if (k === 461 || k === 27 || k === 8) {
        if (Q || F.cc || F.lang || F.q) {
          Q = '';
          F = { cc: '', lang: '', q: '' };
          if (RP.on) {
            L.list = listFor(L.g);
            L.ci = 0;
            drawList();
          } else relist();
          return;
        }
        if (RP.on) {
          closeReplay();
          return;
        }
        if (libBack()) return;
        if (gridOn() && gridAway()) {
          gridNow();
          drawList();
          return;
        }
        goCats();
        return;
      } else if (k >= 48 && k <= 57) {
        closeList();
        digit(k - 48);
        return;
      } else return;
      drawList();
      fetchVisible();
      return;
    }
    if (cur === -1 && !failed) {
      /* a film or an episode: OK and Play/Pause pause, Left/Right (and Rewind/Forward) seek, Back goes back to the list */
      if (k === 13 || k === 415 || k === 19 || k === 463) return vodToggle();
      if (k === 37 || k === 412) return vodSeek(-10);
      if (k === 39 || k === 417) return vodSeek(30);
      if (k === 38 || k === 40 || k === 33 || k === 34 || k === 427 || k === 428 || k === 457) return showOsd();
      if (k === 461 || k === 27 || k === 8 || k === 413) return leaveVod();
    } else if (cur === -1 && (k === 461 || k === 27 || k === 8)) return leaveVod();
    if (k === 13) {
      if (failed) play(cur);
      else if (!lineOk()) openList(false);
    } else if (k === 404) toggleFav(byNum[cur]);
    else if (k === 405) openMenu();
    else if (k === 406) setStats(!stats);
    else if (k === 38 || k === 33 || k === 427) step(1);
    else if (k === 40 || k === 34 || k === 428) step(-1);
    else if (k === 458) openList(true);
    else if (k === 37 || k === 39) {
      lineStep(k === 37 ? -1 : 1);
      showOsd();
    } else if (k === 457) showOsd();
    else if (k >= 48 && k <= 57) digit(k - 48);
    else if (k >= 96 && k <= 105) digit(k - 96);
    else if ((k === 461 || k === 27 || k === 8) && !e.repeat) backOut();
  };

  /* ---- the pointer (Magic Remote): the same actions as the keys, on every screen ----
     hover selects, a click opens or picks, the wheel scrolls (or zaps while watching), holding a click is the options: a channel's
     favourite in the guide, the player menu on the picture. A click outside a panel closes it. */
  var lvEl = $('lv'),
    holdP = 0,
    heldP = false,
    wheelAt = 0,
    pX = -1,
    pY = -1,
    mX = -1,
    mY = -1;
  function near(ev, sel) {
    return ev.target && ev.target.closest ? ev.target.closest(sel) : null;
  }
  function num(el, a) {
    return +el.getAttribute(a);
  }
  lvEl.addEventListener('mousemove', function (ev) {
    if (ev.clientX !== mX || ev.clientY !== mY) stir(); /* the browser also sends one when what is under a still pointer changes */
    mX = ev.clientX;
    mY = ev.clientY;
    if (!o.on || !loaded || searching || MV.on || Date.now() - lastKey < 1500) return;
    if (pX < 0) {
      pX = ev.clientX;
      pY = ev.clientY;
      return;
    }
    if (Math.abs(ev.clientX - pX) + Math.abs(ev.clientY - pY) < 24) return; // real movement only, as on the home screen
    pX = ev.clientX;
    pY = ev.clientY;
    var el;
    if (FP.open) {
      el = near(ev, '#lv-filter .mrow');
      if (el && num(el, 'data-i') !== FP.i) {
        FP.i = num(el, 'data-i');
        drawFilter();
      }
    } else if (M.open) {
      el = near(ev, '#lv-menu .mrow');
      if (el && num(el, 'data-i') !== M.i) {
        M.i = num(el, 'data-i');
        drawMenu();
      }
    } else if (L.open) {
      el = near(ev, '.cat');
      if (el && L.col === 'm') {
        CT.mi = num(el, 'data-c');
        drawCats();
      } else if (el && num(el, 'data-c') !== CT.i) catMove(num(el, 'data-c'));
      /* beside the categories the pointer can cross the content on its way: only a click takes it there */
      if (L.col !== 'c') return;
      el = near(ev, '.gc');
      if (el) {
        var gj = num(near(ev, '.grow'), 'data-j');
        if (gj !== L.ci || !el.classList.contains('f')) {
          L.ci = gj;
          gridAt(num(el, 'data-at'));
          drawList(true);
        }
        return;
      }
      el = near(ev, '.crow,.grow,.pc');
      if (el && num(el, 'data-j') !== L.ci) {
        L.ci = num(el, 'data-j');
        drawList(true);
        fetchVisible();
      }
    } else showOsd();
  });
  lvEl.addEventListener('mousedown', function (ev) {
    stir();
    heldP = false;
    clearTimeout(holdP);
    if (!o.on || !loaded || searching || MV.on || FP.open || M.open) return;
    var el = L.open ? near(ev, '.crow,.grow,.pc') : null;
    if (L.open && !el) return;
    holdP = setTimeout(function () {
      heldP = true;
      if (el) toggleFav(L.list[num(el, 'data-j')]);
      else openMenu();
    }, 650);
  });
  lvEl.addEventListener('mouseup', function () {
    clearTimeout(holdP);
  });
  lvEl.addEventListener('click', function (ev) {
    if (heldP) {
      heldP = false;
      return;
    }
    if (!o.on) return;
    if (MV.on) {
      endMove(true);
      return;
    }
    if (searching) {
      if (ev.target.id !== 'lv-search') endSearch();
      return;
    }
    if (!loaded) return;
    var el;
    if (PN.open) {
      el = near(ev, '[data-p]');
      if (el) {
        PN.i = num(el, 'data-p');
        pinPress(PADK[PN.i]);
      } else if (!near(ev, '#lv-pin')) closePin();
      return;
    }
    if (NX.on) {
      nextNow();
      return;
    }
    if (FP.open) {
      el = near(ev, '#lv-filter .mrow');
      if (!el) {
        FP.open = false;
        layer('lv-filter', false);
        drawList();
        return;
      }
      FP.i = num(el, 'data-i');
      filterDo(filterRows()[FP.i]);
      return;
    }
    if (M.open) {
      el = near(ev, '#lv-menu .mrow');
      if (!el) {
        closeMenu();
        return;
      }
      M.i = num(el, 'data-i');
      M.items[M.i].fn();
      return;
    }
    if (L.open) {
      el = near(ev, '.cat');
      if (el) {
        if (L.col === 'm') {
          CT.mi = num(el, 'data-c');
          menuPick();
        } else {
          CT.i = num(el, 'data-c');
          catOpen(true);
        }
        return;
      }
      if (near(ev, '#lv-gtitle')) {
        /* the title with its arrow: one level up */
        if (L.col === 'g') levelUp();
        else if (RP.on) closeReplay();
        else if (!libBack()) goCats();
        return;
      }
      var side = L.col === 'g' && near(ev, '.crow,.grow,.pc');
      if (side) L.col = 'c';
      el = near(ev, '.grow');
      if (el) {
        /* a programme: as OK on it; the channel's name: the channel */
        L.ci = num(el, 'data-j');
        el = near(ev, '.gc');
        if (el) {
          gridAt(num(el, 'data-at'));
          gridPick();
        } else pick(L.list[L.ci]);
        return;
      }
      el = near(ev, '.pp');
      if (el) {
        findPerson(people(L.list[L.ci])[num(el, 'data-p')]);
        return;
      }
      el = near(ev, '.crow,.pc');
      if (el) {
        pick(L.list[num(el, 'data-j')]);
        return;
      }
      el = near(ev, '.ctab');
      if (el && el.classList.contains('f')) {
        openFilter();
      }
      return;
    }
    if (failed) play(cur);
    else openList(false);
  });
  lvEl.addEventListener(
    'wheel',
    function (ev) {
      if (!o.on || searching || !ev.deltaY) return;
      stir();
      if (MV.on) {
        moveFav(ev.deltaY < 0 ? -1 : 1);
        return;
      }
      ev.preventDefault();
      lastKey = Date.now(); // lastKey also keeps the pointer from taking the selection back while rows slide under it
      var now = lastKey,
        d = ev.deltaY > 0 ? 1 : -1;
      if (FP.open) {
        if (now - wheelAt < 90) return;
        wheelAt = now;
        FP.i = Math.max(0, Math.min(filterRows().length - 1, FP.i + d));
        drawFilter();
        return;
      }
      if (M.open) {
        if (now - wheelAt < 90) return;
        wheelAt = now;
        M.i = Math.max(0, Math.min(M.items.length - 1, M.i + d));
        drawMenu();
        return;
      }
      if (L.open) {
        if (now - wheelAt < 70) return;
        wheelAt = now;
        if (L.col !== 'c') {
          catKey(d < 0 ? 38 : 40);
          return;
        }
        PP.on = false;
        L.ci = Math.max(0, Math.min(L.list.length - 1, L.ci + d * (posterOn() ? across() : 1)));
        drawList();
        fetchVisible();
        return;
      }
      if (!loaded || now - wheelAt < 300) return;
      wheelAt = now;
      if (cur === -1) vodSeek(d > 0 ? 30 : -10);
      else step(d > 0 ? -1 : 1);
    },
    { passive: false }
  );
  return o;
})();
