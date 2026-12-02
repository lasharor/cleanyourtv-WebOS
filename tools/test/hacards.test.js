// Home Assistant for the cards (helper/hacards.js) against a stand-in Home Assistant: the access token, the states mapped for a card
// (names, units, icons, what can be switched), the 20 second cache, toggling, a camera picture, the entity lists for the phone page
// and the launcher, and the weather card (a sensor for the temperature, the forecast by service and the old attribute).
const { ok, run, serve, req } = require('./lib');
const hacards = req('hacards');

const status = (r, n) => {
  r.writeHead(n);
  r.end();
};

run(async () => {
  const log = []; // 'METHOD path auth'
  let mode = 'ok',
    forecast = 'service';
  const states = [
    { entity_id: 'light.kitchen', state: 'on', attributes: { friendly_name: 'Kitchen', icon: 'mdi:ceiling-light' } },
    {
      entity_id: 'sensor.temp',
      state: '21.46',
      attributes: { friendly_name: 'Outside', unit_of_measurement: '°C', icon: 'javascript:alert(1)' },
    },
    { entity_id: 'lock.door', state: 'locked', attributes: { friendly_name: 'Door' } },
    { entity_id: 'scene.movie', state: 'scening', attributes: {} },
    { entity_id: 'camera.porch', state: 'idle', attributes: { friendly_name: 'Porch' } },
    {
      entity_id: 'weather.home',
      state: 'partlycloudy',
      attributes: {
        friendly_name: 'Home',
        temperature: 18.26,
        temperature_unit: '°C',
        humidity: 71,
        wind_speed: 12.04,
        wind_speed_unit: 'km/h',
        forecast: [{ datetime: '2025-01-01T00:00:00', condition: 'rainy', temperature: 9, templow: 3.5, precipitation_probability: 80 }],
      },
    },
    { entity_id: 'sensor.long', state: 'x'.repeat(100), attributes: { friendly_name: 'N'.repeat(100) } },
  ];
  const { server, url } = await serve((q, r) => {
    let body = '';
    q.on('data', d => (body += d));
    q.on('end', () => {
      log.push(q.method + ' ' + q.url + ' ' + (q.headers.authorization || '') + (body ? ' ' + body : ''));
      if (mode === 'denied') return status(r, 401);
      if (mode === 'down') return status(r, 500);
      if (q.url === '/api/states') return r.end(mode === 'html' ? '<html>' : JSON.stringify(mode === 'object' ? { a: 1 } : states));
      if (q.url.indexOf('/api/services/') === 0 && /get_forecasts/.test(q.url)) {
        if (forecast === 'attribute') return status(r, 400);
        const id = JSON.parse(body).entity_id;
        const f = [];
        for (let i = 0; i < 10; i++)
          f.push({ datetime: 'd' + i, condition: 'sunny', temperature: 20.04 + i, templow: 10, precipitation_probability: 5 });
        return r.end(JSON.stringify({ service_response: { [id]: { forecast: f } } }));
      }
      if (q.url.indexOf('/api/services/') === 0) return r.end('[]');
      if (q.url === '/api/camera_proxy/camera.porch') {
        r.writeHead(200, { 'content-type': 'image/png' });
        return r.end(Buffer.from([1, 2, 3]));
      }
      if (q.url === '/api/camera_proxy/camera.text') {
        r.writeHead(200, { 'content-type': 'text/html' });
        return r.end('hi');
      }
      status(r, 404);
    });
  });
  let cfg = { voice: { ha: { url, token: 'TOKEN' } } };
  const ha = hacards.create({ config: { get: () => cfg } });
  const count = p => log.filter(l => l.indexOf(p) >= 0).length;

  // ---- not set up ----
  cfg = {};
  ok(ha.ready() === false, 'ready() is false until the address and the token are set');
  ok((await ha.states(['light.kitchen'])).error === 'Home Assistant is not set up', 'states() says so');
  ok((await ha.toggle('light.kitchen')).error === 'Home Assistant is not set up', 'toggle() says so');
  ok((await ha.weather('weather.home')).error === 'Home Assistant is not set up', 'weather() says so');
  ok(
    (await ha.pick([])).error === 'Home Assistant is not set up' && (await ha.entities()).length === 0,
    'pick() says so and entities() is empty'
  );
  ok((await ha.camera('camera.porch')) === null && log.length === 0, 'camera() gives nothing, and nothing was asked of the network');
  cfg = { voice: { ha: { url, token: '' } } };
  ok(ha.ready() === false, 'an address without a token is not enough');
  cfg = { voice: { ha: { url, token: 'TOKEN' } } };
  ok(ha.ready() === true, 'with both it is ready');

  // ---- states ----
  let r = await ha.states([
    'light.kitchen',
    'sensor.temp',
    'lock.door',
    'scene.movie',
    'sensor.missing',
    'bad id',
    7,
    'x.' + 'y'.repeat(121),
  ]);
  const by = {};
  (r.states || []).forEach(s => (by[s.id] = s));
  ok(
    r.states.length === 5 && by['light.kitchen'] && !by['bad id'],
    'ids that are not entity ids are dropped (a name, a number, 121 characters)'
  );
  ok(log[0] === 'GET /api/states Bearer TOKEN', 'the token goes as a Bearer header');
  ok(
    by['light.kitchen'].name === 'Kitchen' && by['light.kitchen'].state === 'on' && by['light.kitchen'].can === true,
    'a light is switchable'
  );
  ok(
    by['light.kitchen'].icon === 'mdi:ceiling-light' && by['sensor.temp'].icon === undefined,
    'an mdi icon is passed on, anything else is not'
  );
  ok(
    by['sensor.temp'].unit === '°C' && by['sensor.temp'].can === false && by['sensor.temp'].domain === 'sensor',
    'a sensor has its unit and cannot be switched'
  );
  ok(
    by['lock.door'].can === false && by['scene.movie'].can === true && by['scene.movie'].name === 'scene.movie',
    'a lock cannot be switched, a scene can run, a missing name is the id'
  );
  ok(
    by['sensor.missing'].state === 'unavailable' && by['sensor.missing'].can === false,
    'an entity Home Assistant does not know is unavailable'
  );
  r = await ha.states(['sensor.long']);
  ok(r.states[0].name.length === 60 && r.states[0].state.length === 60, 'names and states are cut at 60 characters');
  r = await ha.states(new Array(200).fill('light.kitchen'));
  ok(r.states.length === 96, 'at most 96 entities per request');
  ok(count('GET /api/states') === 1, 'the list of states is fetched once and kept (20 seconds) however many cards ask');

  // ---- toggle ----
  r = await ha.toggle('light.kitchen');
  ok(
    r.ok === true && log[log.length - 1] === 'POST /api/services/light/toggle Bearer TOKEN {"entity_id":"light.kitchen"}',
    'a light is toggled through its domain service'
  );
  await ha.states(['light.kitchen']);
  ok(count('GET /api/states') === 2, 'a toggle drops the cache, so the next states show the change');
  await ha.toggle('scene.movie');
  ok(/POST \/api\/services\/scene\/turn_on /.test(log[log.length - 1]), 'a scene is turned on');
  await ha.toggle('script.night');
  ok(/POST \/api\/services\/script\/turn_on /.test(log[log.length - 1]), 'a script is run');
  const n = log.length;
  ok((await ha.toggle('lock.door')).error === 'this entity cannot be switched from the TV', 'a lock is refused');
  ok(
    (await ha.toggle('cover.garage')).error !== undefined && (await ha.toggle('alarm_control_panel.home')).error !== undefined,
    'a cover and an alarm are refused'
  );
  ok(
    (await ha.toggle('nonsense')).error === 'bad entity' &&
      (await ha.toggle(5)).error === 'bad entity' &&
      (await ha.toggle('light.a/../b')).error === 'bad entity',
    'something that is not an entity id is refused'
  );
  ok(log.length === n, 'refusals never reach Home Assistant');

  // ---- camera ----
  r = await ha.camera('camera.porch');
  ok(r && r.type === 'image/png' && r.body.equals(Buffer.from([1, 2, 3])), 'a camera picture comes with its type');
  ok((await ha.camera('camera.text')) === null, 'an answer that is not a picture is not passed on');
  ok((await ha.camera('light.kitchen')) === null && (await ha.camera('camera.x/../y')) === null, 'only camera ids are fetched');
  ok(log.filter(l => /camera_proxy/.test(l)).length === 2, 'and nothing was asked for the others');
  ok((await ha.camera('camera.nothere')) === null, 'a camera that answers 404 gives nothing');

  // ---- the lists ----
  const ent = await ha.entities();
  ok(ent.length === states.length && ent[0].id === 'camera.porch' && !ent[0].state, 'entities() lists id and name, sorted by id');
  let pk = await ha.pick(['light', 'sensor']);
  ok(
    pk.entities.length === 3 && pk.entities[0].name === 'Kitchen' && pk.entities.every(e => e.domain === 'light' || e.domain === 'sensor'),
    'pick() keeps the domains asked for, sorted by name'
  );
  pk = await ha.pick([]);
  ok(pk.entities.length === states.length, 'pick() with no domain gives all');
  pk = await ha.pick(['light', 'Bad Domain', 3]);
  ok(pk.entities.length === 1, 'a domain that is not a name is dropped');

  // ---- the weather card ----
  let w = await ha.weather('weather.home', 'sensor.temp', 'daily');
  ok(
    w.now.cond === 'partlycloudy' && w.now.temp === 21.5 && w.now.unit === '°C',
    'the temperature comes from the sensor, rounded to one decimal'
  );
  ok(
    w.now.hum === 71 && w.now.wind === 12 && w.now.windUnit === 'km/h' && w.now.name === 'Home',
    'humidity, wind and the name come from the entity'
  );
  ok(
    w.kind === 'daily' && w.list.length === 8 && w.list[0].hi === 20 && w.list[0].lo === 10 && w.list[0].rain === 5 && w.list[0].t === 'd0',
    'the forecast comes from weather.get_forecasts, 8 entries, rounded'
  );
  ok(
    /get_forecasts\?return_response POST/.test(log.filter(l => /get_forecasts/.test(l))[0] + '') ||
      /POST \/api\/services\/weather\/get_forecasts\?return_response /.test(log.filter(l => /get_forecasts/.test(l))[0]),
    'it is asked as a service with a response'
  );
  const f1 = count('get_forecasts');
  await ha.weather('weather.home', 'sensor.temp', 'daily');
  ok(count('get_forecasts') === f1, 'the forecast is kept per entity and kind (15 minutes)');
  await ha.weather('weather.home', '', 'hourly');
  ok(count('get_forecasts') === f1 + 1, 'another kind is another request');
  w = await ha.weather('weather.home', '', 'none');
  ok(
    w.list.length === 0 && w.now.temp === 18,
    "kind none gives no forecast, and the entity's own temperature is rounded to a whole number"
  );
  w = await ha.weather('weather.home', 'sensor.long', 'bogus');
  ok(w.kind === 'daily' && w.now.temp === 18, 'an unknown kind is daily, and a sensor without a number is ignored');
  w = await ha.weather('weather.home', 'light.kitchen', 'daily');
  ok(w.now.temp !== null, 'a temperature sensor that is a light is ignored');
  w = await ha.weather('sensor.temp', '', 'daily');
  ok(w.error === 'Choose a weather entity from your phone', 'only weather entities are accepted');
  w = await ha.weather('weather.gone', '', 'daily');
  ok(w.error === 'not available', 'a weather entity that does not exist is not available');
  forecast = 'attribute';
  w = await ha.weather('weather.home', '', 'twice_daily');
  ok(
    w.list.length === 1 && w.list[0].cond === 'rainy' && w.list[0].hi === 9 && w.list[0].lo === 4,
    'a Home Assistant without the forecast service gives the forecast attribute'
  );

  // ---- what goes wrong (a new client each time: the list of states is kept 20 seconds) ----
  const fresh = () => hacards.create({ config: { get: () => cfg } });
  mode = 'denied';
  r = await fresh().states(['light.kitchen']);
  ok(r.error === 'Home Assistant refused the access token', 'a 401 is a refused access token');
  mode = 'down';
  r = await fresh().toggle('light.kitchen');
  ok(r.error === 'Home Assistant answered 500', 'another status is reported with its number');
  mode = 'html';
  r = await fresh().states(['light.kitchen']);
  ok(r.error === 'Home Assistant did not answer with JSON', 'an answer that is not JSON is reported');
  mode = 'object';
  r = await fresh().states(['light.kitchen']);
  ok(r.states && r.states[0].state === 'unavailable', 'JSON that is not a list is an empty list');
  mode = 'ok';
  server.close();
});
