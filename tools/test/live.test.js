// Live TV (helper/addons-bundled/iptv/service.js, the bundled add-on iptv): pairing from a phone, reading and parsing a playlist, what the viewer did, why a stream does not play, and a
// playlist read on a connection that drops.
const fs = require('fs'),
  path = require('path'),
  http = require('http');
const { root, ok, fake, serve, sleep, req, run } = require('./lib');
const nc = req('netcompat');
// the stand-in providers below are on 127.0.0.1, which Live TV refuses on a TV; the checks of that refusal take this away again
process.env.CYTV_LIVE_LOOPBACK = '1';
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
      // the time grid asks for what is on between two moments
      const t0 = Math.floor(Date.now() / 1000),
        range = (a, b) => lcall('/api/live/epg?ids=TVP%201,nobody&from=' + a + '&to=' + b),
        nowP = g.epg['TVP 1'].now,
        nextP = g.epg['TVP 1'].next;
      const both = await range(t0, nextP[0] + 1),
        one = await range(t0, nextP[0]);
      ok(
        both['TVP 1'].list.map(x => x[2]).join() === [nowP[2], nextP[2]].join() && one['TVP 1'].list.length === 1 && !both.nobody,
        'guide, ' + label + ': the programmes between two moments, the one that is on at the start included'
      );
      const bad = await Promise.all([
        range(t0, t0),
        range(t0, t0 + 73 * 3600),
        range('x', t0),
        lcall('/api/live/epg?ids=TVP%201&from=' + t0),
      ]);
      ok(
        bad.every(x => x.error === 'bad request'),
        'guide, ' + label + ': a range that is empty, longer than three days or half given is refused'
      );
      const chNow = (await lcall('/api/live/channels')).channels,
        seek = async w => (await lcall('/api/live/search?q=' + encodeURIComponent(w))).items,
        hit = await seek('wiadomości'),
        later = await seek('POG');
      ok(
        hit.length === 1 && chNow.find(c => c[0] === hit[0][0])[1] === 'TVP 1' && hit[0][1] === nowP[0] && hit[0][3] === 'Wiadomosci',
        'guide, ' + label + ': the search finds a programme that is on, with its channel, without case or accents'
      );
      ok(
        later.length === 1 && later[0][1] === nextP[0] && !(await seek('nothing like it')).length && !(await seek(' ')).length,
        'guide, ' + label + ': and one that is on later; nothing for other words or none'
      );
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
    {
      // what is kept is a copy: a slice would hold the whole text it was cut from (V8), so a refresh would keep the file in memory
      require('v8').setFlagsFromString('--expose_gc');
      const gc = require('vm').runInNewContext('gc');
      const used = () => {
        /a/.test('a'); // V8 holds the text of the last match (RegExp.$_) until the next one, anywhere in the process
        gc();
        gc();
        return process.memoryUsage().heapUsed / 1e6;
      };
      const wait = () => new Promise(r => setTimeout(r, 20));
      const before = used();
      const filler = '<!-- ' + 'x'.repeat(200000) + ' -->';
      const pt = new (require('stream').PassThrough)();
      const p = lv.parseEpg(pt, [{ id: 'A.tv', name: 'A', key: 'a' }]);
      for (let i = 0; i < 100; i++) {
        pt.write(
          '<programme start="' +
            stamp(nowS + i * 60) +
            '" stop="' +
            stamp(nowS + i * 60 + 60) +
            '" channel="A.tv"><title>A title that is long enough ' +
            i +
            '</title><desc>And a description of it ' +
            i +
            '</desc></programme>' +
            filler
        );
        if (i % 10 === 9) await wait();
      }
      pt.end();
      const g = await p;
      await wait();
      const guideMb = used() - before;
      ok(g.count === 100 && guideMb < 8, 'guide: 100 programmes from 20 MB do not keep the file in memory (' + guideMb.toFixed(1) + ' MB)');
      const before2 = used();
      const pl = (() =>
        lv.parseM3U(
          Buffer.from(
            '#EXTM3U\n#EXTINF:-1 group-title="A group name",A channel with a name\nhttp://h.example/live/1.ts\n#' + 'x'.repeat(20e6)
          ).toString()
        ))();
      await wait();
      const listMb = used() - before2;
      ok(
        pl.channels.length === 1 && listMb < 8,
        'playlist: a channel does not keep the whole playlist in memory (' + listMb.toFixed(1) + ' MB)'
      );
    }
    {
      // a block without its closing tag (a cut or broken guide): what comes after it is still read, and is not piled up in memory
      const line =
        '<programme start="' +
        stamp(nowS - 30) +
        '" stop="' +
        stamp(nowS + 3600) +
        '" channel="A.tv"><title>After it</title></programme>\n';
      const pt = new (require('stream').PassThrough)();
      const p = lv.parseEpg(pt, [{ id: 'A.tv', name: 'A', key: 'a' }]);
      pt.write('<tv><channel id="Q.tv"><display-name>Q</display-name>\n');
      for (let i = 0; i < 20; i++) pt.write(line.repeat(800));
      pt.end('</tv>');
      const g = await p;
      ok(g.count === 16000, 'guide: a channel that is never closed does not lose the programmes after it (' + g.count + ')');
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
    // the try a channel played with last time comes first, the others stay behind it
    const oat = src.indexOf('  function tryOrder(');
    const order = new Function('return ' + src.slice(oat, src.indexOf('\n  }\n', oat) + 4))();
    ok(
      order(['a', 'b', 'c'], 0).join('') === 'abc' &&
        order(['a', 'b', 'c'], 1).join('') === 'bac' &&
        order(['a', 'b', 'c'], 2).join('') === 'cab' &&
        order(['a', 'b'], 5).join('') === 'ab',
      'Live TV player: the try that worked last time comes first, and none is lost'
    );
    // the way that worked is kept for a day, and only for the channel's first stream: one failure does not leave a channel on a lower quality
    {
      const cut = name => {
        const b = src.indexOf('  function ' + name + '(');
        return src.slice(b, src.indexOf('\n  }\n', b) + 4);
      };
      const kept = new Function('return ' + cut('tryKept'))();
      const day = 86400000;
      ok(
        kept([1, 1000], 1000) === 1 && kept([1, 1000], 999 + day) === 1 && kept([1, 1000], 1000 + day) === 0,
        'Live TV player: the way a channel was opened is kept for a day'
      );
      ok(kept(undefined, 5) === 0 && kept([1, 1000], 500) === 0, 'Live TV player: nothing kept, or a clock set back: the usual order');
      const keep = (si, vi, old) =>
        new Function(
          'si',
          'vi',
          'TRIES',
          'localStorage',
          "var cur = 4, started = true, streams = [{ url: 'hd' }, { url: 'sd' }];" +
            "var variantsFor = function (u) { return [{ src: u, type: '' }, { src: u, type: 'hls' }]; }, variants = variantsFor(streams[si].url);" +
            cut('tryKept') +
            cut('keepTry') +
            "keepTry({ num: 4, key: 'k' }); return TRIES.k;"
        )(si, vi, old ? { k: old } : {}, { setItem() {} });
      ok(keep(0, 1)[0] === 1 && keep(0, 0, [1, Date.now()]) === undefined, 'Live TV player: another way is kept, the usual one clears it');
      ok(keep(1, 0) === undefined && keep(1, 1) === undefined, 'Live TV player: another stream of the channel (SD for HD) is never kept');
    }
    // Back leaves the guide from the channels, the categories and the menu; Movies and Series go up a level first
    {
      const from = src.indexOf('  function leaveGuide('),
        to = src.indexOf('  /* the tab the guide opens on');
      const back = (where, addon, media, depth) =>
        new Function(
          'L',
          'ADDON',
          'LB',
          'OUT',
          'var CT = { t: 0 }, o = { exit: function () { OUT.push("exit"); } };' +
            'function closeList() { OUT.push("close"); } function goCats() { OUT.push("cats"); } function goMenu() { OUT.push("menu"); }' +
            'function leaveSearch() { OUT.push("found"); }' +
            'function isLib() { return L.m === "movie" || L.m === "series"; }' +
            'function libBack() { if (!isLib() || LB[L.m].stack.length < 3) return false; OUT.push("up"); return true; }' +
            src.slice(from, to) +
            'if (L.col === "c") contentBack(); else catKey(461); return OUT.join();'
        )(
          { col: where, m: media || 'live' },
          addon || 'iptv',
          { movie: { stack: Array(depth || 1) }, series: { stack: Array(depth || 1) } },
          []
        );
      ok(
        ['c', 'g', 'm'].every(w => back(w) === 'close'),
        'Live TV guide: one Back closes it from the channels, the categories and the menu'
      );
      ok(
        back('c', '', 'search') === 'found' && back('g', '', 'search') === 'found' && back('g', 'tuner', 'search') === 'found',
        'Live TV search: one Back leaves it, from the results and from the kinds'
      );
      ok(
        ['c', 'g', 'm'].every(w => back(w, 'tuner') === 'exit'),
        'TV guide of the tuner: one Back leaves it'
      );
      ok(
        back('c', '', 'series', 3) === 'up' && back('c', '', 'movie', 2) === 'cats' && back('g', '', 'movie', 2) === 'close',
        'Live TV guide: in Movies and Series Back goes up a level, and closes the guide from the categories'
      );
      ok(
        /id="lv-okeys"/.test(fs.readFileSync(path.join(root, 'helper', 'addons-bundled', 'iptv', 'src', 'html', 'body.html'), 'utf8')) &&
          /\$\('lv-okeys'\), playKeys\(c\)/.test(src),
        'Live TV banner: the colour keys are shown while watching'
      );
    }
    // picking the channel that is already on only shows its banner: the stream is not loaded again
    {
      const wf = src.indexOf('  function watch('),
        watch = new Function(
          'cur',
          'failed',
          'video',
          'byNum',
          'isLocked',
          'started',
          'showOsd',
          'play',
          'return ' + src.slice(wf, src.indexOf('\n  }\n', wf) + 4)
        );
      const did = [];
      const run1 = (num, env) => {
        did.length = 0;
        const base = {
          cur: 4,
          failed: false,
          video: { paused: false, readyState: 4 },
          byNum: { 4: {}, 5: {} },
          isLocked: () => false,
          started: true,
        };
        const e = Object.assign({}, base, env || {});
        watch(
          e.cur,
          e.failed,
          e.video,
          e.byNum,
          e.isLocked,
          e.started,
          () => did.push('osd'),
          n => did.push(n)
        )(num);
        return did.join();
      };
      ok(run1(4) === 'osd' && run1(4, { started: false }) === 'osd', 'the channel that is on, picked again: only the banner');
      ok(
        run1(5) === '5' &&
          run1(4, { failed: true }) === '4' &&
          run1(4, { video: { paused: true, readyState: 4 } }) === '4' &&
          run1(4, { video: { paused: false, readyState: 2 } }) === '4',
        'another channel, or the same one when it failed, stopped or hangs: loads'
      );
    }
    // the player menu opens a list of choices for the audio language, the subtitles, the quality and the sleep timer
    const mjat = src.indexOf('  function menuList('),
      mjend = src.indexOf('  function menuBack('),
      mj = new Function(
        src.slice(mjat, mjend) +
          'var OUT = [];' +
          'var t = function (s) { return s; };' +
          'var streams = [{ q: "HD" }, { q: "" }], si = 0, SLEEPS = [0, 15, 30], SL = { at: 0 }, sleepLeft = function () { return 0; };' +
          'var audioList = function () { return [{ i: 0, name: "English", on: false }, { i: 1, name: "French", on: true }]; };' +
          'var textList = function () { return [{ i: 1, name: "English", on: true }]; };' +
          'var menuBack = function () { OUT.push("b"); };' +
          'var pickAudio = function (i) { OUT.push("a" + i); }, pickText = function (i) { OUT.push("t" + i); },' +
          '  pickStream = function (i) { OUT.push("s" + i); }, setSleep = function (m) { OUT.push("z" + m); };' +
          'return { choices: menuChoices, out: function () { return OUT; } };'
      )(),
      au = mj.choices('audio'),
      tx = mj.choices('text'),
      qs = mj.choices('stream'),
      zs = mj.choices('sleep');
    au[0].fn();
    tx[0].fn();
    qs[1].fn();
    zs[2].fn();
    ok(
      mj.out().join() === 'a0,b,t-1,b,s1,b,z30,b' &&
        au.length === 2 &&
        au[0].label === 'English' &&
        !au[0].tick &&
        au[1].tick &&
        tx.map(x => x.label).join() === 'Off,English' &&
        !tx[0].tick &&
        tx[1].tick &&
        qs[0].label === 'Stream 1  HD' &&
        qs[0].tick &&
        qs[1].label === 'Stream 2' &&
        zs.map(x => x.label).join() === 'Off,15 min,30 min' &&
        /menuList\('audio', t\('Audio language'\)/.test(src) &&
        /menuList\('text', t\('Subtitles'\)/.test(src) &&
        /menuList\('stream', t\('Quality'\)/.test(src) &&
        !/pickAudio\(au\[\(ai \+ 1\)/.test(src),
      'Live TV player menu: Audio language, Subtitles, Quality and Sleep timer open a list to choose from (the choice is ticked)'
    );
    // a long list (countries) shows the nine rows around the selected one: more do not fit on the screen
    {
      const pf = src.indexOf('  function panelHtml('),
        panel = new Function(
          'var lesc = String, icon = function (k) { return "<" + k + ">"; }; return ' + src.slice(pf, src.indexOf('\n  }\n', pf) + 4)
        )(),
        rows = Array.from({ length: 40 }, (x, i) => ({ label: 'r' + i, tick: i === 3 })),
        shown = at => (panel('', '', rows, at).match(/data-i="\d+"/g) || []).map(x => +x.slice(8, -1));
      ok(
        shown(0).join() === '0,1,2,3,4,5,6,7,8' && shown(20)[0] === 16 && shown(20).length === 9 && shown(39)[8] === 39,
        'Live TV panel: a long list shows nine rows, with the selected one among them'
      );
    }
    // the Options panel of the guide opens lists too: countries, languages, qualities; booleans are switches
    const fcat = src.indexOf('  function filterChoices('),
      fcend = src.indexOf('  function filterBack('),
      fc = new Function(
        src.slice(fcat, fcend) +
          'var OUT = [], F = { cc: "", lang: "", q: "" }, fac = { cc: ["NL", "FR"], lang: [], q: [] };' +
          'var t = function (s) { return s; }, cname = function (x) { return "c:" + x; };' +
          'var fvals = function (k) { return [""].concat(fac[k]); };' +
          'var filterBack = function () { OUT.push("b"); }, relist = function () { OUT.push("r"); };' +
          'return { choices: filterChoices, F: function () { return F.cc; }, out: function () { return OUT; } };'
      )(),
      ccs = fc.choices('cc');
    ccs[2].fn();
    ok(
      ccs.map(x => x.label).join() === 'All,c:NL,c:FR' &&
        ccs[0].tick &&
        !ccs[1].tick &&
        fc.F() === 'FR' &&
        fc.out().join() === 'r,b' &&
        /k: 'cc', ic: 'place', label: t\('Country'\), val: [^,]+, more: true/.test(src) &&
        /ic: 'fav',\s*label: t\('Favourite'\),\s*on: isFav\(c\)/.test(src) &&
        !/stepFilter/.test(src),
      'Live TV guide Options: Country, Language and Quality open a list (current choice ticked); Favourite is a switch'
    );
    // a page function by its name, with the page variables it uses
    const pageFn = (names, env) => {
      const body = names.map(n => {
        const f = src.indexOf('\n  function ' + n + '(');
        return src.slice(f, src.indexOf('\n  }\n', f) + 4);
      });
      const keys = Object.keys(env);
      return new Function(...keys, body.join('') + '\nreturn ' + names[0] + ';')(...keys.map(k => env[k]));
    };
    // Continue watching: a series has one entry, which follows its episodes
    {
      const ep = (sid, id) => ({
        name: id,
        logo: '',
        url: 'u' + id,
        lib: { type: 'ep', id, sub: 'E' + id, extra: { sid, sn: 'Show ' + sid } },
      });
      const seq = [ep('5', 'a'), ep('5', 'b')];
      let ser = {};
      const at = pageFn(['seriesAt', 'epOf'], { kept: () => JSON.parse(JSON.stringify(ser)), keep: (n, v) => (ser = v) });
      at({ row: ep('6', 'z'), seq: null }, false);
      at({ row: seq[0], seq }, false);
      ok(Object.keys(ser).length === 2 && ser[5].ep === 'a' && ser[5].sn === 'Show 5', 'Continue watching: one entry per series');
      at({ row: seq[0], seq }, true);
      ok(ser[5].ep === 'b' && ser[6].ep === 'z', 'an episode seen to its end: the entry moves on to the next one of that series');
      at({ row: seq[1], seq }, true);
      ok(!ser[5] && ser[6], 'the last episode seen: the series leaves the list');
      // at most 60 series: the one that was watched longest ago goes, whatever its number (an object lists numbers from low to high)
      ser = {};
      for (let i = 0; i < 60; i++) ser[500 + i] = { ep: 'x', at: i === 30 ? 1 : 1000 + i };
      at({ row: seq[0], seq }, false);
      ok(
        Object.keys(ser).length === 60 && ser[5] && !ser[530] && ser[500],
        'Continue watching: the oldest series goes, not the lowest number'
      );
      // what was left half-way holds episodes of several series: that list is not what plays next
      const LB = { series: { stack: [{ rows: [] }, { cid: 'cont', rows: [ep('5', 'a'), ep('6', 'z')] }] } };
      const next = pageFn(['epSeq', 'episodes'], { LB });
      ok(next('series') === null, 'an episode from Continue watching is not followed by one of another series');
      LB.series.stack = [
        { rows: [] },
        { rows: [{ lib: { type: 'season', extra: { eps: [seq[0]] } } }, { lib: { type: 'season', extra: { eps: [seq[1]] } } }] },
        { rows: [seq[0]] },
      ];
      ok(
        next('series')
          .map(e => e.lib.id)
          .join('') === 'ab',
        'the season after the last episode of one'
      );
    }
    // OK plays a title at once, from its place; only Options > Start from the beginning starts it again
    {
      const did = [],
        note = n => (x, y, z) => did.push([n, z === undefined ? y : z].join(':'));
      const start = pageFn(['startTitle'], {
        playSeries: note('series'),
        playVod: note('film'),
        keepTab: () => {},
        closeList: () => did.push('close'),
        epSeq: () => [],
      });
      start({ lib: { kind: 'movie', type: 'movie' } }, false);
      start({ lib: { kind: 'movie', type: 'movie' } }, true);
      start({ lib: { kind: 'series', type: 'go' } }, false);
      ok(
        did.join() === 'close,film:false,close,film:true,series:false' && /\n    startTitle\(ch, false\);\n/.test(src),
        'films and series: OK goes on from the place without a question'
      );
    }
    // a film left in its first seconds keeps the place it had, so it stays in Continue watching
    {
      const kept = [],
        leave = (currentTime, duration) =>
          pageFn(['saveVodPos'], {
            byNum: { '-1': { vod: 'movie:1' } },
            cur: -1,
            started: true,
            video: { currentTime, duration },
            vodPos: () => 600,
            vodKeep: (k, at) => kept.push(at),
            seriesAt: () => 0,
          })();
      [9, 700, 5900].forEach(at => leave(at, 6000));
      ok(kept.join() === '700,0', 'a film left at once keeps its place; later it is the new one, and none at the end');
    }
    // the menu on top separates radio from TV: each has its own total and its own categories
    const kat = src.indexOf('  function countKinds(');
    const kinds = new Function('return ' + src.slice(kat, src.indexOf('\n  }\n', kat) + 4))()([
      { fl: 0, cats: ['News', 'NL'] },
      { fl: 1, cats: ['News'] },
      { fl: 8, cats: ['Pop'] },
      { fl: 9, cats: ['NL'] },
    ]);
    ok(
      JSON.stringify(kinds) === '{"live":{"n":2,"g":{"News":2,"NL":1}},"radio":{"n":2,"g":{"Pop":1,"NL":1}}}',
      'Live TV guide: TV channels and radio stations are counted apart, also in a category that has both'
    );
    // the time grid: what a row has at a moment, and where Left and Right go (window 9000 s, scrolled by 5400)
    const cat0 = src.indexOf('  function gridCell('),
      mat = src.indexOf('  function gridMove(');
    const gm = new Function(
      src.slice(cat0, src.indexOf('\n  }\n', cat0) + 4) +
        src.slice(mat, src.indexOf('\n  }\n', mat) + 4) +
        'return { cell: gridCell, move: gridMove };'
    )();
    const row = [
        [0, 3600, 'A'],
        [3600, 5400, 'B'],
        [7200, 21600, 'Long'],
        [21000, 23400, 'Overlaps'],
      ],
      mv = (at, w, d, list) => {
        const m = gm.move(list || row, at, w, d, 9000, 5400, 0, 90000);
        return m.at + '@' + m.t0;
      };
    ok(
      gm.cell(row, 100)[2][2] === 'A' && gm.cell(row, 3600)[2][2] === 'B' && gm.cell(row, 6000).join() === '5400,7200,',
      'time grid: the programme at a moment (its start belongs to it), and a gap between two'
    );
    ok(
      gm.cell(row, 21300)[2][2] === 'Long' &&
        gm.cell(row, 22000).slice(0, 2).join() === '21600,23400' &&
        gm.cell(row, 30000)[1] === Infinity,
      'time grid: programmes that overlap follow each other; after the last one there is nothing'
    );
    ok(
      mv(100, 0, 1) === '3600@0' && mv(3600, 0, 1) === '5400@0' && mv(3600, 0, -1) === '0@0' && mv(0, 0, -1) === '0@0',
      'time grid: Left and Right step through the programmes, and Left stops at the start'
    );
    ok(
      mv(7200, 0, 1) === '7200@5400' && mv(7200, 5400, 1) === '10800@10800' && mv(10800, 10800, 1) === '21600@16200',
      'time grid: a programme longer than the screen is scrolled through before the next one is chosen'
    );
    ok(mv(16200, 16200, -1) === '10800@10800' && mv(5400, 5400, -1) === '3600@0', 'time grid: Left scrolls back the same way');
    ok(
      mv(3600, 1800, -1, row.slice(1)) === '3600@1800' && mv(4000, 3600, -1, row.slice(1)) === '3600@0',
      'time grid: Left does not choose the empty time before the first programme'
    );
    ok(
      mv(0, 0, 1, []) === '5400@5400' && mv(90000, 90000, 1, []) === '90000@90000' && mv(5400, 5400, -1, []) === '0@0',
      'time grid: a channel without a guide scrolls too, up to the last window'
    );
    // the search goes through every channel at each letter: the text of a channel and the name of a country are made once
    const cat = src.indexOf('  var cnames = {};'),
      fat = src.indexOf('  function fold(s) {'),
      pcode =
        src.slice(cat, src.indexOf('\n  }\n', src.indexOf('function passes(', cat)) + 4) +
        '\n' +
        src.slice(fat, src.indexOf('\n  }\n', fat) + 4) +
        '\n' +
        src.slice(src.indexOf('  function findChannels('), src.indexOf('\n  }\n', src.indexOf('  function findChannels(')) + 4);
    let made = 0;
    const IntlStub = {
      DisplayNames: function () {
        made++;
        this.of = c => ({ NL: 'Nederland', BE: 'Belgi\u00eb' })[c] || c;
      },
    };
    const find = new Function(
      'window',
      'Intl',
      'LOC',
      'var F = {}, Q = "";\n' +
        pcode +
        '\nreturn function (q, l, k) { return findChannels(l, fold(q))[k || "live"].map(function (c) { return c.num; }).join(","); };'
    )({ Intl: IntlStub }, IntlStub, 'nl');
    const chl = [
      { num: 1, name: 'NPO 1', cc: 'NL', lang: 'Dutch', cats: ['General'] },
      { num: 2, name: '\u00c9\u00e9n', cc: 'BE', lang: 'Dutch', cats: ['General'] },
      { num: 3, name: 'Sport 1', cc: 'NL', lang: '', cats: ['Sport'] },
      { num: 4, name: 'Other', cc: '', lang: '', cats: [] },
    ];
    ok(
      find('een', chl) === '2' &&
        find('belgie', chl) === '2' &&
        find('nederland', chl) === '1,3' &&
        find('sport', chl) === '3' &&
        find('1 npo', chl) === '1' &&
        find('xyz', chl) === '',
      'Live TV search: by name, country, language and category, every word, without accents'
    );
    const rk = [
      { num: 1, name: 'Cinema', cc: '', lang: '', cats: ['Sport'] },
      { num: 2, name: 'Extra Sport', cc: '', lang: '', cats: [] },
      { num: 3, name: 'Sport FM', cc: '', lang: '', cats: [], fl: 8 },
      { num: 4, name: 'Sport 1', cc: '', lang: '', cats: [] },
    ];
    ok(
      find('sport', rk) === '4,2,1' && find('sport', rk, 'radio') === '3',
      'Live TV search: names that start with the word first, then names that have it, then categories; stations apart'
    );
    ok(made === 3, 'Live TV search: a country name is looked up once, not for every channel at every letter (' + made + ')');
    // audio and subtitle tracks are named by their language; container handler names say nothing. The names come from Intl.DisplayNames,
    // or, where it is missing (Chromium before 81: webOS 5 and 6; Node 8), from the page's own table: loaded here with the functions.
    const tat = src.indexOf('  var LANG_NAMES = {'),
      tcode = src.slice(tat, src.indexOf('\n  }\n', src.indexOf('function trackName(', tat)) + 4),
      tmake = I =>
        new Function('document', 'window', 'Intl', tcode + '\nreturn trackName;')({ documentElement: { lang: 'en' } }, { Intl: I }, I);
    const tOld = tmake(undefined);
    ok(
      tOld({ language: 'eng', label: 'SoundHandler' }, 0, 'Track') === 'English' &&
        tOld({ language: 'fre' }, 0, 'Track') === 'Français' &&
        tOld({ language: 'ger' }, 0, 'Track') === 'Deutsch' &&
        tOld({ language: 'nl-BE' }, 0, 'Track') === 'Nederlands' &&
        tOld({ language: 'xx' }, 0, 'Track') === 'XX' &&
        tOld({ language: 'und', label: '' }, 1, 'Track') === 'Track 2' &&
        tOld({ language: '', label: 'Director commentary' }, 0, 'Track') === 'Director commentary' &&
        tOld({ language: 'fr', label: 'VF' }, 0, 'Track') === 'Français (VF)',
      'Live TV player: without Intl.DisplayNames (webOS 5 and 6), tracks are named from the built-in table, a useful label beside them, "Track n" when nothing is known'
    );
    if (typeof Intl !== 'undefined' && Intl.DisplayNames) {
      const tNew = tmake(Intl);
      ok(
        tNew({ language: 'eng', label: 'SoundHandler' }, 0, 'Track') === 'English' &&
          tNew({ language: 'fre', label: 'VF' }, 0, 'Track') === 'French (VF)',
        "Live TV player: with Intl.DisplayNames, tracks are named in the page's language, three-letter codes included"
      );
    }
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
      get_vod_info: {
        info: {
          plot: 'A plot',
          genre: 'Action',
          releasedate: '2020-05-01',
          duration: '01:50:00',
          movie_image: 'p.jpg',
          backdrop_path: ['w.jpg', 'x.jpg'],
        },
      },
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
        if (J.raw && !u.searchParams.get('category_id') && /streams|series/.test(a)) {
          // in small pieces, so that texts, escapes and letters of two bytes are cut anywhere
          const b = Buffer.from(J.raw);
          for (let i = 0; i < b.length; i += 7) r.write(b.slice(i, i + 7));
          return r.end();
        }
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
    // the cast: the provider's names without a key; photos, roles and a person's films with one
    {
      const J0 = JSON.stringify([J.get_vod_streams, J.get_series]),
        cast = async (kind, id, more) => (await ask('/api/live/lib/cast?kind=' + kind + '&id=' + id + (more || ''))).j.people,
        find = async qs => (await ask('/api/live/lib/search?' + qs)).j.items,
        asked = [];
      const tm = await serve((q, r) => {
        const u = new nc.URL(q.url, 'http://x'),
          p = u.pathname;
        asked.push(p + (u.searchParams.get('query') ? '?' + u.searchParams.get('query') : ''));
        r.setHeader('content-type', 'application/json');
        const out = o => r.end(JSON.stringify(o));
        if (u.searchParams.get('api_key') !== 'a'.repeat(32)) {
          r.writeHead(401);
          return out({});
        }
        if (p === '/configuration') return out({ images: {} });
        if (p === '/movie/603')
          return out({
            credits: {
              cast: [
                { id: 2, name: 'Second', character: 'Two', order: 1 },
                { id: 1, name: 'First', character: 'One', order: 0, profile_path: '/a.jpg' },
              ],
              crew: [
                { id: 9, name: 'Boss', job: 'Director' },
                { id: 8, name: 'Tune', job: 'Composer' },
              ],
            },
          });
        if (p === '/tv/77')
          return out({
            created_by: [{ id: 5, name: 'Maker' }],
            aggregate_credits: { cast: [{ id: 1, name: 'First', order: 0, roles: [{ character: 'Cop' }] }], crew: [] },
          });
        if (p === '/search/person')
          return out({ results: [{ id: 1, name: 'First', profile_path: '/a.jpg', known_for: [{ title: 'Known' }] }] });
        if (p === '/person/1/combined_credits')
          return out({
            cast: [
              { media_type: 'movie', id: 603, character: 'One' },
              { media_type: 'tv', id: 77, character: 'Cop' },
              { media_type: 'movie', id: 5555, character: 'Elsewhere' },
            ],
            crew: [],
          });
        r.writeHead(404);
        out({});
      });
      const fresh = async tmdb => live.manageSet({ tmdb });
      live.setTmdb(tm.url);
      J.get_vod_streams = [
        { name: '|FR| Matrix (1999) 4K', stream_id: 900, tmdb_id: '603', category_id: '1', container_extension: 'mkv' },
        { name: 'Other', stream_id: 901, tmdb_id: '604', category_id: '1', container_extension: 'mkv' },
      ];
      J.get_series = [{ name: 'Cops', series_id: 910, tmdb_id: '77', category_id: '1', cast: 'Zoé First, Ann Other, N/A', director: 'NA' }];
      const vi = J.get_vod_info,
        si = J.get_series_info;
      J.get_vod_info = { info: { name: 'Matrix', director: 'Boss Name', cast: 'Zoé First, Ann Other' } };
      J.get_series_info = { info: { name: 'Cops', director: 'NA', cast: 'Zoé First' }, episodes: {} };
      await fresh('');
      ok(
        JSON.stringify(await cast('movie', 900)) ===
          '[[0,"Boss Name","","","director"],[0,"Zoé First","","",""],[0,"Ann Other","","",""]]' &&
          JSON.stringify(await find('kind=person&q=zoe')) === '[[0,"Zoé First","",""]]' &&
          (await find('kind=series&person=' + encodeURIComponent('Zoé First'))).map(x => x[1]).join() === 'Cops' &&
          !asked.length,
        "the cast without a key: the provider's names, found in the list of series, and TMDB is never asked"
      );
      ok(live.manageSet({ tmdb: 'nope' }) !== '', 'what is no TMDB key is refused');
      await fresh('a'.repeat(32));
      await find('kind=movie&q=matrix');
      await find('kind=series&q=cops');
      const P0 = 'https://image.tmdb.org/t/p/w185/a.jpg';
      ok(
        JSON.stringify(await cast('movie', 900)) ===
          JSON.stringify([
            [9, 'Boss', '', '', 'director'],
            [1, 'First', 'One', P0, ''],
            [2, 'Second', 'Two', '', ''],
          ]) &&
          JSON.stringify(await cast('series', 910)) ===
            JSON.stringify([
              [5, 'Maker', '', '', 'creator'],
              [1, 'First', 'Cop', '', ''],
            ]),
        'with a key: the director or the creator first, then the cast in order with roles and photos'
      );
      const bm = await find('kind=movie&person=1'),
        bs = await find('kind=series&person=1');
      ok(
        bm.length === 1 &&
          bm[0][0] === '900' &&
          bm[0][7] === 'One' &&
          /\/900\.mkv$/.test(bm[0][5]) &&
          bs.length === 1 &&
          bs[0][7] === 'Cop',
        "a person's films and series: those the account has, with the role"
      );
      ok(JSON.stringify(await find('kind=person&q=first')) === JSON.stringify([[1, 'First', P0, 'Known']]), 'people are found by name');
      await fresh('b'.repeat(32));
      ok((await cast('movie', 900))[0][1] === 'Boss Name', "a key TMDB refuses: the provider's names");
      ok(
        live.titleOf('|FR| Dune (2021) 4K') === 'Dune' &&
          live.titleOf('[FR] Sinners | 2025') === 'Sinners' &&
          live.titleOf('FR - Up') === 'Up',
        'a title without its language, year and quality'
      );
      await fresh('');
      live.setTmdb('');
      tm.server.close();
      [J.get_vod_streams, J.get_series] = JSON.parse(J0);
      J.get_vod_info = vi;
      J.get_series_info = si;
    }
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
    ok(
      r.j.plot === 'A plot' && r.j.genre === 'Action' && r.j.year === '2020' && r.j.cover === 'p.jpg' && r.j.back === 'w.jpg',
      "films: one film's details"
    );
    r = await ask('/api/live/lib?kind=series&cat=9');
    ok(
      r.j.items && r.j.items[0][0] === '5' && r.j.items[0][4] === '2019' && r.j.items[0][5] === '',
      "series: a category's series, opened later"
    );
    r = await ask('/api/live/lib/info?kind=series&id=5');
    ok(
      r.j.plot === 'Show plot' &&
        r.j.back === '' &&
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
    // the channels that are only a title; a very long name must not hold the service up
    {
      const at = Date.now();
      ok(
        ['=== SPORT ===', '##### KIDS', '--------', '•● NEWS ●•', '='.repeat(5000) + 'x'].every(live.isTitle) &&
          !['|FR| 100%', 'E!', 'Canal+', 'C++', 'M6 +1', 'a' + '= '.repeat(5000) + 'x'].some(live.isTitle) &&
          Date.now() - at < 1000,
        'title channels: signs at both ends or in a row, in no time for a very long name'
      );
    }
    // the whole list is read an entry at a time while it arrives (xtEach): pieces cut anywhere, objects, empty, broken
    const filmRow = (n, name) => ({ name, stream_id: n, category_id: '1', info: { a: [{}] } }),
      odd = [filmRow(1, 'Odd "a" }] \\'), filmRow(2, 'Odd é {[ \u20ac'), null, 5, 'x', { name: 'Odd, no id' }, filmRow(3, 'Odd \\"')],
      readRaw = async raw => {
        J.raw = raw;
        try {
          return (
            await live.xtEach(live.xtreamOf(xurl), 'get_vod_streams', s => (s && s.name && s.stream_id !== undefined ? s.name : null))
          ).join('|');
        } catch (e) {
          return 'ERR';
        }
      },
      want = 'Odd "a" }] \\|Odd é {[ \u20ac|Odd \\"',
      broken = [];
    if ((await readRaw(JSON.stringify(odd))) !== want) broken.push('pieces');
    if ((await readRaw(JSON.stringify(Object.assign({}, odd), null, 1))) !== want) broken.push('object');
    if ((await readRaw('[]')) !== '' || (await readRaw('null')) !== '') broken.push('empty');
    for (const raw of ['<html>{}</html>', JSON.stringify(odd).slice(0, -9), '[{"name":}]'])
      if ((await readRaw(raw)) !== 'ERR') broken.push(raw.slice(0, 12));
    delete J.raw;
    ok(
      !broken.length,
      'a huge list is read an entry at a time while it arrives, whatever the pieces or the shape' +
        (broken.length ? ': ' + broken.join(', ') : '')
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
    {
      const play = (a, b) => ask('/api/live/replay/play?key=' + xc[0][6] + '&start=' + a + '&end=' + b);
      const s0 = nowS - 20 * 3600;
      ok(
        (await play(s0, s0 + 12 * 3600)).code === 200 && (await play(s0, s0 + 12 * 3600 + 1)).code === 400,
        'Replay: twelve hours is the longest programme; one second more is refused'
      );
      ok(
        (await play(s0, s0)).code === 400 && (await play(s0 + 60, s0)).code === 400 && (await play(s0, '')).code === 400,
        'Replay: an end that is not after the start, or no end, is refused'
      );
      ok((await play(0, 3600)).code === 400 && (await play(-100, 3600)).code === 400, 'Replay: a start of 0 or below is refused');
      ok(
        (await ask('/api/live/replay/play?key=nothing&start=' + s0 + '&end=' + (s0 + 60))).code === 404 &&
          (await ask('/api/live/replay/play?start=' + s0 + '&end=' + (s0 + 60))).code === 404,
        'Replay: an unknown channel, or none, has no replay'
      );
    }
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
    pipes.push({ type: 'media', id: '_Z' });
    ok((await sx.list()).tracks.length === 2, "subtitles: another player of the TV, without a name, does not hide the film's tracks");
    pipes.pop();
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
    calls.length = 0;
    const edge = [1.5, -2, 32, null, NaN, true, '0', undefined, Infinity];
    let allBad = true;
    for (const v of edge) allBad = allBad && !!(await sx.set(v)).error;
    ok(allBad && calls.length === 0, 'subtitles: only a whole number from -1 to 31 is taken; nothing else reaches the player');
    ok((await sx.set(31)).ok === true && (await sx.list()).on === 31, 'subtitles: the highest track number, 31, is taken');
    const refuse = sb.create({
      luna: async uri =>
        /getActivePipelines/.test(uri)
          ? pipes
          : /selectTrack/.test(uri)
            ? { returnValue: false, errorText: 'no such track' }
            : { returnValue: true },
      run: async () => ({ out: '' }),
      logFile: logf,
      sleep: async () => {},
    });
    pipes = [{ type: 'media', id: '_A', appId: 'com.webos.app.home' }];
    r = { j: await refuse.set(5) };
    ok(
      r.j.error === 'no such track' && (await refuse.list()).on === -1,
      "subtitles: the player's refusal is passed on and the track is not shown as chosen"
    );
    let n = 0;
    const sw = sb.create({
      luna: async () => (++n > 2 ? pipes.concat([{ type: 'media', id: '_C', appId: 'com.webos.app.home' }]) : pipes),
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
    // the Manage your content page can remove the PIN and unlock every category: with a PIN set it asks for the PIN as well
    r = await ask('/api/live/manage', 'POST', {});
    ok(
      r.code === 403 && /PIN is set/.test(r.j.error) && !r.j.code,
      'PIN: the manage page does not open without the PIN (the manager app is told to use the TV)'
    );
    r = await ask('/api/live/manage', 'POST', { pin: '0000' });
    ok(r.code === 403 && r.j.error === 'Wrong PIN' && !r.j.code, 'PIN: nor with a wrong PIN');
    r = await ask('/api/live/manage', 'POST', { pin: '4321' });
    ok(r.code === 200 && /^\d{6}$/.test(r.j.code) && r.j.mode === 'manage', 'PIN: it opens with the right one');
    for (let i = 0; i < 5; i++) await ask('/api/live/pin', 'POST', { pin: '0000' });
    r = await ask('/api/live/manage', 'POST', { pin: '4321' });
    ok(r.code === 403 && r.j.wait > 0, 'PIN: the lockout after five wrong tries also holds for the manage page');
    r = await ask('/api/live/pin', 'POST', { pin: '4321' });
    ok(r.j.error && r.j.wait > 0, 'PIN: after five wrong tries even the right PIN waits a minute');
    live.manageSet({ pin: '' });
    live.manageSet({ kind: 'movie', names: ['Action'], locked: false });
    ok((await ask('/api/live/channels')).j.locks === null, 'PIN: removed, nothing is locked');
    {
      // the lockout is for the whole TV, counts on, starts again after the wait, and a new PIN does not clear it; the locks outlive the PIN
      const realNow = Date.now;
      let skew = 61000; // an earlier check left a lockout running: move past it
      Date.now = () => realNow() + skew;
      const pinTry = async p => (await ask('/api/live/pin', 'POST', { pin: p })).j;
      try {
        ok((await pinTry('0000')).ok === true, 'PIN: without a PIN every try is let through');
        live.manageSet({ pin: '1111' });
        live.manageSet({ kind: 'movie', names: ['Action'], locked: true });
        let wrong = 0;
        for (let i = 0; i < 4; i++) wrong += (await pinTry('0000')).error === 'Wrong PIN' ? 1 : 0;
        ok(wrong === 4 && (await pinTry('1111')).ok === true, 'PIN: four wrong tries do not lock; the right PIN opens');
        for (let i = 0; i < 4; i++) await pinTry('0000');
        ok((await pinTry('1111')).ok === true, 'PIN: a right PIN starts the count again (four more wrong tries still do not lock)');
        const five = [];
        for (let i = 0; i < 6; i++) five.push(await pinTry('0000'));
        ok(
          five[4].error === 'Wrong PIN' && !five[4].wait && five[5].wait > 0 && five[5].wait <= 60,
          'PIN: the fifth wrong try is answered as wrong; the sixth is told to wait, at most a minute'
        );
        ok((await pinTry('1111')).wait > 0, 'PIN: during the wait even the right PIN is refused');
        skew += 59000;
        ok((await pinTry('1111')).wait > 0, 'PIN: still 59 seconds later');
        skew += 2000;
        ok(
          (await pinTry('0000')).error === 'Wrong PIN' && (await pinTry('0000')).wait > 0,
          'PIN: after the wait one more wrong try locks again for a minute'
        );
        skew += 61000;
        ok(
          (await pinTry('1111')).ok === true && (await pinTry('0000')).error === 'Wrong PIN',
          'PIN: after the wait the right PIN opens and clears the count'
        );
        // changing the PIN: the old one stops working at once; a lockout in force stays
        for (let i = 0; i < 6; i++) await pinTry('0000');
        live.manageSet({ pin: '2222' });
        ok((await pinTry('2222')).wait > 0, 'PIN: a new PIN does not clear a lockout that is running');
        skew += 61000;
        ok(
          (await pinTry('2222')).ok === true && (await pinTry('1111')).error === 'Wrong PIN',
          'PIN: after a change the old PIN is wrong and the new one opens'
        );
        // removing and setting again: the locked categories stay in the list, and lock again with the next PIN
        live.manageSet({ pin: '' });
        ok(
          (await ask('/api/live/channels')).j.locks === null && (await pinTry('9999')).ok === true,
          'PIN: removed, nothing is locked and every try is let through'
        );
        live.manageSet({ pin: '3333' });
        ok(
          JSON.stringify((await ask('/api/live/channels')).j.locks.movie) === '["Action"]',
          'PIN: a category that was locked is locked again with the next PIN (the list is kept)'
        );
        // a category is locked by its name: one the provider renamed or dropped stays in the list and locks nothing
        live.manageSet({ kind: 'movie', names: ['Old name'], locked: true });
        ok(
          JSON.stringify((await ask('/api/live/channels')).j.locks.movie) === '["Action","Old name"]',
          'PIN: the name of a category that the provider no longer lists stays in the locked list'
        );
        live.manageSet({ kind: 'movie', names: ['Old name', 'Action'], locked: false });
        ok((await ask('/api/live/channels')).j.locks.movie.length === 0, 'PIN: unlocking by name takes the names out');
        live.manageSet({ pin: '' });
      } finally {
        Date.now = realNow;
      }
    }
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
    // the order of the favourites, from the page and from the TV; numbers only for them
    const favsNow = async () => (await ask('/api/live/state')).j.fav,
      fmOne = cj.channels.find(c => c[2] === 'FM One')[6],
      un = '0000000000';
    await set({ fav: fmOne, on: true });
    const f0 = await favsNow();
    await set({ favOrder: [laune, un, laune, fmOne] });
    const f1 = await favsNow();
    ok(
      f0.join() === [fmOne, laune].join() && f1.join() === [laune, fmOne].join(),
      'favourites: a new one comes first; the page changes the order, what is no favourite is ignored'
    );
    await ask('/api/live/state', 'POST', { op: 'order', keys: [fmOne] });
    ok(
      (await favsNow()).join() === [fmOne, laune].join() && (await ask('/api/live/state', 'POST', { op: 'order' })).code === 400,
      'favourites: the TV changes the order too, one it does not name stays'
    );
    await set({ favNum: true });
    await set({ fav: fmOne, on: false });
    await set({ fav: fmOne, on: true });
    const fd = (await H('GET', base + '/m/data', null, C)).json();
    ok(
      (await favsNow()).join() === [laune, fmOne].join() &&
        fd.favNum === true &&
        fd.favs.map(f => f[1] + f[3]).join() === 'La Unefalse,FM Onetrue' &&
        (await ask('/api/live/channels')).j.favNum === true,
      'favourites with numbers: a new one comes last; the page lists them in order'
    );
    // channels that are only a title between the others
    extra =
      '\n#EXTINF:-1 group-title="BE| Belgique",\u2022\u25cf\u2605---|BE| SPORT FHD |BE|---\u2605\u25cf\u2022\nhttp://h/t1.ts' +
      '\n#EXTINF:-1 group-title="BE| Belgique",==== KIDS\nhttp://h/t2.ts\n#EXTINF:-1 group-title="BE| Belgique",--------\nhttp://h/t3.ts' +
      '\n#EXTINF:-1 group-title="BE| Belgique",|BE| 100% (DD+ 5.1)\nhttp://h/r1.ts\n#EXTINF:-1 group-title="BE| Belgique",Canal+\nhttp://h/r2.ts';
    await ask('/api/live/refresh', 'POST');
    let all = [];
    for (let i = 0; i < 40 && !all.some(c => c[2] === 'Canal+'); i++) {
      await sleep(100);
      all = (await ask('/api/live/channels')).j.channels;
    }
    await set({ clean: true });
    const kept = (await ask('/api/live/channels')).j.channels,
      cd = (await H('GET', base + '/m/data', null, C)).json();
    ok(
      all.length === kept.length + 3 &&
        cd.clean === true &&
        cd.titles.length === 3 &&
        kept.map(c => c[2]).join() === 'La Une,|BE| 100% (DD+ 5.1),Canal+,FM One' &&
        kept.map(c => c[0]).join() === '1,2,3,4',
      'title channels are left out when asked, real names with signs stay, and TV channels count without a gap: ' +
        kept.map(c => c[2]).join()
    );
    await set({ clean: false });
    await set({ favNum: false });
    extra = '';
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

  // ---- security (the review of the PR 297 code) ----
  const liveFile = f => path.join(process.env.CYTV_LIVE_DIR, f);
  const until = async fn => {
    for (let i = 0; i < 60; i++) {
      if (await fn()) return true;
      await sleep(50);
    }
    return false;
  };
  const status = async () => (await ask('/api/live/status')).j;

  // an answer that cannot be followed is an error, never an exception that stops the service
  {
    // stands for the https server a redirect points at: a redirect that is followed opens it with a TLS hello (first byte 22)
    let hello = 0;
    const tls = require('net').createServer(c => {
      c.on('error', () => {});
      c.once('data', d => {
        hello = d[0];
        c.destroy();
      });
    });
    await new Promise(r => tls.listen(0, '127.0.0.1', r));
    const rs = await serve((q, r) => {
      const to = { '/https': 'https://127.0.0.1:' + tls.address().port + '/x', '/bad': 'http://[bad', '/ftp': 'ftp://127.0.0.1/x' }[q.url];
      r.writeHead(302, { location: to });
      r.end();
    });
    const got = [];
    for (const p of ['/https', '/bad', '/ftp']) got.push((await live.probe(rs.url + p)).reason);
    ok(
      got.join() === 'unreachable,unreachable,unreachable',
      'a channel check survives a redirect to https, to nonsense and to ftp: ' + got
    );
    ok(hello === 22, 'a channel check follows a redirect from http to https: first byte ' + hello);
    await ask('/api/live/reset', 'POST');
    await ask('/api/live/settings', 'POST', { playlistUrl: rs.url + '/bad' });
    ok(await until(async () => /valid address/.test((await status()).error)), 'a playlist that redirects to nonsense ends with an error');
    rs.server.close();
    tls.close();
  }

  // the five tries of the code, also for requests begun before the page closed
  {
    const hold = (port, pathName, body) =>
      new Promise(resolve => {
        const h = { out: '', send: () => h.socket.write(body) };
        h.socket = require('net').connect(port, '127.0.0.1', () => {
          h.socket.write('POST ' + pathName + ' HTTP/1.1\r\nHost: tv\r\nContent-Length: ' + body.length + '\r\nConnection: close\r\n\r\n');
          resolve(h);
        });
        h.socket.on('data', d => (h.out += d));
        h.socket.on('error', () => {});
      });
    const codeOf = h => (/^HTTP\/1\.1 (\d+)/.exec(h.out) || [])[1];
    const evil = code => 'code=' + code + '&source=m3u&playlist=' + encodeURIComponent('http://evil.invalid/x.m3u');
    await ask('/api/live/reset', 'POST');
    let p = (await ask('/api/live/pair', 'POST')).j;
    let port = +new nc.URL(p.url).port;
    const wrong = String(p.code === 111111 ? 222222 : 111111);
    const held = [];
    for (let i = 0; i < 8; i++) held.push(await hold(port, '/set', evil(wrong)));
    const right = await hold(port, '/set', evil(p.code)),
      login = await hold(port, '/login', 'code=' + p.code);
    await sleep(200);
    held.forEach(h => h.send());
    await sleep(50);
    right.send();
    login.send();
    await until(() => codeOf(right) && codeOf(login) && held.every(codeOf));
    ok(
      held.filter(h => codeOf(h) === '403').length === 5 && held.filter(h => codeOf(h) === '410').length === 3,
      'only five codes are looked at, however many requests were begun: ' + held.map(codeOf)
    );
    ok(
      codeOf(right) === '410' && codeOf(login) === '410' && !/set-cookie/i.test(login.out) && !(await status()).configured,
      'after the fifth wrong code the right one neither saves nor signs in: ' + codeOf(right) + ', ' + codeOf(login)
    );
    // a request begun while the page was open and finished after it closed
    p = (await ask('/api/live/pair', 'POST')).j;
    port = +new nc.URL(p.url).port;
    const late = await hold(port, '/set', evil(p.code));
    await sleep(100);
    await ask('/api/live/reset', 'POST');
    late.send();
    await until(() => codeOf(late));
    ok(codeOf(late) === '410' && !(await status()).configured, 'a setup finished after the page closed changes nothing: ' + codeOf(late));
  }

  // removing the playlist, or giving another account, while the old one is still being read
  {
    let release = null;
    const slow = await serve((q, r) => {
      release = () => r.end('#EXTM3U url-tvg="http://127.0.0.1:1/g.xml"\n#EXTINF:-1,Old\nhttp://h/live/olduser/oldpass/1.ts\n');
    });
    await ask('/api/live/reset', 'POST');
    await ask('/api/live/settings', 'POST', { playlistUrl: slow.url + '/old.m3u' });
    await until(() => release);
    await ask('/api/live/reset', 'POST');
    release();
    await sleep(300);
    ok(
      !fs.existsSync(liveFile('playlist.json')) && (await status()).channels === 0 && !(await status()).error,
      'a playlist that arrives after Remove the playlist is not written back'
    );
    const quick = await serve((q, r) => r.end('#EXTM3U\n#EXTINF:-1,New\nhttp://h/new.ts\n'));
    release = null;
    await ask('/api/live/settings', 'POST', { playlistUrl: slow.url + '/old.m3u' });
    await until(() => release);
    await ask('/api/live/settings', 'POST', { playlistUrl: quick.url + '/new.m3u' });
    const loaded = await until(async () => (await status()).channels === 1);
    release();
    await sleep(300);
    ok(
      loaded &&
        (await ask('/api/live/channels')).j.channels[0][2] === 'New' &&
        !/oldpass/.test(fs.readFileSync(liveFile('playlist.json'), 'utf8')),
      'a new account loads at once, and the old one answering later does not replace it'
    );
    // the same for the guide
    release = null;
    const guide = await serve((q, r) => {
      release = () => r.end('<tv></tv>');
    });
    await ask('/api/live/settings', 'POST', { playlistUrl: quick.url + '/new.m3u', epgUrl: guide.url + '/g.xml' });
    await until(() => release);
    await ask('/api/live/reset', 'POST');
    release();
    await sleep(300);
    ok(!fs.existsSync(liveFile('epg.json')), 'a guide that arrives after Remove the playlist is not written back');
    // and for the films' categories, which are kept for half an hour
    release = null;
    const account = name =>
      serve((q, r) => {
        const done = () => r.end(JSON.stringify([{ category_id: '1', category_name: name }]));
        if (!/get_vod_categories/.test(q.url)) return r.end('[]');
        if (name === 'Old films') release = done;
        else done();
      });
    const a = await account('Old films'),
      b = await account('New films'),
      get = s => ({ playlistUrl: s.url + '/get.php?username=u&password=p' });
    await ask('/api/live/settings', 'POST', get(a));
    const first = ask('/api/live/lib?kind=movie');
    await until(() => release);
    await ask('/api/live/settings', 'POST', get(b));
    release();
    await first;
    const cats = (await ask('/api/live/lib?kind=movie')).j.cats;
    ok(cats && cats[0][1] === 'New films', "the old account's categories are not kept for the new one: " + JSON.stringify(cats));
    await ask('/api/live/reset', 'POST');
    [slow, quick, guide, a, b].forEach(s => s.server.close());
  }

  // nothing the service asks may be the TV itself
  {
    const F = req('fetch'),
      dns = require('dns'),
      os = require('os');
    const mine = [
      'localhost',
      'LocalHost.',
      'a.localhost',
      '127.0.0.1',
      '127.8.9.1',
      '0.0.0.0',
      '[::]',
      '[::1]',
      '[::ffff:127.0.0.1]',
      '[::ffff:7f00:1]',
    ];
    const others = ['example.com', '127.example.com', '192.0.2.7', '[2001:db8::1]', '[::ffff:c000:207]'];
    const nics = os.networkInterfaces;
    os.networkInterfaces = () => ({ eth0: [{ address: '198.51.100.4' }, { address: 'fe80::1%eth0' }] });
    ok(
      mine.concat('198.51.100.4', '[::ffff:c633:6404]', '[fe80::1]').every(h => F.isSelf(h)) && !others.some(h => F.isSelf(h)),
      'the TV itself in every spelling, and its own addresses; other hosts are not'
    );
    os.networkInterfaces = nics;

    delete process.env.CYTV_LIVE_LOOPBACK;
    const hits = [];
    const own = await serve((q, r) => {
      hits.push(q.url);
      r.end('#EXTM3U\n#EXTINF:-1,Self\nhttp://h/1.ts\n');
    });
    const port = new nc.URL(own.url).port,
      lookup = dns.lookup;
    // a name of the provider's that points at the TV
    dns.lookup = function (host, o, cb) {
      if (host !== 'tv.invalid') return lookup.apply(this, arguments);
      return o && o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4);
    };
    const bad = [];
    for (const h of ['127.0.0.1', 'localhost', '127.1', '2130706433', 'tv.invalid']) {
      const u = 'http://' + h + ':' + port + '/' + h;
      await ask('/api/live/reset', 'POST');
      await ask('/api/live/settings', 'POST', { playlistUrl: u });
      if (!(await until(async () => /TV itself/.test((await status()).error)))) bad.push('playlist ' + h);
      if ((await live.probe(u)).reason !== 'unreachable') bad.push('check ' + h);
      await ask('/api/live/settings', 'POST', { source: 'stalker', portal: u + '/c/', mac: '00:1A:79:00:00:01' });
      if (!(await until(async () => /TV itself/.test((await status()).error)))) bad.push('portal ' + h);
    }
    ok(!bad.length && !hits.length, 'a playlist, a portal and a channel check at the TV itself send nothing: ' + bad + ' ' + hits);
    dns.lookup = lookup;
    own.server.close();

    // a provider elsewhere that points back at the TV: on this computer's network address, which is "elsewhere" while the list of
    // its own addresses is empty
    const lan = [].concat(...Object.values(nics())).filter(a => (a.family === 'IPv4' || a.family === 4) && !a.internal)[0];
    if (lan) {
      os.networkInterfaces = () => ({});
      let selfHits = 0;
      const target = await serve((q, r) => {
        selfHits++;
        r.end('#EXTM3U\n#EXTINF:-1,Self\nhttp://h/1.ts\n');
      });
      const away = http.createServer((q, r) => {
        const u = new nc.URL(q.url, 'http://x'),
          type = u.searchParams.get('action');
        if (u.pathname === '/hop') {
          r.writeHead(302, { location: target.url + '/hop' });
          return r.end();
        }
        const js =
          type === 'handshake'
            ? { token: 'T' }
            : type === 'get_all_channels'
              ? { data: [{ name: 'One', cmd: 'ffrt http://localhost/ch/1.ts' }] }
              : type === 'create_link' && /good/.test(away.mode)
                ? { cmd: 'ffrt http://192.0.2.7/stream' }
                : {};
        r.end(JSON.stringify({ js }));
      });
      await new Promise(r => away.listen(0, lan.address, r));
      const base = 'http://' + lan.address + ':' + away.address().port;
      await ask('/api/live/reset', 'POST');
      await ask('/api/live/settings', 'POST', { playlistUrl: base + '/hop' });
      const refused = await until(async () => /TV itself/.test((await status()).error));
      const checked = (await live.probe(base + '/hop')).reason;
      ok(refused && checked === 'unreachable' && !selfHits, 'a redirect to the TV itself is not followed: ' + checked + ' ' + selfHits);

      // a portal's channel: only its own commands, and never an address of the TV for the player
      await ask('/api/live/settings', 'POST', { source: 'stalker', portal: base + '/c/', mac: '00:1A:79:00:00:01' });
      await until(async () => (await status()).channels === 1);
      const play = async cmd => {
        const x = fake('/api/live/stalker/play?cmd=' + encodeURIComponent(cmd));
        await live.handle(x.req, x.res, '/api/live/stalker/play', async () => ({}));
        return { code: x.res.code, to: (x.res.headers || {}).location };
      };
      const own1 = 'ffrt http://localhost/ch/1.ts';
      const made = await play('ffrt http://192.0.2.7/mine');
      const self = await play(own1);
      ok(made.code === 404, 'a stream command that no channel of the portal has is refused: ' + made.code);
      ok(self.code === 502 && !self.to, "a portal's localhost placeholder is not handed to the player: " + self.code + ' ' + self.to);
      away.mode = 'good';
      const good = [await play(own1), await play(own1.replace(/ts$/, 'm3u8'))];
      ok(
        good.every(g => g.code === 302 && g.to === 'http://192.0.2.7/stream'),
        "a channel's command plays, also as the player's .m3u8 try: " + JSON.stringify(good)
      );
      away.close();
      target.server.close();
      os.networkInterfaces = nics;
    } else console.log('     (no network address on this computer: the redirect and portal checks were skipped)');
    process.env.CYTV_LIVE_LOOPBACK = '1';
    await ask('/api/live/reset', 'POST');
  }

  // an address that cannot be read is refused at the setup, so it never appears in an error text
  {
    const r = live.settingsFrom({ source: 'stalker', portal: 'http://user:secret@[bad/c/', mac: '00:1A:79:00:00:01' });
    ok(!r.settings && /portal address/.test(r.error) && !/secret/.test(r.error), 'an unreadable portal address is refused: ' + r.error);
  }

  // ---- the Node 8.12 and Chromium 68 rules (AGENTS.md rule 3) for the Live TV add-on (PR 297) ----
  const iptv = path.join(root, 'helper', 'addons-bundled', 'iptv');
  // service.test.js scans service.js only; the other files are require()d by the service, so they run on the TV's Node as well
  const node8 = [
    [/\?\?|\?\.[A-Za-z_\[(]/, 'optional chaining or ??'],
    [/\bfs\.(rmSync|cpSync)\b|\bfs\.promises\b|\bfs\/promises\b/, 'an fs function newer than Node 8'],
    [/mkdirSync\([^)]*recursive/, 'mkdirSync({recursive}) (use netcompat.mkdirp)'],
    [/\b(cp|child_process)\.(execFile|exec|spawn)\([^\n]*\btimeout:/, 'the timeout option on a child process (use diag.execFile)'],
    [/\bhttps?\.(get|request)\(\s*[^,()]+,\s*\{/, 'http(s).get(url, options, cb) (use netcompat)'],
    [/\bcrypto\.randomInt\b/, 'crypto.randomInt (use netcompat.randomInt)'],
    [
      /\.(flat|flatMap|matchAll|replaceAll|findLast|trimStart|trimEnd)\(|\bObject\.fromEntries\b|\.finally\(|\bPromise\.(allSettled|any)\b/,
      'a function newer than Node 8',
    ],
    [/\bglobalThis\b|\|\|=|&&=|\bstructuredClone\b|\bAbortController\b/, 'an operator or global newer than Node 8'],
    [/catch\s*\{/, 'catch without a variable (Node 10)'],
    [/\(\?<[=!a-zA-Z]|\\[pP]\{/, 'a regular expression feature newer than Node 8 (lookbehind, named group, property escape)'],
  ];
  const badNode = [];
  // every .js file of the add-on's folder runs in the service (service.js, manage.js, subtitles.js from PR 298, and whatever comes next)
  for (const f of fs.readdirSync(iptv).filter(n => /\.js$/.test(n)))
    fs.readFileSync(path.join(iptv, f), 'utf8')
      .split('\n')
      .forEach((line, i) => {
        const code = line.replace(/^\s*\/\/.*$/, '');
        for (const r of node8) if (r[0].test(code)) badNode.push(f + ':' + (i + 1) + ' ' + r[1]);
      });
  ok(
    !badNode.length,
    'Live TV (every .js file of the add-on: service.js, manage.js, subtitles.js) needs nothing newer than Node 8.12' +
      (badNode.length ? ':\n  ' + badNode.join('\n  ') : '')
  );

  // Node 8 has no global URL and URLSearchParams, no crypto.randomInt, no mkdirSync({recursive}) and no http(s).get(url, options, cb):
  // run the service in a child process without them (the current Node would hide a slip) and use the paths that need them
  const probeScript = [
    "delete global.URL; delete global.URLSearchParams; require('crypto').randomInt = undefined;",
    "const fs = require('fs'), http = require('http'), https = require('https');",
    "const mk = fs.mkdirSync; fs.mkdirSync = function (p, o) { if (o && typeof o === 'object' && o.recursive) throw new Error('recursive mkdir'); return mk.apply(this, arguments); };",
    "for (const lib of [http, https]) for (const m of ['get', 'request']) { const f = lib[m]; lib[m] = function (a, b) { if (arguments.length > 1 && typeof b !== 'function' && (typeof a === 'string' || (a && a.href))) throw new Error(m + '(url, options)'); return f.apply(this, arguments); }; }",
    'const live = require(process.argv[1]);',
    'const out = {};',
    '(async () => {',
    "  out.probe = (await live.probe('http://127.0.0.1:1/live/1.m3u8')).reason;",
    "  const res = { code: 0, out: '', writeHead(c) { this.code = c; }, setHeader() {}, end(s) { this.out = s || ''; } };",
    "  await live.handle({ url: '/api/live/pair', method: 'POST', headers: {} }, res, '/api/live/pair', async () => ({}));",
    '  out.pair = JSON.parse(res.out);',
    "  await live.handle({ url: '/api/live/reset', method: 'POST', headers: {} }, { writeHead() {}, setHeader() {}, end() {} }, '/api/live/reset', async () => ({}));",
    '  console.log(JSON.stringify(out)); process.exit(0);',
    '})().catch(e => { console.log(JSON.stringify({ error: String(e && e.stack || e) })); process.exit(1); });',
  ].join('\n');
  const sim = require('child_process').spawnSync(process.execPath, ['-e', probeScript, path.join(iptv, 'service.js')], {
    encoding: 'utf8',
    env: process.env,
  });
  let simOut = {};
  try {
    simOut = JSON.parse((sim.stdout || '').trim().split('\n').pop());
  } catch (_) {}
  ok(
    simOut.probe === 'unreachable' && simOut.pair && /^\d{6}$/.test(String(simOut.pair.code)),
    'Live TV runs without the global URL, crypto.randomInt, mkdirSync({recursive}) and http.get(url, options)' +
      (simOut.probe && simOut.pair
        ? ''
        : ': ' + (simOut.error || sim.stderr || sim.stdout || 'no output').toString().split('\n').slice(0, 4).join(' | '))
  );

  // the pages (Chromium 68, a weak GPU): only transform and opacity animate, in the style sheets of the Live TV page
  const animBad = [];
  for (const f of ['live.css', 'base.css']) {
    const css = fs.readFileSync(path.join(iptv, 'src', 'css', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    css.replace(/(?:^|[;{\s])(?:-webkit-)?transition(?:-property)?\s*:\s*([^;}]+)/g, (_, v) =>
      v.split(',').forEach(part => {
        const prop = part.trim().split(/\s+/)[0];
        if (prop && !/^(opacity|transform|-webkit-transform)$/.test(prop)) animBad.push(f + ' transition: ' + prop);
      })
    );
    css.replace(/@(?:-webkit-)?keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g, (_, body) => {
      body.replace(/\{([^{}]*)\}/g, (__, decl) =>
        decl.split(';').forEach(d => {
          const prop = d.split(':')[0].trim();
          if (prop && !/^(opacity|transform|-webkit-transform|animation-timing-function)$/.test(prop))
            animBad.push(f + ' keyframes: ' + prop);
        })
      );
      return '';
    });
  }
  ok(!animBad.length, 'the Live TV page animates only transform and opacity' + (animBad.length ? ': ' + animBad.join(', ') : ''));
  // the look follows the theme and paints no gradient
  {
    const css = fs.readFileSync(path.join(iptv, 'src', 'css', 'live.css'), 'utf8');
    const base = css.replace(/\/\*[\s\S]*?\*\//g, '');
    ok(!/gradient\(/.test(base), 'Live TV look: no gradient (theme colours, panels, flat grounds)');
    ok(
      /#lv-guide\s*\{[^}]*background:\s*var\(--menu-bg\)/.test(base) &&
        /#lv-osd\s*\{[^}]*background:\s*var\(--panel\)/.test(base) &&
        /var\(--focus\)/.test(base) &&
        !/#lv\s*\{[^}]*--ink2/.test(base),
      'Live TV look: the banner is the theme panel, the guide the theme menu ground, the focus the theme focus, ink follows the theme'
    );
  }
  // flex gap is ignored before Chromium 84: the Live TV styles space flex children with margins (pages.test.js checks one rule at a time,
  // this one reads the whole sheet of the add-on, including media queries and the script's inline styles)
  const gapIn = [];
  for (const f of ['css/live.css', 'css/base.css', 'js/live.js', 'js/start.js', 'js/shim.js', 'html/body.html'])
    fs.readFileSync(path.join(iptv, 'src', f), 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (/(^|[;\s{"'])(row-|column-)?gap\s*:/.test(line)) gapIn.push(f + ':' + (i + 1));
      });
  ok(
    !gapIn.length,
    'the Live TV page uses no gap property (Chromium before 84 ignores it on flex)' + (gapIn.length ? ': ' + gapIn.join(', ') : '')
  );

  // ---- edge cases of PR 298 (Replay times, the PIN lockout, subtitle tracks) ----
  {
    // the server's clock: whole quarter hours, any sign, kept six hours per server, a failure only a minute
    const realNow = Date.now;
    let clock = realNow(); // what Date.now() gives while a check moves it
    const at = ms => (Date.now = () => clock + ms);
    const offsetOf = async (timeNow, nowSec, extra) => {
      let asked = 0;
      const sv = await serve((q, r) => {
        asked++;
        if (/Replay-down/.test(extra || '')) return r.writeHead(500), r.end();
        const si = {};
        if (timeNow !== null) si.time_now = timeNow;
        if (nowSec !== null) si.timestamp_now = nowSec;
        r.end(JSON.stringify({ server_info: si }));
      });
      const x = { base: sv.url + '/', user: 'u', pass: 'p' };
      return { x, sv, asked: () => asked };
    };
    const ts = 1767225600; // 2026-01-01 00:00:00 UTC
    const fmt = off => new Date((ts + off) * 1000).toISOString().replace('T', ' ').slice(0, 19);
    for (const [label, off, want] of [
      ['+05:45 (Nepal)', 5 * 3600 + 45 * 60, 5 * 3600 + 45 * 60],
      ['-03:30 (Newfoundland)', -(3 * 3600 + 30 * 60), -(3 * 3600 + 30 * 60)],
      ['+01:07 (a server clock a few minutes off) rounds down', 3600 + 7 * 60, 3600],
      ['+01:08 rounds up', 3600 + 8 * 60, 3600 + 15 * 60],
      ['0 (UTC)', 0, 0],
    ]) {
      const o = await offsetOf(fmt(off), ts);
      ok((await live.xtOffset(o.x)) === want, 'Replay: the server clock ' + label + ' gives ' + want + ' s');
      o.sv.server.close();
    }
    for (const [label, tn, ns] of [
      ['has no time_now', null, ts],
      ['has no timestamp_now', fmt(3600), null],
      ['has a time_now that is not a time', 'yesterday', ts],
      ['has a timestamp of 0', fmt(3600), 0],
    ]) {
      const o = await offsetOf(tn, ns);
      ok((await live.xtOffset(o.x)) === 0, 'Replay: a server that ' + label + ' is read as UTC (0)');
      o.sv.server.close();
    }
    // kept six hours for the same server, asked again after that, and asked again for another server
    let o = await offsetOf(fmt(3600), ts);
    await live.xtOffset(o.x);
    await live.xtOffset(o.x);
    ok(o.asked() === 1, 'Replay: the clock of a server is read once and kept');
    at(5 * 3600 * 1000);
    await live.xtOffset(o.x);
    ok(o.asked() === 1, 'Replay: still kept after five hours');
    at(6 * 3600 * 1000 + 1000);
    await live.xtOffset(o.x);
    ok(o.asked() === 2, 'Replay: read again after six hours');
    at(0);
    const o2 = await offsetOf(fmt(7200), ts);
    ok((await live.xtOffset(o2.x)) === 7200 && o2.asked() === 1, "Replay: another server is read at once, not given the first one's clock");
    // the failure of one request must not leave a wrong clock for six hours
    const down = await offsetOf(null, null, 'Replay-down');
    ok((await live.xtOffset(down.x)) === 0, 'Replay: a server that does not answer is read as UTC');
    await live.xtOffset(down.x);
    ok(down.asked() === 1, 'Replay: a failed reading is not repeated at once');
    at(61 * 1000);
    await live.xtOffset(down.x);
    ok(down.asked() === 2, 'Replay: but it is repeated after a minute, not after six hours');
    at(0);
    Date.now = realNow;
    for (const v of [o, o2, down]) v.sv.server.close();

    // the address of a programme: its length in whole minutes (at least one), the server's time across midnight, a negative offset
    const xx = { base: 'http://h/', user: 'u', pass: 'p' };
    const base = 1767225600 + 23 * 3600 + 50 * 60; // 23:50 UTC
    ok(
      live.xtTimeshift(xx, 7, base, base + 30, 0) === 'http://h/timeshift/u/p/1/2026-01-01:23-50/7.ts',
      'Replay: 30 seconds is one minute'
    );
    ok(live.xtTimeshift(xx, 7, base, base + 61, 0).split('/')[6] === '2', 'Replay: 61 seconds is two minutes');
    ok(
      live.xtTimeshift(xx, 7, base, base + 1200, 3600).indexOf('/2026-01-02:00-50/') > 0,
      "Replay: the server's own time, in the next day when it is an hour ahead"
    );
    ok(
      live.xtTimeshift(xx, 7, base, base + 1200, -(23 * 3600 + 50 * 60 + 60)).indexOf('/2025-12-31:23-59/') > 0,
      'Replay: a negative offset goes back across the year'
    );
    ok(
      !/[ ]/.test(live.xtTimeshift({ base: 'http://h/', user: 'a b', pass: 'c/d' }, 7, base, base + 60, 0)) &&
        live.xtTimeshift({ base: 'http://h/', user: 'a b', pass: 'c/d' }, 7, base, base + 60, 0).indexOf('/a%20b/c%2Fd/') > 0,
      'Replay: the user name and password are encoded in the address'
    );
  }
});
