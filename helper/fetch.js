// The service's one HTTP(S) client: updates, themes, playlists and guides, pictures for notifications, voice models, Home Assistant.
// Everything a download can do wrong on a TV is handled here once: redirects, plain http where it is not allowed, a connection that
// drops after the headers (Node emits 'aborted' on the response, not an error), a server that never answers, a file that is too
// large, and gzip (announced by the server or only recognisable by its first bytes, an address ending in .gz).
//   read(url, opts)          -> {status, headers, body: Buffer, url}
//   open(url, opts)          -> a readable stream of the body (for large files that are read line by line)
//   toFile(url, file, opts)  -> {sha256} of what was written
// Options: headers, method, body (sent as is, or JSON for an object), idleMs (no data for this long: 'timed out', default 20 s),
// totalMs (the whole request, default none), connectMs (no connection made this long: 'could not connect', code 'connect';
// default none), maxBytes, redirects (how many to follow, default 5; never for a POST), allowHttp
// (default true), insecure (accept any TLS certificate), refuseLocal (refuse addresses of the TV itself, also a name that resolves
// to one, on every redirect), anyStatus (resolve with
// any status instead of rejecting what is not 200), statusText(status) for the message of a refused status, unzip: 'header'
// (default) or 'sniff' (also unpack a body that starts like gzip). Errors carry .code: url, http, local, redirects, status (with
// .status), lost, timeout, big.
const http = require('http'),
  https = require('https'),
  zlib = require('zlib'),
  crypto = require('crypto'),
  dns = require('dns'),
  os = require('os'),
  fs = require('fs');
const nc = require('./netcompat'),
  { URL } = nc;
const diag = require('./diag');

function fail(message, code, status) {
  const e = /** @type {Error & {code?: string, status?: number}} */ (new Error(message));
  e.code = code;
  if (status) e.status = status;
  return e;
}
// ---- the TV itself ----
// the addresses of the TV's own network interfaces
function ownAddresses() {
  try {
    const ifs = os.networkInterfaces();
    return [].concat(...Object.keys(ifs).map(n => (ifs[n] || []).map(a => String(a.address).toLowerCase().replace(/%.*$/, ''))));
  } catch (_) {
    return [];
  }
}
// a host that is the TV: localhost, loopback and the "any" address, also as IPv4 written in IPv6, or an address of its own
function isSelf(host) {
  const h = String(host || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/%.*$/, '')
    .replace(/\.+$/, '')
    // ::ffff:127.0.0.1, which an address in a URL writes as ::ffff:7f00:1
    .replace(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/, (_, a, b) => {
      const n = parseInt(a, 16) * 65536 + parseInt(b, 16);
      return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
    })
    .replace(/^::ffff:(?=\d+\.)/, '');
  if (!h || h === 'localhost' || /\.localhost$/.test(h) || h === '::' || h === '::1') return true;
  return /^(?:127|0)(?:\.\d+){3}$/.test(h) || ownAddresses().indexOf(h) >= 0;
}
// the "lookup" of a request that must not reach the TV: the address that is checked is the one connected to, so a name cannot answer
// differently in between
function lookupElsewhere(host, options, cb) {
  dns.lookup(host, options, (e, address, family) => {
    if (e) return cb(e);
    if ([].concat(address).some(a => isSelf(a.address || a))) return cb(fail('the address must not point at the TV itself', 'local'));
    cb(null, address, family);
  });
}
// request options for a client of its own (probe): no pooled connection, which would skip the lookup
const elsewhere = () => ({ lookup: lookupElsewhere, agent: false });
// for an address handed to someone else to open (a redirect for the TV's player): does it stand for the TV, now? A name that does
// not resolve does not
function pointsHere(url) {
  return new Promise(resolve => {
    let host;
    try {
      host = new nc.URL(String(url)).hostname.replace(/^\[|\]$/g, '');
    } catch (_) {
      return resolve(true);
    }
    if (isSelf(host)) return resolve(true);
    dns.lookup(host, { all: true }, (e, list) => resolve(!e && [].concat(list || []).some(a => isSelf(a.address))));
  });
}

// one request with its redirects; resolves {res, url} once a response with the wanted status has its headers
function connect(url, o, hops) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(String(url));
    } catch (_) {
      return reject(fail('not a valid address', 'url'));
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return reject(fail('the address must start with http:// or https://', 'url'));
    if (u.protocol === 'http:' && !allowed(o.allowHttp)) return reject(fail('refusing a download over plain http', 'http'));
    // an address given as a number is never looked up, so it is checked here; a name also at its lookup, below
    if (o.refuseLocal && isSelf(u.hostname)) return reject(fail('the address must not point at the TV itself', 'local'));
    let data = null;
    if (o.body !== undefined && o.body !== null)
      data = Buffer.isBuffer(o.body) ? o.body : Buffer.from(typeof o.body === 'string' ? o.body : JSON.stringify(o.body));
    const method = o.method || (data ? 'POST' : 'GET');
    const headers = Object.assign({}, o.headers || {});
    if (data) {
      if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json';
      headers['content-length'] = data.length;
    }
    const opts = { method, headers, timeout: o.idleMs || 20000 };
    if (o.insecure) opts.rejectUnauthorized = false;
    if (o.refuseLocal) Object.assign(opts, elsewhere());
    diag.note('request', method + ' ' + u.protocol + '//' + u.host + u.pathname);
    const req = nc.request(u.protocol === 'https:' ? https : http, u, opts, res => {
      const st = res.statusCode;
      if (st >= 300 && st < 400 && res.headers.location && method === 'GET' && o.redirects !== 0) {
        res.resume();
        if ((hops || 0) >= (o.redirects === undefined ? 5 : o.redirects)) return reject(fail('too many redirects', 'redirects'));
        let next;
        try {
          next = new URL(res.headers.location, u).toString();
        } catch (_) {
          // thrown out of this callback it would stop the whole service
          return reject(fail('not a valid address', 'url'));
        }
        return resolve(connect(next, o, (hops || 0) + 1));
      }
      if (st !== 200 && !o.anyStatus) {
        res.resume();
        return reject(fail(o.statusText ? o.statusText(st) : 'HTTP ' + st, 'status', st));
      }
      resolve({ res, url: u.toString(), req });
    });
    req.on('timeout', () => req.destroy(fail('timed out', 'timeout')));
    if (o.connectMs) {
      // only the connection: a server that is off or a wrong address is known in seconds, a slow answer is not cut short
      const ct = setTimeout(() => req.destroy(fail('could not connect', 'connect')), o.connectMs);
      req.on('socket', s => (s.connecting === false ? clearTimeout(ct) : s.once('connect', () => clearTimeout(ct))));
      req.on('response', () => clearTimeout(ct));
      req.on('error', () => clearTimeout(ct));
    }
    req.on('error', reject);
    req.end(data || undefined);
  });
}
const allowed = a => (typeof a === 'function' ? !!a() : a !== false);

// the body as a stream that ends with an error when the connection drops, unpacked when it is gzip
function bodyOf(res, o) {
  return new Promise((resolve, reject) => {
    const lost = () => fail('the connection was lost', 'lost');
    const gunzip = () => {
      const gz = res.pipe(zlib.createGunzip());
      res.on('aborted', () => gz.destroy(lost()));
      res.on('error', e => gz.destroy(e));
      return gz;
    };
    if (String(res.headers['content-encoding'] || '').toLowerCase() === 'gzip') return resolve(gunzip());
    res.on('aborted', () => res.emit('error', lost()));
    if (o.unzip !== 'sniff') return resolve(res);
    // look at the first bytes: 1f 8b is gzip
    const onErr = e => reject(e);
    res.once('error', onErr);
    // an empty body ends before any data: hand on a stream that has already ended, so a reader sees its end
    res.once('end', () => {
      const empty = new (require('stream').PassThrough)();
      empty.end();
      resolve(empty);
    });
    res.once('data', first => {
      res.pause();
      res.unshift(first);
      res.removeListener('error', onErr);
      resolve(first.length > 1 && first[0] === 0x1f && first[1] === 0x8b ? gunzip() : res);
    });
  });
}

// a time limit for the whole request, so nothing can hang on a TV
function within(p, ms, message) {
  if (!ms) return p;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(fail(message || 'timed out', 'timeout')), ms);
    p.then(
      v => {
        clearTimeout(t);
        resolve(v);
      },
      e => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

function read(url, opts) {
  const o = opts || {};
  let conn = null;
  const work = connect(url, o).then(
    c =>
      new Promise((resolve, reject) => {
        conn = c;
        bodyOf(c.res, o).then(s => {
          const b = [];
          let n = 0,
            ended = false;
          s.on('data', chunk => {
            n += chunk.length;
            if (o.maxBytes && n > o.maxBytes) {
              reject(fail(o.bigText || 'the file is too large', 'big'));
              s.destroy();
              return c.req.destroy();
            }
            b.push(chunk);
          });
          s.on('end', () => {
            ended = true;
            resolve({ status: c.res.statusCode, headers: c.res.headers, body: Buffer.concat(b), url: c.url });
          });
          s.on('error', reject);
          s.on('close', () => {
            if (!ended) reject(fail('the connection was closed', 'lost'));
          });
        }, reject);
      })
  );
  return within(work, o.totalMs, o.totalText).catch(e => {
    if (conn) {
      try {
        conn.req.destroy();
      } catch (_) {}
    }
    throw e;
  });
}

function open(url, opts) {
  const o = opts || {};
  return connect(url, o).then(c => bodyOf(c.res, o));
}

function toFile(url, file, opts) {
  const o = opts || {};
  const work = connect(url, o).then(
    c =>
      new Promise((resolve, reject) => {
        bodyOf(c.res, o).then(s => {
          const h = crypto.createHash('sha256'),
            w = fs.createWriteStream(file);
          let n = 0;
          s.on('data', chunk => {
            n += chunk.length;
            if (o.maxBytes && n > o.maxBytes) {
              reject(fail(o.bigText || 'the file is too large', 'big'));
              s.destroy();
              c.req.destroy();
            } else h.update(chunk);
          });
          s.on('error', e => {
            w.destroy();
            reject(e);
          });
          s.pipe(w);
          w.on('finish', () => resolve({ sha256: h.digest('hex'), bytes: n }));
          w.on('error', reject);
        }, reject);
      })
  );
  return within(work, o.totalMs, o.totalText);
}

module.exports = { read, open, toFile, within, fail, isSelf, elsewhere, pointsHere };
