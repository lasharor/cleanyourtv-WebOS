// The service's WebSocket (helper/wsclient.js, a copy of the phone remote's ws.js plus sendBinary): the handshake of RFC 6455, masking,
// binary messages, a server that speaks first, fragments, ping/pong, close, and what a broken peer gets (1002, 1009).
const http = require('http'),
  net = require('net');
const { ok, run, sleep, req } = require('./lib');
const ws = req('wsclient');

// a client frame as a server must receive it (masked), built by hand; opts: nofin, unmasked, rsv
function frame(op, payload, opts) {
  const o = opts || {},
    p = Buffer.from(payload),
    key = Buffer.from([9, 8, 7, 6]);
  const b0 = (o.nofin ? 0 : 0x80) | (o.rsv ? 0x40 : 0) | op,
    m = o.unmasked ? 0 : 0x80;
  const head = p.length < 126 ? Buffer.from([b0, m | p.length]) : Buffer.from([b0, m | 126, p.length >> 8, p.length & 255]);
  const body = Buffer.from(p);
  if (!o.unmasked) for (let i = 0; i < body.length; i++) body[i] ^= key[i & 3];
  return Buffer.concat([head, o.unmasked ? Buffer.alloc(0) : key, body]);
}

run(async () => {
  ok(ws.accept('dGhlIHNhbXBsZSBub25jZQ==') === 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=', 'the accept key is the one of the RFC example');

  const got = [];
  const srv = http.createServer((q, r) => r.end());
  let server = null;
  srv.on('upgrade', (q, socket, head) => {
    const c = ws.upgrade(q, socket, head, { maxBytes: 200 });
    if (!c) return;
    server = c;
    c.on('message', m => {
      got.push(m);
      c.send('echo:' + m);
    });
    c.on('binary', b => {
      got.push('bin ' + b.toString('hex'));
      c.sendBinary(Buffer.concat([Buffer.from([0xff]), b]));
    });
    c.on('close', code => got.push('closed ' + code));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;

  // ---- a client against the server ----
  const c = await ws.connect('ws://127.0.0.1:' + port + '/a?b=1');
  const msgs = [],
    bins = [];
  c.on('message', m => msgs.push(m));
  c.on('binary', b => bins.push(b));
  c.send('hello');
  c.send('x'.repeat(150)); // 16-bit length
  await sleep(100);
  ok(
    got[0] === 'hello' && got[1].length === 150 && msgs[0] === 'echo:hello' && msgs[1].length === 155,
    'text goes both ways, also with a 16-bit length'
  );
  c.sendBinary(Buffer.from([1, 2, 3, 0]));
  await sleep(80);
  ok(
    got.indexOf('bin 01020300') >= 0 && bins.length === 1 && bins[0].equals(Buffer.from([0xff, 1, 2, 3, 0])),
    'binary messages go both ways, bytes unchanged (the audio path)'
  );
  let pong = 0;
  c.on('pong', () => pong++);
  c.ping();
  await sleep(60);
  ok(pong === 1, 'a ping is answered with a pong');
  c.send('é€😀');
  await sleep(50);
  ok(got.indexOf('é€😀') >= 0, 'UTF-8 text survives');
  c.send('y'.repeat(300));
  await sleep(150);
  ok(got.indexOf('closed 1009') >= 0 && c.closed, 'a message over maxBytes closes the connection with 1009');
  ok(c.send('late') === false, 'nothing is sent on a closed connection');

  // ---- a polite close from the client ----
  got.length = 0;
  const c2 = await ws.connect('ws://127.0.0.1:' + port + '/');
  let code2 = 0;
  c2.on('close', k => (code2 = k));
  c2.close(1000);
  await sleep(150);
  ok(code2 === 1000 && got.indexOf('closed 1000') >= 0, 'close(1000) is answered by the server and both sides end with 1000');

  // ---- raw frames at the server ----
  const raw = frames =>
    new Promise(resolve => {
      const s = net.connect(port, '127.0.0.1');
      let buf = Buffer.alloc(0);
      s.on('connect', () =>
        s.write(
          'GET /x HTTP/1.1\r\nHost: t\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n'
        )
      );
      s.on('data', d => {
        buf = Buffer.concat([buf, d]);
        if (!s.sent && buf.indexOf('\r\n\r\n') >= 0) {
          s.sent = true;
          frames.forEach(f => s.write(f));
        }
      });
      setTimeout(() => {
        s.destroy();
        resolve(buf.toString('latin1'));
      }, 250);
    });
  const closes = code => got.indexOf('closed ' + code) >= 0;
  got.length = 0;
  await raw([frame(1, 'frag', { nofin: true }), frame(0, 'ment')]);
  ok(got[0] === 'fragment', 'a message in two fragments arrives whole');
  got.length = 0;
  await raw([frame(1, 'plain', { unmasked: true })]);
  ok(got.indexOf('plain') < 0 && closes(1002), 'an unmasked frame to the server is refused (1002)');
  got.length = 0;
  await raw([frame(1, 'x', { rsv: true })]);
  ok(got.indexOf('x') < 0 && closes(1002), 'a frame with a reserved bit is refused (1002)');
  got.length = 0;
  await raw([frame(0, 'orphan')]);
  ok(closes(1002), 'a continuation frame with nothing to continue is refused (1002)');
  got.length = 0;
  await raw([frame(1, 'a', { nofin: true }), frame(1, 'b')]);
  ok(closes(1002), 'a new message in the middle of a fragmented one is refused (1002)');
  got.length = 0;
  await raw([frame(3, 'z')]);
  ok(closes(1002), 'an unknown opcode is refused (1002)');
  got.length = 0;
  await raw([frame(9, 'p', { nofin: true })]);
  ok(closes(1002), 'a split control frame is refused (1002)');
  got.length = 0;
  await raw([frame(9, Buffer.alloc(126, 1))]);
  ok(closes(1002), 'a control frame over 125 bytes is refused (1002)');
  got.length = 0;
  const huge = Buffer.concat([Buffer.from([0x81, 0xff, 0, 0, 0, 1, 0, 0, 0, 0]), Buffer.alloc(4)]); // a 2^32 byte length
  await raw([huge]);
  ok(closes(1009), 'a length that does not fit in 32 bits is too big (1009)');
  got.length = 0;
  const out = await raw([frame(9, 'abc'), frame(1, 'after ping')]);
  ok(
    out.indexOf(Buffer.from([0x8a, 3]).toString('latin1') + 'abc') >= 0 && got[0] === 'after ping',
    'the server answers a ping with the same bytes'
  );
  got.length = 0;
  const out2 = await raw([frame(8, Buffer.from([0x03, 0xe8]))]);
  ok(
    out2.indexOf(Buffer.from([0x88, 2, 3, 0xe8]).toString('latin1')) >= 0 && closes(1000),
    'a close frame is echoed and ends the connection'
  );
  got.length = 0;
  await raw([Buffer.concat([frame(1, 'one'), frame(1, 'two').slice(0, 5)])]);
  ok(got[0] === 'one' && got.length === 1, 'a frame that has not fully arrived waits (and is dropped with the socket)');

  // ---- handshake refusals ----
  const bad = hdr =>
    new Promise(resolve => {
      const s = net.connect(port, '127.0.0.1');
      let b = '';
      s.on('connect', () => s.write('GET /x HTTP/1.1\r\nHost: t\r\n' + hdr + '\r\n'));
      s.on('data', d => (b += d));
      setTimeout(() => {
        s.destroy();
        resolve(b);
      }, 150);
    });
  ok(/^HTTP\/1.1 400/.test(await bad('Upgrade: websocket\r\nConnection: Upgrade\r\n')), 'a handshake without a key is a 400');
  ok(
    /^HTTP\/1.1 400/.test(
      await bad('Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 8\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n')
    ),
    'another protocol version is a 400'
  );
  ok(
    /^HTTP\/1.1 400/.test(
      await bad('Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: c2hvcnQ=\r\n')
    ),
    'a key that is not 16 bytes is a 400'
  );

  // ---- a server that speaks first: its bytes come with the handshake and are read after connect() resolved ----
  const talker = http.createServer((q, r) => r.end());
  talker.on('upgrade', (q, socket) => {
    const key = q.headers['sec-websocket-key'];
    const hello = Buffer.concat([Buffer.from([0x81, 5]), Buffer.from('first')]);
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
        ws.accept(key) +
        '\r\n\r\n'
    );
    socket.write(hello);
  });
  await new Promise(r => talker.listen(0, '127.0.0.1', r));
  const c3 = await ws.connect('ws://127.0.0.1:' + talker.address().port + '/');
  const first = [];
  c3.on('message', m => first.push(m));
  await sleep(100);
  ok(first[0] === 'first', 'a message the server sends right after the handshake is not lost');
  c3.terminate();
  ok(c3.closed, 'terminate() ends the connection at once');
  talker.close();

  // ---- the client against servers that do not do it right ----
  const plain = http.createServer((q, r) => r.end('no'));
  plain.on('upgrade', (q, s) => s.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nno'));
  await new Promise(r => plain.listen(0, '127.0.0.1', r));
  let err = '';
  await ws.connect('ws://127.0.0.1:' + plain.address().port + '/').catch(e => (err = e.message));
  ok(/refused with 200/.test(err), 'a server that answers 200 is reported as refusing');
  const liar = http.createServer((q, r) => r.end());
  liar.on('upgrade', (q, s) =>
    s.end(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: AAAAAAAAAAAAAAAAAAAAAAAAAAA=\r\n\r\n'
    )
  );
  await new Promise(r => liar.listen(0, '127.0.0.1', r));
  err = '';
  await ws.connect('ws://127.0.0.1:' + liar.address().port + '/').catch(e => (err = e.message));
  ok(err === 'bad handshake', 'a wrong Sec-WebSocket-Accept is a bad handshake');
  const mute = http.createServer((q, r) => {});
  mute.on('upgrade', () => {});
  await new Promise(r => mute.listen(0, '127.0.0.1', r));
  err = '';
  const t0 = Date.now();
  await ws.connect('ws://127.0.0.1:' + mute.address().port + '/', { timeout: 200 }).catch(e => (err = e.message));
  ok(err === 'timeout' && Date.now() - t0 < 2000, 'a server that never answers ends in a timeout');
  err = '';
  await ws.connect('ws://127.0.0.1:1/').catch(e => (err = e.message));
  ok(err !== '', 'a server that is not there is reported');
  err = '';
  await ws.connect('ftp://x').catch(e => (err = e.message));
  ok(err === 'bad address', 'other addresses are refused');
  err = '';
  await ws.connect('').catch(e => (err = e.message));
  ok(err === 'bad address', 'an empty address is refused');
  for (const s of [plain, liar, mute, srv]) s.close();
  if (server) server.terminate();
  mute.close();
});
