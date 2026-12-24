// "Helper not reachable" (load() in app/src/js/layout.js): one failed request is retried quickly and quietly, the message shows only
// when the service stays away for 15 seconds, and the log gets the reason once it answers again.
// layout.js runs here as it is, with stand-ins for the rest of the launcher and a clock the test moves.
const fs = require('fs'),
  path = require('path'),
  vm = require('vm');
const { root, ok, run } = require('./lib');

run(async () => {
  let now = 100000,
    down = true,
    retry = null,
    toasts = [],
    log = [];
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const ctx = {
    Date: { now: () => now },
    api: () => (down ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve({ apps: [], config: {} })),
    cfg: {},
    tiles: {},
    lastSig: JSON.stringify([[], {}, [], false, null]),
    retryTileIcons: () => {},
    setCardsIdleMinutes: () => {},
    toast: s => toasts.push(s),
    logLine: s => log.push(s),
    t: s => s,
    window: {},
    setTimeout: (fn, ms) => {
      retry = { fn, ms };
      return 1;
    },
    clearTimeout: () => {},
    setInterval: () => 0,
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'app', 'src', 'js', 'layout.js'), 'utf8'), ctx);
  // wait as long as the launcher asked to, then run its retry
  const next = async () => {
    now += retry.ms;
    retry.fn();
    await flush();
  };

  ctx.load();
  await flush();
  ok(!toasts.length, 'one failed request shows nothing: ' + toasts.join());
  ok(retry && retry.ms < 1000, 'and is retried quickly: ' + (retry && retry.ms) + ' ms');
  const start = now;
  while (now + retry.ms < start + 15000) await next();
  ok(!toasts.length, 'still nothing just before 15 s: ' + toasts.length);
  while (now < start + 15000) await next();
  ok(toasts.length === 1 && /Helper not reachable/.test(toasts[0]), 'after 15 s of failure the message shows: ' + toasts.length);
  ok(retry.ms === 3000, 'and the retries slow down: ' + retry.ms + ' ms');
  ok(!log.length, 'nothing is logged while the service is away');
  down = false;
  await next();
  ok(
    log.length === 1 && /service back after \d+ ms, \d+ failed, first: Failed to fetch/.test(log[0]),
    'once it answers, the log says how long it was away and why: ' + log.join()
  );

  // a later outage starts over, also when Home was hidden in the middle of the one before (its retry then runs long after)
  down = true;
  toasts = [];
  ctx.load();
  await flush();
  ok(!toasts.length && retry.ms < 1000, 'a later failure is quiet again');
  now += 600000;
  await next();
  ok(!toasts.length && retry.ms < 1000, 'and a retry that runs ten minutes later does not count them as an outage');
});
