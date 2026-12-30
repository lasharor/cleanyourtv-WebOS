// Builds the pages the TV loads (one file each, as webOS expects) from their sources:
//   app/src/      -> app/index.html            the launcher
//   manager/src/  -> manager/app/index.html    the manager app
// A source folder has index.html with "@include <file>" lines, replaced by those files (CSS under css/, script under js/), and an
// "@i18n" line, replaced by the translations the page uses (from i18n/<language>.json, see i18n/README.md) and i18n/runtime.js.
// The Inputs picker is one hand-written file: its translations sit between the lines "/* @i18n */" and "/* @i18n end */" and are
// rewritten in place. Edit the sources, then run:
//   node tools/build-pages.js           writes the pages
//   node tools/build-pages.js --check   only checks that the pages match their sources (tools/check.sh runs this)
// A page under addons/catalog/ is part of the catalog: addons/index.json lists the SHA-256 of every file there, so it is written again
// when such a page changes, and --check fails (naming node tools/addon-index.js) when the index does not match the catalog.
// The pages run on Chromium 68 (webOS 5): the script stays ES5 (tools/test/pages.test.js checks it). Runs on Node 8.
'use strict';
const fs = require('fs'),
  path = require('path');
const root = path.join(__dirname, '..');
const PAGES = [
  ['app/src', 'app/index.html'],
  ['manager/src', 'manager/app/index.html'],
  ['helper/addons-bundled/iptv/src', 'helper/addons-bundled/iptv/page/index.html'], // Live TV: the page of the iptv add-on
  ['addons/catalog/tuner/src', 'addons/catalog/tuner/page/index.html'], // the TV guide of the LG tuner add-on: the guide code of Live TV, built again
  ['addons/catalog/phoneremote/src', 'addons/catalog/phoneremote/page/index.html'], // the phone remote's own page on the TV: pairing and the paired phones
  ['picker/app/index.html', 'picker/app/index.html'],
];
// pages that are the same file in two places: the Stocks and Crypto cards of the markets add-on draw with one code (the launcher serves
// a card's pages from its own folder, cards/<card id>/), so cards/crypto/ is written from cards/stocks/
const COPIES = [
  [
    'addons/catalog/markets/cards/stocks',
    'addons/catalog/markets/cards/crypto',
    ['card.html', 'card.js', 'card.css', 'drawer.html', 'drawer.js', 'drawer.css'],
  ],
];
// the manager shows the service's own messages (update steps, sync errors): it carries the translations of texts in helper/ too
const EXTRA = { 'manager/src': ['helper'] };
// An add-on's own words live in its manifest, not in a t('...') call: its name, what it does in one line, its longer text and the label
// of its page. The manager shows them on the Add-ons tab and an add-on's screen, the launcher the label on the page strip, each through
// t()/tr(), so both pages carry their translations.
const ADDON_DIRS = ['addons/catalog', 'helper/addons-bundled'],
  ADDON_TEXT_IN = ['manager/src', 'app/src'];
function addonText() {
  const out = [];
  for (const d of ADDON_DIRS) {
    const base = path.join(root, d);
    if (!fs.existsSync(base)) continue;
    for (const id of fs.readdirSync(base).sort()) {
      let m;
      try {
        m = JSON.parse(fs.readFileSync(path.join(base, id, 'addon.json'), 'utf8'));
      } catch (e) {
        continue; // a folder without a manifest, or one being written
      }
      for (const t of [m.name, m.description, m.about, m.tile && m.tile.label]) if (t && out.indexOf(String(t)) < 0) out.push(String(t));
    }
  }
  return out;
}
const extraText = src =>
  (EXTRA[src] || [])
    .map(d =>
      fs
        .readdirSync(path.join(root, d))
        .filter(f => /\.js$/.test(f))
        .sort()
        .map(f => fs.readFileSync(path.join(root, d, f), 'utf8'))
        .join('\n')
    )
    .join('\n')
    .concat(ADDON_TEXT_IN.indexOf(src) >= 0 ? '\n' + addonText().join('\n') : '');
const I18N = path.join(root, 'i18n');
// A checkout on Windows may have CRLF: the @include lines would not match and the page would be built without its CSS and script. Every
// file the build reads is normalised, so the pages are written with LF and a check on Windows compares the same text as on Linux.
const readPage = f => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');

// ---- translations: every i18n/<language>.json except en.json, which lists all the English texts ----
function langs() {
  const out = {};
  for (const f of fs.readdirSync(I18N).sort()) {
    const m = /^([a-z]{2})\.json$/.exec(f);
    if (m && m[1] !== 'en') out[m[1]] = JSON.parse(fs.readFileSync(path.join(I18N, f), 'utf8'));
  }
  return out;
}
const english = () => Object.keys(JSON.parse(fs.readFileSync(path.join(I18N, 'en.json'), 'utf8'))).filter(k => k.charAt(0) !== '_');
// the page's text as it reads (escapes in its string literals resolved), to find which English texts it shows
const plain = text =>
  text
    .replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\n/g, '\n')
    .replace(/\\'/g, "'");
// a text is used when the page holds all of its fixed parts (a template "Update to %s (dev build)" is built from pieces)
const usedIn = (key, text) =>
  key
    .split(/%[sd]/)
    .filter(f => f.trim().length > 0)
    .every(f => text.indexOf(f) >= 0);
// a translation: a text, or plural forms with at least "other"
const filled = v => (typeof v === 'string' && v !== '') || (!!v && typeof v === 'object' && typeof v.other === 'string' && v.other !== '');
function i18nScript(pageText) {
  const text = plain(pageText),
    all = english(),
    used = all.filter(k => usedIn(k, text)),
    L = langs(),
    out = {};
  for (const c of Object.keys(L)) {
    const done = all.filter(k => filled(L[c][k])).length,
      o = {
        _name: L[c]._name || c,
        _dir: L[c]._dir === 'rtl' ? 'rtl' : 'ltr',
        _pct: all.length ? Math.floor((100 * done) / all.length) : 0,
      };
    for (const k of used) if (filled(L[c][k])) o[k] = L[c][k];
    out[c] = o;
  }
  // English plural forms ("%d photo" / "%d photos"): the only English the pages need from a file
  const en = JSON.parse(fs.readFileSync(path.join(I18N, 'en.json'), 'utf8')),
    ep = {};
  for (const k of used) if (en[k] && typeof en[k] === 'object') ep[k] = en[k];
  if (Object.keys(ep).length) out.en = ep;
  return 'var I18N = ' + JSON.stringify(out) + ';\n' + readPage(path.join(I18N, 'runtime.js')).replace(/\n$/, '');
}

const MARK = '/* @i18n */',
  MARK_END = '/* @i18n end */';

function build(src) {
  if (/\.html$/.test(src)) {
    // the picker: rewrite the part between the marks
    const cur = readPage(path.join(root, src)),
      a = cur.indexOf(MARK),
      b = cur.indexOf(MARK_END);
    if (a < 0 || b < a) throw new Error(src + ' has no ' + MARK + ' ... ' + MARK_END + ' part');
    const rest = cur.slice(0, a) + cur.slice(b + MARK_END.length);
    return cur.slice(0, a) + MARK + '\n' + i18nScript(rest) + '\n' + cur.slice(b);
  }
  const dir = path.join(root, src);
  const page = readPage(path.join(dir, 'index.html'))
    .replace(/\n$/, '')
    .split('\n')
    .map(line => {
      const m = /^@include (\S+)$/.exec(line);
      if (!m) return line;
      const f = path.join(dir, m[1]);
      // a page may include files of another page's sources (the TV guide of the LG tuner add-on builds from the guide code of Live TV), but
      // only inside the repository
      if (f.indexOf(root + path.sep) !== 0 || !fs.existsSync(f)) throw new Error(src + '/index.html includes a missing file: ' + m[1]);
      return readPage(f).replace(/\n$/, '');
    })
    .join('\n');
  const parts = page.split(/^@i18n$/m);
  return (parts.length === 2 ? parts[0] + i18nScript(parts[0] + parts[1] + '\n' + extraText(src)) + parts[1] : page) + '\n';
}

// is the page on disk what the sources build to? (compared with LF line ends, so a CRLF checkout is not "stale")
function fresh(p) {
  const file = path.join(root, p[1]);
  return build(p[0]) === (fs.existsSync(file) ? readPage(file) : '');
}

// addons/index.json against the catalog it lists: '' when it is current, else what is wrong and the command that fixes it
const INDEX_CMD = 'node tools/addon-index.js';
function indexProblem(addonsDir) {
  const dir = addonsDir || path.join(root, 'addons'),
    file = path.join(dir, 'index.json');
  const cur = fs.existsSync(file) ? readPage(file) : '';
  return require('./addon-index').build(dir) === cur
    ? ''
    : path.relative(root, file) + ' does not match ' + path.relative(root, path.join(dir, 'catalog')) + ' (run: ' + INDEX_CMD + ')';
}
const inCatalog = f => f.indexOf('addons/catalog/') === 0;

if (require.main === module) {
  const check = process.argv.indexOf('--check') >= 0;
  let stale = 0,
    catalogWritten = false;
  for (const p of PAGES) {
    const file = path.join(root, p[1]);
    if (fresh(p)) {
      console.log('ok   ' + p[1] + ' matches ' + p[0]);
      continue;
    }
    if (check) {
      stale++;
      console.log('FAIL ' + p[1] + ' does not match ' + p[0] + ' (run: node tools/build-pages.js)');
    } else {
      if (!fs.existsSync(path.dirname(file))) fs.mkdirSync(path.dirname(file));
      fs.writeFileSync(file, build(p[0]));
      console.log('wrote ' + p[1]);
      catalogWritten = catalogWritten || inCatalog(p[1]);
    }
  }
  for (const c of COPIES)
    for (const f of c[2]) {
      const from = path.join(root, c[0], f),
        to = path.join(root, c[1], f),
        out = fs.readFileSync(from, 'utf8'),
        cur = fs.existsSync(to) ? fs.readFileSync(to, 'utf8') : '';
      if (out === cur) {
        console.log('ok   ' + c[1] + '/' + f + ' matches ' + c[0]);
        continue;
      }
      if (check) {
        stale++;
        console.log('FAIL ' + c[1] + '/' + f + ' does not match ' + c[0] + ' (run: node tools/build-pages.js)');
      } else {
        if (!fs.existsSync(path.dirname(to))) fs.mkdirSync(path.dirname(to));
        fs.writeFileSync(to, out);
        console.log('wrote ' + c[1] + '/' + f);
        catalogWritten = catalogWritten || inCatalog(c[1]);
      }
    }
  // the catalog index follows the catalog pages: written again after a catalog page changed (a page's translations are part of it)
  const problem = indexProblem();
  if (check && problem) {
    stale++;
    console.log('FAIL ' + problem);
  } else if (!check && catalogWritten && problem) {
    require('fs').writeFileSync(path.join(root, 'addons', 'index.json'), require('./addon-index').build(path.join(root, 'addons')));
    console.log('wrote addons/index.json (a catalog page changed: the index lists its checksum)');
  } else if (!check && problem) {
    console.log('WARN ' + problem);
  } else {
    console.log('ok   addons/index.json matches addons/catalog');
  }
  process.exit(stale ? 1 : 0);
}
module.exports = { build, fresh, indexProblem, PAGES, COPIES, langs, english, usedIn, plain, filled, addonText };
