'use strict';
// Subtitles inside a film's file (an MKV's text tracks). The TV's player does not hand them to the page as text tracks, the way it hands
// over the audio languages: it draws them itself, on its own layer over the picture, when it is told to (com.webos.media selectTrack and
// setSubtitleEnable, for the pipeline of the film). The page asks here; this module finds the film's pipeline and passes the call on,
// as the launcher's app (the one that owns the video).
//
// The list of tracks comes from the pipeline's sourceInfo, read by subscribing while the film loads (watch()); a pipeline that is
// already playing no longer sends it, so the player's own log lines (handleSubtitleTrackInfo) are the second source.

const fs = require('fs');

const HOME = 'com.webos.app.home';
const MEDIA = 'luna://com.webos.media/';

// every subtitleTrackInfo array in a sourceInfo answer, as [{i, lang}]
function fromInfo(o) {
  let out = null;
  (function walk(x) {
    if (out || !x || typeof x !== 'object') return;
    if (Array.isArray(x.subtitleTrackInfo)) {
      out = x.subtitleTrackInfo.map((t, i) => ({ i, lang: String((t && (t.language || t.lang)) || '').slice(0, 8) }));
      return;
    }
    for (const k of Object.keys(x)) walk(x[k]);
  })(o);
  return out;
}
// the player's log lines for one pipeline: …"uid":"<id>"… handleSubtitleTrackInfo … trackNo[0] event[0|fr|0|…
function fromLog(text, id) {
  const seen = {},
    out = [];
  for (const line of String(text || '').split('\n')) {
    if (line.indexOf(id) < 0 || line.indexOf('handleSubtitleTrackInfo') < 0) continue;
    const m = /trackNo\[(\d+)\] event\[\d+\|([A-Za-z-]{0,8})\|/.exec(line);
    if (!m || seen[m[1]]) continue;
    seen[m[1]] = true;
    out.push({ i: +m[1], lang: m[2] });
  }
  return out.sort((a, b) => a.i - b.i);
}
// the last part of a file (the log is long; the film just started)
function tail(file, bytes) {
  try {
    const st = fs.statSync(file),
      n = Math.min(st.size, bytes),
      fd = fs.openSync(file, 'r'),
      buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, st.size - n);
    fs.closeSync(fd);
    return buf.toString('utf8');
  } catch (_) {
    return '';
  }
}

// deps: luna(uri, payload, opts) → answer, run(cmd, args, opts) → {out}, logFile, sleep(ms)
function create(deps) {
  const luna = deps.luna,
    run = deps.run,
    logFile = deps.logFile || '/var/log/messages',
    sleep = deps.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  const tracks = {}, // mediaId → [{i, lang}]
    on = {}; // mediaId → the track shown, -1 none
  // the launcher's media pipelines, oldest first. Another player of the TV can be open without saying whose it is, and come after the
  // film's: one without a name only counts when none has the launcher's
  async function medias() {
    const r = await luna(MEDIA + 'getActivePipelines', {});
    const list = Array.isArray(r) ? r : (r && (r.pipelines || r.list)) || [];
    const media = list.filter(p => p && p.type === 'media' && p.id),
      own = media.filter(p => p.appId === HOME);
    return (own.length ? own : media.filter(p => !p.appId)).map(p => p.id);
  }
  async function current() {
    const ids = await medias();
    return ids[ids.length - 1] || '';
  }
  // a film starts: the new pipeline is subscribed to at once, while it still sends its sourceInfo
  async function watch() {
    const before = new Set(await medias());
    for (let n = 0; n < 32; n++) {
      await sleep(250);
      const id = (await medias()).filter(x => !before.has(x)).pop();
      if (!id) continue;
      const r = await run(
        '/bin/sh',
        [
          '-c',
          'luna-send "$@" </dev/null',
          'sh',
          '-a',
          HOME,
          '-n',
          '8',
          '-w',
          '10000',
          MEDIA + 'subscribe',
          JSON.stringify({ mediaId: id, subscribe: true }),
        ],
        { timeout: 13000 }
      );
      for (const line of String((r && r.out) || '').split('\n')) {
        let o = null;
        try {
          o = JSON.parse(line);
        } catch (_) {}
        const t = fromInfo(o);
        if (t) {
          tracks[id] = t;
          break;
        }
      }
      return id;
    }
    return '';
  }
  async function list() {
    const id = await current();
    if (!id) return { tracks: [], on: -1 };
    if (!tracks[id] || !tracks[id].length) tracks[id] = fromLog(tail(logFile, 3 << 20), id);
    return { tracks: tracks[id], on: on[id] === undefined ? -1 : on[id] };
  }
  // track: an index from list(), or -1 for none
  async function set(track) {
    if (!(Number.isInteger(track) && track >= -1 && track < 32)) return { error: 'bad request' };
    const id = await current();
    if (!id) return { error: 'Nothing is playing.' };
    const opts = { appId: HOME };
    if (track >= 0) {
      const a = await luna(MEDIA + 'selectTrack', { mediaId: id, type: 'text', index: track }, opts);
      if (!a || a.returnValue === false) return { error: (a && a.errorText) || 'The player refused.' };
    }
    const b = await luna(MEDIA + 'setSubtitleEnable', { mediaId: id, enable: track >= 0 }, opts);
    if (!b || b.returnValue === false) return { error: (b && b.errorText) || 'The player refused.' };
    on[id] = track;
    return { ok: true, on: track };
  }
  return { watch, list, set };
}

module.exports = { create, fromInfo, fromLog };
