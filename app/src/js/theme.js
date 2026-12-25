/* ---------- theme: the service resolves the chosen theme (manager > Theme) into CSS variables and a few numbers ---------- */
var TH0 = {
    cols: 10,
    tileH: 151,
    gapY: 26,
    gt: 350,
    viewH: 780,
    dockN: 4,
    overlay: false,
    push: null,
    overlayH: 510,
    glow: '',
    focusIcon: false,
    slots: [],
    shelfDock: null,
    dockBottom: false,
  },
  TH = TH0,
  themeStrip = null /* the page strip's look and place in this theme (addons.js); null: the defaults */,
  lastTheme = null,
  themeKeys = [],
  themeAttrs = ['data-theme', 'data-bar', 'data-labels', 'data-clock', 'data-grid', 'data-galign', 'data-cstyle', 'data-cards'];
function applyTheme(t) {
  var st = document.documentElement.style,
    b = document.body,
    k;
  for (k = 0; k < themeKeys.length; k++) st.removeProperty(themeKeys[k]);
  themeKeys = [];
  for (k = 0; k < themeAttrs.length; k++) b.removeAttribute(themeAttrs[k]);
  b.classList.remove('grid-open');
  themeStrip = (t && t.strip) || null;
  if (typeof PAGER !== 'undefined') PAGER.draw();
  if (!t || !t.vars) {
    TH = TH0;
    updateFocusArt(null);
    if (window.SCENES) SCENES.apply(null);
    return;
  }
  b.setAttribute('data-theme', t.id || '');
  for (k in t.vars) {
    st.setProperty(k, t.vars[k]);
    themeKeys.push(k);
  }
  /* a centred box is placed from the right in a right-to-left language (rtl.css), so it moves the other way to its centre */
  ['clock', 'bar', 'dock'].forEach(function (n) {
    if (t.vars['--' + n + '-tx'] === 'translateX(-50%)') {
      st.setProperty('--' + n + '-txr', 'translateX(50%)');
      themeKeys.push('--' + n + '-txr');
    }
  });
  /* a theme's own typeface, served from its folder; the family name is in --font */
  var fs = $('tfont'),
    f = t.font,
    css = f ? '@font-face{font-family:"CYTV Theme Font";src:url("' + API + '/api/theme/font/' + f.id + '/' + f.file + '")}' : '';
  if (!fs) {
    fs = document.createElement('style');
    fs.id = 'tfont';
    document.head.appendChild(fs);
  }
  if (fs.textContent !== css) fs.textContent = css;
  var w = t.wallpaper;
  if (w) {
    var d = 'rgba(' + t.nightRgb + ',' + w.dim + ')';
    st.setProperty('--wall', 'linear-gradient(' + d + ',' + d + '),url("' + API + '/api/theme/wallpaper/' + w.id + '/' + w.file + '")');
    themeKeys.push('--wall');
  }
  for (k in t.attrs) b.setAttribute('data-' + k, t.attrs[k]);
  TH = {
    cols: t.cols || 10,
    tileH: t.tileH || 151,
    gapY: t.gapY || 26,
    gt: t.gt || 350,
    viewH: t.viewH || 780,
    dockN: t.dockN || 4,
    overlay: !!t.overlay,
    push: t.push || null,
    overlayH: t.overlayH || 510,
    glow: t.glowRgb || '',
    focusIcon: t.focusIcon === true,
    slots: t.slots || [],
    shelfDock: t.shelf || null,
    dockBottom: !!t.dockBottom,
  };
  lastTheme = t;
  /* the name follows the dock (shelf.dockAlign) only while that is on; otherwise it keeps the theme's own margin (--name-x) */
  var sh = $('shelf');
  sh.style.paddingLeft = '';
  sh.style.paddingRight = '';
  /* scenes and the glass clock (scenes.js) */
  if (window.SCENES) SCENES.apply(t);
  applyShelfPref();
}

/* line the app name up with the left edge of the dock (shelf.dockAlign). The dock is centred on a width that depends on how many apps
   are shown, so its left edge is not known until rebuild: work it out from the tile count (n), the tile width, the gap and the panel
   padding, with no layout read, and set the name's leading padding to match. Exact for a centred dock in either text direction. */
function placeShelf(n) {
  var sh = $('shelf'),
    s = TH.shelfDock;
  sh.style.paddingLeft = '';
  sh.style.paddingRight = '';
  if (!s || !s.dock || n < 1) return;
  var W = n * s.w + (n - 1) * s.gap + 2 * s.pad,
    left;
  if (s.align === 'left') left = s.x;
  else if (s.align === 'right') left = 1920 - s.x - W;
  else left = Math.round((1920 - W) / 2);
  left = Math.max(0, left);
  if (document.documentElement.getAttribute('dir') === 'rtl') sh.style.paddingRight = Math.max(0, 1920 - left - W) + 'px';
  else sh.style.paddingLeft = left + 'px';
}

/* Customise > Show app name: when hidden, the dock moves up to where the name was (below mode only; push/overlay keep their layout).
   Reads the original theme values from lastTheme.vars so repeated calls are safe. */
function applyShelfPref() {
  var hide = cfg.shelfShow === false,
    b = document.body;
  b.setAttribute('data-shelf', hide ? 'off' : '');
  /* only reposition the dock in plain 'below' mode with a top-anchored dock */
  var canMove = hide && lastTheme && !TH.dockBottom && !TH.push && !TH.overlay;
  if (!canMove) {
    if (lastTheme && lastTheme.vars) {
      var st2 = document.documentElement.style;
      st2.setProperty('--dock-t', lastTheme.vars['--dock-t'] || '');
      st2.setProperty('--grid-t', lastTheme.vars['--grid-t'] || '');
      st2.setProperty('--view-top', lastTheme.vars['--view-top'] || '');
    }
    if (lastTheme) {
      TH.gt = lastTheme.gt || 350;
      TH.viewH = lastTheme.viewH || 780;
    }
    return;
  }
  var lv = lastTheme.vars,
    st = document.documentElement.style,
    nameY = parseInt(lv['--name-y']) || 150,
    barT = parseInt(lv['--bar-t']),
    pillH = parseInt(lv['--pill-h']) || 64,
    barBottom = isNaN(barT) ? 0 : barT + pillH,
    viewTopOrig = parseInt(lv['--view-top']) || 300,
    dockH = parseInt(lv['--dock-h']) || 230,
    dockPad = parseInt(lv['--dock-pad']) || 0,
    newDockTop = Math.max(nameY, barBottom),
    newViewTop = Math.min(viewTopOrig, newDockTop),
    newDockT = newDockTop - newViewTop,
    newGridT = newDockTop + dockH + 2 * dockPad + 60 - newViewTop;
  st.setProperty('--dock-t', newDockT + 'px');
  st.setProperty('--grid-t', newGridT + 'px');
  st.setProperty('--view-top', newViewTop + 'px');
  TH.gt = newGridT;
  TH.viewH = 1080 - newViewTop;
}

function setFocus(nr, nc, first) {
  if (PAGER.stripI >= 0) PAGER.stripLeave(); /* a tile takes the focus back from the page strip */
  var old = rows[r] && rows[r][c];
  if (old) old.classList.remove('f');
  r = nr;
  c = Math.min(nc, rows[r].length - 1);
  var e = rows[r][c];
  e.classList.add('f');
  updateFocusArt(e);
  moonTileFocus(e);
  var a = e._a,
    nm = a ? a.title : e._o ? barLabel(e._o) : '',
    n = $('name');
  if (n.textContent !== nm) n.textContent = nm;
  if (first) glowNow(e);
  else glowSoon(e);
  var sh = 0;
  if (TH.push) {
    /* the grid sits under the dock: focusing it scrolls everything up (the dock stops at its 'up' position) and the grid fades in */
    document.body.classList.toggle('grid-open', r >= 2);
    var ps = 0;
    if (r >= 2) {
      var bot = TH.push.gridTop - TH.push.up + (r - 2) * (TH.tileH + TH.gapY) + TH.tileH,
        ex = Math.max(0, bot - (1080 - 60));
      ps = -(TH.push.up + ex);
    }
    $('scroll').style.transform = ps ? 'translateY(' + ps + 'px)' : '';
    $('grid').style.transform = '';
    return;
  }
  if (TH.overlay) {
    /* the grid is an overlay above the dock: it opens when the focus goes down into it and scrolls on its own */
    document.body.classList.toggle('grid-open', r >= 2);
    var gs = 0;
    if (r >= 2) gs = Math.min(0, TH.overlayH - ((r - 2) * (TH.tileH + TH.gapY) + TH.tileH + 24));
    $('grid').style.transform = gs ? 'translateY(' + gs + 'px)' : '';
    $('scroll').style.transform = '';
    return;
  }
  $('grid').style.transform = '';
  if (r >= 2) {
    var gr = rows.length - 2,
      gt = TH.gt;
    sh = Math.min(0, Math.max(50 - (gt + (r - 2) * (TH.tileH + TH.gapY)), TH.viewH - 54 - (gt + gr * TH.tileH + (gr - 1) * TH.gapY)));
  } /* row height + gap from the theme: no layout reads */
  $('scroll').style.transform = sh ? 'translateY(' + sh + 'px)' : '';
}

/* Moon and Frosted Glass use one glass frame that travels between the dock and app rows. A single element makes the movement continuous instead of
   fading one tile's ring out and another tile's ring in. It is visual only and never joins the remote's focus rows. */
function moonTileFocus(e) {
  var sc = $('scroll'),
    dock = $('dock'),
    grid = $('grid'),
    frame = $('tile-focus'),
    parent = e && e.parentNode,
    themeId = document.body.getAttribute('data-theme'),
    isFrosted = themeId === 'frosted-glass';
  if (!frame) {
    frame = document.createElement('div');
    frame.id = 'tile-focus';
    sc.appendChild(frame);
  }
  if ((themeId !== 'moon' && !isFrosted) || !e || (parent !== dock && parent !== grid) || (e.classList && e.classList.contains('moving'))) {
    frame.style.opacity = '0';
    return;
  }
  var cs = window.getComputedStyle(e),
    sr = sc.getBoundingClientRect(),
    er = e.getBoundingClientRect(),
    currentW = er.width || er.right - er.left,
    currentH = er.height || er.bottom - er.top,
    isDock = parent === dock,
    scale = parseFloat(cs.getPropertyValue(isDock ? '--dock-fs' : '--grid-fs')) || 1,
    lift = isDock ? parseFloat(cs.getPropertyValue('--dock-lift')) || 0 : 0,
    baseW = e.offsetWidth,
    baseH = e.offsetHeight,
    ew = baseW * scale,
    eh = baseH * scale,
    x = er.left - sr.left - (ew - currentW) / 2,
    y = er.top - sr.top - (eh - currentH) / 2 + lift,
    radius = parseFloat(cs.borderRadius) || 0,
    pad = isFrosted ? 10 : 4;
  frame.style.width = Math.round(ew + pad * 2) + 'px';
  frame.style.height = Math.round(eh + pad * 2) + 'px';
  frame.style.borderRadius = Math.round(radius * scale + pad) + 'px';
  frame.style.setProperty('--focus-c', e.style.getPropertyValue('--c') || '241,182,111');
  frame.style.opacity = '1';
  frame.style.transform = 'translate(' + Math.round(x - pad) + 'px,' + Math.round(y - pad) + 'px)';
}
function mapCol(from, to, col) {
  return from > 1 ? Math.round((col * (to - 1)) / (from - 1)) : 0;
}
/* the column an Up or Down lands on: between two app rows of the grid the same column (clamped to a shorter row, so app 2 of a row of 10
   goes to the second of the next row), elsewhere (dock, top row) the proportional one */
function vertCol(from, to, fromLen, toLen, col) {
  return from >= 2 && to >= 2 ? Math.min(col, toLen - 1) : mapCol(fromLen, toLen, col);
}
function posOf(e) {
  for (var i = 0; i < rows.length; i++) {
    var j = rows[i].indexOf(e);
    if (j >= 0) return [i, j];
  }
  return null;
}
