// Live TV backend for the launcher: reads an M3U playlist (and its XMLTV guide), serves them to the Live TV app,
// and runs a short-lived pairing page on the LAN so the playlist address can be entered from a phone or computer.
const http = require('http'),
  https = require('https'),
  fs = require('fs'),
  os = require('os'),
  crypto = require('crypto'),
  { StringDecoder } = require('string_decoder');
const nc = require('../../netcompat'),
  { URL, URLSearchParams } = nc;
const manageUi = require('./manage');
// subtitles inside a film's file, shown by the TV's player (see subtitles.js)
const subs = require('./subtitles').create({ luna: require('../../luna'), run: require('../../exec').run });
const P = require('../../paths'),
  fetch = require('../../fetch'),
  web = require('../../web'),
  i18n = require('../../i18n');
const DIR = P.LIVE;
const SETTINGS = DIR + '/settings.json',
  PLAYLIST = DIR + '/playlist.json',
  EPG = DIR + '/epg.json',
  STATE = DIR + '/state.json',
  MANAGE = DIR + '/manage.json';
const PAIR_PORT = 8766,
  PAIR_MS = 15 * 60 * 1000, // the phone page: setup, then managing what shows; Extend adds EXTEND_MS, up to MAX_MS from now
  EXTEND_MS = 5 * 60 * 1000,
  MAX_MS = 2 * 3600 * 1000,
  REFRESH_MS = 12 * 3600 * 1000;
try {
  nc.mkdirp(DIR);
} catch (_) {}

const readJson = (f, d) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (_) {
    return d;
  }
};
const writeJson = (f, o) => {
  fs.writeFileSync(f + '.tmp', JSON.stringify(o), { mode: 0o600 });
  fs.renameSync(f + '.tmp', f);
}; // the playlist address holds an access key: owner only
let settings = readJson(SETTINGS, {}),
  playlist = readJson(PLAYLIST, null),
  epg = readJson(EPG, null);
// What the viewer did, kept here so it survives launcher updates: favourites, the last channels watched and the channels that failed
// (by channel key, see parseM3U). Capped, and written at most once a second.
const FAIL_MS = 7 * 24 * 3600 * 1000;
let state = (o => ({
  fav: Array.isArray(o.fav) ? o.fav : [],
  recent: Array.isArray(o.recent) ? o.recent : [],
  failed: o.failed && typeof o.failed === 'object' ? o.failed : {},
}))(readJson(STATE, {}));
/** @type {any} */
let stateT = 0;
const saveState = () => {
  clearTimeout(stateT);
  stateT = setTimeout(() => {
    try {
      writeJson(STATE, state);
    } catch (_) {}
  }, 1000);
};
const validKey = k => typeof k === 'string' && /^[0-9a-f]{10}(-\d+)?$/.test(k);
function pruneState() {
  const now = Date.now();
  for (const k of Object.keys(state.failed)) if (!(now - state.failed[k] < FAIL_MS)) delete state.failed[k];
  state.fav = state.fav.filter(validKey).slice(0, 500);
  state.recent = state.recent.filter(validKey).slice(0, 30);
}
// What the viewer chose to show, from the phone page (manage.js): categories hidden per kind (live channels, films, series), by
// name because a provider's category ids change more often than its names; channels hidden by key; the order of the live categories;
// whether new categories start hidden; whether the guide opens on Favourites; whether the title channels are left out (clean); and
// whether only favourites have a number (favNum). rev counts the changes, so the TV page knows when
// to read its channels again.
const KINDS = ['live', 'movie', 'series'];
// a TMDB key: the short one (32 hex digits) or the long "read access token"; anything else is no key
function tmdbKeyOf(v) {
  const k = String(v || '').trim();
  return /^[0-9a-f]{32}$/i.test(k) || (k.length < 1000 && /^[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}$/.test(k)) ? k : '';
}
let manage = (o => {
  const m = {
    rev: +o.rev || 0,
    hideCh: Array.isArray(o.hideCh) ? o.hideCh.filter(k => validKeyM(k)).slice(0, 20000) : [],
    startFav: !!o.startFav,
    clean: !!o.clean,
    favNum: !!o.favNum,
    tmdb: tmdbKeyOf(o.tmdb), // the viewer's own key for The Movie Database: photos, roles, search by person
  };
  m.order = Array.isArray(o.order) ? o.order.filter(x => typeof x === 'string').slice(0, 5000) : [];
  // the parental PIN (salted hash) and the categories it locks
  m.pin = o.pin && typeof o.pin.salt === 'string' && typeof o.pin.hash === 'string' ? { salt: o.pin.salt, hash: o.pin.hash } : null;
  for (const k of KINDS) {
    const x = (o[k] && typeof o[k] === 'object' && o[k]) || {};
    m[k] = {
      hide: Array.isArray(x.hide) ? x.hide.filter(n => typeof n === 'string').slice(0, 20000) : [],
      known: Array.isArray(x.known) ? x.known.filter(n => typeof n === 'string').slice(0, 20000) : [],
      autoHideNew: !!x.autoHideNew,
      lock: Array.isArray(x.lock) ? x.lock.filter(n => typeof n === 'string').slice(0, 20000) : [],
    };
  }
  return m;
})(readJson(MANAGE, {}));
function validKeyM(k) {
  return typeof k === 'string' && /^[0-9a-f]{10}(-\d+)?$/.test(k);
}
const saveManage = () => {
  manage.rev++;
  try {
    writeJson(MANAGE, manage);
  } catch (_) {}
};
// the parental PIN: a salted hash, never the digits; wrong tries are slowed down (5 in a row: a minute's wait, then one more per try)
const pinHash = (salt, pin) =>
  crypto
    .createHash('sha256')
    .update(salt + ':' + pin)
    .digest('hex');
const pinTries = { bad: 0, until: 0 };
function pinCheck(pin) {
  if (!manage.pin) return { ok: true };
  const now = Date.now();
  if (now < pinTries.until) return { error: 'Too many tries. Wait a moment.', wait: Math.ceil((pinTries.until - now) / 1000) };
  if (typeof pin === 'string' && /^\d{4}$/.test(pin) && pinHash(manage.pin.salt, pin) === manage.pin.hash) {
    pinTries.bad = 0;
    return { ok: true };
  }
  if (++pinTries.bad >= 5) pinTries.until = now + 60000;
  return { error: 'Wrong PIN' };
}
// the locked categories per kind, for the page; nothing is locked without a PIN
const locksOf = () => (manage.pin ? { live: manage.live.lock, movie: manage.movie.lock, series: manage.series.lock } : null);
// the hidden test for one kind, built once per answer: a hidden name, or a new one when new categories start hidden
function hiddenTest(kind) {
  const m = manage[kind],
    hide = new Set(m.hide),
    known = new Set(m.known),
    newHidden = m.autoHideNew && known.size > 0;
  return name => hide.has(name) || (newHidden && !known.has(name));
}
// A channel that is only a title between the others ("=== SPORT ===", "•●★---|FR| NEWS |FR|---★●•", "##### KIDS", "--------"): signs at
// both ends, a long row of them in front, or nothing but signs. One sign is not enough: "|FR| 100%" or "E!" are channels.
const SIGN = '[-_=~*#+.:<>/\\\\•●○★☆✦✪♣♦♥♠◆◇■□▪▫▬►◄▶◀▼▲─━═│┃║…·»«]',
  TITLES = {
    front: new RegExp('^\\s*' + SIGN + '\\s*' + SIGN),
    end: new RegExp(SIGN + '\\s*' + SIGN + '\\s*$'),
    row: new RegExp('^\\s*' + SIGN + '{4}'),
    only: new RegExp('^(?:' + SIGN + '|[\\s|()\\[\\]])+$'),
  };
// one short test for each, so that a name of any length is read in no time
const isTitle = name => (TITLES.front.test(name) && TITLES.end.test(name)) || TITLES.row.test(name) || TITLES.only.test(name);
// the channels and categories the TV shows: hidden categories and channels left out, categories in the chosen order, numbers again
// from 1 (number entry and zapping follow what is shown)
function shownPlaylist(pl) {
  const hid = hiddenTest('live'),
    hideCh = new Set(manage.hideCh),
    rank = {};
  manage.order.forEach((n, i) => (rank[n] = i));
  const groups = pl.groups.filter(g => !hid(g));
  const r = g => (rank[g] === undefined ? 1e9 : rank[g]);
  const gi = {};
  pl.groups.forEach((g, i) => (gi[g] = i));
  groups.sort((a, b) => r(a) - r(b) || gi[a] - gi[b]);
  const pos = {};
  groups.forEach((g, i) => (pos[g] = i));
  const ch = pl.channels.filter(c => !hideCh.has(c.key) && !(manage.clean && isTitle(c.name)) && !(c.cats.length && c.cats.every(hid)));
  // channels follow their category's place, keeping their own order inside it
  const cp = c => {
    let best = 1e9;
    for (const g of c.cats) if (pos[g] !== undefined && pos[g] < best) best = pos[g];
    return best;
  };
  const sorted = manage.order.length
    ? ch
        .map((c, i) => [c, i])
        .sort((a, b) => cp(a[0]) - cp(b[0]) || a[1] - b[1])
        .map(x => x[0])
    : ch;
  // a clean list also counts the TV channels without a gap: the radio stations between them come after
  const list = manage.clean ? sorted.filter(c => !(c.fl & FL_RADIO)).concat(sorted.filter(c => c.fl & FL_RADIO)) : sorted;
  return { groups, channels: list.map((c, i) => Object.assign({}, c, { num: i + 1 })) };
}

// a new favourite comes first; when the favourites have numbers it comes last, so the others keep theirs
const addFav = key => (manage.favNum ? state.fav.push(key) : state.fav.unshift(key));
// the favourites in another order. Only the order changes: what is no favourite is ignored, and one that was not named (hidden) stays,
// at the end
function orderFavs(keys) {
  const names = Array.from(new Set(keys)).filter(k => state.fav.indexOf(k) >= 0);
  state.fav = names.concat(state.fav.filter(k => names.indexOf(k) < 0));
  saveState();
  return true;
}
function changeState(b) {
  if (!b || typeof b !== 'object') return false;
  if (b.op === 'clear') {
    state.recent = [];
    state.failed = {};
    saveState();
    return true;
  }
  if (b.op === 'order') return Array.isArray(b.keys) && orderFavs(b.keys); // moved on the TV
  if (!validKey(b.key)) return false;
  if (b.op === 'fav') {
    state.fav = state.fav.filter(k => k !== b.key);
    if (b.on) addFav(b.key);
  } else if (b.op === 'recent') {
    state.recent = [b.key].concat(state.recent.filter(k => k !== b.key)).slice(0, 30);
  } else if (b.op === 'failed') {
    if (b.on) state.failed[b.key] = Date.now();
    else delete state.failed[b.key];
  } else return false;
  pruneState();
  saveState();
  return true;
}
let status = { state: 'idle', error: '' };

// Nothing the service asks may be the TV itself: a playlist, a portal or a redirect must not reach its own root API
const refuseSelf = () => process.env.CYTV_LIVE_LOOPBACK !== '1'; // switched off only by the tests, whose stand-ins are on 127.0.0.1
// ---- fetching: a stream of the playlist or the guide (fetch.js handles redirects, gzip and dropped connections) ----
// sniff: also unpack a body that starts like gzip (a guide published as .xml.gz)
const get = (url, sniff) =>
  fetch.open(url, {
    headers: { 'user-agent': 'cleanyourtv-live', 'accept-encoding': 'gzip' },
    idleMs: 20000,
    statusText: s => 'server answered ' + s,
    unzip: sniff ? 'sniff' : 'header',
    refuseLocal: refuseSelf(),
  });
const readAll = s =>
  new Promise((res, rej) => {
    const b = [];
    let ended = false;
    s.on('data', c => b.push(c));
    s.on('end', () => {
      ended = true;
      res(Buffer.concat(b).toString('utf8'));
    });
    s.on('error', rej);
    s.on('aborted', () => rej(new Error('the connection was lost')));
    s.on('close', () => {
      if (!ended) rej(new Error('the connection was closed'));
    });
  });

// A piece cut out of a string keeps the whole string in memory (V8 slices share their parent): a title would hold its 64 KB of the
// guide, a channel name the whole playlist. What is kept is copied first. same: one copy for texts that come back (categories, ids).
const own = s => (s.length < 13 ? s : Buffer.from(s, 'utf8').toString('utf8')); // V8 copies shorter pieces itself
const sharer = () => {
  const seen = new Map();
  return s => {
    let v = seen.get(s);
    if (v === undefined) seen.set((v = own(s)), v);
    return v;
  };
};

// ---- M3U ----
/** @type {Array<[RegExp, string]>} */
const QUALITY = [
  [/\b(?:4k|uhd|2160p)\b/i, '4K'],
  [/\b(?:fhd|1080[pi])\b/i, 'FHD'],
  [/\b(?:hd|720p)\b/i, 'HD'],
  [/\b(?:sd|480p|576p)\b/i, 'SD'],
];
const qualityOf = s => {
  for (const [re, q] of QUALITY) if (re.test(s)) return q;
  return '';
};
const firstOf = s =>
  String(s || '')
    .split(/[;,]/)[0]
    .trim();
// A short stable key per channel (favourites and recents refer to it): the guide id, else the name and group.
const keyOf = (id, name, group) =>
  crypto
    .createHash('md5')
    .update(id || name + '|' + group)
    .digest('hex')
    .slice(0, 10);
const FL_GEO = 1,
  FL_PART = 2,
  FL_HEADERS = 4,
  FL_RADIO = 8, // a radio station (radio="true" in the playlist, or an Xtream radio stream): the page lists it in its own Radio tab
  FL_CATCHUP = 16; // the server keeps past programmes (catchup / catchup-days / tvg-rec, or tv_archive of an Xtream account): Replay

function parseM3U(text) {
  const lines = text.split(/\r?\n/),
    out = [],
    groups = new Set(),
    same = sharer(),
    byBase = {},
    keys = {};
  let epgUrl = '',
    cur = null,
    grp = '',
    headers = false;
  const addGroup = g => {
    if (g) groups.add(g);
  };
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    if (l.startsWith('#EXTM3U')) {
      const m = l.match(/(?:x-tvg-url|url-tvg)="([^"]*)"/i);
      if (m) epgUrl = own(m[1].split(',')[0].trim());
      continue;
    }
    if (l.startsWith('#EXTINF')) {
      const attrs = {};
      l.replace(/([\w-]+)="([^"]*)"/g, (_, k, v) => {
        attrs[k.toLowerCase()] = v;
        return '';
      });
      cur = {
        id: attrs['tvg-id'] || '',
        name: (attrs['tvg-name'] || l.slice(l.lastIndexOf(',') + 1)).trim(),
        group: (attrs['group-title'] || grp || '').trim(),
        logo: attrs['tvg-logo'] || '',
        country: firstOf(attrs['tvg-country']),
        lang: firstOf(attrs['tvg-language']),
        radio: /^(?:true|1)$/i.test(attrs.radio || ''),
        catchup: +attrs['catchup-days'] > 0 || +attrs['tvg-rec'] > 0 || (!!attrs.catchup && attrs['catchup-days'] !== '0'),
        cu: Math.floor(+attrs['catchup-days'] || +attrs['tvg-rec'] || 0),
      };
      const nm = l.slice(l.lastIndexOf(',') + 1).trim();
      if (nm) cur.name = nm;
      continue;
    }
    if (/^#EXTGRP:/i.test(l)) {
      grp = l.slice(8).trim();
      continue;
    }
    if (/^#EXTVLCOPT:\s*http-(?:user-agent|referrer)/i.test(l)) {
      headers = true;
      continue;
    }
    if (l[0] === '#') continue;
    if (cur) {
      if (!/^#+/.test(cur.name)) {
        // "#### NL ALGEMEEN ####" lines are separators, not channels
        const idq = (cur.id.match(/@([A-Za-z0-9]+)$/) || [])[1] || '',
          base = cur.id.replace(/@[A-Za-z0-9]+$/, '');
        const q = qualityOf(idq) || qualityOf(cur.name);
        if (cur.id.includes('@') && byBase[base]) {
          // the same channel again (Name.cc@SD, Name.cc@HD): another stream of it
          byBase[base].alt.push({ url: own(l), q });
        } else {
          const ch = {
            id: own(cur.id),
            name: own(cur.name),
            group: same(cur.group),
            logo: own(cur.logo),
            url: own(l),
            num: out.length + 1,
            q,
            cats: cur.group
              ? cur.group
                  .split(';')
                  .map(x => x.trim())
                  .filter(Boolean)
                  .map(same)
              : [],
            alt: [],
            fl:
              (/geo-?\s?blocked/i.test(cur.name) ? FL_GEO : 0) |
              (/not\s*24\s*\/\s*7/i.test(cur.name) ? FL_PART : 0) |
              (headers || /\|[\w-]+=/.test(l) ? FL_HEADERS : 0) |
              (cur.radio ? FL_RADIO : 0) |
              (cur.catchup ? FL_CATCHUP : 0),
            cc: cur.country.toUpperCase() || ((base.match(/\.([a-z]{2})$/i) || [])[1] || '').toUpperCase(),
            lang: same(cur.lang),
          };
          if (cur.catchup) ch.cu = cur.cu || 1; // the days the server keeps
          let k = keyOf(base || '', cur.name, cur.group);
          if (keys[k]) k += '-' + ++keys[k];
          else keys[k] = 1;
          ch.key = k;
          if (cur.id.includes('@')) byBase[base] = ch;
          out.push(ch);
          ch.cats.forEach(addGroup);
        }
      }
      cur = null;
      headers = false;
    }
  }
  return { v: 2, epgUrl, groups: Array.from(groups), channels: out, fetchedAt: Date.now() };
}

// ---- why a stream does not play: ask the stream address the way the player does and sort the answer ----
// Only addresses of channels in the stored playlist are ever asked, never one given by the page.
const probeCache = {};
function probe(url) {
  return new Promise(resolve => {
    let u;
    try {
      u = new URL(url);
    } catch (_) {
      return resolve({ reason: 'unknown' });
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return resolve({ reason: 'unknown' });
    const t0 = Date.now();
    let done = false;
    const fin = o => {
      if (!done) {
        done = true;
        o.ms = Date.now() - t0;
        resolve(o);
      }
    };
    // target is this stream's address or where a redirect points: each hop picks http or https again
    const go = (target, depth) => {
      const lib = target.protocol === 'https:' ? https : http,
        guard = refuseSelf();
      if (guard && fetch.isSelf(target.hostname)) return fin({ reason: 'unreachable' });
      const req = nc.get(
        lib,
        target,
        Object.assign(
          {
            headers: { 'user-agent': 'cleanyourtv-live', range: 'bytes=0-8191', accept: '*/*' },
            timeout: 8000,
            rejectUnauthorized: false,
          },
          guard ? fetch.elsewhere() : {}
        ),
        res => {
          const st = res.statusCode;
          if (st >= 300 && st < 400 && res.headers.location && depth < 5) {
            res.resume();
            // a redirect that cannot be followed is an answer too: nothing here may throw out of the callback
            try {
              return go(new URL(res.headers.location, target), depth + 1);
            } catch (_) {
              return fin({ reason: 'unreachable' });
            }
          }
          const type = String(res.headers['content-type'] || '')
            .toLowerCase()
            .split(';')[0]
            .trim();
          const first = Date.now() - t0;
          if (st >= 400 || st < 200) {
            res.resume();
            return fin({ reason: st === 404 || st === 410 ? 'gone' : st >= 500 ? 'server' : 'refused', status: st, type });
          }
          const b = [];
          let n = 0;
          res.on('data', c => {
            b.push(c);
            n += c.length;
            if (n > 8192) {
              res.destroy();
            }
          });
          const end = () => {
            const head = Buffer.concat(b).toString('utf8', 0, 8192);
            if (/^\s*#EXTM3U/.test(head)) {
              if (
                /#EXT-X-(?:SESSION-)?KEY:[^\n]*(?:METHOD=SAMPLE-AES|KEYFORMAT="(?:com\.apple\.streamingkeydelivery|urn:uuid:[^"]*)")/i.test(
                  head
                )
              )
                return fin({ reason: 'drm', status: st, type });
              return fin({ reason: first > 5000 ? 'slow' : 'ok', status: st, type, hls: true });
            }
            if (/^(?:text\/|application\/(?:json|xml|xhtml))/.test(type) || /^\s*<(?:!doctype|html)/i.test(head))
              return fin({ reason: 'notvideo', status: st, type });
            fin({ reason: first > 5000 ? 'slow' : 'ok', status: st, type });
          };
          res.on('end', end);
          res.on('close', end);
          res.on('error', () => fin({ reason: 'unreachable' }));
        }
      );
      req.on('timeout', () => {
        req.destroy();
        fin({ reason: 'slow' });
      });
      req.on('error', () => fin({ reason: 'unreachable' }));
    };
    go(u, 0);
  });
}
async function probeCached(url) {
  const c = probeCache[url];
  if (c && Date.now() - c.at < 60000) return c.r;
  const r = await probe(url);
  probeCache[url] = { at: Date.now(), r };
  const keys = Object.keys(probeCache);
  if (keys.length > 50) delete probeCache[keys[0]];
  return r;
}

// ---- XMLTV (streamed: the guide can be tens of MB) ----
const decode = s =>
  s.indexOf('&') < 0
    ? s
    : s
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;|&#39;/g, "'")
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d));
function xmltvTime(s) {
  const m = s.match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\s*([+-]\d{4})?/);
  if (!m) return 0;
  let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  if (m[7]) {
    const sign = m[7][0] === '-' ? -1 : 1;
    t -= sign * (+m[7].slice(1, 3) * 60 + +m[7].slice(3, 5)) * 60000;
  }
  return Math.floor(t / 1000);
}
// Names are compared without case, accents, a leading country code ("PL: ", "NL|"), quality words and punctuation:
// "PL: TVP 1 HD", "TVP 1" and "tvp1" are the same channel.
const QWORDS = /\b(?:uhd|fhd|hd|sd|4k|hevc|h265|raw)\b/g;
const nameKey = s => {
  let t = String(s || '').toLowerCase();
  try {
    t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  } catch (_) {}
  t = t
    .replace(/^\s*[a-z]{2}\s*[:|]\s*/, '')
    .replace(/&/g, 'and')
    .replace(QWORDS, ' ');
  return t.replace(/[^a-z0-9]+/g, '');
};
// the patterns are made once: a guide has hundreds of thousands of programmes
const attrRe = name => new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')');
const textRe = name => new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>');
const RE = {
  channel: attrRe('channel'),
  id: attrRe('id'),
  start: attrRe('start'),
  stop: attrRe('stop'),
  title: textRe('title'),
  desc: textRe('desc'),
};
const attr = (tag, name) => {
  const m = tag.match(RE[name]);
  return m ? (m[1] !== undefined ? m[1] : m[2]) : null;
};
const textOf = (block, name) => {
  const m = block.match(RE[name]);
  return m ? decode(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim() : '';
};
// The guide is cut into <channel> and <programme> blocks wherever they sit in the stream: generators differ in their line breaks
// (Tunarr sends the whole file on a few lines, with newlines inside the descriptions) and in the order of the attributes.
const MAX_BLOCK = 1 << 20; // a block longer than this has lost its closing tag: it is skipped, or the rest of the guide would pile up in memory
async function parseEpg(stream, channels) {
  const byId = {},
    map = {};
  const want = new Set(channels.map(c => c.id).filter(Boolean)),
    byName = {};
  for (const c of channels) {
    const k = nameKey(c.name);
    if (k) (byName[k] = byName[k] || []).push(c);
  }
  const keep = new Set(want),
    now = Math.floor(Date.now() / 1000),
    from = now - 3600,
    to = now + 36 * 3600;
  const same = sharer();
  let buf = '',
    count = 0;
  const handle = (tag, block) => {
    const open = block.slice(0, block.indexOf('>') + 1),
      id = attr(open, tag === 'programme' ? 'channel' : 'id');
    if (id === null) return;
    if (tag === 'channel') {
      // a guide channel that is none of the playlist's ids may still have the name of one
      if (want.has(id)) return;
      const names = [];
      block.replace(/<display-name[^>]*>([^<]*)<\/display-name>/g, (_, n) => {
        names.push(decode(n));
        return '';
      });
      for (const n of names)
        for (const c of byName[nameKey(n)] || []) {
          map[c.key] = same(id);
          keep.add(map[c.key]);
        }
      return;
    }
    const st = attr(open, 'start'),
      sp = attr(open, 'stop');
    if (!st || !sp || !keep.has(id)) return;
    const s = xmltvTime(st),
      e = xmltvTime(sp);
    if (!(e > from && s < to)) return;
    const t = textOf(block, 'title');
    if (/^no data$/i.test(t)) return;
    const d = textOf(block, 'desc').slice(0, 220),
      k = same(id);
    (byId[k] = byId[k] || []).push(d ? [s, e, same(t), own(d)] : [s, e, same(t)]);
    count++;
  };
  const next = /<(channel|programme)\b/g;
  const drain = () => {
    let at = 0; // everything before it is done; the text is cut once, at the end
    for (;;) {
      next.lastIndex = at;
      const m = next.exec(buf);
      if (!m) {
        buf = buf.slice(Math.max(at, buf.length - 10)); // the header is not kept; a tag cut in two stays in the last characters
        return;
      }
      const a = m.index,
        tag = m[1],
        te = buf.indexOf('>', a);
      // <channel id="x"/> and <programme .../> have no content
      const empty = te >= 0 && buf.charAt(te - 1) === '/',
        b = te < 0 || empty ? te : buf.indexOf('</' + tag + '>', te);
      if (b < 0) {
        if (buf.length - a > MAX_BLOCK) {
          at = a + tag.length + 1;
          continue;
        }
        buf = buf.slice(a);
        return;
      }
      handle(tag, buf.slice(a, empty ? te + 1 : b));
      at = empty ? te + 1 : b + tag.length + 3;
    }
  };
  await new Promise((resolve, reject) => {
    let n = 0;
    stream.setEncoding('utf8'); // a character cut between two chunks is kept whole
    stream.on('data', chunk => {
      buf += chunk;
      drain();
      if (++n % 40 === 0) {
        stream.pause();
        setImmediate(() => stream.resume());
      } // leave CPU for the UI
    });
    let ended = false;
    stream.on('end', () => {
      ended = true;
      resolve();
    });
    stream.on('error', reject);
    stream.on('aborted', () => reject(new Error('the connection was lost')));
    stream.on('close', () => {
      if (!ended) reject(new Error('the connection was closed'));
    });
    stream.resume();
  });
  for (const id in byId) byId[id].sort((a, b) => a[0] - b[0]);
  for (const k in map) if (!byId[map[k]]) delete map[k];
  return { v: 5, fetchedAt: Date.now(), count, byId, map };
}
async function loadEpg(url, channels) {
  return parseEpg(await get(url, true), channels);
}
// An Xtream playlist (…/get.php?username=…&password=…) has its guide at xmltv.php on the same server.
function derivedEpgUrl(playlistUrl) {
  try {
    const u = new URL(playlistUrl);
    const us = u.searchParams.get('username'),
      pw = u.searchParams.get('password');
    if (/\/get\.php$/i.test(u.pathname) && us && pw)
      return (
        u.protocol +
        '//' +
        u.host +
        u.pathname.replace(/get\.php$/i, 'xmltv.php') +
        '?username=' +
        encodeURIComponent(us) +
        '&password=' +
        encodeURIComponent(pw)
      );
  } catch (_) {}
  return '';
}

// ---- Xtream Codes API (player_api.php on the playlist's server) ----
// An Xtream playlist address (…/get.php?username=…&password=…) is an account on a server that also answers player_api.php. The live
// channels are read from there (JSON, a fraction of the M3U, which on many accounts also lists every film and episode and times out on
// the TV), and the films, series and radio come from the same place. When the API does not answer, the M3U is read as before.
function xtreamOf(playlistUrl) {
  try {
    const u = new URL(playlistUrl);
    const us = u.searchParams.get('username'),
      pw = u.searchParams.get('password');
    if (!/\/get\.php$/i.test(u.pathname) || !us || !pw) return null;
    return {
      base: u.protocol + '//' + u.host + u.pathname.replace(/get\.php$/i, ''),
      user: us,
      pass: pw,
      ext: /^(?:m3u8|hls)$/i.test(u.searchParams.get('output') || '') ? 'm3u8' : 'ts',
    };
  } catch (_) {
    return null;
  }
}
const xtOn = () => settings.xtream !== false && !settings.stalker && !!xtreamOf(settings.playlistUrl || '');
const xtUrl = (x, action, extra) =>
  x.base +
  'player_api.php?username=' +
  encodeURIComponent(x.user) +
  '&password=' +
  encodeURIComponent(x.pass) +
  (action ? '&action=' + action : '') +
  (extra || '');
// a stream address of the account: kind is live, movie or series
const xtStream = (x, kind, id, ext) =>
  x.base + kind + '/' + encodeURIComponent(x.user) + '/' + encodeURIComponent(x.pass) + '/' + encodeURIComponent(String(id)) + '.' + ext;
async function xtApi(x, action, extra) {
  const text = await readAll(await get(xtUrl(x, action, extra)));
  try {
    return JSON.parse(text);
  } catch (_) {
    throw new Error('the server did not answer the Xtream API');
  }
}
// The same for the long lists (every film of the account can be 50 MB): each entry is parsed when it has arrived and handed to keep(),
// so neither the whole text nor every field of every entry is ever in memory. → what keep() gave, without the empty answers
async function xtEach(x, action, keep) {
  const s = await get(xtUrl(x, action));
  return new Promise((res, rej) => {
    const out = [],
      dec = new StringDecoder('utf8'),
      bad = () => {
        over = true;
        s.destroy();
        rej(new Error('the server did not answer the Xtream API'));
      };
    let over = false,
      head = '', // what came before the list opened
      part = '', // the start of an entry that goes on in the next piece
      depth = 0,
      quoted = false,
      escaped = false;
    const read = t => {
      let from = depth > 1 ? 0 : -1;
      if (!depth && head.length < 1000) head += t;
      for (let i = 0; i < t.length; i++) {
        const c = t.charCodeAt(i);
        if (quoted) {
          if (escaped) escaped = false;
          else if (c === 92) escaped = true;
          else if (c === 34) quoted = false;
        } else if (c === 34) quoted = true;
        else if (c === 91 || c === 123) {
          if (depth++ === 1) from = i;
        } else if ((c === 93 || c === 125) && --depth === 1) {
          const v = keep(JSON.parse(part + t.slice(from, i + 1)));
          if (v) out.push(v);
          part = '';
          from = -1;
        }
      }
      if (from >= 0) part += t.slice(from);
    };
    s.on('data', c => {
      if (over) return;
      try {
        read(dec.write(c));
      } catch (_) {
        bad();
      }
    });
    s.on('end', () => {
      if (over) return;
      if (depth || !/^\s*([[{]|null\s*$|false\s*$)/.test(head)) return bad();
      over = true;
      res(out);
    });
    s.on('error', rej);
    s.on('aborted', () => rej(new Error('the connection was lost')));
    s.on('close', () => {
      if (!over) rej(new Error('the connection was closed'));
    });
  });
}
const arr = v => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.keys(v).map(k => v[k]) : []);
const str = (v, n) =>
  String(v === null || v === undefined ? '' : v)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n || 200);
const qattr = s => str(s).replace(/"/g, "'");
const catOf = s => String(s.category_id !== undefined && s.category_id !== null ? s.category_id : arr(s.category_ids)[0] || '');
// The live channels and radio of the account, written as the M3U the server would give and read by parseM3U, so that channel keys
// (favourites, recents), groups and merged qualities are the same as with the playlist address.
function xtM3U(x, cats, streams) {
  const name = {},
    order = {};
  arr(cats).forEach((c, i) => {
    name[String(c.category_id)] = str(c.category_name);
    order[String(c.category_id)] = i;
  });
  const list = arr(streams).filter(s => s && s.stream_id !== undefined && s.stream_id !== null);
  const rank = s => (order[catOf(s)] === undefined ? 1e9 : order[catOf(s)]);
  list.sort((a, b) => rank(a) - rank(b) || (+a.num || 0) - (+b.num || 0));
  const out = ['#EXTM3U'];
  for (const s of list) {
    const nm = str(s.name);
    if (!nm) continue;
    out.push(
      '#EXTINF:-1 tvg-id="' +
        qattr(s.epg_channel_id) +
        '" tvg-name="' +
        qattr(nm) +
        '" tvg-logo="' +
        qattr(s.stream_icon) +
        '" group-title="' +
        qattr(name[catOf(s)] || '') +
        '"' +
        (s.stream_type === 'radio_streams' ? ' radio="true"' : '') +
        (+s.tv_archive === 1 ? ' catchup="xc" catchup-days="' + (Math.floor(+s.tv_archive_duration) || 1) + '"' : '') +
        ',' +
        nm.replace(/[\r\n]/g, ' ')
    );
    out.push(xtStream(x, 'live', s.stream_id, x.ext));
  }
  return out.join('\n');
}
async function xtLive(x) {
  const cats = await xtApi(x, 'get_live_categories'),
    streams = await xtApi(x, 'get_live_streams');
  const pl = parseM3U(xtM3U(x, cats, streams));
  pl.src = 'api';
  return pl;
}

// ---- Replay (catch-up) of an Xtream account: the past programmes the server keeps for a channel, and the address of one ----
// The server names a programme by its start in its own local time: the difference to UTC is read from its clock (server_info) once in
// a while, rounded to a quarter of an hour.
let xtClock = null;
const XT_CLOCK_MS = 6 * 3600 * 1000,
  XT_CLOCK_RETRY_MS = 60 * 1000;
async function xtOffset(x) {
  if (xtClock && xtClock.base === x.base && Date.now() - xtClock.at < xtClock.keep) return xtClock.off;
  let off = 0,
    read = false;
  try {
    const si = ((await xtApi(x, '')) || {}).server_info || {},
      m = String(si.time_now || '').match(/^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)/),
      ts = +si.timestamp_now;
    if (m && ts > 0) {
      off = Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000 - ts) / 900) * 900;
      read = true;
    }
  } catch (_) {}
  // a clock that could not be read (the server did not answer) is tried again in a minute, not kept for six hours
  xtClock = { base: x.base, at: Date.now(), keep: read ? XT_CLOCK_MS : XT_CLOCK_RETRY_MS, off };
  return off;
}
const p2 = n => ('0' + n).slice(-2);
// start and end in seconds (UTC); off: the server's difference to UTC in seconds
function xtTimeshift(x, id, start, end, off) {
  const d = new Date((start + off) * 1000),
    at =
      d.getUTCFullYear() +
      '-' +
      p2(d.getUTCMonth() + 1) +
      '-' +
      p2(d.getUTCDate()) +
      ':' +
      p2(d.getUTCHours()) +
      '-' +
      p2(d.getUTCMinutes());
  return (
    x.base +
    'timeshift/' +
    encodeURIComponent(x.user) +
    '/' +
    encodeURIComponent(x.pass) +
    '/' +
    Math.max(1, Math.ceil((end - start) / 60)) +
    '/' +
    at +
    '/' +
    encodeURIComponent(String(id)) +
    '.ts'
  );
}
// the stream id of a channel of the account, from its address (…/live/user/pass/<id>.ts)
const xtStreamId = url => (/\/live\/[^/]+\/[^/]+\/(\d+)\.\w+$/.exec(url || '') || [])[1] || '';
const b64 = v => {
  try {
    return Buffer.from(String(v || ''), 'base64').toString('utf8');
  } catch (_) {
    return '';
  }
};
// the past programmes of a channel the server can play again, newest first: [start, end, title, description]
async function replayList(x, id, days) {
  const r = await xtApi(x, 'get_simple_data_table', '&stream_id=' + encodeURIComponent(id)),
    now = Math.floor(Date.now() / 1000),
    from = now - Math.max(1, days || 7) * 86400,
    all = arr(r && r.epg_listings),
    marked = all.some(p => p && p.has_archive !== undefined);
  return all
    .filter(p => p && +p.stop_timestamp <= now && +p.start_timestamp >= from && (!marked || +p.has_archive === 1))
    .map(p => [+p.start_timestamp, +p.stop_timestamp, str(b64(p.title)) || '…', str(b64(p.description), 300)])
    .filter(p => p[1] > p[0])
    .sort((a, b) => b[0] - a[0])
    .slice(0, 400);
}

// Films and series are read when they are opened, one category at a time, and kept for half an hour (at most 40 answers).
const LIB_MS = 30 * 60 * 1000,
  libCache = {};
async function libCached(key, fn) {
  const c = libCache[key];
  if (c && Date.now() - c.at < LIB_MS) return c.v;
  const asked = source,
    v = await fn();
  if (asked !== source) return v; // the account changed while it answered: not kept
  libCache[key] = { at: Date.now(), v };
  const keys = Object.keys(libCache);
  if (keys.length > 40) delete libCache[keys[0]];
  return v;
}
const yearOf = v => (String(v || '').match(/\b(19|20)\d\d\b/) || [''])[0];
const rateOf = v => {
  const n = parseFloat(v);
  return n > 0 ? String(Math.round(n * 10) / 10) : '';
};
const tmdbOf = s => +(s.tmdb_id || s.tmdb) || 0;
// kind: movie or series. No category: the categories as [id, name]. A category: its items as [id, name, cover, rating, year, url,
// TMDB id] (url only for a film; a series is opened with libInfo).
async function libList(x, kind, cat) {
  const k = kind === 'series' ? 'series' : 'vod';
  if (!cat)
    return libCached(k + ':cats', async () => ({
      cats: arr(await xtApi(x, 'get_' + k + '_categories'))
        .map(c => [String(c.category_id), str(c.category_name)])
        .filter(c => c[0] && c[1]),
    }));
  return libCached(k + ':' + cat, async () => {
    const list = arr(await xtApi(x, k === 'series' ? 'get_series' : 'get_vod_streams', '&category_id=' + encodeURIComponent(cat)));
    return {
      items: list
        .filter(s => s && (k === 'series' ? s.series_id : s.stream_id) !== undefined)
        .slice(0, 5000)
        .map(s =>
          k === 'series'
            ? [
                String(s.series_id),
                str(s.name),
                str(s.cover, 500),
                rateOf(s.rating),
                yearOf(s.releaseDate || s.release_date || s.year),
                '',
                tmdbOf(s),
              ]
            : [
                String(s.stream_id),
                str(s.name),
                str(s.stream_icon, 500),
                rateOf(s.rating),
                yearOf(s.year || s.releasedate || s.name),
                xtStream(x, 'movie', s.stream_id, str(s.container_extension, 8).replace(/[^a-z0-9]/gi, '') || 'mp4'),
                tmdbOf(s),
              ]
        ),
    };
  });
}
// Search across every film or every series of the account (the guide's search, "everywhere"): the whole list is read once and kept
// like the rest, matched without case or accents, categories hidden on the manage page left out; at most 60 answers, names that
// start with the words first.
const fold = s => {
  let t = String(s || '').toLowerCase();
  if (/^[\x00-\x7f]*$/.test(t)) return t; // no accents: most titles, and a guide has many
  try {
    t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  } catch (_) {}
  return t;
};
// Search in the programme guide: what is on now or later on the channels that show, by the words of its title, in order of time. The
// channels that share a guide count once. A big guide holds some 100,000 programmes, so the service answers others in between.
// → [channel number, start, end, title, description]
async function guideSearch(q, now) {
  const words = fold(q).split(/\s+/).filter(Boolean),
    guide = epg,
    seen = new Set(),
    out = [];
  let n = 0;
  if (!words.length || !guide || !playlist) return { items: [] };
  for (const c of shownPlaylist(playlist).channels) {
    const id = guideId(c);
    if (c.fl & 8 || seen.has(id)) continue;
    seen.add(id);
    for (const p of guide.byId[id] || []) {
      if (++n % 4000 === 0) await new Promise(r => setImmediate(r));
      if (p[1] <= now) continue;
      const title = fold(p[2]);
      if (words.every(w => title.indexOf(w) >= 0)) out.push([c.num, p[0], p[1], p[2], p[3] || '']);
    }
  }
  return { items: out.sort((a, b) => a[1] - b[1] || a[0] - b[0]).slice(0, 100) };
}
// the whole list, kept small: [id, name, folded name, cover, rating, year, file type, category id, TMDB id, names of the cast and the
// director] (a big account lists tens of thousands). The names are only in a list of series, and only kept without a TMDB key.
// It is let go when nobody searched for a while: it is by far the largest thing here. Two searches at once read it once. Each entry
// is parsed as it arrives (xtEach), so the whole text and every field are never in memory.
const LIB_ALL_MS = 3 * 60 * 1000,
  libReading = {},
  libTimer = {};
function libAll(x, k) {
  const key = k + ':all' + (manage.tmdb ? '' : ':names'),
    names = !manage.tmdb,
    was = libReading[key],
    share = sharer();
  if (was && was.source === source) return was.p;
  const p = libCached(key, () =>
    xtEach(x, k === 'series' ? 'get_series' : 'get_vod_streams', s =>
      s && s.name && (k === 'series' ? s.series_id : s.stream_id) !== undefined
        ? [
            String(k === 'series' ? s.series_id : s.stream_id),
            str(s.name),
            fold(str(s.name)),
            str(k === 'series' ? s.cover : s.stream_icon, 500),
            share(rateOf(s.rating)),
            share(yearOf(k === 'series' ? s.releaseDate || s.release_date || s.year : s.year || s.releasedate || s.name)),
            share(str(s.container_extension, 8).replace(/[^a-z0-9]/gi, '') || 'mp4'),
            share(catOf(s)),
            tmdbOf(s),
            names ? namesOf(s.director).concat(namesOf(s.cast)).join(', ') : '',
          ]
        : null
    )
  );
  const me = (libReading[key] = { source, p });
  const done = () => {
    if (libReading[key] === me) delete libReading[key];
    clearTimeout(libTimer[key]);
    libTimer[key] = setTimeout(() => delete libCache[key], LIB_ALL_MS);
    libTimer[key].unref();
  };
  p.then(done, done);
  return p;
} // what the viewer may see of that list: not the hidden categories, nor the locked ones until the PIN is given
async function libShown(x, kind, unlocked) {
  const catName = {},
    mk = kind === 'series' ? 'series' : 'movie',
    hid = hiddenTest(mk),
    locked = manage.pin && !unlocked ? new Set(manage[mk].lock) : null;
  (await libList(x, kind, '')).cats.forEach(c => (catName[c[0]] = c[1]));
  return s => {
    const cn = catName[s[7]];
    return !(cn && (hid(cn) || (locked && locked.has(cn))));
  };
}
const libFound = (x, k, s, role) => [
  s[0],
  s[1],
  s[3],
  s[4],
  s[5],
  k === 'series' ? '' : xtStream(x, 'movie', s[0], s[6]),
  s[8],
  role || '',
];
async function libSearch(x, kind, q, unlocked) {
  const k = kind === 'series' ? 'series' : 'vod',
    words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return { items: [] };
  const all = await libAll(x, k),
    shows = await libShown(x, kind, unlocked);
  const out = [];
  for (const s of all) {
    if (!words.every(w => s[2].indexOf(w) >= 0) || !shows(s)) continue;
    out.push([s[2].indexOf(words[0]) === 0 ? 0 : 1, s]);
    if (out.length > 2000) break;
  }
  out.sort((a, b) => a[0] - b[0]);
  return { items: out.slice(0, 60).map(o => libFound(x, k, o[1])) };
}

// ---- The cast: who plays in a film or a series, and what else of theirs the account has ----
// The provider gives names only. With a key of the viewer's own, The Movie Database (TMDB) adds photos and roles, and finds a person's
// films by the TMDB id most providers list. TMDB is asked for an id, a title with its year or a person's name: nothing of the account
// is sent, and without a key nothing is asked. The key is never written to a log (fetch.js notes addresses without their query).
const TMDB = 'https://api.themoviedb.org/3',
  TMDB_IMG = 'https://image.tmdb.org/t/p/w185',
  TMDB_MS = 12 * 3600 * 1000,
  tmdbCache = new Map();
let tmdbAt = TMDB; // another address: the tests
async function tmdbGet(p, params, key) {
  const k = key || manage.tmdb,
    long = k.length > 40,
    qs = Object.keys(params || {})
      .filter(n => params[n])
      .map(n => n + '=' + encodeURIComponent(params[n]))
      .concat(long ? [] : ['api_key=' + k])
      .join('&'),
    id = p + '?' + JSON.stringify(params || {}),
    c = tmdbCache.get(id);
  if (!key && c && Date.now() - c.at < TMDB_MS) return c.v;
  const ask = () =>
    fetch.read(tmdbAt + p + '?' + qs, {
      headers: Object.assign({ accept: 'application/json' }, long ? { authorization: 'Bearer ' + k } : {}),
      idleMs: 5000,
      maxBytes: 8e6,
      anyStatus: true,
    });
  const r = await ask().catch(ask); // no answer: once more
  if (r.status !== 200 && r.status !== 404) {
    // a refused key or a server that is down is asked again next time
    const e = /** @type {Error & {status?: number}} */ (new Error('TMDB answered ' + r.status));
    e.status = r.status;
    throw e;
  }
  const v = r.status === 404 ? {} : JSON.parse(r.body.toString('utf8')) || {};
  if (key) return v;
  tmdbCache.set(id, { at: Date.now(), v: tmdbKeep(v) });
  if (tmdbCache.size > 60) tmdbCache.delete(tmdbCache.keys().next().value);
  return tmdbCache.get(id).v;
}
const photoOf = p => (/^\/[\w.-]+$/.test(String(p || '')) ? TMDB_IMG + p : '');
// of an answer only what is used here: a film's full credits are hundreds of names
function tmdbKeep(v) {
  const cr = v.aggregate_credits || v.credits || {},
    job = c => c.job || (arr(c.jobs)[0] || {}).job || '',
    out = {};
  if (v.results) out.results = arr(v.results).slice(0, 40);
  if (v.credits || v.aggregate_credits || v.created_by)
    out.people = arr(v.created_by)
      .map(c => [c.id, str(c.name, 80), '', photoOf(c.profile_path), 'creator'])
      .concat(
        arr(cr.crew)
          .filter(c => job(c) === 'Director' && v.credits)
          .map(c => [c.id, str(c.name, 80), '', photoOf(c.profile_path), 'director']),
        arr(cr.cast)
          .sort((a, b) => a.order - b.order)
          .slice(0, 24)
          .map(c => [c.id, str(c.name, 80), str(c.character || (arr(c.roles)[0] || {}).character, 80), photoOf(c.profile_path), ''])
      )
      .filter((p, i, all) => p[0] && p[1] && all.findIndex(o => o[0] === p[0]) === i)
      .slice(0, 24);
  // the works of a person: [TMDB id, role, job, plays themselves]
  if (v.cast || v.crew)
    out.works = arr(v.cast)
      .map(c => [c.media_type, c.id, str(c.character, 80), '', /^(self|himself|herself|themselves)\b/i.test(c.character || '') ? 1 : 0])
      .concat(
        arr(v.crew)
          .filter(c => /^(Director|Creator)$/.test(c.job))
          .map(c => [c.media_type, c.id, '', c.job.toLowerCase(), 0])
      );
  return out;
}
// a title as TMDB knows it: without the provider's language, year and quality
const titleOf = s =>
  String(s || '')
    .replace(/^\s*(?:\[[^\]]{1,12}\]|\|[^|]{1,12}\||[A-Z]{2,3}\s*[-:|]\s)\s*/, '')
    .replace(/[([]\s*(?:19|20)\d\d\s*[)\]]|[|-]\s*(?:19|20)\d\d\s*$/g, ' ')
    .replace(/\b(?:4K|UHD|FHD|HD|SD|HEVC|MULTI|VOSTFR|VF|VO)\b/g, ' ')
    .replace(/[([]\s*[)\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s|:-]+|[\s|:-]+$/g, '');
// "NA", "N/A" and empty names say nothing
const namesOf = v =>
  String(v || '')
    .split(/\s*[,;/]\s*/)
    .map(n => str(n, 80))
    .filter(n => n.length > 2 && !/^n\/?a$/i.test(n));
// the TMDB id of a title: from what the provider said about it or in the lists that were read, else looked up by its name
async function tmdbId(kind, id, info, name) {
  const k = (kind === 'series' ? 'series' : 'vod') + ':';
  if (info.tmdb) return info.tmdb;
  for (const c of Object.keys(libCache)) {
    if (c.indexOf(k) !== 0) continue;
    const v = libCache[c].v,
      hit = (Array.isArray(v) ? v : v.items || []).find(s => s[0] === id);
    if (hit) {
      const n = Array.isArray(v) ? hit[8] : hit[6];
      if (n) return n;
    }
  }
  const query = titleOf(name || info.name);
  if (!query) return 0;
  const year = info.year || yearOf(name),
    look = async y =>
      (
        arr(
          (
            await tmdbGet('/search/' + (kind === 'series' ? 'tv' : 'movie'), {
              query,
              [kind === 'series' ? 'first_air_date_year' : 'year']: y,
            })
          ).results
        )[0] || {}
      ).id;
  return (year && (await look(year))) || (await look('')) || 0; // the provider's year can be one off
}
// → {people: [TMDB id or 0, name, role, photo, 'director' | 'creator' | '']}, the director first
async function libCast(x, kind, id, name, lang) {
  const info = await libInfo(x, kind, id);
  if (manage.tmdb)
    try {
      const n = await tmdbId(kind, id, info, name);
      const r = n
        ? await tmdbGet((kind === 'series' ? '/tv/' : '/movie/') + n, {
            append_to_response: kind === 'series' ? 'aggregate_credits' : 'credits',
            language: lang,
          })
        : {};
      if (r.people && r.people.length) return { people: r.people };
    } catch (_) {} // the provider's names, then
  const seen = new Set();
  return {
    people: info.director
      .map(n => [0, n, '', '', 'director'])
      .concat(info.cast.map(n => [0, n, '', '', '']))
      .filter(p => !seen.has(p[1]) && seen.add(p[1]))
      .slice(0, 24),
  };
}
// the people whose name has the words: [TMDB id or 0, name, photo, known for]. Without a key: the names in the list of series
async function peopleSearch(x, q, lang, unlocked) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (words.join('').length < 3) return { items: [] };
  if (manage.tmdb) {
    const r = await tmdbGet('/search/person', { query: q, language: lang });
    return {
      items: arr(r.results)
        .filter(p => p && p.id && p.name)
        .slice(0, 28)
        .map(p => [
          p.id,
          str(p.name, 80),
          photoOf(p.profile_path),
          arr(p.known_for)
            .map(w => str(w.title || w.name, 60))
            .filter(Boolean)
            .join('  ·  '),
        ]),
    };
  }
  const found = new Map(),
    shows = await libShown(x, 'series', unlocked);
  let n = 0;
  for (const s of await libAll(x, 'series')) {
    if (++n % 4000 === 0) await new Promise(r => setImmediate(r));
    const f = fold(s[9]);
    if (!words.every(w => f.indexOf(w) >= 0) || !shows(s)) continue;
    for (const p of s[9].split(', ')) {
      const fp = fold(p);
      if (!words.every(w => fp.indexOf(w) >= 0)) continue;
      const e = found.get(fp) || [p, 0];
      e[1]++;
      found.set(fp, e);
    }
  }
  return {
    items: Array.from(found.values())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 28)
      .map(e => [0, e[0], '', '']),
  };
}
// the films or series of the account with a person in them, the latest first. person: a TMDB id, or a name
async function libByPerson(x, kind, person, lang, unlocked) {
  const k = kind === 'series' ? 'series' : 'vod',
    out = [];
  let pid = /^\d+$/.test(person) ? person : '';
  if (manage.tmdb && !pid) pid = (arr((await tmdbGet('/search/person', { query: person, language: lang })).results)[0] || {}).id || '';
  if (manage.tmdb && !pid) return { items: [] };
  const all = await libAll(x, k),
    shows = await libShown(x, kind, unlocked);
  if (manage.tmdb) {
    const works = new Map();
    for (const w of arr((await tmdbGet('/person/' + pid + '/combined_credits', { language: lang })).works)) {
      if (w[0] !== (k === 'series' ? 'tv' : 'movie')) continue;
      const had = works.get(w[1]);
      if (!had || (had[4] && !w[4]) || (!had[2] && w[2] && !had[3])) works.set(w[1], w);
    }
    for (const s of all) {
      const w = s[8] && works.get(s[8]);
      if (w && shows(s)) out.push([w[4], s, w[3] || w[2]]);
    }
  } else {
    const f = fold(person);
    for (const s of all) if (s[9] && fold(s[9]).split(', ').indexOf(f) >= 0 && shows(s)) out.push([0, s, '']);
  }
  out.sort((a, b) => a[0] - b[0] || (+b[1][5] || 0) - (+a[1][5] || 0));
  return { items: out.slice(0, 300).map(o => libFound(x, k, o[1], o[2])) };
}
// A film: {plot, genre, year, duration, cover, back}. A series: the same and its episodes as [season, number, title, url, plot, duration].
async function libInfo(x, kind, id) {
  const series = kind === 'series';
  return libCached((series ? 'si:' : 'vi:') + id, async () => {
    const r = await xtApi(x, series ? 'get_series_info' : 'get_vod_info', (series ? '&series_id=' : '&vod_id=') + encodeURIComponent(id));
    const i = (r && r.info && typeof r.info === 'object' && !Array.isArray(r.info) && r.info) || {};
    const out = {
      plot: str(i.plot || i.description, 600),
      genre: str(i.genre, 80),
      year: yearOf(i.releasedate || i.releaseDate || i.release_date || i.year),
      duration: str(i.duration, 20),
      cover: str(i.movie_image || i.cover_big || i.cover, 500),
      back: str(Array.isArray(i.backdrop_path) ? i.backdrop_path[0] : i.backdrop_path, 500), // a wide picture
      name: str(i.name || i.title, 200),
      tmdb: tmdbOf(i),
      director: namesOf(i.director).slice(0, 3),
      cast: namesOf(i.cast || i.actors).slice(0, 24),
    };
    if (series) {
      const eps = [];
      arr(r && r.episodes).forEach(season =>
        arr(season).forEach(e => {
          if (!e || e.id === undefined) return;
          const ei = (e.info && typeof e.info === 'object' && e.info) || {};
          eps.push([
            +e.season || 0,
            +e.episode_num || 0,
            str(e.title),
            xtStream(x, 'series', e.id, str(e.container_extension, 8).replace(/[^a-z0-9]/gi, '') || 'mp4'),
            str(ei.plot, 300),
            str(ei.duration, 20),
          ]);
        })
      );
      eps.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      out.episodes = eps.slice(0, 2000);
    }
    return out;
  });
}

// ---- Stalker / Ministra portals: an account tied to a MAC address (the way MAG boxes sign in) ----
// The portal hands out a session token (handshake), the channels (itv get_all_channels) and, at each play, a short-lived stream
// address (create_link). Channels are written as an M3U like the Xtream ones; their address is /api/live/stalker/play?cmd=…,
// which asks the portal for the real address and redirects the TV's player to it.
const MAG_UA = 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3';
const STK_PLAY = '/api/live/stalker/play?cmd=';
const macOf = s => {
  const m = String(s || '')
    .trim()
    .toUpperCase()
    .replace(/-/g, ':');
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(m) ? m : '';
};
// the addresses a portal answers on: …/stalker_portal/server/load.php, or portal.php next to its /c/
function stalkerEndpoints(portal) {
  const u = new URL(portal),
    base = u.protocol + '//' + u.host,
    p = u.pathname.replace(/\/+$/, '').replace(/\/(?:c|index\.html|portal\.php)$/i, ''),
    list = [];
  if (/\/stalker_portal/i.test(p)) list.push(base + p.replace(/\/stalker_portal.*$/i, '/stalker_portal') + '/server/load.php');
  list.push(base + p + '/portal.php', base + '/portal.php', base + '/stalker_portal/server/load.php', base + p + '/server/load.php');
  return list.filter((x, i) => list.indexOf(x) === i);
}
let stk = { key: '', ep: '', token: '', at: 0 };
// the stream commands of this portal's channel lists since the setup (a page may still hold the list from before a reload)
const stkHanded = new Set();
function handOut(pl) {
  for (const c of (pl && pl.channels) || [])
    for (const u of [c.url].concat((c.alt || []).map(a => a.url)))
      if (String(u).indexOf(STK_PLAY) === 0) stkHanded.add(u.slice(STK_PLAY.length));
}
const tzName = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch (_) {
    return 'UTC';
  }
};
async function stkGet(st, ep, q, token) {
  /** @type {Object<string, string>} */
  const h = {
    'user-agent': MAG_UA,
    'x-user-agent': 'Model: MAG250; Link: WiFi',
    cookie: 'mac=' + encodeURIComponent(st.mac) + '; stb_lang=en; timezone=' + encodeURIComponent(tzName()),
    referer: st.portal,
    accept: '*/*',
  };
  if (token) h.authorization = 'Bearer ' + token;
  const text = await readAll(
    await fetch.open(ep + '?' + q + '&JsHttpRequest=1-xml', {
      headers: h,
      idleMs: 20000,
      statusText: s => 'the portal answered ' + s,
      unzip: 'header',
      refuseLocal: refuseSelf(),
    })
  );
  try {
    return JSON.parse(text);
  } catch (_) {
    throw new Error('the portal did not answer');
  }
}
async function stkSession(st, fresh) {
  const key = st.portal + '|' + st.mac;
  if (!fresh && stk.token && stk.key === key && Date.now() - stk.at < 20 * 60 * 1000) return stk;
  let err = new Error('the portal did not answer'),
    refused = null; // a portal that answered without a token says more than the addresses that did not answer at all
  for (const ep of stalkerEndpoints(st.portal)) {
    try {
      const r = await stkGet(st, ep, 'type=stb&action=handshake&token=');
      const token = r && r.js && r.js.token;
      if (!token) {
        refused = new Error('the portal refused this MAC address');
        continue;
      }
      // the profile signs the box in; some portals need it before they list channels, others refuse it: either way, go on
      try {
        await stkGet(st, ep, 'type=stb&action=get_profile&hd=1&stb_type=MAG250&auth_second_step=1&not_valid_token=0', token);
      } catch (_) {}
      stk = { key, ep, token, at: Date.now() };
      return stk;
    } catch (e) {
      err = e;
    }
  }
  throw refused || err;
}
async function stkLive(st) {
  const s = await stkSession(st, true);
  const g = await stkGet(st, s.ep, 'type=itv&action=get_genres', s.token),
    ch = await stkGet(st, s.ep, 'type=itv&action=get_all_channels', s.token);
  const genre = {};
  arr(g && g.js).forEach(x => (genre[String(x.id)] = str(x.title)));
  const data = arr(ch && ch.js && (ch.js.data || ch.js)).filter(c => c && c.cmd && c.name);
  if (!data.length) throw new Error('the portal lists no channels for this MAC address');
  data.sort((a, b) => (+a.number || 0) - (+b.number || 0));
  const out = ['#EXTM3U'];
  for (const c of data) {
    out.push(
      '#EXTINF:-1 tvg-id="' +
        qattr(c.xmltv_id) +
        '" tvg-logo="' +
        qattr(/^https?:\/\//i.test(c.logo || '') ? c.logo : '') +
        '" group-title="' +
        qattr(genre[String(c.tv_genre_id)] || '') +
        '"' +
        (+c.radio ? ' radio="true"' : '') +
        ',' +
        str(c.name).replace(/[\r\n]/g, ' ')
    );
    out.push(STK_PLAY + encodeURIComponent(str(c.cmd, 1000)));
  }
  const pl = parseM3U(out.join('\n'));
  pl.src = 'stalker';
  return pl;
}
// the stream address of a channel, asked when it plays (the portal's addresses carry a token that expires)
async function stkLink(st, cmd) {
  const ask = async fresh => {
    const s = await stkSession(st, fresh);
    const r = await stkGet(
      st,
      s.ep,
      'type=itv&action=create_link&cmd=' + encodeURIComponent(cmd) + '&series=&forced_storage=0&disable_ad=0&download=0',
      s.token
    );
    return str(r && r.js && r.js.cmd, 2000);
  };
  let link = '';
  try {
    link = await ask(false);
  } catch (_) {}
  if (!/https?:\/\//i.test(link)) link = await ask(true).catch(() => ''); // an expired session: a new one, once
  if (!/https?:\/\//i.test(link)) link = cmd; // some portals put the address itself in cmd
  const m = link.match(/https?:\/\/\S+/i);
  // the player follows this address: one that stands for the TV (a portal's "http://localhost/…" placeholder too) is no stream
  if (!m || (refuseSelf() && (await fetch.pointsHere(m[0])))) throw new Error('the portal gave no stream address');
  return m[0];
}
const stalkerOn = () => !!(settings.stalker && settings.stalker.portal && settings.stalker.mac);
// the MAC addresses of this TV (wired and Wi-Fi), offered on the setup page: many providers register the box's own address
function tvMacs() {
  const out = [];
  try {
    const ifs = os.networkInterfaces();
    Object.keys(ifs).forEach(n =>
      (ifs[n] || []).forEach(a => {
        const m = macOf(a.mac);
        if (m && m !== '00:00:00:00:00:00' && !a.internal && out.indexOf(m) < 0) out.push(m);
      })
    );
  } catch (_) {}
  return out;
}

// ---- the three kinds of access a provider gives: Xtream Codes, an M3U address, a MAC address portal ----
// From the setup page or POST /api/live/settings. An Xtream account is stored as its get.php address (read as above); a portal as
// {portal, mac}, with the portal's address as playlistUrl so that "configured" means the same for all three.
const readable = a => {
  try {
    return !!new URL(a);
  } catch (_) {
    return false;
  }
};
function settingsFrom(f) {
  const v = k => String(f[k] || '').trim(),
    src = v('source') || (v('portal') || v('mac') ? 'stalker' : v('server') ? 'xtream' : 'm3u'),
    epgUrl = /^https?:\/\//i.test(v('epgUrl')) ? v('epgUrl') : '';
  if (src === 'xtream') {
    const server = v('server').replace(/\/+$/, '');
    if (!/^https?:\/\/[^/\s]+/i.test(server)) return { error: 'The server address must start with http:// or https://' };
    if (xtreamOf(server)) return { settings: { source: 'xtream', playlistUrl: server, epgUrl } }; // a whole get.php address
    if (!v('username') || !v('password')) return { error: 'Enter the user name and the password of the account.' };
    const base = server.replace(/\/(?:get|player_api)\.php.*$/i, '');
    return {
      settings: {
        source: 'xtream',
        playlistUrl:
          base +
          '/get.php?username=' +
          encodeURIComponent(v('username')) +
          '&password=' +
          encodeURIComponent(v('password')) +
          '&type=m3u_plus&output=ts',
        epgUrl,
      },
    };
  }
  if (src === 'stalker') {
    const portal = v('portal'),
      mac = macOf(v('mac'));
    // an address that cannot be read would end up whole in the error text of the status
    if (!/^https?:\/\/[^/\s]+/i.test(portal) || !readable(portal))
      return { error: 'The portal address must start with http:// or https://' };
    if (!mac) return { error: 'The MAC address is six pairs of letters and digits, like 00:1A:79:12:34:56.' };
    return { settings: { source: 'stalker', playlistUrl: portal, stalker: { portal, mac }, epgUrl } };
  }
  const url = v('playlistUrl');
  if (!/^https?:\/\//i.test(url)) return { error: 'The playlist address must start with http:// or https://' };
  return { settings: { source: 'm3u', playlistUrl: url, epgUrl } };
}

const clearLib = () => {
  for (const k of Object.keys(libCache)) delete libCache[k];
  tmdbCache.clear();
};

// source counts the changes of what the provider gave (setup, removal): whatever was asked with the old one and answers afterwards
// is dropped, so a removed account does not come back to the disk or to the cache
let source = 0,
  loading = -1; // the source being loaded
function newSource() {
  source++;
  stkHanded.clear();
  clearLib();
  playlist = null;
  epg = null;
  status = { state: 'idle', error: '' };
}
async function refresh(force) {
  if (loading === source || !settings.playlistUrl) return;
  const mine = (loading = source),
    old = () => mine !== source;
  status = { state: 'loading playlist', error: '' };
  try {
    if (force || !playlist || playlist.v !== 2 || Date.now() - playlist.fetchedAt > REFRESH_MS) {
      const x = !stalkerOn() && xtOn() && xtreamOf(settings.playlistUrl);
      let pl = null;
      if (stalkerOn())
        pl = await stkLive(settings.stalker); // no M3U behind a portal: its error is the error
      else if (x)
        try {
          pl = await xtLive(x);
          if (!pl.channels.length) pl = null;
        } catch (_) {
          pl = null; // the API does not answer: the M3U below
        }
      if (old()) return;
      pl = pl || parseM3U(await readAll(await get(settings.playlistUrl)));
      if (old()) return;
      playlist = pl;
      handOut(playlist);
      if (!playlist.channels.length) throw new Error('no channels found in that playlist');
      writeJson(PLAYLIST, playlist);
    }
    status = { state: 'idle', error: '' };
    const epgUrl = settings.epgUrl || playlist.epgUrl || derivedEpgUrl(settings.playlistUrl);
    if (epgUrl && (force || !epg || epg.v !== 5 || Date.now() - epg.fetchedAt > REFRESH_MS)) {
      status = { state: 'loading guide', error: '' };
      try {
        const guide = await loadEpg(epgUrl, playlist.channels);
        if (old()) return;
        epg = guide;
        writeJson(EPG, epg);
      } catch (e) {
        if (old()) return;
        status = { state: 'idle', error: 'guide: ' + e.message };
      }
    }
    if (status.state !== 'idle') status = { state: 'idle', error: status.error };
  } catch (e) {
    if (!old()) status = { state: 'idle', error: e.message };
  } finally {
    if (loading === mine) loading = -1;
  }
}

// ---- pairing page (LAN, short-lived, needs the code shown on the TV) ----
let pair = null;
const lanIp = web.lanIp,
  esc = web.esc;
// in the phone's language (i18n.js); msg is English and translated here too
const page = (msg, ok, lang) => {
  const T = x => esc(i18n.tr(lang, x)),
    macs = ok ? [] : tvMacs();
  return `<!doctype html><html lang=${lang}><meta name=viewport content="width=device-width,initial-scale=1"><title>${T('Live TV setup')}</title>
<style>body{font:18px system-ui,sans-serif;background:#111;color:#eee;max-width:560px;margin:40px auto;padding:0 18px}input,button,select{font:inherit;width:100%;box-sizing:border-box;padding:12px;margin:6px 0 14px;border-radius:10px;border:1px solid #444;background:#1b1b1b;color:#eee}button{background:#f5f6f8;color:#111;font-weight:600;border:0}.h{margin:-8px 0 14px;color:#aaa;font-size:15px}.m{padding:12px;border-radius:10px;background:${ok ? '#14361f' : '#3a1717'}}</style>
<h2>${T('Live TV setup')}</h2>${msg ? `<p class=m>${T(msg)}</p>` : ''}${
    ok
      ? `<p>${T('Hide the categories you do not watch and choose your favourites, here or later from Live TV on the TV.')}</p><a href=/ style="display:block;text-align:center;padding:12px;border-radius:10px;background:#f5f6f8;color:#111;font-weight:600;text-decoration:none">${T(
          'Manage your content'
        )}</a>`
      : `<form method=post action=/set>
<label>${T('Code shown on the TV')}</label><input name=code inputmode=numeric autocomplete=off required>
<label>${T('What your provider gave you')}</label><select name=source id=src>
<option value=xtream>${T('Xtream Codes (server, user name, password)')}</option>
<option value=m3u>${T('An M3U playlist address')}</option>
<option value=stalker>${T('A portal and a MAC address (Stalker, MAG)')}</option></select>
<div data-s=xtream><label>${T('Server')}</label><input name=server type=url placeholder="http://server:port">
<label>${T('User name')}</label><input name=username autocomplete=off autocapitalize=off>
<label>${T('Password')}</label><input name=password autocomplete=off autocapitalize=off></div>
<div data-s=m3u><label>${T('Playlist address (M3U)')}</label><input name=playlist type=url placeholder="http://..."></div>
<div data-s=stalker><label>${T('Portal address')}</label><input name=portal type=url placeholder="http://server:port/c/">
<label>${T('MAC address')}</label><input name=mac autocomplete=off autocapitalize=characters placeholder="00:1A:79:12:34:56">${
          macs.length ? `<p class=h>${T("This TV's MAC address:")} ${macs.map(esc).join(', ')}</p>` : ''
        }</div>
<label>${T('Guide address (XMLTV, optional)')}</label><input name=epg type=url placeholder="${T("leave empty to use the playlist's")}">
<button>${T('Save')}</button></form>
<script>var s=document.getElementById('src');function f(){[].forEach.call(document.querySelectorAll('[data-s]'),function(d){d.style.display=d.getAttribute('data-s')===s.value?'':'none'})}s.onchange=f;f()</script>`
  }`;
};
// One page on the LAN at a time, for PAIR_MS (Add 5 minutes on the page extends it): 'setup' asks what the provider gave, then
// goes on to managing; 'manage' asks the code, then shows the page of manage.js. The code is entered once; the browser then holds a
// cookie for this session only. Five wrong codes close it.
function startPairing(mode) {
  stopPairing();
  const code = String(nc.randomInt(100000, 1000000)),
    token = crypto.randomBytes(18).toString('hex');
  let bad = 0;
  const srv = http.createServer((req, res) => {
    const send = (c, body, type, extra) => {
      res.writeHead(
        c,
        Object.assign({ 'content-type': (type || 'text/html') + '; charset=utf-8', 'cache-control': 'no-store' }, extra || {})
      );
      res.end(body);
    };
    const lg = i18n.lang(req, ''),
      T = x => i18n.tr(lg, x),
      path = String(req.url || '').split('?')[0],
      authed = (req.headers.cookie || '').split(/;\s*/).indexOf('cytvm=' + token) >= 0,
      cookie = { 'set-cookie': 'cytvm=' + token + '; Path=/; HttpOnly; SameSite=Strict' };
    const readBody = cb => {
      let b = '';
      req.on('data', c => {
        b += c;
        if (b.length > 262144) req.destroy();
      });
      req.on('end', () => cb(b));
    };
    // open: this page is still the TV's one and has tries left. Asked again once a body has arrived: a request begun before the page
    // closed can finish long after it
    const open = () => !!pair && pair.srv === srv && bad < 5;
    const closed = () => send(410, 'closed', 'text/plain');
    const wrongCode = () => {
      // the answer goes out first; only this page is closed, not one started since
      if (++bad >= 5) setTimeout(() => pair && pair.srv === srv && stopPairing(), 100);
    };
    if (!open()) return closed();
    if (req.method === 'GET' && path === '/') {
      if (pair.mode === 'setup') return send(200, page('', false, lg));
      return authed ? send(200, manageUi.page(T, lg)) : send(200, manageUi.login(T, lg, ''));
    }
    if (req.method === 'POST' && path === '/login')
      return readBody(b => {
        if (!open()) return closed();
        if (new URLSearchParams(b).get('code') !== code) {
          wrongCode();
          return send(403, manageUi.login(T, lg, 'Wrong code.'));
        }
        send(303, '', 'text/plain', Object.assign({ location: '/' }, cookie));
      });
    if (req.method === 'POST' && path === '/set' && pair.mode === 'setup')
      return readBody(b => {
        if (!open() || pair.mode !== 'setup') return closed();
        const f = new URLSearchParams(b);
        if (f.get('code') !== code) {
          wrongCode();
          return send(403, page('Wrong code.', false, lg));
        }
        const r = settingsFrom({
          source: f.get('source'),
          server: f.get('server'),
          username: f.get('username'),
          password: f.get('password'),
          playlistUrl: f.get('playlist'),
          portal: f.get('portal'),
          mac: f.get('mac'),
          epgUrl: f.get('epg'),
        });
        if (r.error) return send(400, page(r.error, false, lg));
        settings = r.settings;
        writeJson(SETTINGS, settings);
        newSource();
        refresh(true);
        // the same session goes on to managing what shows, with the code already given
        pair.mode = 'manage';
        extendPairing(PAIR_MS, true);
        send(200, page('Saved. The TV is loading your channels now; you can close this page.', true, lg), '', cookie);
      });
    // the manage page's requests: the cookie of this session only
    if (path.indexOf('/m/') === 0) {
      if (!authed) return send(401, JSON.stringify({ error: 'closed' }), 'application/json');
      const ok = o => send(200, JSON.stringify(o), 'application/json');
      if (req.method === 'POST' && path === '/m/extend') return ok({ left: extendPairing(EXTEND_MS) });
      if (req.method === 'GET' && path === '/m/data')
        return manageData().then(
          d => ok(Object.assign({ left: pair ? pair.until - Date.now() : 0 }, d)),
          e => ok({ error: e.message })
        );
      if (req.method === 'GET' && path === '/m/group') return ok(manageGroup(new URL(req.url, 'http://x').searchParams.get('name') || ''));
      if (req.method === 'POST' && path === '/m/set')
        return readBody(b => {
          if (!open()) return closed();
          let o = null;
          try {
            o = JSON.parse(b);
          } catch (_) {}
          const done = r => (r ? send(400, JSON.stringify({ error: r }), 'application/json') : ok({ ok: true, rev: manage.rev }));
          const key = o && tmdbKeyOf(o.tmdb);
          if (!key) return done(manageSet(o));
          // a key TMDB refuses is not kept; when TMDB cannot be reached it is
          return tmdbGet('/configuration', null, key).then(
            () => done(manageSet({ tmdb: key })),
            e => done(e.status === 401 ? 'TMDB refuses this key.' : manageSet({ tmdb: key }))
          );
        });
    }
    send(404, page('Not found', false, lg));
  });
  srv.on('error', () => {
    if (pair && pair.srv === srv) pair = null;
  });
  srv.listen(PAIR_PORT, '0.0.0.0');
  pair = { code, srv, mode: mode === 'manage' ? 'manage' : 'setup', url: 'http://' + lanIp() + ':' + PAIR_PORT, until: 0, timer: 0 };
  extendPairing(PAIR_MS, true);
  return { url: pair.url, code, seconds: PAIR_MS / 1000, mode: pair.mode };
}
// from now (fresh) or added to what is left, never more than MAX_MS ahead; returns the time left
function extendPairing(ms, fresh) {
  if (!pair) return 0;
  const now = Date.now();
  pair.until = Math.min(now + MAX_MS, fresh ? now + ms : Math.max(pair.until, now) + ms);
  clearTimeout(pair.timer);
  pair.timer = setTimeout(stopPairing, pair.until - now);
  return pair.until - now;
}
function stopPairing() {
  if (pair) {
    clearTimeout(pair.timer);
    try {
      pair.srv.close();
    } catch (_) {}
    pair = null;
  }
}

// ---- what the manage page reads and changes ----
// every category with its number of channels and radio stations, whether it is hidden and whether it is new (not seen on this page
// before); the first visit counts everything as seen
async function manageData() {
  const pl = playlist || { groups: [], channels: [] };
  const seed = (kind, names) => {
    if (!manage[kind].known.length && names.length) {
      manage[kind].known = names.slice(0, 20000);
      saveManage();
    }
  };
  const count = {},
    radio = {};
  for (const c of pl.channels)
    for (const g of c.cats) {
      count[g] = (count[g] || 0) + 1;
      if (c.fl & FL_RADIO) radio[g] = (radio[g] || 0) + 1;
    }
  seed('live', pl.groups);
  const rank = {};
  manage.order.forEach((n, i) => (rank[n] = i));
  const gi = {};
  pl.groups.forEach((g, i) => (gi[g] = i));
  const r = g => (rank[g] === undefined ? 1e9 : rank[g]);
  const liveNames = pl.groups.slice().sort((a, b) => r(a) - r(b) || gi[a] - gi[b]);
  const rows = (kind, names, cnt, rad) => {
    const hid = hiddenTest(kind),
      known = new Set(manage[kind].known);
    const lock = new Set(manage[kind].lock);
    return names.map(n => [n, (cnt && cnt[n]) || 0, (rad && rad[n]) || 0, hid(n), !known.has(n), lock.has(n)]);
  };
  const byKey = {};
  shownPlaylist(pl).channels.forEach(c => (byKey[c.key] = c));
  const out = {
    startFav: manage.startFav,
    clean: manage.clean,
    favNum: manage.favNum,
    titles: pl.channels.filter(c => isTitle(c.name)).map(c => c.name), // what clean leaves out
    // the favourites that show, in their order: [key, name, logo, radio]
    favs: state.fav.filter(k => byKey[k]).map(k => [k, byKey[k].name, byKey[k].logo || '', !!(byKey[k].fl & FL_RADIO)]),
    pin: !!manage.pin,
    tmdb: !!manage.tmdb, // the key itself never leaves the TV
    lib: xtOn(),
    live: { autoHideNew: manage.live.autoHideNew, items: rows('live', liveNames, count, radio) },
  };
  const x = xtOn() && xtreamOf(settings.playlistUrl);
  for (const kind of ['movie', 'series']) {
    if (!x) {
      out[kind] = { error: 'Films and series need an Xtream Codes account.', items: [] };
      continue;
    }
    try {
      const names = (await libList(x, kind, '')).cats.map(c => c[1]);
      seed(kind, names);
      out[kind] = { autoHideNew: manage[kind].autoHideNew, items: rows(kind, names) };
    } catch (e) {
      out[kind] = { error: e.message, items: [] };
    }
  }
  return out;
}
// the channels of one category: [key, name, logo, hidden, favourite, radio]
function manageGroup(name) {
  const pl = playlist || { channels: [] },
    hideCh = new Set(manage.hideCh),
    fav = new Set(state.fav);
  return {
    channels: pl.channels
      .filter(c => c.cats.indexOf(name) >= 0)
      .slice(0, 3000)
      .map(c => [c.key, c.name, c.logo || '', hideCh.has(c.key), fav.has(c.key), !!(c.fl & FL_RADIO)]),
  };
}
// one change from the page; an error text, or '' when done
function manageSet(o) {
  if (!o || typeof o !== 'object') return 'bad request';
  const strs = a => Array.isArray(a) && a.every(x => typeof x === 'string' && x.length <= 300);
  if (typeof o.startFav === 'boolean') manage.startFav = o.startFav;
  else if (typeof o.clean === 'boolean') manage.clean = o.clean;
  else if (typeof o.favNum === 'boolean') manage.favNum = o.favNum;
  else if (strs(o.favOrder)) orderFavs(o.favOrder);
  else if (typeof o.tmdb === 'string') {
    if (o.tmdb && !tmdbKeyOf(o.tmdb)) return 'This is not a TMDB key.';
    manage.tmdb = tmdbKeyOf(o.tmdb);
    tmdbCache.clear();
    for (const k of Object.keys(libCache)) if (/:all/.test(k)) delete libCache[k];
  } else if (typeof o.pin === 'string') {
    // the count of wrong tries belongs to a PIN: it starts again when there was none (a count left from before must not lock the next one)
    if (o.pin === '' || !manage.pin) {
      pinTries.bad = 0;
      pinTries.until = 0;
    }
    if (o.pin === '') manage.pin = null;
    else if (/^\d{4}$/.test(o.pin)) {
      const salt = crypto.randomBytes(8).toString('hex');
      manage.pin = { salt, hash: pinHash(salt, o.pin) };
    } else return 'The PIN is four digits.';
  } else if (KINDS.indexOf(o.kind) >= 0 && strs(o.names) && typeof o.locked === 'boolean') {
    const m = manage[o.kind],
      set = new Set(o.names);
    m.lock = m.lock.filter(n => !set.has(n));
    if (o.locked) m.lock = m.lock.concat(o.names);
    m.lock = m.lock.slice(-20000);
  } else if (o.seen === true) {
    const pl = playlist || { groups: [] };
    manage.live.known = pl.groups.slice(0, 20000);
    for (const k of ['movie', 'series']) {
      const c = libCache[(k === 'series' ? 'series' : 'vod') + ':cats'];
      if (c) manage[k].known = c.v.cats.map(x => x[1]).slice(0, 20000);
    }
  } else if (strs(o.order)) manage.order = o.order.slice(0, 5000);
  else if (validKeyM(o.ch) && typeof o.hidden === 'boolean') {
    manage.hideCh = manage.hideCh.filter(k => k !== o.ch);
    if (o.hidden) manage.hideCh.push(o.ch);
    manage.hideCh = manage.hideCh.slice(-20000);
  } else if (validKeyM(o.fav) && typeof o.on === 'boolean') {
    changeState({ op: 'fav', key: o.fav, on: o.on });
  } else if (KINDS.indexOf(o.kind) >= 0 && typeof o.autoHideNew === 'boolean') manage[o.kind].autoHideNew = o.autoHideNew;
  else if (KINDS.indexOf(o.kind) >= 0 && strs(o.names) && typeof o.hidden === 'boolean') {
    const m = manage[o.kind],
      set = new Set(o.names),
      known = new Set(m.known);
    m.hide = m.hide.filter(n => !set.has(n));
    if (o.hidden) m.hide = m.hide.concat(o.names);
    m.hide = m.hide.slice(-20000);
    // a category chosen on the page is seen: with "new categories start hidden" it keeps the choice made here
    for (const n of o.names) if (!known.has(n)) m.known.push(n);
    m.known = m.known.slice(-20000);
  } else return 'bad request';
  saveManage();
  return '';
}

// the language of the TV page, for TMDB: 'fr' or 'fr-FR'
const langOf = q => (/^[a-z]{2}(-[A-Z]{2})?$/.test(q.get('lang') || '') ? q.get('lang') : '');
// ---- HTTP API (mounted under /api/live by the helper) ----
async function handle(req, res, u, body) {
  const json = (o, c) => {
    res.writeHead(c || 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(o));
  };
  const q = new URL(req.url, 'http://x').searchParams;
  if (u === '/api/live/status')
    return json({
      configured: !!settings.playlistUrl,
      channels: playlist ? playlist.channels.length : 0,
      epg: epg ? epg.count : 0,
      state: status.state,
      error: status.error,
      pairing: pair ? { url: pair.url, code: pair.code, mode: pair.mode, left: Math.max(0, pair.until - Date.now()) } : null,
      library: xtOn(),
      rev: manage.rev,
      source: settings.stalker ? 'stalker' : settings.playlistUrl ? (xtreamOf(settings.playlistUrl) ? 'xtream' : 'm3u') : '',
    });
  // films and series of an Xtream account: ?kind=movie|series, &cat=<category id> for its items, /info?kind=…&id=… for one of them
  // subtitles of the file playing: GET → {tracks: [{i, lang}], on}; POST {track} (-1: none); POST /watch when a film starts
  if (u === '/api/live/subtitles' && req.method === 'GET') return json(await subs.list());
  if (u === '/api/live/subtitles' && req.method === 'POST') {
    const b = await body(req);
    return json(await subs.set(b && b.track));
  }
  if (u === '/api/live/subtitles/watch' && req.method === 'POST') {
    subs.watch().catch(() => {});
    return json({ ok: true });
  }
  // the parental PIN typed on the TV: {pin} → {ok} or {error}
  if (u === '/api/live/pin' && req.method === 'POST') {
    const b = await body(req);
    return json(pinCheck(b && b.pin));
  }
  // Replay: ?key=<channel key> → {items: [start, end, title, description] newest first}; /play?key=…&start=…&end=… → {url}
  if (u === '/api/live/replay' || u === '/api/live/replay/play') {
    const x = xtOn() && xtreamOf(settings.playlistUrl),
      ch = playlist && playlist.channels.find(c => c.key === q.get('key')),
      id = ch && ch.cu ? xtStreamId(ch.url) : '';
    if (!x || !id) return json({ error: 'This channel has no replay.' }, 404);
    try {
      if (u === '/api/live/replay') return json({ items: await replayList(x, id, ch.cu) });
      const st = parseInt(q.get('start'), 10),
        en = parseInt(q.get('end'), 10),
        now = Math.floor(Date.now() / 1000);
      if (!(st > 0 && en > st && st < now && en - st <= 12 * 3600)) return json({ error: 'bad request' }, 400);
      return json({ url: xtTimeshift(x, id, st, en, await xtOffset(x)) });
    } catch (e) {
      return json({ error: e.message }, 502);
    }
  }
  if (u === '/api/live/search') return json(await guideSearch(String(q.get('q') || '').slice(0, 80), Math.floor(Date.now() / 1000)));
  if (u === '/api/live/lib/search') {
    const x = xtOn() && xtreamOf(settings.playlistUrl),
      qq = String(q.get('q') || '').slice(0, 80),
      person = String(q.get('person') || '').slice(0, 80);
    if (!x) return json({ error: 'films and series need an Xtream playlist address' }, 404);
    try {
      // the people with that name, or the films or series of one of them (?person=<TMDB id or name>)
      if (q.get('kind') === 'person') return json(await peopleSearch(x, qq, langOf(q), q.get('unlocked') === '1'));
      if (person)
        return json(await libByPerson(x, q.get('kind') === 'series' ? 'series' : 'movie', person, langOf(q), q.get('unlocked') === '1'));
      return json(await libSearch(x, q.get('kind') === 'series' ? 'series' : 'movie', qq, q.get('unlocked') === '1'));
    } catch (e) {
      return json({ error: e.message }, 502);
    }
  }
  if (u === '/api/live/lib' || u === '/api/live/lib/info' || u === '/api/live/lib/cast') {
    const x = xtOn() && xtreamOf(settings.playlistUrl),
      kind = q.get('kind') === 'series' ? 'series' : 'movie',
      id = q.get(u === '/api/live/lib' ? 'cat' : 'id') || '';
    if (!x) return json({ error: 'films and series need an Xtream playlist address' }, 404);
    if (id && !/^[\w.-]{1,40}$/.test(id)) return json({ error: 'bad request' }, 400);
    if (u !== '/api/live/lib' && !id) return json({ error: 'bad request' }, 400);
    try {
      if (u === '/api/live/lib' && !id) {
        // the categories the viewer did not hide on the phone page
        const all = await libList(x, kind, ''),
          hid = hiddenTest(kind);
        return json({ cats: all.cats.filter(c => !hid(c[1])) });
      }
      if (u === '/api/live/lib/cast') return json(await libCast(x, kind, id, String(q.get('name') || '').slice(0, 200), langOf(q)));
      return json(u === '/api/live/lib' ? await libList(x, kind, id) : await libInfo(x, kind, id));
    } catch (e) {
      return json({ error: e.message }, 502);
    }
  }
  if (u === '/api/live/channels') {
    if (settings.playlistUrl && (!playlist || playlist.v !== 2)) refresh(false);
    // [number, id, name, group, logo, url, key, country, language, quality, flags, categories, other streams as [url, quality]]
    const shown = playlist ? shownPlaylist(playlist) : null;
    return json(
      shown
        ? {
            lib: xtOn(),
            rev: manage.rev,
            startFav: manage.startFav,
            favNum: manage.favNum,
            locks: locksOf(),
            groups: shown.groups,
            channels: shown.channels.map(c => [
              c.num,
              guideId(c),
              c.name,
              c.group,
              c.logo,
              c.url,
              c.key || '',
              c.cc || '',
              c.lang || '',
              c.q || '',
              c.fl || 0,
              c.cats || [],
              (c.alt || []).map(a => [a.url, a.q || '']),
              '', // 13: the source's own channel number (the tuner add-on only)
              c.cu || 0, // 14: the days of Replay the server keeps (0: none)
            ]),
          }
        : { groups: [], channels: [] }
    );
  }
  if (u === '/api/live/epg') {
    // with from and to (seconds): every programme that is on between them, for the time grid
    const out = {},
      now = Math.floor(Date.now() / 1000),
      from = parseInt(q.get('from'), 10),
      to = parseInt(q.get('to'), 10),
      span = q.get('from') !== null || q.get('to') !== null;
    if (span && !(from > 0 && to > from && to - from <= 72 * 3600)) return json({ error: 'bad request' }, 400);
    for (const id of (q.get('ids') || '').split(',').filter(Boolean).slice(0, 60)) {
      const list = epg && epg.byId[id];
      if (!list) continue;
      if (span) {
        out[id] = { list: list.filter(p => p[1] > from && p[0] < to) };
        continue;
      }
      const i = list.findIndex(p => p[1] > now);
      if (i < 0) continue;
      if (q.get('full')) out[id] = { list: list.slice(i, i + 8) };
      else out[id] = { now: list[i][0] <= now ? list[i] : null, next: list[list[i][0] <= now ? i + 1 : i] || null };
    }
    return json(out);
  }
  if (u === '/api/live/state' && req.method === 'GET') {
    pruneState();
    return json(state);
  }
  if (u === '/api/live/state' && req.method === 'POST') {
    const b = await body(req);
    return changeState(b) ? json({ returnValue: true }) : json({ error: 'bad request' }, 400);
  }
  // a portal's channel: its stream address now, for the TV's player
  if (u === '/api/live/stalker/play') {
    const cmd = q.get('cmd') || '';
    if (!stalkerOn() || !cmd) return json({ error: 'no portal' }, 404);
    // only a command of a channel in the portal's list is passed on, never one made up by the caller
    // (the player also tries a command ending in .ts as .m3u8, see variantsFor in src/js/live.js)
    handOut(playlist);
    if (![cmd, cmd.replace(/\.m3u8$/, '.ts')].some(c => stkHanded.has(encodeURIComponent(c))))
      return json({ error: 'no such stream' }, 404);
    try {
      const to = await stkLink(settings.stalker, cmd);
      res.writeHead(302, { location: to, 'cache-control': 'no-store' });
      return res.end();
    } catch (e) {
      return json({ error: e.message }, 502);
    }
  }
  if (u === '/api/live/probe') {
    // ?key=<channel key>&i=<stream number, 0 is the main one>
    const ch = playlist && playlist.channels.find(c => c.key === q.get('key')),
      i = parseInt(q.get('i') || '0', 10) || 0;
    const url = ch && (i === 0 ? ch.url : (ch.alt[i - 1] || {}).url);
    if (!url) return json({ error: 'no such stream' }, 404);
    if (url.indexOf(STK_PLAY) === 0) {
      try {
        return json(await probeCached(await stkLink(settings.stalker, decodeURIComponent(url.slice(STK_PLAY.length)))));
      } catch (e) {
        return json({ reason: 'unreachable' });
      }
    }
    return json(await probeCached(url));
  }
  if (u === '/api/live/pair' && req.method === 'POST') return json(startPairing('setup'));
  // the phone page that manages what shows (needs a playlist)
  if (u === '/api/live/manage' && req.method === 'POST') {
    if (!settings.playlistUrl) return json({ error: 'Live TV is not set up' }, 409);
    // with a PIN set, the page that can remove the PIN and unlock categories asks for it too: the TV's keypad sends it along
    // (the manager app does not, and is told to use the TV)
    if (manage.pin) {
      const b = await body(req);
      if (!b || b.pin === undefined)
        return json({ error: 'A PIN is set: open this from Live TV on the TV (Yellow, Manage channels and VOD).' }, 403);
      const p = pinCheck(b.pin);
      if (!p.ok) return json(p, 403);
    }
    return json(startPairing('manage'));
  }
  if (u === '/api/live/refresh' && req.method === 'POST') {
    refresh(true);
    return json({ returnValue: true });
  }
  if (u === '/api/live/settings' && req.method === 'POST') {
    const b = await body(req);
    const r = settingsFrom(b && typeof b === 'object' ? b : {});
    if (r.error) return json({ error: b && b.source ? r.error : 'bad playlist address' }, 400);
    settings = r.settings;
    if (b.xtream === false) settings.xtream = false; // read the M3U even for an Xtream address (no films, series or API)
    writeJson(SETTINGS, settings);
    newSource();
    refresh(true);
    return json({ returnValue: true });
  }
  if (u === '/api/live/reset' && req.method === 'POST') {
    settings = {};
    newSource();
    stk = { key: '', ep: '', token: '', at: 0 };
    for (const f of [SETTINGS, PLAYLIST, EPG, STATE, MANAGE])
      try {
        fs.unlinkSync(f);
      } catch (_) {}
    state = { fav: [], recent: [], failed: {} };
    stopPairing();
    // what was hidden or ordered goes with the playlist; rev keeps counting so the TV reads its channels again
    manage = {
      rev: manage.rev + 1,
      hideCh: [],
      startFav: false,
      order: [],
      pin: null,
      live: { hide: [], known: [], autoHideNew: false, lock: [] },
      movie: { hide: [], known: [], autoHideNew: false, lock: [] },
      series: { hide: [], known: [], autoHideNew: false, lock: [] },
    };
    return json({ returnValue: true });
  }
  res.writeHead(404);
  res.end();
}

// the id the page asks the guide with: the playlist's own, or the guide channel found by name
const guideId = c => (epg && epg.byId && epg.byId[c.id] ? c.id : (epg && epg.map && epg.map[c.key]) || c.id);

// Is a guide still useful at this moment (seconds since 1970)? It must hold a programme that covers
// the time for at least one channel of the playlist (the id of the playlist, or the one found by name).
function epgCoversNow(e, pl, now) {
  if (!e || !e.byId || !pl || !pl.channels) return false;
  for (const c of pl.channels) {
    const id = e.byId[c.id] ? c.id : (e.map && e.map[c.key]) || c.id;
    const list = e.byId[id];
    if (!list) continue;
    const i = list.findIndex(p => p[1] > now);
    if (i >= 0 && list[i][0] <= now) return true;
  }
  return false;
}

// refresh once shortly after start (low priority), then twice a day
function start() {
  if (settings.playlistUrl) {
    setTimeout(() => {
      refresh(!epgCoversNow(epg, playlist, Math.floor(Date.now() / 1000)));
    }, 20000);
  }
  setInterval(() => refresh(false), 6 * 3600 * 1000).unref();
}

// ---- the tool for the voice assistant and MCP clients ("provides": ["tools"]): one tool with an action ----
// A stream address is never in an answer: it can hold the playlist's user name and password.
const TOOL = {
  name: 'iptv',
  description:
    "Live TV from the user's own playlist. action status: is it set up, how many channels; find_channel: channels by name or number (query); whats_on: the programme now and next (channel); schedule: the next programmes (channel); favourites: the favourite channels; set_favourite: add or remove one (channel, on); check_stream: does a channel's stream answer (channel); refresh: load the playlist and guide again.",
  inputSchema: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['status', 'find_channel', 'whats_on', 'schedule', 'favourites', 'set_favourite', 'check_stream', 'refresh'],
      },
      query: { type: 'string', description: 'for find_channel: words of the name, or a number' },
      channel: { type: 'string', description: 'a channel number (from find_channel) or its name' },
      on: { type: 'boolean', description: 'for set_favourite: true adds, false removes' },
    },
    required: ['action'],
  },
  group: 'Live TV', // the manager's Tools screen
  labels: {
    status: 'Is it set up',
    find_channel: 'Find a channel',
    whats_on: 'What is on now',
    schedule: 'The guide',
    favourites: 'The favourites',
    set_favourite: 'Add or remove a favourite',
    check_stream: 'Check a stream',
    refresh: 'Reload the playlist',
  },
};
const toolDone = v => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) }], isError: false });
const toolFail = m => ({ content: [{ type: 'text', text: String(m) }], isError: true });
const flat = s =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0590-\u05ff\u0600-\u06ff\u0400-\u04ff]+/g, ' ')
    .trim();
const shown = c => ({ number: c.num, name: c.name, group: c.group || '' });
// a channel by its number, its exact name, or words of its name
function channelOf(q) {
  const list = (playlist && playlist.channels) || [],
    s = String(q || '').trim();
  if (!s) return null;
  if (/^\d{1,5}$/.test(s)) return list.filter(c => String(c.num) === s)[0] || null;
  const f = flat(s);
  return list.filter(c => flat(c.name) === f)[0] || list.filter(c => flat(c.name).indexOf(f) >= 0)[0] || null;
}
const hhmm = t => {
  const d = new Date(t * 1000);
  return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
};
const programme = p => (p ? { from: hhmm(p[0]), to: hhmm(p[1]), title: p[2] } : null);
async function callTool(name, args) {
  if (name !== 'iptv') return toolFail('unknown tool: ' + name);
  const x = args && typeof args === 'object' ? args : {},
    a = String(x.action || '');
  if (a === 'status')
    return toolDone({
      configured: !!settings.playlistUrl,
      channels: playlist ? playlist.channels.length : 0,
      guide: !!(epg && epg.count),
      busy: status.state !== 'idle' ? status.state : '',
      error: status.error || '',
    });
  if (a === 'refresh') {
    if (!settings.playlistUrl) return toolFail('Live TV is not set up: add a playlist from Live TV > Settings on the TV');
    refresh(true);
    return toolDone({ refreshing: true, note: 'the playlist and the guide load in the background; status says when it is done' });
  }
  if (!settings.playlistUrl) return toolFail('Live TV is not set up: add a playlist from Live TV > Settings on the TV');
  if (!playlist) return toolFail('the playlist is still loading; try again in a moment');
  if (a === 'find_channel') {
    const s = String(x.query || '').trim();
    if (!s) return toolFail('find_channel needs a query');
    if (/^\d{1,5}$/.test(s)) {
      const c = channelOf(s);
      return toolDone(c ? [shown(c)] : []);
    }
    const f = flat(s);
    return toolDone(
      playlist.channels
        .filter(c => flat(c.name).indexOf(f) >= 0 || flat(c.group).indexOf(f) >= 0)
        .slice(0, 20)
        .map(shown)
    );
  }
  if (a === 'favourites') {
    pruneState();
    return toolDone(
      state.fav
        .map(k => playlist.channels.filter(c => c.key === k)[0])
        .filter(Boolean)
        .map(shown)
    );
  }
  const c = channelOf(x.channel);
  if (!c) return toolFail(x.channel ? 'no channel ' + String(x.channel).slice(0, 40) + '; find_channel finds one' : a + ' needs a channel');
  if (a === 'whats_on' || a === 'schedule') {
    const list = epg && epg.byId[guideId(c)],
      now = Math.floor(Date.now() / 1000);
    const i = list ? list.findIndex(p => p[1] > now) : -1;
    if (i < 0) return toolDone({ channel: shown(c), guide: 'no guide data for this channel' });
    if (a === 'schedule') return toolDone({ channel: shown(c), programmes: list.slice(i, i + 8).map(programme) });
    const on = list[i][0] <= now;
    return toolDone({ channel: shown(c), now: on ? programme(list[i]) : null, next: programme(list[on ? i + 1 : i]) });
  }
  if (a === 'set_favourite') {
    if (typeof x.on !== 'boolean') return toolFail('set_favourite needs on: true or false');
    changeState({ op: 'fav', key: c.key, on: x.on });
    return toolDone({ channel: shown(c), favourite: x.on });
  }
  if (a === 'check_stream') {
    const r = await probeCached(c.url);
    return toolDone({ channel: shown(c), works: r.reason === 'ok' || r.reason === 'slow', answer: r.reason });
  }
  return toolFail('action is status, find_channel, whats_on, schedule, favourites, set_favourite, check_stream or refresh');
}

// the add-on's ctx is not needed: this part keeps its own state (it was a part of the service before add-ons, and still answers /api/live/)
const create = (/** @type {any} */ _ctx) => ({ handle, start, tools: { list: () => [TOOL], call: callTool } });

module.exports = {
  create,
  handle,
  epgCoversNow,
  parseM3U,
  parseEpg,
  probe,
  derivedEpgUrl,
  nameKey,
  xtreamOf,
  xtM3U,
  settingsFrom,
  stalkerEndpoints,
  xtTimeshift,
  xtOffset,
  xtStreamId,
  xtEach,
  isTitle,
  manageSet,
  titleOf,
  setTmdb: u => (tmdbAt = u || TMDB),
};
