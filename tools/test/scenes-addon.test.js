// A scene of an add-on can bring a cut-out and its own clock and date position, as a theme's own scenes can: the service passes them on
// from list() (only sane ones) and serves the cut-out (helper/scenes.js), and the launcher draws them (app/src/js/scenes.js), which
// runs here as it is, with a stand-in for the few parts of the page it touches.
const fs = require('fs'),
  path = require('path'),
  vm = require('vm'),
  http = require('http');
const { root, tmp, ok, run, call, serve, req } = require('./lib');

function element() {
  const classes = {},
    parts = {};
  const el = {
    childNodes: [],
    parentNode: null,
    innerHTML: '',
    vars: {},
    style: {},
    classList: {
      add: (...n) => n.forEach(x => (classes[x] = true)),
      remove: (...n) => n.forEach(x => delete classes[x]),
      contains: n => !!classes[n],
      toggle: (n, on) => (on ? (classes[n] = true) : delete classes[n]),
    },
    getAttribute: () => null,
    insertBefore(child, ref) {
      const i = el.childNodes.indexOf(ref);
      el.childNodes.splice(i < 0 ? el.childNodes.length : i, 0, child);
      child.parentNode = el;
      return child;
    },
    appendChild: child => el.insertBefore(child, null),
    removeChild(child) {
      el.childNodes.splice(el.childNodes.indexOf(child), 1);
      child.parentNode = null;
      return child;
    },
    // the parts build() writes as innerHTML
    querySelector(sel) {
      const name = sel.slice(1);
      if (el.innerHTML.indexOf('class="' + name + '"') < 0) return null;
      return parts[name] || (parts[name] = element());
    },
    querySelectorAll: () => [],
    get firstChild() {
      return el.childNodes[0] || null;
    },
    get children() {
      return el.childNodes;
    },
  };
  el.style.setProperty = (k, v) => (el.vars[k] = v);
  return el;
}

run(async () => {
  // ---- the service ----
  const photo = path.join(tmp, 'cut.webp');
  fs.writeFileSync(photo, 'RIFF....WEBP');
  const asked = [];
  let listed = [
    { id: 'a', front: true, clock: { top: 463.4, size: 360 }, date: { top: 110 }, extra: 'no' },
    { id: 'b', front: 'yes', clock: { top: -1, size: 5000 }, date: { top: '110' } },
    { id: 'c', clock: { top: 200, size: NaN }, date: null },
    { id: 'd' },
  ];
  const mod = {
    scenes: {
      list: () => listed,
      file: (id, kind) => {
        asked.push(id + '/' + kind);
        return photo;
      },
    },
  };
  const scenes = req('scenes').create({ feature: () => ({ providers: () => [{ id: 'pics', mod }] }) });
  const got = (await call(scenes, '/api/scenes', 'POST', { cc: 'nl' })).j.scenes;
  ok(
    got[0].front === true && got[0].clock.top === 463 && got[0].clock.size === 360 && got[0].date.top === 110 && !('extra' in got[0]),
    'the cut-out and the positions are passed on: ' + JSON.stringify(got[0])
  );
  ok(!got[1].front && !got[1].clock && !got[1].date, 'values that are not sane are left out: ' + JSON.stringify(got[1]));
  ok(
    !!got[2].clock && got[2].clock.top === 200 && got[2].clock.size === null,
    'one good number of the clock is enough: ' + JSON.stringify(got[2])
  );
  ok(Object.keys(got[3]).join() === 'id,credit,darkSky', 'a scene without them is as before: ' + JSON.stringify(got[3]));
  const web = await serve((q, s) => scenes.handle(q, s, q.url, async () => ({})));
  const code = await new Promise(resolve =>
    http.get(web.url + '/api/scenes/photo/pics/a/front', r => {
      r.resume();
      r.on('end', () => resolve(r.statusCode + ' ' + r.headers['content-type']));
    })
  );
  web.server.close();
  ok(code === '200 image/webp' && asked.join() === 'a/front', 'the cut-out is served from the add-on: ' + code);

  // ---- the launcher ----
  const body = element(),
    homepage = element(),
    byId = { homepage, view: element(), cards: element(), top: element() };
  body.appendChild(homepage);
  homepage.appendChild(byId.view);
  let reply = { addon: 'pics', scenes: [{ id: 'a', front: true, clock: { top: 463, size: 360 }, date: { top: 110 } }] };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const ctx = {
    document: { body, createElement: element, fonts: null },
    window: {},
    navigator: { language: 'en-US' },
    $: id => byId[id] || null,
    api: () => Promise.resolve(reply),
    API: '',
    t: s => s,
    zoneCity: () => '',
    nightNow: () => false,
    weatherDay: () => null,
    WX_LAST: null,
    WEATHERFX: { set() {}, shown() {}, hidden() {} },
    setTimeout: () => 0,
    setInterval: () => 0,
    clearInterval: () => {},
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'app', 'src', 'js', 'scenes.js'), 'utf8'), ctx);
  const first = () => body.childNodes.filter(c => c.id === 'scenes')[0].childNodes[0];

  ctx.SCENES.apply({ scenes: { set: 'couch' } });
  await flush();
  let el = first(),
    fg = el.querySelector('.fg');
  ok(!!fg && fg.src === '/api/scenes/photo/pics/a/front', 'the launcher draws the cut-out: ' + (fg && fg.src));
  ok(
    el.vars['--scene-clock-top'] === '463px' && el.vars['--scene-clock-size'] === '360px' && el.vars['--scene-date-top'] === '110px',
    'and places the clock and the date: ' + JSON.stringify(el.vars)
  );

  reply = { addon: 'pics', scenes: [{ id: 'a', clock: { top: 200, size: null } }] };
  ctx.SCENES.tick(); // the first tick asks the add-on again
  await flush();
  el = first();
  ok(!el.querySelector('.fg'), 'the same photo listed without a cut-out is drawn anew without one');
  ok(
    el.vars['--scene-clock-top'] === '200px' && el.vars['--scene-clock-size'] === '400px' && el.vars['--scene-date-top'] === '96px',
    'with the defaults for what it leaves out: ' + JSON.stringify(el.vars)
  );
});
