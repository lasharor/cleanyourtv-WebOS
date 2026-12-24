// Home shown again (app/src/js/input.js): the clock is set at once, and the reload of the apps, which keeps an older TV's page busy, waits
// for two animation frames so that the new time is on screen first. Both ways Home comes back: visibilitychange and webOSRelaunch.
// input.js runs here as it is, with stand-ins for the rest of the launcher.
const fs = require('fs'),
  path = require('path'),
  vm = require('vm');
const { root, ok, run } = require('./lib');

run(async () => {
  const listeners = {},
    frames = [],
    elements = {};
  let calls = [];
  const noop = () => {};
  const element = () => ({ textContent: '', style: {} });
  const ctx = {
    document: {
      hidden: false,
      hasFocus: () => true,
      addEventListener: (type, fn) => (listeners[type] = listeners[type] || []).push(fn),
    },
    window: {},
    webOSSystem: { launchParams: '' },
    XMLHttpRequest: function () {
      this.open = this.send = noop;
    },
    API: '',
    LOC: 'en-GB',
    $: id => elements[id] || (elements[id] = element()),
    t: s => s,
    clockOpts: () => ({ hour: 'numeric', minute: '2-digit' }),
    logLine: noop,
    load: () => calls.push('load'),
    refreshSoon: () => calls.push('refreshSoon'),
    requestAnimationFrame: fn => frames.push(fn),
    setTimeout: noop,
    setInterval: noop,
    tickCards: noop,
    csClose: noop,
    csSearchEnd: noop,
    LIVE: { on: false },
    PAGER: { on: false, load: () => Promise.resolve(), index: () => 0 },
    WALL: { shown: noop, hidden: noop },
    SCENES: { tick: noop, shown: noop, hidden: noop },
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'app', 'src', 'js', 'input.js'), 'utf8'), ctx);
  const frame = () => frames.splice(0).forEach(fn => fn());

  for (const type of ['visibilitychange', 'webOSRelaunch']) {
    calls = [];
    frame();
    frame();
    calls = [];
    ctx.$('time').textContent = 'stale';
    listeners[type].forEach(fn => fn());
    ok(ctx.$('time').textContent !== 'stale', type + ': the time is set at once');
    ok(!calls.length, type + ': the reload has not started yet: ' + calls.join(','));
    frame();
    ok(!calls.length, type + ': nor after one frame: ' + calls.join(','));
    frame();
    ok(calls.join(',') === 'load,refreshSoon', type + ': it starts after two frames: ' + calls.join(','));
  }
});
