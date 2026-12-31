// The frosted backdrop behind the app grid (app/src/js/scenes.js, #sglass): there is one, however often the scene list changes (another
// theme, or an add-on's new list). Each extra one is another full-screen layer that fades in when the grid opens.
// It is a small canvas with the blurred scene, and a scene does not change while the arrow keys are in use.
// scenes.js runs here as it is, with a stand-in for the few parts of the page it touches.
const fs = require('fs'),
  path = require('path'),
  vm = require('vm');
const { root, ok, run } = require('./lib');

function element() {
  const classes = {};
  const el = {
    childNodes: [],
    parentNode: null,
    style: { setProperty() {} },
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
    querySelector: () => element(),
    querySelectorAll: () => [],
    getContext: () => ({
      clearRect: () => (el.drawn = []),
      drawImage: im => el.drawn.push(im.src),
      createLinearGradient: () => ({ addColorStop() {} }),
      fillRect: () => el.drawn.push('tint'),
    }),
    get firstChild() {
      return el.childNodes[0] || null;
    },
    get children() {
      return el.childNodes;
    },
  };
  return el;
}

run(async () => {
  const body = element(),
    homepage = element(),
    byId = { homepage, view: element(), cards: element(), top: element() },
    images = [],
    intervals = [];
  let now = 100000;
  body.getAttribute = n => (n === 'data-cards' ? 'glass' : null);
  body.appendChild(homepage);
  homepage.appendChild(byId.view);
  const ctx = {
    document: { body, createElement: element, fonts: null, hidden: false },
    performance: { now: () => now },
    lastMove: 0,
    Image: function () {
      images.push(this);
    },
    window: {},
    navigator: { language: 'en-US' },
    $: id => byId[id] || null,
    api: () => new Promise(() => {}),
    API: '',
    t: s => s,
    WEATHERFX: { set() {}, shown() {}, hidden() {} },
    setTimeout: () => 0,
    setInterval: fn => intervals.push(fn),
    clearInterval: () => {},
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'app', 'src', 'js', 'scenes.js'), 'utf8'), ctx);
  const count = el => (el.id === 'sglass' ? 1 : 0) + el.childNodes.reduce((n, c) => n + count(c), 0);
  const theme = (...ids) => ({ scenes: { set: 'custom', id: 'x', lib: ids.map(id => ({ id, image: id, glass: id })) } });

  ctx.SCENES.apply(theme('one', 'two'));
  ok(count(body) === 1, 'the first scenes come with one frosted backdrop: ' + count(body));
  ctx.SCENES.apply(theme('three', 'four'));
  ctx.SCENES.apply(theme('five'));
  ok(count(body) === 1, 'after two more scene lists there is still one: ' + count(body));
  ok(homepage.childNodes.filter(c => c.id === 'sglass').length === 1 && homepage.childNodes[0].id === 'sglass', 'and it sits before #view');

  const frost = () => homepage.childNodes[0],
    drawn = () => frost().drawn.join(','),
    last = () => images[images.length - 1];
  ok(frost().width === 480 && frost().height === 270, 'it is a small canvas, not a full-screen background');
  ok(drawn() === 'tint', 'until the picture is there the dark tint is behind the grid: ' + drawn());
  const src = last().src;
  ok(/^\/api\/theme\/scene\/x\/five$/.test(src), "the picture is the scene's blurred copy: " + src);
  last().onload();
  ok(drawn() === src + ',tint', 'then the picture with the tint over it');
  const n = images.length;
  ctx.SCENES.glassCards();
  ok(images.length === n, 'the same scene is not loaded or drawn again');

  const old = last();
  ctx.SCENES.apply(theme('six', 'seven'));
  old.onload();
  ok(drawn() === 'tint', 'a picture of an earlier scene list that comes late is not drawn');
  last().onerror();
  ok(drawn() === 'tint', 'without the picture the tint stays');
  ctx.SCENES.glassCards();
  ok(images.length === n + 2, 'and the next call tries the picture again');

  /* the scene timer looks every second; the scene stays 20 s by default */
  const scene = () => body.childNodes[0].childNodes.findIndex(el => el.classList.contains('on')),
    tick = intervals[intervals.length - 1];
  for (let i = 0; i < 19; i++) tick();
  ok(scene() === 0, 'the scene stays its time');
  ctx.lastMove = now - 1000;
  for (let i = 0; i < 5; i++) tick();
  ok(scene() === 0, 'and does not change while the arrow keys are in use');
  now += 3000;
  tick();
  ok(scene() === 1, 'it changes once they have been still for three seconds');

  const armed = intervals.length;
  ctx.document.hidden = true;
  ctx.SCENES.apply(theme('eight', 'nine'));
  ok(intervals.length === armed, 'no scene timer starts while Home is hidden');
});
