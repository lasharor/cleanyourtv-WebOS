// Live TV (helper/addons-bundled/iptv/service.js, the bundled add-on iptv): pairing from a phone, reading and parsing a playlist, what the viewer did, why a stream does not play, and a
// playlist read on a connection that drops.
const fs = require('fs'),
  path = require('path'),
  http = require('http');
const { root, ok, fake, serve, sleep, req, run } = require('./lib');
const nc = req('netcompat');
const live = require(path.join(root, 'helper', 'addons-bundled', 'iptv', 'service.js'));

// POST a form to a local address
const post = (url, body) =>
  new Promise((resolve, reject) => {
    let b = '';
    const rq = nc.request(
      http,
      url,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) },
        timeout: 4000,
      },
      r => {
        r.on('data', c => (b += c));
        r.on('end', () => resolve({ status: r.statusCode, body: b }));
      }
    );
    rq.on('error', reject);
    rq.end(body);
  });
const ask = async (u, method, body) => {
  const x = fake(u, method);
  await live.handle(x.req, x.res, u.split('?')[0], async () => body || {});
  return { code: x.res.code, j: x.res.out ? JSON.parse(x.res.out) : null };
};

run(async () => {
  // pairing end to end: code, form post, playlist fetch
  const pl = await serve((q, r) => r.end('#EXTM3U\n#EXTINF:-1 group-title="G",Chan A\nhttp://127.0.0.1:1/live/u/p/1.m3u8\n'));
  const pairInfo = (await ask('/api/live/pair', 'POST')).j;
  ok(/^\d{6}$/.test(String(pairInfo.code)) && /^http:\/\//.test(pairInfo.url), 'live pairing gives a 6 digit code and an address');
  const pairPort = new nc.URL(pairInfo.url).port;
  const form = code => 'code=' + code + '&epg=&playlist=' + encodeURIComponent(pl.url + '/pl.m3u');
  ok((await post('http://127.0.0.1:' + pairPort + '/set', form('000000'))).status === 403, 'a wrong code is refused');
  ok(
    (await post('http://127.0.0.1:' + pairPort + '/set', form(pairInfo.code))).status === 200,
    'the right code saves the playlist address'
  );
  let n = 0;
  for (let i = 0; i < 40 && !n; i++) {
    await sleep(150);
    n = ((await ask('/api/live/channels')).j.channels || []).length;
  }
  ok(n === 1, 'the playlist is fetched and parsed');
  pl.server.close();

  // playlist details: quality, country, language, flags, categories, merged streams
  const p = live.parseM3U(
    [
      '#EXTM3U',
      '#EXTINF:-1 tvg-id="CNN.us@SD" tvg-country="US" tvg-language="English" group-title="News;World",CNN (480p)',
      'http://h/a1.m3u8',
      '#EXTINF:-1 tvg-id="CNN.us@HD" group-title="News;World",CNN HD',
      'http://h/a2.m3u8',
      '#EXTINF:-1 tvg-id="Foo.nl" group-title="Kids",Foo [Geo-blocked]',
      'http://h/b.m3u8',
      '#EXTGRP:Sport',
      '#EXTINF:-1,Bar 4K [Not 24/7]',
      '#EXTVLCOPT:http-user-agent=X',
      'http://h/c.m3u8|User-Agent=Y',
      '#EXTINF:-1,#### SEPARATOR ####',
      'http://h/x',
      '#EXTINF:-1 tvg-id="" group-title="",Same',
      'http://h/d.m3u8',
      '#EXTINF:-1 tvg-id="" group-title="",Same',
      'http://h/e.m3u8',
    ].join('\n')
  );
  const cnn = p.channels[0],
    foo = p.channels[1],
    bar = p.channels[2];
  ok(
    p.v === 2 && p.channels.length === 5 && p.channels.map(c => c.num).join() === '1,2,3,4,5',
    'playlist: five channels, separators skipped, numbers in order'
  );
  ok(
    cnn.alt.length === 1 && cnn.alt[0].url === 'http://h/a2.m3u8' && cnn.alt[0].q === 'HD' && cnn.q === 'SD',
    'playlist: the same channel id with @SD/@HD is one channel with another stream'
  );
  ok(
    cnn.cc === 'US' && cnn.lang === 'English' && cnn.cats.join() === 'News,World' && p.groups.join() === 'News,World,Kids,Sport',
    'playlist: country, language and several categories'
  );
  ok(
    foo.fl === 1 && foo.cc === 'NL' && bar.fl === 6 && bar.q === '4K' && bar.group === 'Sport',
    'playlist: geo-blocked, part-time and header markers, quality, #EXTGRP'
  );
  ok(new Set(p.channels.map(c => c.key)).size === 5 && /^[0-9a-f]{10}$/.test(cnn.key), 'playlist: every channel has its own key');

  // what the viewer did is kept in the service
  const st = async b => (await ask('/api/live/state', 'POST', b)).code;
  const k1 = 'abcdef0123',
    k2 = 'abcdef0124';
  for (const b of [
    { op: 'fav', key: k1, on: true },
    { op: 'fav', key: k2, on: true },
    { op: 'fav', key: k1, on: false },
    { op: 'recent', key: k1 },
    { op: 'recent', key: k2 },
    { op: 'recent', key: k1 },
    { op: 'failed', key: k2, on: true },
  ])
    await st(b);
  let sv = (await ask('/api/live/state')).j;
  ok(
    sv.fav.join() === k2 && sv.recent.join() === k1 + ',' + k2 && !!sv.failed[k2],
    'state: favourites, recents (newest first) and failed channels'
  );
  ok(
    (await st({ op: 'fav', key: '../x', on: true })) === 400 && (await st({ op: 'nope', key: k1 })) === 400,
    'state: bad keys and operations are refused'
  );
  for (let i = 0; i < 40; i++) await st({ op: 'recent', key: ('0000000000' + i.toString(16)).slice(-10) });
  sv = (await ask('/api/live/state')).j;
  ok(sv.recent.length === 30, 'state: recents are capped');
  await sleep(1300);
  ok(
    JSON.parse(fs.readFileSync(path.join(process.env.CYTV_LIVE_DIR, 'state.json'), 'utf8')).fav.join() === k2,
    'state: written to the live folder'
  );

  // why a stream does not play
  const big = Buffer.alloc(9000, 1);
  const ps = await serve((q, r) => {
    const t = (c, type, body) => {
      r.writeHead(c, type ? { 'content-type': type } : {});
      r.end(body || '');
    };
    if (q.url === '/hls.m3u8') return t(200, 'application/vnd.apple.mpegurl', '#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:10,\nseg.ts\n');
    if (q.url === '/drm.m3u8')
      return t(
        200,
        'application/x-mpegurl',
        '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:10,\nseg.ts\n'
      );
    if (q.url === '/page') return t(200, 'text/html', '<!doctype html><title>login</title>');
    if (q.url === '/go') {
      r.writeHead(302, { location: '/ok.ts' });
      return r.end();
    }
    if (q.url === '/forbidden') return t(403);
    if (q.url === '/missing') return t(404);
    if (q.url === '/boom') return t(502);
    t(200, 'video/mp2t', big);
  });
  const why = async u => (await live.probe(u)).reason;
  const got = [];
  for (const u of ['/ok.ts', '/hls.m3u8', '/drm.m3u8', '/page', '/go', '/forbidden', '/missing', '/boom']) got.push(await why(ps.url + u));
  got.push(await why('http://127.0.0.1:1/x'));
  ok(
    got.join() === 'ok,ok,drm,notvideo,ok,refused,gone,server,unreachable',
    'probe: ok, ok, drm, not a video, redirect followed, refused, gone, server error, unreachable (' + got.join() + ')'
  );
  ok((await ask('/api/live/probe?key=zzzzzzzzzz&i=0')).code === 404, 'probe: only streams of the playlist are asked about');
  ps.server.close();
  await ask('/api/live/reset', 'POST');

  // the guide (issue 13): XMLTV with start/stop before channel, a .gz file, guide channels found by name, and the Xtream fallback
  {
    const stamp = sec => {
      const d = new Date(sec * 1000),
        z = n => String(n).padStart(2, '0');
      return (
        d.getUTCFullYear() +
        z(d.getUTCMonth() + 1) +
        z(d.getUTCDate()) +
        z(d.getUTCHours()) +
        z(d.getUTCMinutes()) +
        z(d.getUTCSeconds()) +
        ' +0000'
      );
    };
    const nowS = Math.floor(Date.now() / 1000);
    const prog = (id, a, b, title) =>
      '  <programme start="' +
      stamp(nowS + a) +
      '" stop="' +
      stamp(nowS + b) +
      '" channel="' +
      id +
      '">\n    <title lang="pl">' +
      title +
      '</title>\n    <desc lang="pl">About ' +
      title +
      '</desc>\n  </programme>\n';
    const xml =
      '<?xml version="1.0" encoding="utf-8"?>\n<tv generator-info-name="made up">\n  <channel id="TVP 1">\n    <display-name lang="pl">TVP 1</display-name>\n    <display-name lang="pl">PL: TVP 1 HD</display-name>\n    <icon src="http://x/logo.png" />\n  </channel>\n  <channel id="Polsat.pl"><display-name>Polsat</display-name></channel>\n  <channel id="tvn.pl">\n    <display-name>TVN HD</display-name>\n  </channel>\n  <channel id="Other">\n    <display-name>Nobody watches this</display-name>\n  </channel>\n' +
      prog('TVP 1', -600, 1800, 'Wiadomosci') +
      prog('TVP 1', 1800, 3600, 'Pogoda') +
      prog('Polsat.pl', -300, 900, 'Fakty') +
      '  <programme channel="tvn.pl" start="' +
      stamp(nowS - 100) +
      '" stop="' +
      stamp(nowS + 900) +
      '"><title>Uwaga</title></programme>\n' +
      prog('Other', -100, 900, 'Unwanted') +
      '</tv>\n';
    const m3u =
      '#EXTM3U\n#EXTINF:-1 tvg-id="TVP1.pl" group-title="PL",PL: TVP 1 FHD\nhttp://127.0.0.1:1/a\n#EXTINF:-1 tvg-id="Polsat.pl" group-title="PL",Polsat\nhttp://127.0.0.1:1/b\n#EXTINF:-1 group-title="PL",TVN\nhttp://127.0.0.1:1/c\n#EXTINF:-1 group-title="PL",No guide for this\nhttp://127.0.0.1:1/d\n';
    const gzs = http.createServer((q, r) => {
      if (q.url === '/pl.m3u') return r.end(m3u);
      if (q.url === '/guide.xml') {
        r.writeHead(200, { 'content-type': 'text/xml' });
        return r.end(xml);
      }
      if (q.url === '/guide-oneline.xml') {
        r.writeHead(200, { 'content-type': 'application/xml' });
        return r.end(xml.replace(/\n\s*/g, '')); // Tunarr's layout: the whole guide on one line
      }
      if (q.url === '/guide.xml.gz') {
        r.writeHead(200, { 'content-type': 'application/gzip' });
        return r.end(require('zlib').gzipSync(Buffer.from(xml)));
      }
      if (q.url.indexOf('/xmltv.php') === 0) {
        r.writeHead(200, { 'content-type': 'text/xml', 'x-query': q.url });
        return r.end(xml);
      }
      if (q.url.indexOf('/get.php') === 0) return r.end(m3u);
      r.writeHead(404);
      r.end();
    });
    await new Promise(r => gzs.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + gzs.address().port,
      lv = live;
    const lcall = async (u, method, b) => {
      const x = fake(u, method);
      await lv.handle(x.req, x.res, u.split('?')[0], async () => b || {});
      return JSON.parse(x.res.out || '{}');
    };
    const settle = async () => {
      let st;
      for (let i = 0; i < 60; i++) {
        await new Promise(r => setTimeout(r, 100));
        st = await lcall('/api/live/status');
        if (st.state === 'idle' && st.channels && (st.epg || st.error)) break;
      }
      return st;
    };
    const guideFor = async () => {
      const ch = (await lcall('/api/live/channels')).channels,
        ids = ch.map(c => c[1]);
      return { ids, epg: await lcall('/api/live/epg?ids=' + encodeURIComponent(ids.join(','))) };
    };
    for (const [label, guideUrl] of [
      ['standard attribute order', base + '/guide.xml'],
      ['a .gz file without Content-Encoding', base + '/guide.xml.gz'],
      ['the whole guide on one line (Tunarr)', base + '/guide-oneline.xml'],
    ]) {
      await lcall('/api/live/reset', 'POST');
      await lcall('/api/live/settings', 'POST', { playlistUrl: base + '/pl.m3u', epgUrl: guideUrl });
      const st = await settle(),
        g = await guideFor();
      ok(st.epg === 4, 'guide, ' + label + ': four programmes kept (' + st.epg + ', error "' + st.error + '")');
      ok(
        g.epg['TVP 1'] && g.epg['TVP 1'].now && g.epg['TVP 1'].now[2] === 'Wiadomosci' && g.epg['TVP 1'].next[2] === 'Pogoda',
        'guide, ' + label + ': a channel whose tvg-id differs is found by its name, now and next'
      );
      ok(g.epg['Polsat.pl'] && g.epg['Polsat.pl'].now[2] === 'Fakty', 'guide, ' + label + ': a channel found by its tvg-id');
      ok(
        g.epg['tvn.pl'] && g.epg['tvn.pl'].now[2] === 'Uwaga',
        'guide, ' + label + ': a channel without tvg-id is found by name; a programme on one line works'
      );
      ok(!g.epg.Other && !g.epg['Nobody watches this'], 'guide, ' + label + ': channels nobody lists are left out');
    }
    {
      // text cut between two chunks, entities, a description with a line break, a programme without content, a channel on its own
      const feed = text => {
        const pt = new (require('stream').PassThrough)(),
          b = Buffer.from(text, 'utf8');
        for (let i = 0; i < b.length; i += 7) pt.write(b.slice(i, i + 7));
        pt.end();
        return pt;
      };
      const at = m => stamp(nowS + m);
      const g = await lv.parseEpg(
        feed(
          '<tv><channel id="A.tv"><display-name>A</display-name></channel><channel id="B.tv"/>' +
            '<programme start="' +
            at(-30) +
            '" stop="' +
            at(30) +
            '" channel="A.tv"><title>Caf\u00e9 &amp; Co &#233;</title><desc>It&#39;s\nthe news</desc></programme>' +
            '<programme start="' +
            at(30) +
            '" stop="' +
            at(60) +
            '" channel="B.tv"/>' +
            '<programme start="' +
            at(-9000) +
            '" stop="' +
            at(-8000) +
            '" channel="A.tv"><title>Old</title></programme></tv>'
        ),
        [{ id: 'A.tv', name: 'A', key: 'a' }]
      );
      const a = g.byId['A.tv'] || [];
      ok(
        g.count === 1 && a[0][2] === 'Caf\u00e9 & Co \u00e9' && a[0][3] === "It's\nthe news",
        'guide: text cut between chunks, entities and a line break in a description are kept; empty and old programmes are left out'
      );
    }
    ok(
      lv.nameKey('PL: TVP 1 HD') === lv.nameKey('TVP1') &&
        lv.nameKey('NL|RTL 4 FHD') === lv.nameKey('RTL 4') &&
        lv.nameKey('Café Ünï') === 'cafeuni' &&
        lv.nameKey('ARD') !== lv.nameKey('ZDF'),
      'channel names are compared without country code, quality words, accents and punctuation'
    );
    ok(
      lv.derivedEpgUrl('http://h.example:8080/get.php?username=u&password=p%26q&type=m3u_plus&output=ts') ===
        'http://h.example:8080/xmltv.php?username=u&password=p%26q' &&
        lv.derivedEpgUrl('http://h.example/list.m3u') === '' &&
        lv.derivedEpgUrl('not a url') === '',
      "an Xtream playlist address gives the provider's guide address"
    );
    await lcall('/api/live/reset', 'POST');
    await lcall('/api/live/settings', 'POST', { playlistUrl: base + '/get.php?username=u&password=p&type=m3u_plus' });
    const st2 = await settle();
    ok(
      st2.epg === 4,
      "an empty guide address on an Xtream playlist uses the provider's xmltv.php (" + st2.epg + ', error "' + st2.error + '")'
    );
    // ---- the tool (wave 2): Live TV for the voice assistant and AI agents ----
    {
      const T = lv.create({}).tools;
      const tc = async args => {
        const r = await T.call('iptv', args);
        return {
          err: r.isError,
          text: r.content[0].text,
          v: (() => {
            try {
              return JSON.parse(r.content[0].text);
            } catch (_) {
              return null;
            }
          })(),
        };
      };
      ok(T.list().length === 1 && T.list()[0].name === 'iptv', 'one tool, iptv');
      let r = await tc({ action: 'status' });
      ok(!r.err && r.v.configured === true && r.v.channels === 4 && r.v.guide === true, 'status: set up, 4 channels, a guide');
      r = await tc({ action: 'find_channel', query: 'polsat' });
      ok(!r.err && r.v.length === 1 && r.v[0].name === 'Polsat' && typeof r.v[0].number === 'number', 'find_channel by name');
      r = await tc({ action: 'find_channel', query: String(r.v[0].number) });
      ok(r.v.length === 1 && r.v[0].name === 'Polsat', 'find_channel by number');
      r = await tc({ action: 'whats_on', channel: 'TVN' });
      ok(!r.err && r.v.now && r.v.now.title === 'Uwaga' && /^\d\d:\d\d$/.test(r.v.now.from), 'whats_on: the programme now, with its times');
      r = await tc({ action: 'schedule', channel: 'TVN' });
      ok(!r.err && Array.isArray(r.v.programmes) && r.v.programmes[0].title === 'Uwaga', 'schedule: the next programmes');
      r = await tc({ action: 'whats_on', channel: 'No guide for this' });
      ok(!r.err && /no guide/.test(r.v.guide), 'a channel without guide data says so');
      r = await tc({ action: 'set_favourite', channel: 'Polsat', on: true });
      ok(!r.err && r.v.favourite === true, 'set_favourite adds');
      r = await tc({ action: 'favourites' });
      ok(r.v.length === 1 && r.v[0].name === 'Polsat', 'favourites lists it');
      await tc({ action: 'set_favourite', channel: 'Polsat', on: false });
      ok((await tc({ action: 'favourites' })).v.length === 0, 'and set_favourite removes it');
      r = await tc({ action: 'set_favourite', channel: 'Polsat' });
      ok(r.err, 'set_favourite needs on');
      r = await tc({ action: 'check_stream', channel: 'Polsat' });
      ok(!r.err && r.v.works === false && r.v.answer === 'unreachable', 'check_stream: a stream that does not answer');
      r = await tc({ action: 'whats_on', channel: 'Nope TV' });
      ok(r.err && /no channel/.test(r.text), 'an unknown channel says so');
      let all = '';
      for (const a of ['status', 'favourites']) all += (await tc({ action: a })).text;
      for (const q of ['p', 'tvn', '1']) all += (await tc({ action: 'find_channel', query: q })).text;
      for (const a of ['whats_on', 'schedule', 'check_stream']) all += (await tc({ action: a, channel: 'Polsat' })).text;
      ok(
        all.indexOf('127.0.0.1') < 0 && all.indexOf('password') < 0 && all.indexOf('http') < 0,
        'no answer holds a stream or playlist address'
      );
    }
    await lcall('/api/live/reset', 'POST');
    gzs.close();
  }
  // the launcher plays an Xtream .ts link as a plain src first; the typed HLS tries are fallbacks (issues 9 and 13)
  {
    const src = fs.readFileSync(path.join(root, 'helper', 'addons-bundled', 'iptv', 'src', 'js', 'live.js'), 'utf8');
    const at = src.indexOf('function variantsFor(url) {');
    let i = src.indexOf('{', at),
      depth = 0,
      end = -1;
    for (; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) {
        end = i + 1;
        break;
      }
    }
    const vfn = new Function('return ' + src.slice(at, end))();
    // the guide opens on the tab the channel was chosen from, not on the channel's category
    const gat = src.indexOf('function guideTab(');
    const gfn = new Function('return ' + src.slice(gat, src.indexOf('\n  }\n', gat) + 4))();
    const gs = ['News', 'Sport'],
      ch = { cats: ['Sport'] },
      all = () => true;
    ok(
      gfn('0', gs, ch, all) === 0 && gfn('g:News', gs, ch, all) === 3 && gfn('2', gs, ch, all) === 2,
      'Live TV guide: a channel chosen from All channels (or another tab) opens the guide on that tab again'
    );
    ok(
      gfn('', gs, ch, all) === 4 &&
        gfn('1', gs, ch, g => g !== 1) === 4 &&
        gfn('g:Gone', gs, ch, all) === 4 &&
        gfn('', gs, { cats: [] }, all) === 0,
      "Live TV guide: with no remembered tab, or one that no longer holds the channel, it opens on the channel's category"
    );
    // audio and subtitle tracks are named by their language; container handler names say nothing
    const tat = src.indexOf('function trackName(');
    const tfn = new Function('document', 'return ' + src.slice(tat, src.indexOf('\n  }\n', tat) + 4))({ documentElement: { lang: 'en' } });
    ok(
      /^English/.test(tfn({ language: 'eng', label: 'SoundHandler' }, 0, 'Track')) &&
        tfn({ language: 'und', label: '' }, 1, 'Track') === 'Track 2' &&
        tfn({ language: '', label: 'Director commentary' }, 0, 'Track') === 'Director commentary' &&
        /^French \(VF\)$/.test(tfn({ language: 'fr', label: 'VF' }, 0, 'Track')),
      'Live TV player: audio and subtitle tracks show their language, a useful label beside it, and "Track n" when neither is known'
    );
    const tsv = vfn('http://h/live/u/p/12.ts');
    ok(
      tsv.length === 3 &&
        tsv[0].src === 'http://h/live/u/p/12.ts' &&
        tsv[0].type === '' &&
        /12\.m3u8$/.test(tsv[1].src) &&
        tsv[2].type === 'application/x-mpegURL',
      "launcher: an Xtream .ts link starts as a plain src, then the provider's HLS, then the typed .ts"
    );
    ok(
      vfn('http://h/a.m3u8').length === 1 &&
        vfn('http://h/stream').length === 2 &&
        vfn('http://h/stream')[0].type === '' &&
        vfn('http://h/stream')[1].type === 'application/x-mpegURL',
      'launcher: other addresses (often without an extension) start as a plain src, HLS is the fallback (issue 13)'
    );
    ok(
      /addEventListener\(\s*'error',\s*function \(e\) \{\s*if \(e\.target === v \|\| e\.target\.parentNode === v\) onError\(\);\s*\},\s*true\s*\)/.test(
        src
      ),
      'launcher: a failing <source> is noticed at once (capture phase)'
    );
  }

  // a guide that has run out while the TV was off is noticed at start (it is then loaded again)
  {
    const now = 1000000,
      pl = {
        channels: [
          { id: 'a', key: 'ka' },
          { id: 'b', key: 'kb' },
        ],
      },
      g = byId => ({ v: 5, byId, map: { kb: 'guide-b' } });
    ok(!live.epgCoversNow(null, pl, now) && !live.epgCoversNow(g({}), null, now), 'a missing guide or playlist covers nothing');
    ok(!live.epgCoversNow(g({ a: [[now - 7200, now - 3600, 'Old']] }), pl, now), 'a guide that ended before now is stale');
    ok(!live.epgCoversNow(g({ a: [[now + 60, now + 600, 'Later']] }), pl, now), 'a guide that starts after now is stale');
    ok(live.epgCoversNow(g({ a: [[now - 60, now + 600, 'Now']] }), pl, now), 'a programme on now keeps the guide');
    ok(
      live.epgCoversNow(g({ a: [[now - 7200, now - 3600, 'Old']], 'guide-b': [[now - 5, now + 5, 'Now']] }), pl, now),
      'a channel found by name counts'
    );
    ok(
      !live.epgCoversNow(g({ other: [[now - 60, now + 600, 'Nobody']] }), pl, now),
      'a programme of a channel nobody lists does not count'
    );
  }

  // an Xtream account: live channels and radio from player_api.php instead of the M3U, films and series a level at a time, and the M3U
  // again when the API does not answer
  {
    const J = {
      get_live_categories: [
        { category_id: '1', category_name: 'News' },
        { category_id: '2', category_name: 'Music' },
      ],
      get_live_streams: [
        { num: 2, name: 'Radio One', stream_type: 'radio_streams', stream_id: 20, stream_icon: '', epg_channel_id: '', category_id: '2' },
        {
          num: 1,
          name: 'News "24"',
          stream_type: 'live',
          stream_id: 10,
          stream_icon: 'http://i/x.png',
          epg_channel_id: 'News24.be',
          category_id: '1',
          tv_archive: 1,
          tv_archive_duration: '3',
        },
      ],
      get_vod_categories: [{ category_id: '7', category_name: 'Action' }],
      get_vod_streams: [
        { stream_id: 100, name: 'Film (2020)', stream_icon: 'c.jpg', rating: '7.25', container_extension: 'mkv', category_id: '7' },
      ],
      get_vod_info: { info: { plot: 'A plot', genre: 'Action', releasedate: '2020-05-01', duration: '01:50:00', movie_image: 'p.jpg' } },
      get_series_categories: [{ category_id: '9', category_name: 'Drama' }],
      get_series: [{ series_id: 5, name: 'Show', cover: 's.jpg', rating: '8', releaseDate: '2019-01-01' }],
      get_series_info: {
        info: { plot: 'Show plot' },
        episodes: {
          2: [{ id: '502', episode_num: 1, title: 'Two-one', container_extension: 'mp4', season: 2, info: { duration: '00:40:00' } }],
          1: [{ id: '501', episode_num: 1, title: 'One-one', container_extension: 'mp4', season: 1 }],
        },
      },
    };
    // Replay: the server's clock (an hour ahead of UTC) and the past programmes of channel 10
    const nowS = Math.floor(Date.now() / 1000),
      b64 = t => Buffer.from(t).toString('base64'),
      ahead = new Date((nowS + 3600) * 1000).toISOString().replace('T', ' ').slice(0, 19);
    J.null = { server_info: { time_now: ahead, timestamp_now: nowS } };
    J.get_simple_data_table = {
      epg_listings: [
        {
          title: b64('Morning news'),
          description: b64('The day'),
          start_timestamp: nowS - 7200,
          stop_timestamp: nowS - 3600,
          has_archive: 1,
        },
        { title: b64('Old show'), description: '', start_timestamp: nowS - 3600, stop_timestamp: nowS - 1800, has_archive: 1 },
        { title: b64('Not kept'), description: '', start_timestamp: nowS - 1800, stop_timestamp: nowS - 600, has_archive: 0 },
        { title: b64('Later'), description: '', start_timestamp: nowS + 600, stop_timestamp: nowS + 1800, has_archive: 0 },
      ],
    };
    const hits = { m3u: 0, api: [] };
    let apiUp = true;
    const xs = await serve((q, r) => {
      const u = new nc.URL(q.url, 'http://x');
      if (u.pathname === '/get.php') {
        hits.m3u++;
        return r.end('#EXTM3U\n#EXTINF:-1 group-title="G",From M3U\nhttp://127.0.0.1:1/live/u/p/1.ts\n');
      }
      if (u.pathname === '/player_api.php' && apiUp && u.searchParams.get('username') === 'u' && u.searchParams.get('password') === 'p&q') {
        const a = u.searchParams.get('action');
        hits.api.push(a + (u.searchParams.get('category_id') ? ':' + u.searchParams.get('category_id') : ''));
        r.setHeader('content-type', 'application/json');
        return r.end(JSON.stringify(J[a] || []));
      }
      r.writeHead(404);
      r.end();
    });
    const xurl = xs.url + '/get.php?username=u&password=p%26q&type=m3u_plus&output=ts';
    ok(
      JSON.stringify(live.xtreamOf(xurl)) === JSON.stringify({ base: xs.url + '/', user: 'u', pass: 'p&q', ext: 'ts' }) &&
        live.xtreamOf('http://h/get.php?username=u&password=p&output=m3u8').ext === 'm3u8' &&
        live.xtreamOf('http://h/list.m3u') === null &&
        live.xtreamOf('http://h/get.php?username=u') === null,
      'an Xtream playlist address gives the account: server, user name, password, stream type'
    );
    const chansOf = async () => {
      let c = [];
      for (let i = 0; i < 40 && !c.length; i++) {
        await sleep(100);
        c = (await ask('/api/live/channels')).j.channels || [];
      }
      return c;
    };
    await ask('/api/live/reset', 'POST');
    await ask('/api/live/settings', 'POST', { playlistUrl: xurl, epgUrl: 'http://127.0.0.1:1/none.xml' });
    const xc = await chansOf(),
      xj = (await ask('/api/live/channels')).j;
    ok(
      xc.length === 2 &&
        hits.m3u === 0 &&
        xc[0][2] === 'News "24"' &&
        xc[0][3] === 'News' &&
        xc[0][1] === 'News24.be' &&
        xc[0][4] === 'http://i/x.png' &&
        xc[0][5] === xs.url + '/live/u/p%26q/10.ts' &&
        xc[1][2] === 'Radio One' &&
        xc[1][10] === 8 &&
        !(xc[0][10] & 8) &&
        xj.lib === true &&
        (await ask('/api/live/status')).j.library === true,
      'Xtream: the live channels come from the API (not the M3U), in the order of the categories, with radio marked as radio'
    );
    const same = live.parseM3U(
      '#EXTM3U\n#EXTINF:-1 tvg-id="News24.be" tvg-logo="http://i/x.png" group-title="News",News "24"\n' + xs.url + '/live/u/p%26q/10.ts\n'
    );
    ok(same.channels[0].key === xc[0][6], 'Xtream: a channel keeps the key it has in the M3U, so favourites and recents stay');
    ok(
      live
        .parseM3U('#EXTM3U\n#EXTINF:-1 radio="true" group-title="R",FM\nhttp://h/fm\n#EXTINF:-1,TV\nhttp://h/tv\n')
        .channels.map(c => c.fl & 8)
        .join() === '8,0',
      'a playlist station marked radio="true" is radio'
    );
    let r = await ask('/api/live/lib?kind=movie');
    ok(r.code === 200 && JSON.stringify(r.j.cats) === '[["7","Action"]]', 'films: the categories');
    r = await ask('/api/live/lib?kind=movie&cat=7');
    const film = r.j.items && r.j.items[0];
    ok(
      film &&
        film[0] === '100' &&
        film[1] === 'Film (2020)' &&
        film[3] === '7.3' &&
        film[4] === '2020' &&
        film[5] === xs.url + '/movie/u/p%26q/100.mkv',
      "films: a category's films with rating, year and the stream address"
    );
    r = await ask('/api/live/lib/info?kind=movie&id=100');
    ok(r.j.plot === 'A plot' && r.j.genre === 'Action' && r.j.year === '2020' && r.j.cover === 'p.jpg', "films: one film's details");
    r = await ask('/api/live/lib?kind=series&cat=9');
    ok(
      r.j.items && r.j.items[0][0] === '5' && r.j.items[0][4] === '2019' && r.j.items[0][5] === '',
      "series: a category's series, opened later"
    );
    r = await ask('/api/live/lib/info?kind=series&id=5');
    ok(
      r.j.plot === 'Show plot' &&
        r.j.episodes.length === 2 &&
        r.j.episodes[0][0] === 1 &&
        r.j.episodes[0][3] === xs.url + '/series/u/p%26q/501.mp4' &&
        r.j.episodes[1][5] === '00:40:00',
      'series: the episodes in order of season and number, each with its stream address'
    );
    const before = hits.api.length;
    await ask('/api/live/lib?kind=movie&cat=7');
    ok(hits.api.length === before, 'films and series are kept a while: the same category is not asked again');
    ok(
      (await ask('/api/live/lib?kind=movie&cat=../x')).code === 400 && (await ask('/api/live/lib/info?kind=movie')).code === 400,
      'a bad category or id is refused'
    );
    // the guide's search "everywhere": every film and series of the account, without case or accents
    r = await ask('/api/live/lib/search?kind=movie&q=FÏLM 2020');
    ok(
      r.j.items.length === 1 && r.j.items[0][1] === 'Film (2020)' && r.j.items[0][5] === xs.url + '/movie/u/p%26q/100.mkv',
      'search: a film by words of its name, any case or accent, with its stream address'
    );
    ok(
      (await ask('/api/live/lib/search?kind=movie&q=nope')).j.items.length === 0 &&
        (await ask('/api/live/lib/search?kind=series&q=show')).j.items[0][0] === '5' &&
        (await ask('/api/live/lib/search?kind=movie&q=')).j.items.length === 0,
      'search: nothing for other words or an empty search; series too'
    );
    // Replay: a channel the server keeps (tv_archive) says how many days; its past programmes, newest first; the address of one
    ok(
      xc[0][10] & 16 && xc[0][14] === 3 && !(xc[1][10] & 16) && xc[1][14] === 0,
      'Replay: a channel with an archive is marked, with its days'
    );
    r = await ask('/api/live/replay?key=' + xc[0][6]);
    ok(
      r.j.items &&
        r.j.items.length === 2 &&
        r.j.items[0][2] === 'Old show' &&
        r.j.items[1][2] === 'Morning news' &&
        r.j.items[1][3] === 'The day',
      'Replay: the past programmes the server keeps, newest first, titles decoded (not the ones it does not keep, nor later ones)'
    );
    ok((await ask('/api/live/replay?key=' + xc[1][6])).code === 404, 'Replay: a channel without an archive has none');
    const st = nowS - 7200,
      sd = new Date((st + 3600) * 1000),
      p2 = n => ('0' + n).slice(-2),
      at =
        sd.getUTCFullYear() +
        '-' +
        p2(sd.getUTCMonth() + 1) +
        '-' +
        p2(sd.getUTCDate()) +
        ':' +
        p2(sd.getUTCHours()) +
        '-' +
        p2(sd.getUTCMinutes());
    r = await ask('/api/live/replay/play?key=' + xc[0][6] + '&start=' + st + '&end=' + (st + 3600));
    ok(
      r.j.url === xs.url + '/timeshift/u/p%26q/60/' + at + '/10.ts',
      "Replay: a programme's address is the server's timeshift, in the server's own time, with its length in minutes"
    );
    ok(
      (await ask('/api/live/replay/play?key=' + xc[0][6] + '&start=' + (nowS + 60) + '&end=' + (nowS + 600))).code === 400 &&
        (await ask('/api/live/replay/play?key=' + xc[0][6] + '&start=x')).code === 400,
      'Replay: a programme still to come, or a bad time, is refused'
    );
    ok(
      live.xtStreamId(xs.url + '/live/u/p/10.ts') === '10' &&
        live.xtStreamId('http://h/movie/u/p/10.mp4') === '' &&
        live.xtStreamId('') === '',
      'Replay: the stream id is read from a live address only'
    );
    // the parental PIN: locked categories are named to the TV, the PIN opens them, wrong tries are slowed down
    ok((await ask('/api/live/channels')).j.locks === null, 'PIN: without a PIN, nothing is locked');
    ok(
      live.manageSet({ pin: '12a4' }) !== '' &&
        live.manageSet({ pin: '4321' }) === '' &&
        live.manageSet({ kind: 'movie', names: ['Action'], locked: true }) === '',
      'PIN: four digits are kept; anything else is refused'
    );
    // subtitles inside a film's file: listed from the pipeline's sourceInfo or the player's log, switched on the film's pipeline
    const sb = require(path.join(root, 'helper', 'addons-bundled', 'iptv', 'subtitles.js'));
    ok(
      JSON.stringify(
        sb.fromInfo({ sourceInfo: { programInfo: [{ subtitleTrackInfo: [{ language: 'ru', type: 'text' }, { language: 'en' }] }] } })
      ) === '[{"i":0,"lang":"ru"},{"i":1,"lang":"en"}]' && sb.fromInfo({ returnValue: true }) === null,
      'subtitles: the tracks of a sourceInfo, with their language'
    );
    const logText = [
      'x starfish smp.api handleSubtitleTrackInfo {"uid":"_A", "msg":"trackNo[1] event[1|fr|0|taglist|0]"}',
      'x starfish smp.api handleSubtitleTrackInfo {"uid":"_A", "msg":"trackNo[0] event[0|fr|0|taglist|0]"}',
      'x starfish smp.api handleSubtitleTrackInfo {"uid":"_A", "msg":"trackNo[0] event[0|fr|0|taglist|0]"}',
      'x starfish smp.api handleSubtitleTrackInfo {"uid":"_B", "msg":"trackNo[0] event[0|en|0|taglist|0]"}',
    ].join('\n');
    ok(
      JSON.stringify(sb.fromLog(logText, '_A')) === '[{"i":0,"lang":"fr"},{"i":1,"lang":"fr"}]',
      "subtitles: the player's log, one film's tracks once each"
    );
    const calls = [],
      logf = path.join(process.env.CYTV_LIVE_DIR, 'messages.test');
    fs.writeFileSync(logf, logText);
    let pipes = [
      { type: 'cirmc', id: '_X' },
      { type: 'media', id: '_A', appId: 'com.webos.app.home' },
    ];
    const sx = sb.create({
      luna: async (uri, p, o) => {
        calls.push([uri.split('/').pop(), p, o && o.appId]);
        return /getActivePipelines/.test(uri) ? pipes : { returnValue: true };
      },
      run: async () => ({ out: '{"returnValue":true}\n{"sourceInfo":{"subtitleTrackInfo":[{"language":"de"}]}}\n' }),
      logFile: logf,
      sleep: async () => {},
    });
    r = { j: await sx.list() };
    ok(r.j.tracks.length === 2 && r.j.on === -1, 'subtitles: a playing film lists its tracks from the log');
    calls.length = 0;
    r = { j: await sx.set(1) };
    ok(
      r.j.ok &&
        calls[1][0] === 'selectTrack' &&
        calls[1][1].index === 1 &&
        calls[1][1].mediaId === '_A' &&
        calls[1][2] === 'com.webos.app.home' &&
        calls[2][0] === 'setSubtitleEnable' &&
        calls[2][1].enable === true &&
        (await sx.list()).on === 1,
      "subtitles: a track is chosen on the film's pipeline, as the launcher, and shown"
    );
    calls.length = 0;
    await sx.set(-1);
    ok(calls.length === 2 && calls[1][0] === 'setSubtitleEnable' && calls[1][1].enable === false, 'subtitles: -1 hides them');
    ok((await sx.set(99)).error && (await sx.set('1')).error, 'subtitles: a bad track number is refused');
    let n = 0;
    const sw = sb.create({
      luna: async () => (++n > 2 ? pipes.concat([{ type: 'media', id: '_C' }]) : pipes),
      run: async () => ({ out: '{"returnValue":true}\n{"sourceInfo":{"subtitleTrackInfo":[{"language":"de"}]}}\n' }),
      logFile: logf,
      sleep: async () => {},
    });
    ok(
      (await sw.watch()) === '_C' && JSON.stringify((await sw.list()).tracks) === '[{"i":0,"lang":"de"}]',
      'subtitles: a film that starts is read while it loads'
    );
    pipes = [];
    ok((await sx.set(0)).error && (await sx.list()).tracks.length === 0, 'subtitles: nothing playing, nothing to list or switch');
    // the picture format: the TV's aspect ratio for the launcher; the viewer's own value is kept first and put back with 'restore'
    const asp = require(path.join(root, 'helper', 'addons-bundled', 'iptv', 'aspect.js')),
      aspFile = path.join(process.env.CYTV_LIVE_DIR, 'aspect.test.json'),
      acalls = [];
    let tvValue = '4x3';
    const ax = asp.create({
      luna: async (uri, p) => {
        acalls.push([uri.split('/').pop(), p]);
        if (/getSystemSettings/.test(uri)) return { returnValue: true, settings: { arcPerApp: tvValue } };
        tvValue = p.settings.arcPerApp;
        return { returnValue: true };
      },
      file: aspFile,
    });
    ok(
      (await ax.set('allDirZoom')).ok &&
        tvValue === 'allDirZoom' &&
        acalls[1][1].app_id === 'com.webos.app.home' &&
        acalls[1][1].category === 'aspectRatio' &&
        JSON.parse(fs.readFileSync(aspFile, 'utf8')).arcPerApp === '4x3',
      "picture format: set for the launcher, after keeping the viewer's own value"
    );
    await ax.set('vertZoom');
    ok(
      JSON.parse(fs.readFileSync(aspFile, 'utf8')).arcPerApp === '4x3',
      "picture format: a second change keeps the first value, not Live TV's own"
    );
    ok(
      (await ax.set('restore')).mode === '4x3' && tvValue === '4x3' && !fs.existsSync(aspFile),
      "picture format: restore puts the viewer's value back"
    );
    acalls.length = 0;
    ok((await ax.set('restore')).ok && acalls.length === 0, 'picture format: nothing changed, nothing to put back');
    ok((await ax.set('cover')).error && (await ax.set()).error, 'picture format: an unknown format is refused');
    // the phone page's own script: it must parse, and its PIN check must keep its backslash through the page template
    const mui = require(path.join(root, 'helper', 'addons-bundled', 'iptv', 'manage.js')),
      mhtml = mui.page(k => k, 'en'),
      mjs = mhtml.slice(mhtml.indexOf('<script>') + 8, mhtml.lastIndexOf('</script>'));
    let parsed = true;
    try {
      new Function(mjs);
    } catch (_) {
      parsed = false;
    }
    ok(parsed && mjs.indexOf('/^\\d{4}$/.test(v)') >= 0, 'PIN: the phone page script parses and accepts four digits');
    const mf = JSON.parse(fs.readFileSync(path.join(process.env.CYTV_LIVE_DIR || '', 'manage.json'), 'utf8'));
    ok(mf.pin && mf.pin.hash && JSON.stringify(mf).indexOf('4321') < 0, 'PIN: only a salted hash is written, never the digits');
    ok(JSON.stringify((await ask('/api/live/channels')).j.locks.movie) === '["Action"]', 'PIN: the TV is told which categories are locked');
    ok(
      (await ask('/api/live/lib/search?kind=movie&q=film')).j.items.length === 0 &&
        (await ask('/api/live/lib/search?kind=movie&q=film&unlocked=1')).j.items.length === 1,
      'PIN: a locked category stays out of the search until the PIN is given'
    );
    ok(
      (await ask('/api/live/pin', 'POST', { pin: '0000' })).j.error === 'Wrong PIN' &&
        (await ask('/api/live/pin', 'POST', { pin: '4321' })).j.ok === true,
      'PIN: a wrong PIN is refused, the right one opens'
    );
    for (let i = 0; i < 5; i++) await ask('/api/live/pin', 'POST', { pin: '0000' });
    r = await ask('/api/live/pin', 'POST', { pin: '4321' });
    ok(r.j.error && r.j.wait > 0, 'PIN: after five wrong tries even the right PIN waits a minute');
    live.manageSet({ pin: '' });
    live.manageSet({ kind: 'movie', names: ['Action'], locked: false });
    ok((await ask('/api/live/channels')).j.locks === null, 'PIN: removed, nothing is locked');
    // a film category hidden on the Manage your content page leaves the TV's Movies tab (the page's own requests are tested below)
    ok(
      live.manageSet({ kind: 'movie', names: ['Action'], hidden: true }) === '' &&
        (await ask('/api/live/lib?kind=movie')).j.cats.length === 0,
      "films: a category hidden on the manage page leaves the TV's Movies tab"
    );
    live.manageSet({ kind: 'movie', names: ['Action'], hidden: false });
    ok((await ask('/api/live/lib?kind=movie')).j.cats.length === 1, 'films: shown again, it is back');
    // the API does not answer: the M3U, as before
    apiUp = false;
    await ask('/api/live/settings', 'POST', {
      playlistUrl: xurl.replace('type=m3u_plus', 'type=m3u'),
      epgUrl: 'http://127.0.0.1:1/none.xml',
    });
    let fc = await chansOf();
    ok(fc.length === 1 && fc[0][2] === 'From M3U' && hits.m3u === 1, 'Xtream: when the API does not answer, the M3U is read');
    // switched off: the M3U, and no films or series
    apiUp = true;
    await ask('/api/live/settings', 'POST', { playlistUrl: xurl, epgUrl: 'http://127.0.0.1:1/none.xml', xtream: false });
    fc = await chansOf();
    ok(
      fc.length === 1 &&
        hits.m3u === 2 &&
        (await ask('/api/live/channels')).j.lib === false &&
        (await ask('/api/live/lib?kind=movie')).code === 404,
      'Xtream switched off (xtream: false): the M3U only, no films or series'
    );
    await ask('/api/live/settings', 'POST', { playlistUrl: xs.url + '/list.m3u' });
    ok((await ask('/api/live/lib?kind=movie')).code === 404, 'a plain M3U address has no films or series');
    await ask('/api/live/reset', 'POST');
    xs.server.close();
  }

  // the three kinds of access: Xtream Codes fields, an M3U address, a portal with a MAC address
  {
    const S = live.settingsFrom;
    ok(
      S({ source: 'xtream', server: 'http://p.tv:8080/', username: 'u', password: 'a&b' }).settings.playlistUrl ===
        'http://p.tv:8080/get.php?username=u&password=a%26b&type=m3u_plus&output=ts' &&
        S({ source: 'xtream', server: 'http://p.tv/get.php?username=u&password=p' }).settings.playlistUrl ===
          'http://p.tv/get.php?username=u&password=p' &&
        !!S({ source: 'xtream', server: 'http://p.tv', username: 'u' }).error &&
        !!S({ source: 'xtream', server: 'p.tv', username: 'u', password: 'p' }).error,
      'Xtream fields give the account address (a whole get.php address is taken as it is); missing or bad fields are refused'
    );
    const st = S({ source: 'stalker', portal: 'http://p.tv/c/', mac: '00-1a-79-aa-bb-cc', epgUrl: 'x' }).settings;
    ok(
      st.stalker.mac === '00:1A:79:AA:BB:CC' &&
        st.playlistUrl === 'http://p.tv/c/' &&
        st.epgUrl === '' &&
        !!S({ source: 'stalker', portal: 'http://p.tv/c/', mac: '00:1A:79' }).error &&
        !!S({ source: 'stalker', portal: 'ftp://p.tv', mac: '00:1A:79:AA:BB:CC' }).error,
      'a portal and a MAC address: the MAC is normalised, a bad one is refused'
    );
    ok(
      S({ playlistUrl: 'http://h/l.m3u' }).settings.source === 'm3u' && !!S({ playlistUrl: 'h/l.m3u' }).error,
      'no source given: an M3U address, as before'
    );
    ok(
      live.stalkerEndpoints('http://p.tv:8080/c/')[0] === 'http://p.tv:8080/portal.php' &&
        live.stalkerEndpoints('http://p.tv/stalker_portal/c/')[0] === 'http://p.tv/stalker_portal/server/load.php',
      'a portal is asked at portal.php next to its /c/, or at stalker_portal/server/load.php'
    );
    // the setup page offers the three
    const pi = (await ask('/api/live/pair', 'POST')).j;
    const sp = await new Promise(resolve =>
      require('http').get(pi.url.replace(/^http:\/\/[^:/]+/, 'http://127.0.0.1'), r => {
        let b = '';
        r.on('data', c => (b += c));
        r.on('end', () => resolve(b));
      })
    );
    ok(
      /<option value=xtream>/.test(sp) &&
        /<option value=m3u>/.test(sp) &&
        /<option value=stalker>/.test(sp) &&
        /name=server/.test(sp) &&
        /name=mac/.test(sp) &&
        /name=portal/.test(sp),
      'the setup page offers Xtream Codes, an M3U address and a portal with a MAC address'
    );
    const pport = new nc.URL(pi.url).port;
    ok(
      (await post('http://127.0.0.1:' + pport + '/set', 'code=' + pi.code + '&source=stalker&portal=http%3A%2F%2Fp.tv%2Fc%2F&mac=bad'))
        .status === 400,
      'the setup page refuses a bad MAC address'
    );

    // a portal end to end: handshake with the MAC, channels with their genres, a stream address asked at play time
    const seen = { mac: '', auth: [], links: 0 };
    let tokenOk = 'T1';
    const ps = await serve((q, r) => {
      const u = new nc.URL(q.url, 'http://x');
      r.setHeader('content-type', 'application/json');
      if (u.pathname !== '/stalker_portal/server/load.php') {
        r.writeHead(404);
        return r.end();
      }
      seen.mac = decodeURIComponent((/mac=([^;]+)/.exec(q.headers.cookie || '') || [])[1] || '');
      const a = u.searchParams.get('action'),
        auth = q.headers.authorization || '';
      if (a === 'handshake') return r.end(JSON.stringify({ js: { token: tokenOk } }));
      seen.auth.push(auth);
      if (auth !== 'Bearer ' + tokenOk) return r.end(JSON.stringify({ js: [] }));
      if (a === 'get_profile') return r.end(JSON.stringify({ js: { id: 1 } }));
      if (a === 'get_genres') return r.end(JSON.stringify({ js: [{ id: '3', title: 'Belgique' }] }));
      if (a === 'get_all_channels')
        return r.end(
          JSON.stringify({
            js: {
              data: [
                { id: 2, name: 'Deux', number: '2', cmd: 'ffrt http://localhost/ch/2_', tv_genre_id: '3', xmltv_id: '', logo: '' },
                {
                  id: 1,
                  name: 'Une',
                  number: '1',
                  cmd: 'ffrt http://localhost/ch/1_',
                  tv_genre_id: '3',
                  xmltv_id: 'une.be',
                  logo: 'http://l/1.png',
                },
                { id: 9, name: 'Radio', number: '9', cmd: 'ffrt http://localhost/ch/9_', tv_genre_id: '3', radio: '1' },
              ],
            },
          })
        );
      if (a === 'create_link') {
        seen.links++;
        return r.end(
          JSON.stringify({
            js: { cmd: 'ffmpeg http://cdn.p.tv/live/' + encodeURIComponent(u.searchParams.get('cmd')) + '?tok=' + tokenOk },
          })
        );
      }
      r.end('{}');
    });
    await ask('/api/live/reset', 'POST');
    await ask('/api/live/settings', 'POST', { source: 'stalker', portal: ps.url + '/stalker_portal/c/', mac: '00:1a:79:01:02:03' });
    let pc = [];
    for (let i = 0; i < 40 && !pc.length; i++) {
      await sleep(100);
      pc = (await ask('/api/live/channels')).j.channels || [];
    }
    ok(
      pc.length === 3 &&
        seen.mac === '00:1A:79:01:02:03' &&
        pc[0][2] === 'Une' &&
        pc[0][3] === 'Belgique' &&
        pc[0][1] === 'une.be' &&
        pc[2][10] === 8 &&
        /^\/api\/live\/stalker\/play\?cmd=/.test(pc[0][5]) &&
        (await ask('/api/live/status')).j.source === 'stalker' &&
        (await ask('/api/live/channels')).j.lib === false,
      'a portal: the MAC signs in, the channels come in number order with their genre, radio marked, played through the service'
    );
    const playOf = async url => {
      const x = fake(url);
      await live.handle(x.req, x.res, url.split('?')[0], async () => ({}));
      return x.res;
    };
    let pr = await playOf(pc[0][5]);
    ok(
      pr.code === 302 && pr.headers.location === 'http://cdn.p.tv/live/ffrt%20http%3A%2F%2Flocalhost%2Fch%2F1_?tok=T1',
      'playing a portal channel asks the portal for its stream address and sends the player there'
    );
    tokenOk = 'T2'; // the session expired on the portal: a new handshake, once
    pr = await playOf(pc[1][5]);
    ok(pr.code === 302 && /tok=T2$/.test(pr.headers.location), 'an expired portal session is opened again before giving up');
    await ask('/api/live/reset', 'POST');
    ok((await playOf(pc[0][5])).code === 404, 'without a portal, the play address answers nothing');
    // a MAC the portal does not know
    tokenOk = '';
    await ask('/api/live/settings', 'POST', { source: 'stalker', portal: ps.url + '/stalker_portal/c/', mac: '00:1A:79:09:09:09' });
    let pst = {};
    for (let i = 0; i < 40 && !pst.error; i++) {
      await sleep(100);
      pst = (await ask('/api/live/status')).j;
    }
    ok(/refused this MAC address/.test(pst.error || ''), 'a MAC address the portal refuses is said so: ' + pst.error);
    await ask('/api/live/reset', 'POST');
    ps.server.close();
  }

  // Manage your content: a session on the LAN with the code, then hiding, ordering and favourites shape what the TV shows
  {
    const H = (method, url, body, headers) =>
      new Promise((resolve, reject) => {
        const u = new nc.URL(url);
        const rq = require('http').request(
          { host: '127.0.0.1', port: u.port, path: u.pathname + u.search, method, headers: headers || {}, timeout: 4000 },
          r => {
            let b = '';
            r.on('data', c => (b += c));
            r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: b, json: () => JSON.parse(b) }));
          }
        );
        rq.on('error', reject);
        rq.end(body);
      });
    const M3U = [
      '#EXTM3U',
      '#EXTINF:-1 tvg-id="a1" group-title="BE| Belgique",La Une',
      'http://h/1.ts',
      '#EXTINF:-1 tvg-id="a2" group-title="BE| Belgique",Tipik',
      'http://h/2.ts',
      '#EXTINF:-1 tvg-id="b1" group-title="AR| Arabic",Arab One',
      'http://h/3.ts',
      '#EXTINF:-1 tvg-id="b2" group-title="AR| Arabic 2",Arab Two',
      'http://h/4.ts',
      '#EXTINF:-1 tvg-id="c1" radio="true" group-title="Radio",FM One',
      'http://h/5.ts',
    ];
    let extra = '';
    const ms = await serve((q, r) => r.end(M3U.join('\n') + extra));
    await ask('/api/live/reset', 'POST');
    ok((await ask('/api/live/manage', 'POST')).code === 409, 'managing needs a playlist first');
    await ask('/api/live/settings', 'POST', { playlistUrl: ms.url + '/l.m3u' });
    let ch = [];
    for (let i = 0; i < 40 && !ch.length; i++) {
      await sleep(100);
      ch = (await ask('/api/live/channels')).j.channels || [];
    }
    const rev0 = (await ask('/api/live/status')).j.rev;
    const ses = (await ask('/api/live/manage', 'POST')).j;
    ok(ses.mode === 'manage' && ses.seconds === 900 && /^\d{6}$/.test(ses.code), 'the manage page opens for 15 minutes, with a code');
    const base = 'http://127.0.0.1:' + new nc.URL(ses.url).port;
    let r = await H('GET', base + '/');
    ok(r.status === 200 && /name=code/.test(r.body) && !/m\/data/.test(r.body), 'without the code: the code form, not the page');
    ok((await H('GET', base + '/m/data')).status === 401, 'without the code: no data');
    r = await H('POST', base + '/login', 'code=000000', { 'content-type': 'application/x-www-form-urlencoded' });
    ok(r.status === 403, 'a wrong code is refused');
    r = await H('POST', base + '/login', 'code=' + ses.code, { 'content-type': 'application/x-www-form-urlencoded' });
    const ck = String((r.headers['set-cookie'] || [''])[0]).split(';')[0];
    ok(
      r.status === 303 && /^cytvm=[0-9a-f]{36}$/.test(ck) && /HttpOnly/.test(r.headers['set-cookie'][0]),
      'the right code gives a cookie for this session'
    );
    const C = { cookie: ck, 'content-type': 'application/json' };
    r = await H('GET', base + '/', null, C);
    ok(/m\/data/.test(r.body), 'with the cookie: the page');
    const d = (await H('GET', base + '/m/data', null, C)).json();
    ok(
      d.left > 890000 &&
        JSON.stringify(d.live.items.map(i => i[0])) === '["BE| Belgique","AR| Arabic","AR| Arabic 2","Radio"]' &&
        d.live.items[0][1] === 2 &&
        d.live.items[3][2] === 1 &&
        d.live.items.every(i => !i[3] && !i[4]) &&
        !!d.movie.error,
      'the page lists every category with its channels and radio stations; on the first visit nothing is new'
    );
    const set = b => H('POST', base + '/m/set', JSON.stringify(b), C);
    ok((await set({ kind: 'live', names: ['AR| Arabic', 'AR| Arabic 2'], hidden: true })).status === 200, 'hiding categories is saved');
    let cj = (await ask('/api/live/channels')).j;
    ok(
      JSON.stringify(cj.groups) === '["BE| Belgique","Radio"]' &&
        cj.channels.map(c => c[2]).join() === 'La Une,Tipik,FM One' &&
        cj.channels.map(c => c[0]).join() === '1,2,3' &&
        cj.rev > rev0 &&
        (await ask('/api/live/status')).j.rev === cj.rev,
      'the TV leaves hidden categories out, numbers its channels again from 1, and its revision changes'
    );
    await set({ order: ['Radio', 'BE| Belgique', 'AR| Arabic', 'AR| Arabic 2'] });
    cj = (await ask('/api/live/channels')).j;
    ok(
      JSON.stringify(cj.groups) === '["Radio","BE| Belgique"]' && cj.channels.map(c => c[2]).join() === 'FM One,La Une,Tipik',
      'the order of the categories orders the channels too'
    );
    const tipik = cj.channels.find(c => c[2] === 'Tipik')[6],
      laune = cj.channels.find(c => c[2] === 'La Une')[6];
    await set({ ch: tipik, hidden: true });
    await set({ fav: laune, on: true });
    await set({ startFav: true });
    cj = (await ask('/api/live/channels')).j;
    const grp = (await H('GET', base + '/m/group?name=' + encodeURIComponent('BE| Belgique'), null, C)).json().channels;
    ok(
      !cj.channels.some(c => c[2] === 'Tipik') &&
        (await ask('/api/live/state')).j.fav[0] === laune &&
        cj.startFav === true &&
        grp.length === 2 &&
        grp.find(c => c[1] === 'Tipik')[3] === true &&
        grp.find(c => c[1] === 'La Une')[4] === true,
      'a hidden channel, a favourite and the guide on Favourites, also as the page reads them back'
    );
    ok(
      (await set({ kind: 'live', names: [5], hidden: true })).status === 400 && (await set({ nope: 1 })).status === 400,
      'a bad change is refused'
    );
    // new categories: marked new, and hidden when asked to
    await set({ kind: 'live', autoHideNew: true });
    extra = '\n#EXTINF:-1 tvg-id="n1" group-title="XXX| New",Brand New\nhttp://h/9.ts';
    await ask('/api/live/refresh', 'POST');
    let seen = false;
    for (let i = 0; i < 40 && !seen; i++) {
      await sleep(100);
      seen = ((await H('GET', base + '/m/data', null, C)).json().live.items || []).some(x => x[0] === 'XXX| New');
    }
    const nd = (await H('GET', base + '/m/data', null, C)).json().live.items.find(x => x[0] === 'XXX| New');
    ok(
      nd && nd[4] === true && nd[3] === true && !(await ask('/api/live/channels')).j.channels.some(c => c[2] === 'Brand New'),
      'a new category is marked new and, with "new categories start hidden", stays off the TV'
    );
    await set({ kind: 'live', names: ['XXX| New'], hidden: false });
    ok(
      (await ask('/api/live/channels')).j.channels.some(c => c[2] === 'Brand New') &&
        !(await H('GET', base + '/m/data', null, C)).json().live.items.find(x => x[0] === 'XXX| New')[4],
      'shown from the page, it is no longer new and shows on the TV'
    );
    // the time: 15 minutes, Add 5 minutes on the page, and the status says what is left
    const before = (await ask('/api/live/status')).j.pairing.left;
    const ext = (await H('POST', base + '/m/extend', '{}', C)).json().left;
    ok(
      ext > before + 290000 && ext <= before + 300000 + 1000,
      'Add 5 minutes adds five minutes: ' + Math.round((ext - before) / 1000) + ' s'
    );
    ok((await ask('/api/live/status')).j.pairing.mode === 'manage', 'the status shows the manage session');
    await ask('/api/live/reset', 'POST');
    ok(!(await ask('/api/live/status')).j.pairing, 'removing the playlist closes the page');
    await ask('/api/live/settings', 'POST', { playlistUrl: ms.url + '/l.m3u' });
    let back = [];
    for (let i = 0; i < 40 && back.length < 6; i++) {
      await sleep(100);
      back = (await ask('/api/live/channels')).j.channels || [];
    }
    ok(back.length === 6, 'and forgets what was hidden with it');
    // setup goes on to managing with the same code
    const sp = (await ask('/api/live/pair', 'POST')).j;
    const sbase = 'http://127.0.0.1:' + new nc.URL(sp.url).port;
    r = await H('POST', sbase + '/set', 'code=' + sp.code + '&source=m3u&playlist=' + encodeURIComponent(ms.url + '/l.m3u'), {
      'content-type': 'application/x-www-form-urlencoded',
    });
    const sck = String((r.headers['set-cookie'] || [''])[0]).split(';')[0];
    ok(
      r.status === 200 &&
        /href=\//.test(r.body) &&
        /^cytvm=/.test(sck) &&
        (await H('GET', sbase + '/m/data', null, { cookie: sck })).status === 200,
      'after the setup, the same page goes on to Manage your content without asking the code again'
    );
    await ask('/api/live/reset', 'POST');
    ms.server.close();
  }

  // a connection that drops after the headers ends the playlist read with an error, never a hang (issue 5)
  const drop = await serve((q, r) => {
    r.writeHead(200, { 'content-length': '100000' });
    r.write('#EXTM3U\n');
    setTimeout(() => r.socket.destroy(), 150);
  });
  await ask('/api/live/settings', 'POST', { playlistUrl: drop.url + '/pl.m3u' });
  let lerr = '';
  for (let i = 0; i < 40 && !lerr; i++) {
    await sleep(150);
    const js = (await ask('/api/live/status')).j;
    if (js.state === 'idle' && js.error) lerr = js.error;
  }
  ok(
    /lost|closed|reset|socket/i.test(lerr),
    'a playlist read on a connection that drops mid-answer ends with an error' + (lerr ? ' (' + lerr + ')' : ' (it hung)')
  );
  await ask('/api/live/reset', 'POST');
  drop.server.close();
});
