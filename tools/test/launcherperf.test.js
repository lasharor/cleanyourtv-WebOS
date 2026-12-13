// Keep refreshes and frame probes single-flight on the TV's older web engines.
const fs = require('fs'),
  path = require('path'),
  vm = require('vm');
const { root, ok, run } = require('./lib');

run(async () => {
  const read = name => fs.readFileSync(path.join(root, 'app', 'src', 'js', name + '.js'), 'utf8');
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const requests = [],
    deadlines = new Map(),
    messages = [];
  let deadline = 0;
  const transport = {
    API: 'http://127.0.0.1:8765',
    AbortController: function () {
      this.signal = {};
      this.abort = () => this.signal.cancel();
    },
    fetch: (url, options) =>
      new Promise((resolve, reject) => {
        requests.push({ url, options, resolve, reject });
        if (options.signal) options.signal.cancel = () => reject(new Error('aborted'));
      }),
    setTimeout: fn => {
      deadlines.set(++deadline, fn);
      return deadline;
    },
    clearTimeout: id => deadlines.delete(id),
    toast: message => messages.push(message),
    t: s => s,
  };
  const clock = read('clock');
  vm.runInNewContext(clock.slice(clock.indexOf('function api('), clock.indexOf('function store()')), transport);
  const slow = transport.api('/api/apps', null, 10);
  ok(deadlines.size === 1 && !!requests[0].options.signal, 'a guarded refresh can time out and release its single-flight slot');
  if (deadlines.has(1)) {
    deadlines.get(1)();
    await slow.then(
      () => ok(false, 'an expired request rejects'),
      () => ok(deadlines.size === 0, 'an expired request rejects and clears its timer')
    );
  }
  const launch = transport.launch('com.example.app');
  const request = requests[1];
  request.reject(new Error('connection refused'));
  if (launch) await launch;
  ok(messages.length === 1 && /service/i.test(messages[0]), 'a launcher request that fails to connect gives feedback');
  ok(requests.length === 2 && deadlines.size === 0, 'a failed launch clears its timer without repeating the POST');

  const pending = [],
    retries = new Map(),
    intervals = [];
  let timer = 0;
  const reply = { apps: [], config: {}, usage: {}, stamp: 1 };
  const ctx = {
    api: (url, body, timeout) =>
      new Promise((resolve, reject) => {
        pending.push({ url, timeout, resolve, reject });
      }),
    cfg: {},
    tiles: {},
    lastSig: JSON.stringify([[], {}, [], false, null]),
    retryTileIcons: () => {},
    setCardsIdleMinutes: () => {},
    toast: () => {},
    t: s => s,
    window: {},
    setTimeout: fn => {
      retries.set(++timer, fn);
      return timer;
    },
    clearTimeout: id => retries.delete(id),
    setInterval: fn => intervals.push(fn),
  };
  vm.runInNewContext(read('layout'), ctx);
  ctx.load();
  ctx.load();
  ctx.readRunning();
  ok(pending.map(p => p.url).join(',') === '/api/running,/api/apps', 'overlapping Home refreshes share their requests');
  ok(
    pending.every(p => p.timeout > 0),
    'the running and app lists both have a deadline'
  );
  pending.shift().resolve({ apps: [] });
  pending.shift().resolve(reply);
  await flush();
  ok(!ctx.loadBusy && !ctx.runningBusy && ctx.appsStamp === 1, 'a successful refresh releases both guards');
  intervals[0]();
  intervals[0]();
  ok(pending.length === 1 && pending[0].url === '/api/apps/stamp', 'the stamp poll never overlaps itself');
  ok(pending[0].timeout > 0, 'the app stamp poll also has a deadline');
  pending.shift().resolve({ stamp: 2 });
  await flush();
  ok(pending.length === 2 && ctx.appsStamp === 1, 'a changed stamp starts a refresh without acknowledging it early');
  pending.shift().reject(new Error('offline'));
  pending.shift().reject(new Error('offline'));
  await flush();
  ok(!ctx.loadBusy && !ctx.runningBusy && retries.size === 1, 'a failed request releases its guard and schedules one retry');
  ctx.load();
  ok(retries.size === 0 && pending.length === 2, 'a fresh request cancels the previous retry');
  pending.shift().resolve({ apps: [] });
  pending.shift().resolve(Object.assign({}, reply, { stamp: 2 }));
  await flush();
  ok(ctx.appsStamp === 2, 'a successful retry acknowledges the new stamp');

  const cards = read('cards'),
    frames = [];
  let cardTick;
  const cardCtx = {
    document: { hidden: true },
    $: () => null,
    requestAnimationFrame: fn => frames.push(fn),
    setInterval: fn => {
      cardTick = fn;
    },
  };
  vm.runInNewContext(cards.slice(cards.indexOf('var cardsFrameAt'), cards.indexOf('function cardFeedAll')), cardCtx);
  cardTick();
  cardTick();
  cardTick();
  ok(frames.length === 1, 'a hidden page never accumulates animation frame probes');
  frames.shift()();
  cardTick();
  ok(frames.length === 1 && cardCtx.cardsShown(), 'the frame probe resumes when the engine paints again');

  const input = read('input');
  let writes = 0;
  const el = {
    get textContent() {
      return '12:00';
    },
    set textContent(value) {
      if (value === '12:01') writes++;
    },
  };
  const clockCtx = {};
  vm.runInNewContext(input.slice(input.indexOf('function clockText'), input.indexOf('function tick()')), clockCtx);
  clockCtx.clockText(el, '12:00');
  clockCtx.clockText(el, '12:01');
  ok(writes === 1, 'the clock only writes changed text');
});
