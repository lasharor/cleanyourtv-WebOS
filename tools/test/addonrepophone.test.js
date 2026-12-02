// The phone page for add-on repositories (helper/addonrepophone.js): the page in the phone's language, the code in the header x-code
// (a wrong one is a 403 and the page closes after 8 of them), listing, adding (only with confirm === true) and removing, and the
// server that start() opens and stop() closes. The add-on logic itself is stand-in code here: only what the page passes on is tested.
const http = require('http');
const { ok, run, sleep, fake, req } = require('./lib');
const phone = req('addonrepophone');

// call handle() with a request that has headers
async function ask(p, url, method, headers, code, wrong) {
  const x = fake(url, method);
  x.req.headers = headers || {};
  await p.handle(x.req, x.res, code, wrong || (() => 1));
  let j = null;
  try {
    j = JSON.parse(x.res.out);
  } catch (_) {}
  return { code: x.res.code, headers: x.res.headers, j, out: x.res.out };
}
const request = (port, path, method, headers, body) =>
  new Promise(resolve => {
    const r = http.request(
      { host: '127.0.0.1', port, path, method, agent: false, headers: Object.assign({ connection: 'close' }, headers || {}) },
      res => {
        let b = '';
        res.on('data', d => (b += d));
        res.on('end', () => {
          let j = null;
          try {
            j = JSON.parse(b);
          } catch (_) {}
          resolve({ code: res.statusCode, body: b, j });
        });
      }
    );
    r.on('error', e => resolve({ code: 0, body: String(e), j: null }));
    r.end(body === undefined ? undefined : JSON.stringify(body));
  });

run(async () => {
  const calls = [];
  const repos = [{ name: 'official', url: 'https://example.org/index', official: true }];
  const deps = {
    list: () => repos,
    add: (spec, name, confirm) => {
      calls.push(['add', spec, name, confirm]);
      return confirm ? { added: name || spec, repos } : { error: 'Tick the box to confirm.' };
    },
    remove: name => {
      calls.push(['remove', name]);
      return name === 'official' ? { error: 'it cannot be removed' } : { repos };
    },
    lanIp: () => '127.0.0.1',
    lang: () => 'nl',
  };
  const p = phone.create(deps);

  // ---- the page ----
  let r = await ask(p, '/', 'GET', { 'accept-language': 'de' }, '123456');
  ok(
    r.code === 200 && /text\/html/.test(r.headers['content-type']) && r.headers['cache-control'] === 'no-store',
    'the page is HTML and is not cached'
  );
  ok(/<html lang=de>/.test(r.out), "the phone's own language comes first");
  const nl = await ask(p, '/', 'GET', {}, '123456');
  ok(
    /<html lang=nl>/.test(nl.out) && /<h1>Add-on-repositories<\/h1>/.test(nl.out),
    'without one, the language chosen in the manager is used'
  );
  ok(
    /<input type=checkbox id=t>/.test(r.out) && /class=w>/.test(r.out) && !/123456/.test(r.out),
    'it shows the warning and the confirm box, and never the code'
  );
  r = await ask(p, '/nothing', 'GET', {}, '123456');
  ok(r.code === 404, 'another path is a 404');

  // ---- the code ----
  let wrongs = 0;
  r = await ask(p, '/api/repos', 'GET', { 'x-code': '000000' }, '123456', () => ++wrongs);
  ok(r.code === 403 && wrongs === 1 && r.j.error === 'wrong code', 'a wrong code is a 403 and is counted');
  r = await ask(p, '/api/repos', 'GET', {}, '123456', () => ++wrongs);
  ok(r.code === 403 && wrongs === 2, 'no code is a 403 as well');
  r = await ask(p, '/api/repos', 'GET', { 'x-code': '12345' }, '123456', () => ++wrongs);
  ok(r.code === 403, 'a code that is a prefix of the right one is a 403');
  r = await ask(p, '/api/repos', 'GET', { 'x-code': '123456' }, '123456');
  ok(r.code === 200 && r.j.repos.length === 1 && r.j.repos[0].name === 'official', 'the right code lists the repositories');
  r = await ask(p, '/api/repos', 'PUT', { 'x-code': '123456' }, '123456');
  ok(r.code === 404, 'a method other than GET and POST is a 404');
  r = await ask(p, '/api/other', 'GET', { 'x-code': '123456' }, '123456');
  ok(r.code === 404, 'an unknown api path is a 404');

  // ---- the server ----
  ok(JSON.stringify(await p.start({ stop: true })) === '{}', 'start({stop: true}) opens nothing');
  const s = await p.start({});
  ok(
    s.url === 'http://127.0.0.1:' + phone.PORT && /^\d{6}$/.test(s.code) && s.qr === s.url + '/#' + s.code && s.seconds === 600,
    'start() gives the address, a 6-digit code, the QR address and 10 minutes'
  );
  const h = { 'x-code': s.code };
  r = await request(phone.PORT, '/api/repos', 'GET', h);
  ok(r.code === 200 && r.j.repos.length === 1, 'the open page answers with the code');
  r = await request(phone.PORT, '/api/add', 'POST', h, { add: 'user/repo', name: 'mine', confirm: true });
  ok(
    r.code === 200 && r.j.added === 'mine' && calls[0].join('|') === 'add|user/repo|mine|true',
    'adding passes the address, the name and the confirmation on'
  );
  calls.length = 0;
  r = await request(phone.PORT, '/api/add', 'POST', h, { add: 'user/repo', confirm: 'true' });
  ok(r.code === 400 && calls[0][3] === false, 'a confirm that is not the boolean true is not a confirmation');
  calls.length = 0;
  r = await request(phone.PORT, '/api/add', 'POST', h, { add: { x: 1 } });
  ok(
    calls[0][1] === '[object Object]' && r.code === 400,
    'an address that is not a text is made one and refused by the add-on logic, not crashed on'
  );
  calls.length = 0;
  r = await request(phone.PORT, '/api/remove', 'POST', h, { name: 'extra' });
  ok(r.code === 200 && calls[0].join('|') === 'remove|extra', 'removing passes the name on');
  r = await request(phone.PORT, '/api/remove', 'POST', h, { name: 'official' });
  ok(r.code === 400 && r.j.error === 'it cannot be removed', 'an error of the add-on logic is a 400 with its text');
  r = await request(phone.PORT, '/api/add', 'POST', h, undefined);
  ok(r.code === 400, 'a POST without a body is the same as an empty one');
  calls.length = 0;
  r = await request(phone.PORT, '/api/add', 'POST', h, 'not json');
  ok(r.code === 400 && calls[0][1] === '', 'a body that is not JSON counts as empty');
  r = await request(phone.PORT, '/api/nothing', 'POST', h, {});
  ok(r.code === 404, 'a POST to an unknown path is a 404');

  // eight wrong codes close the page
  for (let i = 0; i < 8; i++) await request(phone.PORT, '/api/repos', 'GET', { 'x-code': '999999' });
  await sleep(100);
  r = await request(phone.PORT, '/api/repos', 'GET', h);
  ok(r.code === 0, 'after 8 wrong codes the page is closed, even for the right code');

  // start again, then stop
  const s2 = await p.start({});
  ok(
    s2.code !== undefined && (await request(phone.PORT, '/api/repos', 'GET', { 'x-code': s2.code })).code === 200,
    'it can be opened again, with a new code'
  );
  const s3 = await p.start({});
  ok(
    (await request(phone.PORT, '/api/repos', 'GET', { 'x-code': s2.code })).code === 403 &&
      (await request(phone.PORT, '/api/repos', 'GET', { 'x-code': s3.code })).code === 200,
    'opening it again replaces the old page: the old code no longer works'
  );
  await p.start({ stop: true });
  await sleep(50);
  ok((await request(phone.PORT, '/api/repos', 'GET', { 'x-code': s3.code })).code === 0, 'start({stop: true}) closes the page');
  p.stop();

  // the port is taken
  const taken = http.createServer();
  await new Promise(res => taken.listen(phone.PORT, '0.0.0.0', res));
  const e = await p.start({});
  ok(/^the phone page could not start: /.test(e.error || ''), 'a busy port is reported: ' + (e.error || ''));
  taken.close();
  p.stop();
});
