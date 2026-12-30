// The frosted backdrop behind the app grid (app/src/js/scenes.js, #sglass): there is one, however often the scene list changes (another
// theme, or an add-on's new list). Each extra one is another full-screen layer that fades in when the grid opens.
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
    byId = { homepage, view: element(), cards: element(), top: element() };
  body.appendChild(homepage);
  homepage.appendChild(byId.view);
  const ctx = {
    document: { body, createElement: element, fonts: null },
    window: {},
    navigator: { language: 'en-US' },
    $: id => byId[id] || null,
    api: () => new Promise(() => {}),
    API: '',
    t: s => s,
    WEATHERFX: { set() {}, shown() {}, hidden() {} },
    setTimeout: () => 0,
    setInterval: () => 0,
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
});
