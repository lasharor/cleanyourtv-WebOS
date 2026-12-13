// A home tile stays identifiable while an icon is pending or being retried.
const fs = require('fs'),
  path = require('path'),
  vm = require('vm');
const { root, ok, run } = require('./lib');

run(async () => {
  function Element() {
    this.children = [];
    this.appendChild = child => {
      child.parentNode = this;
      this.children.push(child);
    };
    this.remove = () => {
      if (!this.parentNode) return;
      const siblings = this.parentNode.children;
      siblings.splice(siblings.indexOf(this), 1);
      this.parentNode = null;
    };
  }
  const src = fs.readFileSync(path.join(root, 'app', 'src', 'js', 'tiles.js'), 'utf8');
  const ctx = {
    API: 'http://127.0.0.1:8765',
    Image: Element,
    document: { createElement: () => new Element() },
    tiles: {},
    colors: { streaming: {} },
    hit: () => {},
    paint: () => {},
  };
  vm.runInNewContext(src, ctx);
  const app = { id: 'streaming', title: 'Streaming app', iv: 42 };
  const tile = ctx.tile(app);
  const children = () => tile.children.map(child => child.textContent || child.src);
  ok(children().length === 1 && children()[0] === app.title, 'a pending icon leaves the app name visible in the tile');
  tile._i.onerror();
  ok(children().length === 1 && children()[0] === app.title, 'a failed icon keeps a single fallback label');
  ctx.retryTileIcons();
  ok(children()[0] === app.title, 'the fallback stays visible during an icon retry');
  ok(/\bv=42\b/.test(tile._i.src) && /\bretry=1\b/.test(tile._i.src), 'retry keeps the artwork version as well as busting the cache');
  tile._i.onload();
  ok(tile.children.length === 1 && tile.children[0] === tile._i, 'loaded artwork replaces the fallback');
});
