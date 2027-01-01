// The shell side: the scripts parse, and the setup keeps the options the user chose (issues 6 and 7).
const fs = require('fs'),
  path = require('path'),
  cp = require('child_process');
const { root, tmp, ok, run, sleep } = require('./lib');

run(async () => {
  const scripts = fs
    .readdirSync(path.join(root, 'scripts'))
    .filter(f => !/\.js$/.test(f))
    .map(f => path.join('scripts', f))
    .concat(['install.sh', 'uninstall.sh', 'tools/diagnose.sh']);
  for (const f of scripts) {
    const r = cp.spawnSync('sh', ['-n', path.join(root, f)], { encoding: 'utf8' });
    ok(r.status === 0, 'shell syntax ' + f + (r.status ? ': ' + r.stderr : ''));
  }
  const jt = path.join(root, 'scripts', 'jtool.js'),
    cfg = path.join(tmp, 'config.json');
  const opts = function () {
    return cp.spawnSync(process.execPath, [jt, 'options', cfg].concat([].slice.call(arguments)), { encoding: 'utf8' });
  };
  fs.writeFileSync(cfg, JSON.stringify({ options: { inputKey: false, debloat: false, liveTv: false }, keep: 1 }));
  let r = opts('', '');
  let c = JSON.parse(fs.readFileSync(cfg, 'utf8'));
  ok(
    r.status === 0 && c.options.inputKey === false && c.options.debloat === false && c.options.liveTv === false && c.keep === 1,
    'an update (no values) keeps Input key, Debloat and Live TV as they were'
  );
  ok(/\(kept\)/.test(r.stdout), 'the setup log says the options were kept');
  r = opts('1', '1');
  c = JSON.parse(fs.readFileSync(cfg, 'utf8'));
  ok(
    c.options.inputKey === true && c.options.debloat === true && /were/.test(r.stdout),
    'setup with values sets them and says what they were'
  );
  fs.writeFileSync(cfg, '{}');
  opts('', '');
  c = JSON.parse(fs.readFileSync(cfg, 'utf8'));
  ok(c.options.inputKey === true && c.options.debloat === true, 'a first install without values defaults both to on');
  // the stand-in way (LG's native Home): the program it is mounted over, and the request to webapp-mgr
  const jtool = args => cp.spawnSync(process.execPath, [jt].concat(args), { encoding: 'utf8' });
  const prog = path.join(tmp, 'lg-home-program'),
    nat = path.join(tmp, 'native-home.json');
  fs.writeFileSync(prog, '');
  fs.writeFileSync(nat, JSON.stringify({ id: 'com.webos.app.home', type: 'native', main: prog }));
  r = jtool(['exe', nat]);
  ok(r.status === 0 && r.stdout.trim() === prog, "jtool exe: the program of LG's native Home");
  fs.writeFileSync(nat, JSON.stringify({ id: 'com.webos.app.home', type: 'native', main: path.join(tmp, 'missing') }));
  ok(jtool(['exe', nat]).status === 1, 'jtool exe: a missing program is reported, so the mount way is used instead');
  const ov = path.join(tmp, 'overlay.json'),
    req = path.join(tmp, 'wam-launch.json');
  fs.writeFileSync(ov, JSON.stringify({ id: 'com.webos.app.home', type: 'web', main: 'index.html' }));
  jtool(['wamlaunch', ov, '/media/developer/cleanyourtv/home-overlay', req]);
  const q = JSON.parse(fs.readFileSync(req, 'utf8')),
    qs = JSON.parse(fs.readFileSync(req + '.str', 'utf8'));
  ok(
    q.appDesc.id === 'com.webos.app.home' &&
      q.appDesc.type === 'web' &&
      q.appDesc.folderPath === '/media/developer/cleanyourtv/home-overlay' &&
      JSON.parse(qs.appDesc).folderPath === q.appDesc.folderPath,
    'jtool wamlaunch: webapp-mgr opens the launcher folder as com.webos.app.home (also with the description as a string)'
  );
  // bootstrap.sh run for real against a folder that stands in for the TV's root (CYTV_TEST_ROOT), with stand-ins for luna-send and systemctl
  const R = path.join(tmp, 'root'),
    S = path.join(tmp, 'pkg'),
    BIN = path.join(tmp, 'bin');
  const write = (f, data, mode) => {
    cp.spawnSync('mkdir', ['-p', path.dirname(f)]);
    fs.writeFileSync(f, data);
    if (mode) fs.chmodSync(f, mode);
  };
  const copyDir = (from, to, filter) => {
    cp.spawnSync('mkdir', ['-p', to]);
    for (const n of fs.readdirSync(from)) if (!filter || filter(n)) fs.copyFileSync(path.join(from, n), path.join(to, n));
  };
  copyDir(path.join(root, 'helper'), path.join(S, 'helper'), n => /\.js$/.test(n));
  copyDir(path.join(root, 'scripts'), path.join(S, 'scripts'), n => n !== 'bootstrap.sh');
  fs.copyFileSync(path.join(root, 'scripts', 'bootstrap.sh'), path.join(S, 'bootstrap.sh'));
  write(path.join(S, 'inputhook', 'ezinject'), '', 0o755);
  write(path.join(S, 'inputhook', 'libinputhookpp.so'), '');
  fs.copyFileSync(path.join(root, 'compat.json'), path.join(S, 'compat.json'));
  fs.copyFileSync(path.join(root, 'config.example.json'), path.join(S, 'config.example.json'));
  write(path.join(S, 'payload', 'app', 'index.html'), '<!doctype html>');
  fs.copyFileSync(path.join(root, 'app', 'version.json'), path.join(S, 'payload', 'app', 'version.json'));
  write(
    path.join(R, 'usr/palm/applications/com.webos.app.home/appinfo.json'),
    JSON.stringify({ id: 'com.webos.app.home', type: 'flutter' })
  );
  const NA = path.join(R, 'media/developer/apps/usr/palm/applications/com.cleanyourtv.notify/appinfo.json');
  write(NA, JSON.stringify({ id: 'com.cleanyourtv.notify', defaultWindowType: 'topui' }));
  cp.spawnSync('mkdir', ['-p', path.join(R, 'var/lib/webosbrew/init.d')]);
  write(
    path.join(BIN, 'luna-send'),
    '#!/bin/sh\necho \'{"returnValue": true, "modelName": "OLED55CX3LA", "firmwareVersion": "04.30.10", "sdkVersion": "5.4.3"}\'\n',
    0o755
  );
  write(path.join(BIN, 'systemctl'), '#!/bin/sh\nexit 0\n', 0o755);
  const boot = args =>
    cp.spawnSync('sh', [path.join(S, 'bootstrap.sh')].concat(args), {
      encoding: 'utf8',
      env: Object.assign({}, process.env, { PATH: process.env.PATH + ':' + BIN, CYTV_TEST_ROOT: R }),
      timeout: 60000,
    });
  const D = path.join(R, 'media/developer/cleanyourtv');
  let b = boot(['install', '--no-start', '--no-input-key']);
  const out1 = b.stdout + b.stderr;
  ok(b.status === 0, 'bootstrap.sh install runs to the end (' + (b.status === 0 ? 'ok' : out1.slice(-400)) + ')');
  ok(
    /webOS SDK 5\.4\.3/.test(out1) && /not in the compatibility list; continuing because LG's Home is the flutter or web kind/.test(out1),
    'it reads the TV and accepts a flutter Home that is not in the list'
  );
  ok(
    JSON.parse(fs.readFileSync(NA, 'utf8')).defaultWindowType === 'overlay' && /use the overlay window/.test(out1),
    'on SDK 5 the notification app gets the overlay window (tvprofile.js)'
  );
  ok(
    fs.existsSync(path.join(D, 'helper.js')) &&
      fs.existsSync(path.join(D, 'tvprofile.js')) &&
      fs.existsSync(path.join(D, 'app', 'version.json')),
    'the service files and the launcher are in place'
  );
  let conf = JSON.parse(fs.readFileSync(path.join(D, 'config.json'), 'utf8'));
  ok(conf.options.inputKey === false && conf.options.debloat === true, 'the setup stores the chosen options');
  const initd = path.join(R, 'var/lib/webosbrew/init.d');
  ok(
    fs.lstatSync(path.join(initd, '10-cleanyourtv-home')).isSymbolicLink() &&
      fs.lstatSync(path.join(initd, '15-cleanyourtv-debloat')).isSymbolicLink(),
    'the boot scripts are linked'
  );
  const stdinFlag = path.join(D, 'luna-stdin-open');
  fs.writeFileSync(stdinFlag, '');
  const HOOKLIB = path.join(D, 'inputhook', 'libinputhookpp.so'),
    hookIno = fs.statSync(HOOKLIB).ino;
  b = boot(['update', '1.6.0', '--no-start']);
  const out2 = b.stdout + b.stderr;
  // lginput2 has the library loaded: cp over it rewrote it under the running process and crashed it (SIGSEGV in watchConfigFile)
  ok(
    fs.statSync(HOOKLIB).ino !== hookIno && !fs.existsSync(path.join(D, 'inputhook', '.new')),
    'an update puts a new inputhook library in place by rename, never writes over the loaded one'
  );
  conf = JSON.parse(fs.readFileSync(path.join(D, 'config.json'), 'utf8'));
  ok(
    b.status === 0 && conf.options.inputKey === false && /options: .*\(kept\)/.test(out2),
    'an update keeps the Input key switched off (issues 6 and 7)'
  );
  ok(fs.existsSync(path.join(D, 'backup', 'service-prev.tgz')), 'an update keeps the previous service files for a rollback');
  ok(fs.existsSync(stdinFlag), 'an update preserves the Luna stdin opt-in flag');
  fs.writeFileSync(
    path.join(R, 'usr/palm/applications/com.webos.app.home/appinfo.json'),
    JSON.stringify({ id: 'com.webos.app.home', type: 'native' })
  );
  fs.unlinkSync(path.join(D, 'backup', 'home-appinfo.orig.json'));
  b = boot(['install', '--no-start']);
  ok(
    b.status !== 0 && /Set up anyway/.test(b.stderr),
    'a native Home that is not in the list stops the setup with the hint to set up anyway'
  );
  b = boot(['install', '--no-start', '--force']);
  ok(b.status === 0 && /continuing because of --force/.test(b.stderr), 'with --force it continues');

  // bootstrap.sh asks tvprofile.js for the per-TV decisions instead of deciding itself
  const bootText = fs.readFileSync(path.join(root, 'scripts', 'bootstrap.sh'), 'utf8');
  const stop = fs.readFileSync(path.join(root, 'scripts', 'debloat-stop.sh'), 'utf8'),
    undo = fs.readFileSync(path.join(root, 'scripts', 'debloat-undo.sh'), 'utf8');
  ok(
    /mount --bind \/tmp\/cleanyourtv-hosts \/etc\/hosts/.test(stop) && /umount \/etc\/hosts/.test(undo),
    'where /etc/hosts is read-only (issue 11) the ad servers go into a copy in RAM, and the undo removes it'
  );
  // the ad servers include the ones of the TV's LG services country (gb.ad.lgsmartad.com on a UK TV): a network that drops them
  // otherwise held admanager, and HBO Max and Disney+ behind it, for a 10 s connect timeout at every start
  const hostsBlock = stop.slice(stop.indexOf('cc=$('), stop.indexOf('\n}\n', stop.indexOf('add_hosts() {')) + 3);
  // a stand-in luna-send on PATH (dash does not take a function named luna-send)
  const fakeBin = path.join(tmp, 'fake-luna');
  fs.mkdirSync(fakeBin);
  fs.writeFileSync(path.join(fakeBin, 'luna-send'), '#!/bin/sh\ncat >/dev/null\nprintf "%s" "$REPLY"\n', { mode: 0o755 });
  const adHosts = reply => {
    const r = cp.spawnSync('/bin/sh', ['-c', hostsBlock + 'add_hosts'], {
      env: Object.assign({}, process.env, { REPLY: reply, PATH: fakeBin + path.delimiter + process.env.PATH }),
    });
    return String(r.stdout).trim().split('\n');
  };
  const base = 'eic.ads.lgtvcommon.com nl.ad.lgsmartad.com nl.info.lgsmartad.com';
  const gb = adHosts('{"settings":{"smartServiceCountryCode2": "GB"},"returnValue":true}');
  ok(
    gb.length === 2 &&
      gb[0] === '127.0.0.1 ' + base + ' gb.ad.lgsmartad.com gb.info.lgsmartad.com # cleanyourtv-debloat' &&
      gb[1] === '::1 ' + base + ' gb.ad.lgsmartad.com gb.info.lgsmartad.com # cleanyourtv-debloat',
    "the ad servers of the TV's country are blocked too"
  );
  ok(
    adHosts('{"settings":{"smartServiceCountryCode2":"NL"}}')[0] === '127.0.0.1 ' + base + ' # cleanyourtv-debloat',
    'nl is not added twice'
  );
  ok(adHosts('')[0] === '127.0.0.1 ' + base + ' # cleanyourtv-debloat', 'without an answer from the TV the fixed list stays');
  ok(
    adHosts('{"settings":{"smartServiceCountryCode2":"x; rm"}}')[0] === '127.0.0.1 ' + base + ' # cleanyourtv-debloat',
    'only a two-letter code is used'
  );
  // nudge hangs when it is asked to end, and a crash on the way makes the TV reboot at power-off: it is killed first, then stopped
  const unitsBlock = stop.slice(stop.indexOf('on() {'), stop.indexOf('# luna dynamic services'));
  fs.writeFileSync(path.join(fakeBin, 'systemctl'), '#!/bin/sh\necho "$*" >> "$CALLS"\n', { mode: 0o755 });
  const unitCalls = group => {
    const calls = path.join(tmp, 'systemctl-' + group);
    fs.writeFileSync(calls, '');
    cp.spawnSync('/bin/sh', ['-c', 'G=" ' + group + ' "\n' + unitsBlock], {
      env: Object.assign({}, process.env, { CALLS: calls, PATH: fakeBin + path.delimiter + process.env.PATH }),
    });
    return fs.readFileSync(calls, 'utf8').trim().split('\n');
  };
  const sugg = unitCalls('suggestions'),
    killed = sugg.indexOf('kill -s KILL nudge.service');
  ok(killed >= 0 && killed < sugg.indexOf('--no-block stop nudge.service'), 'nudge is killed and then stopped: ' + sugg.join(' | '));
  ok(unitCalls('logs').join().indexOf('nudge') < 0, 'with the suggestions group off nudge is left alone');
  // the installer waits until the TV says "installed" before it removes the package: on an update the files are there already, and an early
  // yes deleted the package while the TV was still unpacking it, so the old version stayed in place
  const installSh = fs.readFileSync(path.join(root, 'install.sh'), 'utf8');
  ok(
    /dev\/install "[^\n]*\\"subscribe\\":true/.test(installSh) &&
      /"state": \*"installed"/.test(installSh) &&
      installSh.indexOf('"state": *"installed"') < installSh.indexOf('rm -f /tmp/cytv-install.log /tmp/cytv-manager.ipk'),
    'install.sh subscribes to the install and waits for installed before it removes the package'
  );
  // the undo unmounts /etc/hosts only when the RAM copy is what it shows: a table mounted over it later (Glasshouse) stays
  const line = undo.split('\n').filter(l => /^if \[ -e \/tmp\/cleanyourtv-hosts\.mounted \]/.test(l))[0];
  ok(!!line && /\/etc\/hosts -ef \/tmp\/cleanyourtv-hosts/.test(line), 'the undo checks that the RAM copy is the top /etc/hosts mount');
  const ours = path.join(tmp, 'hosts-ours'),
    top = path.join(tmp, 'hosts-top'),
    etc = path.join(tmp, 'hosts-etc'),
    mark = path.join(tmp, 'hosts-mounted'),
    log = path.join(tmp, 'umount.log');
  const undoHosts = () => {
    fs.writeFileSync(log, '');
    const code = line
      .replace(/\/etc\/hosts/g, etc)
      .replace(/\/tmp\/cleanyourtv-hosts\.mounted/g, mark)
      .replace(/\/tmp\/cleanyourtv-hosts/g, ours);
    cp.spawnSync('/bin/sh', ['-c', 'umount() { echo "$1" >> "$LOG"; return 0; }; ' + code], {
      env: Object.assign({}, process.env, { LOG: log }),
    });
    return { umounted: fs.readFileSync(log, 'utf8').trim(), copy: fs.existsSync(ours), marker: fs.existsSync(mark) };
  };
  for (const f of [ours, top, etc, mark]) if (fs.existsSync(f)) fs.unlinkSync(f);
  fs.writeFileSync(ours, '127.0.0.1 x # cleanyourtv-debloat\n');
  fs.linkSync(ours, etc); // the same file: our copy is what /etc/hosts shows
  fs.writeFileSync(mark, '');
  let h = undoHosts();
  ok(h.umounted === etc && !h.copy && !h.marker, 'our RAM copy on top: unmounted and removed');
  for (const f of [ours, etc, mark]) if (fs.existsSync(f)) fs.unlinkSync(f);
  fs.writeFileSync(ours, '127.0.0.1 x # cleanyourtv-debloat\n');
  fs.writeFileSync(etc, '0.0.0.0 ads.example\n'); // another table on top (a different file)
  fs.writeFileSync(mark, '');
  h = undoHosts();
  ok(h.umounted === '' && h.copy && h.marker, 'another table on top: nothing is unmounted and the marker stays');
  fs.unlinkSync(mark);
  h = undoHosts();
  ok(h.umounted === '', 'without the marker nothing is unmounted');
  // admanager is not stubbed (HBO Max and Disney+ stay on their loader without it, issue 47); a stub of an older version is lifted
  ok(
    /on ads && bins="\$bins adoverlay-service"/.test(stop) &&
      !/bins="\$bins[^"]*admanager/.test(stop) &&
      /cmp -s \/usr\/sbin\/admanager \$L\/stub-noop; then umount \/usr\/sbin\/admanager/.test(stop) &&
      /admanager adoverlay-service/.test(undo),
    'the ads group leaves admanager running (issue 47), lifts the stub that versions before 1.6.11 mounted, and the undo still removes it'
  );
  ok(
    /TV="node \$S\/helper\/tvprofile\.js"/.test(bootText) &&
      /\$TV get notifyWindow/.test(bootText) &&
      /\$TV get testedNote/.test(bootText) &&
      /\$TV get homeSupported/.test(bootText) &&
      !/TESTED_SDK/.test(bootText),
    'the setup takes the window type and the compatibility list from tvprofile.js'
  );
  // the stand-in way that does not bring the launcher up (CRIU, issues 72 and 84): the setup tries the mount way once, and remembers it
  const vstart = bootText.indexOf('verify() {'),
    verifyText = bootText.slice(vstart, bootText.indexOf('finish() {'));
  ok(
    /wait_home && return 0/.test(verifyText) &&
      /\$TV get homeTakeover --home "\$HOMEKIND"\)" = standin/.test(verifyText) &&
      /"\$\(cat \$D\/home-method[^)]*\)" != mount/.test(verifyText) &&
      /echo mount > \$D\/home-method; RETRIED=1/.test(verifyText) &&
      /sh \$D\/10-cleanyourtv-home <\/dev\/null/.test(verifyText) &&
      /debloat-stop\.sh/.test(verifyText) &&
      /\[ -n "\$RETRIED" \] && rm -f \$D\/home-method/.test(verifyText) &&
      verifyText.indexOf('wait_home && return 0') < verifyText.indexOf('rolling back'),
    'when the stand-in does not bring the launcher up the setup tries the mount way once, keeps it in home-method, and only then rolls back'
  );
  ok(cp.spawnSync('sh', ['-n', path.join(root, 'scripts', 'bootstrap.sh')]).status === 0, 'bootstrap.sh is valid shell');
  // the fast start on the native Home (issue 125): the stand-in is mounted before the service starts and before any Node.js step,
  // only from what an earlier boot worked out, and that is written again whenever the slow way runs
  const bootSh = fs.readFileSync(path.join(root, 'scripts', '10-cleanyourtv-home'), 'utf8');
  const fastMount = bootSh.indexOf('FAST=1');
  ok(
    cp.spawnSync('sh', ['-n', path.join(root, 'scripts', '10-cleanyourtv-home')]).status === 0 &&
      fastMount > 0 &&
      fastMount < bootSh.indexOf('nohup node $L/helper.js') &&
      fastMount < bootSh.indexOf('sh $L/stage-home.sh') &&
      bootSh.slice(0, fastMount).indexOf('node ') < 0 &&
      /\$TAKEOVER -nt \$L\/backup\/home-appinfo\.orig\.json/.test(bootSh) &&
      /\$TAKEOVER -nt \$L\/tvprofile\.js/.test(bootSh) &&
      /echo "\$method \$EXE" > \$TAKEOVER/.test(bootSh) &&
      /find \$L\/app -newer \$L\/home-overlay\.staged/.test(bootSh.slice(0, fastMount)),
    'the boot script mounts the stand-in first when an earlier boot found the way, before the service and any Node.js step, ' +
      'and not after an update of the launcher (then the slow way stages it first)'
  );
  // the same fast start on the mount way (flutter and web Home): under the same conditions stage-home.sh and tvprofile.js are
  // skipped, and the slow way still runs them and writes home-takeover again
  const fastMountWay = bootSh.indexOf('FASTMOUNT=1');
  ok(
    fastMountWay > fastMount &&
      fastMountWay < bootSh.indexOf('nohup node $L/helper.js') &&
      bootSh.slice(0, fastMountWay).indexOf('node ') < 0 &&
      /elif \[ "\$method" = mount \] && \[ -f \$L\/home-overlay\/appinfo\.json \]/.test(bootSh) &&
      /\[ -n "\$FASTMOUNT" \] \|\| sh \$L\/stage-home\.sh/.test(bootSh) &&
      /\[ -n "\$FAST\$FASTMOUNT" \] \|\| method=\$\(node \$L\/tvprofile\.js get homeTakeover/.test(bootSh) &&
      /if \[ -z "\$FAST\$FASTMOUNT" \]; then\n(.*\n){1,6}.*echo "\$method \$EXE" > \$TAKEOVER/.test(bootSh),
    'on the mount way the boot script skips staging and tvprofile.js when an earlier boot found the way and the launcher is staged ' +
      'as it is; otherwise the slow way stages it and writes home-takeover'
  );
  // issue 302: the language change of rescan-home.sh makes LG's AirPlay service abort; LG's fault manager keeps that as a crash report and
  // the next power-off reboots (rebootToSuspend) instead of suspending. The boot script removes only the AirPlay reports made after the
  // rescan began (newer than the stamp); older ones and other programs' reports stay for LG's recovery.
  const dropFn = /drop_airplay_crash\(\) \{\n[\s\S]*?\n\}\n/.exec(bootSh);
  ok(
    !!dropFn &&
      /: > \$STAMP\n\s*if \[ ! -e \$L\/home-rescan-off \] && sh \$L\/rescan-home\.sh; then/.test(bootSh) &&
      /stop_lg_home; drop_airplay_crash; done/.test(bootSh),
    'the boot script stamps the start of the rescan and removes the AirPlay crash report it caused, after the rescan'
  );
  if (dropFn) {
    const rdx = fs.mkdtempSync(path.join(tmp, 'rdx-')),
      log = path.join(rdx, '..', 'rdx-boot.log'),
      stamp = path.join(rdx, '..', 'rdx.stamp');
    const gz = (name, cmdline, mtime) => {
      const f = path.join(rdx, name);
      fs.writeFileSync(f, require('zlib').gzipSync('Comm: x\nCmdline: ' + cmdline + '\nPid: 5130\n'));
      fs.utimesSync(f, mtime, mtime);
    };
    const now = Date.now() / 1000;
    fs.writeFileSync(stamp, '');
    fs.utimesSync(stamp, now - 100, now - 100);
    const A =
      'RDXDErr2_LunaExecutable__Linux Crash: LunaExecutable crashes at location ^Blib^Blibc.so.6 (__libc_do_syscall+0x5) [0xf3d61ca6]____LunaExecutable.5130.oOPC6S.gz';
    gz(A, '/usr/palm/applications/airplay/LunaExecutable', now - 50); // made after the rescan began: removed
    gz(A.replace('5130', '4000'), '/usr/palm/applications/airplay/LunaExecutable', now - 500); // older than the stamp: stays
    gz(A.replace('5130', '4001'), '/usr/palm/applications/other/LunaExecutable', now - 50); // another program: stays
    gz('RDXDErr2_iconnectivity__Linux Crash: iconnectivity crashes____iconnectivity.3740.DC6ZLt', '/usr/sbin/iconnectivity', now - 50); // not a LunaExecutable: stays
    const fn = dropFn[0].replace(/\$RDX/g, "'" + rdx + "'").replace(/\$STAMP/g, "'" + stamp + "'");
    const res = cp.spawnSync('/bin/sh', ['-c', 'LOG="' + log + '"; ' + fn + '\ndrop_airplay_crash; drop_airplay_crash'], {
      encoding: 'utf8',
    });
    const left = fs.readdirSync(rdx).sort();
    ok(
      res.status === 0 &&
        left.length === 3 &&
        !left.some(n => n.indexOf('5130') >= 0) &&
        left.some(n => n.indexOf('4000') >= 0) &&
        left.some(n => n.indexOf('4001') >= 0) &&
        left.some(n => n.indexOf('iconnectivity') >= 0),
      "only the AirPlay crash report made after the rescan began is removed; older ones and other programs' reports stay"
    );
    ok(/AirPlay crash report/.test(fs.readFileSync(log, 'utf8')), 'the removal is written to the boot log');
    ok(
      cp.spawnSync('/bin/sh', ['-c', 'LOG="' + log + '"; RDX=/nonexistent; STAMP=/nonexistent; ' + dropFn[0] + '\ndrop_airplay_crash'])
        .status === 0,
      'without a stamp or a report folder the function does nothing and does not fail'
    );
  }
  // run from init.d the boot script starts itself again in the background and ends at once, so the Homebrew Channel clears its
  // failsafe flag before the TV can go back to standby after LG's maintenance reboot; boot-unfinished stands in for the failsafe
  // (a boot that went down during the takeover gives LG's Home once), and bootstrap.sh's own runs stay in the foreground
  const bgStart = bootSh.indexOf('(CYTV_BOOT_BG=1 sh "$0" "$@" </dev/null >/dev/null 2>&1 &)');
  ok(
    bgStart > 0 &&
      bgStart < fastMount &&
      bgStart < bootSh.indexOf('nohup node $L/helper.js') &&
      /case "\$0" in\n {2}\/var\/lib\/webosbrew\/init\.d\/\*\)\n {4}if \[ -z "\$CYTV_BOOT_BG" \]; then/.test(bootSh) &&
      /\(CYTV_BOOT_BG=1 [^\n]*&\)\n {6}exit 0/.test(bootSh) &&
      /if \[ -e \$GUARD \]; then\n {6}rm -f \$GUARD\n {6}SKIP=1/.test(bootSh) &&
      /: > \$GUARD\n {6}trap 'rm -f \$GUARD' EXIT/.test(bootSh) &&
      /if \[ -z "\$SKIP" \] && \[ ! -e \$L\/DISABLE \]/.test(bootSh) &&
      /\[ -n "\$SKIP" \] && exit 0/.test(bootSh) &&
      bootSh.indexOf('[ -n "$SKIP" ] && exit 0') > bootSh.indexOf('nohup node $L/helper.js') &&
      bootSh.indexOf('[ -n "$SKIP" ] && exit 0') < bootSh.indexOf('sh $L/stage-home.sh'),
    'from init.d the boot script runs in the background and ends at once; a boot that went down during the takeover leaves ' +
      'boot-unfinished, and the next boot starts only the service and keeps LG Home once'
  );
  // the guard itself, run as the boot script runs it from init.d ($0 is the init.d path): a normal boot writes boot-unfinished and
  // removes it when the script ends; a boot that finds it removes it and skips the takeover once; a hang-up removes it too
  const gStart = bootSh.indexOf('GUARD=$L/boot-unfinished'),
    gEnd = bootSh.indexOf('esac', gStart) + 4;
  ok(gStart > 0 && gEnd > gStart, 'the boot guard block is found in the boot script');
  const guardL = fs.mkdtempSync(path.join(tmp, 'guard-')),
    guardState = path.join(guardL, 'boot-unfinished'),
    guardRun = tail =>
      cp.spawnSync(
        'sh',
        [
          '-c',
          'L=' + guardL + '; LOG=' + guardL + '/log; up() { echo 1; }; ' + bootSh.slice(gStart, gEnd) + '\n' + tail,
          '/var/lib/webosbrew/init.d/10-cleanyourtv-home',
        ],
        { encoding: 'utf8', env: Object.assign({}, process.env, { CYTV_BOOT_BG: '1' }) }
      );
  const guardShow = 'echo "skip=$SKIP guard=$([ -e $GUARD ] && echo yes || echo no)"';
  let g = guardRun(guardShow);
  ok(
    /skip= guard=yes/.test(g.stdout) && !fs.existsSync(guardState),
    'a normal boot writes boot-unfinished and removes it when the script ends'
  );
  fs.writeFileSync(guardState, '');
  g = guardRun(guardShow);
  ok(
    /skip=1 guard=no/.test(g.stdout) &&
      /LG's Home this time/.test(fs.readFileSync(path.join(guardL, 'log'), 'utf8')) &&
      !fs.existsSync(guardState),
    'a boot that finds boot-unfinished removes it and skips the takeover once'
  );
  guardRun('kill -HUP $$; sleep 1');
  ok(!fs.existsSync(guardState), 'a hang-up while the script runs removes boot-unfinished');
  // the mount way without a sam restart also stops a native Home's own program (/usr/bin/com.webos.app.home {...} on webOS 5),
  // which the "-i" pattern misses: left running it takes Home launches and the launcher does not open
  const rescanPart = bootSh.slice(bootSh.indexOf('sh $L/rescan-home.sh; then'), bootSh.indexOf('restarting sam so it reads'));
  const nativeRe = new RegExp('^/usr/bin/com\\.webos\\.app\\.home( |$)');
  ok(
    /NATIVE=\$\(node \$L\/jtool\.js exe \$L\/backup\/home-appinfo\.orig\.json/.test(rescanPart) &&
      /pkill -f "\^\$NATIVE\( \|\$\)"/.test(rescanPart) &&
      (rescanPart.match(/stop_lg_home/g) || []).length >= 3 &&
      nativeRe.test('/usr/bin/com.webos.app.home {"parameters":{"snapshot":true}}') &&
      !nativeRe.test('/usr/bin/WebAppMgr --app-id=com.webos.app.home') &&
      !/^.*-i com\.webos\.app\.home( |$)/.test('/usr/bin/com.webos.app.home {"parameters":{"snapshot":true}}'),
    "after the rescan the boot script also stops LG's native Home program, which the -i pattern does not match"
  );

  // the watchdog (watchdog.sh): starts a service that has stopped again, keeps the logs of the runs that ended, starts less often a
  // service that stops at once, survives its own file being replaced by an update, and ends when CleanYourTV is gone.
  // A stand-in service counts its starts and writes "run <n>" to its log; the address the watchdog asks answers nothing. Everything
  // waits for what it expects (up to 15 s) instead of for a fixed time, so a slow machine does not fail it.
  const waitFor = async (cond, ms) => {
    for (let t = 0; t < (ms || 15000) && !cond(); t += 100) await sleep(100);
    return cond();
  };
  const watch = (dir, script) => {
    const w = cp.spawn('sh', [script], {
      env: Object.assign({}, process.env, {
        CYTV_DIR: dir,
        CYTV_BOOT_LOG: path.join(dir, 'boot.log'),
        CYTV_SERVICE_LOG: path.join(dir, 'helper.log'),
        CYTV_SERVICE_URL: 'http://127.0.0.1:9/none',
        CYTV_WATCH_SECS: '1',
        WD_MARK: path.join(dir, 'starts'),
      }),
      stdio: 'ignore',
    });
    w.gone = false;
    w.on('exit', () => (w.gone = true));
    return w;
  };
  const countStarts = dir =>
    fs.existsSync(path.join(dir, 'starts')) ? fs.readFileSync(path.join(dir, 'starts'), 'utf8').split('\n').filter(Boolean).length : 0;
  const text = f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');

  // 1. a service that keeps running
  const W = path.join(tmp, 'wd');
  fs.mkdirSync(W);
  fs.writeFileSync(
    path.join(W, 'helper.js'),
    "const fs = require('fs'); fs.appendFileSync(process.env.WD_MARK, 'start\\n');" +
      " console.log('run ' + fs.readFileSync(process.env.WD_MARK, 'utf8').split('\\n').filter(Boolean).length); setInterval(function () {}, 1000);\n"
  );
  fs.writeFileSync(path.join(W, 'helper.log'), 'the run that ended\n');
  fs.copyFileSync(path.join(root, 'scripts', 'watchdog.sh'), path.join(W, 'watchdog.sh')); // a copy, so the test can replace it
  const killService = dir => cp.spawnSync('pkill', ['-f', dir + '/helper.js']);
  fs.writeFileSync(path.join(W, 'blackbox.log'), '12.00 mem=1k the boot before\n');
  const wd = watch(W, path.join(W, 'watchdog.sh'));
  await waitFor(() => countStarts(W) >= 1 && /start 1 in a row/.test(text(path.join(W, 'boot.log'))));
  await sleep(2500); // a service that runs is left alone
  ok(
    countStarts(W) === 1 &&
      /watchdog: the service had stopped; starting it again/.test(text(path.join(W, 'boot.log'))) &&
      /the run that ended/.test(text(path.join(W, 'helper.crash.log'))),
    'the watchdog starts a stopped service once, says so in the boot log and keeps the log of the run that ended'
  );
  // the black box: the boot before is kept with the reason of this start, and a line every few checks (here every 3 s)
  await waitFor(() => /mem=\d+k swap=/.test(text(path.join(W, 'blackbox.log'))));
  const last = text(path.join(W, 'blackbox.last.log')),
    box = text(path.join(W, 'blackbox.log'));
  ok(
    /^=== the boot before; this boot started because: .+ ===\n12\.00 mem=1k the boot before/.test(last) &&
      /=== boot ===/.test(box) &&
      /mem=\d+k swap=\d+k load=[\d. ]+ fg=\(service not answering\)/.test(box) &&
      !/the boot before/.test(box),
    'the black box keeps the boot before (with why this one started) and writes memory, load and the app in front: ' +
      box.split('\n').slice(-2)[0]
  );
  // an update copies a new watchdog.sh over the running one: the running copy goes on
  fs.writeFileSync(path.join(W, 'watchdog.sh'), '#!/bin/sh\necho replaced > "$0.was-run"\n');
  killService(W);
  const again = await waitFor(() => countStarts(W) >= 2);
  const crash = text(path.join(W, 'helper.crash.log'));
  ok(
    again && /the run that ended/.test(crash) && /run 1/.test(crash),
    'it starts the service again each time it stops, also after its own file was replaced, and the crash log keeps every run'
  );
  fs.unlinkSync(path.join(W, 'helper.js'));
  ok(await waitFor(() => wd.gone, 10000), 'the watchdog ends when CleanYourTV is no longer installed');
  killService(W);
  if (!wd.gone) wd.kill();
  ok(!fs.existsSync(path.join(W, 'watchdog.sh.was-run')), 'the replaced file was not run by the running watchdog');

  // 1b. not while bootstrap.sh runs (a setup or an update starts and stops the service itself), but a command line that only mentions
  // the name does not count
  const S2 = path.join(tmp, 'wd-boot');
  fs.mkdirSync(S2);
  fs.writeFileSync(
    path.join(S2, 'helper.js'),
    "require('fs').appendFileSync(process.env.WD_MARK, 'start\\n'); setInterval(function () {}, 1000);\n"
  );
  fs.writeFileSync(path.join(S2, 'bootstrap.sh'), 'sleep 4\n');
  const bootRun = cp.spawn('sh', [path.join(S2, 'bootstrap.sh'), 'update'], { stdio: 'ignore' });
  const w2 = watch(S2, path.join(root, 'scripts', 'watchdog.sh'));
  await sleep(2500);
  const early = countStarts(S2);
  const late = await waitFor(() => countStarts(S2) >= 1);
  ok(early === 0 && late, 'the watchdog leaves the service alone while bootstrap.sh runs and starts it afterwards');
  bootRun.kill();
  const mention = cp.spawn('sh', ['-c', 'sleep 30 # ' + path.join(S2, 'bootstrap.sh')], { stdio: 'ignore' });
  killService(S2);
  ok(await waitFor(() => countStarts(S2) >= 2), 'a command that only mentions bootstrap.sh does not hold the watchdog back');
  mention.kill();
  fs.unlinkSync(path.join(S2, 'helper.js'));
  await waitFor(() => w2.gone, 10000);
  killService(S2);
  if (!w2.gone) w2.kill();

  // 2. a service that stops at once is started less and less often (without that it would be 1 start a second)
  const B = path.join(tmp, 'wd-crash');
  fs.mkdirSync(B);
  fs.writeFileSync(path.join(B, 'helper.js'), "require('fs').appendFileSync(process.env.WD_MARK, 'start\\n'); console.log('crash');\n");
  const wb = watch(B, path.join(root, 'scripts', 'watchdog.sh'));
  await waitFor(() => countStarts(B) >= 2);
  await sleep(6000);
  const n = countStarts(B);
  ok(n >= 2 && n <= 5, 'a service that keeps stopping is started less and less often (' + n + ' starts in about 7 seconds)');
  ok(
    (text(path.join(B, 'helper.crash.log')).match(/=== the service log of a run that ended/g) || []).length === n - 1,
    'every start leaves the log of the run before it in the crash log'
  );
  fs.unlinkSync(path.join(B, 'helper.js'));
  await waitFor(() => wb.gone, 10000);
  if (!wb.gone) wb.kill();

  // 3. nothing on screen (the stand-in way): LG's app manager restarts when the TV goes to standby, and a launcher that stayed open was
  // then no longer known as Home: a black screen with only the pointer. With the TV on and no app in front for two checks, the watchdog
  // closes the stand-in and the launcher and has the app manager open Home; when that does not help twice, LG's Home comes back.
  // A stand-in luna-send answers from files: fg (the app in front), and "fixes" (a launch of Home brings it to the front).
  const blankCase = async (name, fixes, o) => {
    o = o || {};
    const D = path.join(tmp, name);
    fs.mkdirSync(D);
    fs.writeFileSync(path.join(D, 'helper.js'), 'setInterval(function () {}, 1000);\n');
    fs.writeFileSync(path.join(D, 'fg'), o.fg || '');
    if (o.running)
      fs.writeFileSync(path.join(D, 'running'), '{"returnValue":true,"running":[{"id":"com.webos.app.home","processid":"1"}]}');
    if (fixes) fs.writeFileSync(path.join(D, 'fixes'), '');
    const exe = path.join(D, 'com.webos.app.home');
    fs.writeFileSync(exe, 'sleep 60\n');
    fs.writeFileSync(path.join(D, 'standin'), exe + '\n');
    fs.writeFileSync(path.join(D, 'mounts'), '/dev/x ' + exe + ' ext4 rw 0 0\n');
    fs.writeFileSync(path.join(D, 'undo-home.sh'), 'echo "undo $1" >> "$(dirname "$0")/calls"\n');
    const luna = path.join(D, 'luna-send');
    fs.writeFileSync(
      luna,
      '#!/bin/sh\nD=$(dirname "$0")\nfor a; do u=$a; done\nfor a; do case "$a" in luna://*) m=$a ;; esac; done\necho "$m" >> $D/calls\n' +
        'case "$m" in\n*getForegroundAppInfo) echo "{\\"returnValue\\":true,\\"appId\\":\\"$(cat $D/fg)\\"}" ;;\n' +
        '*getPowerState) echo \'{"returnValue":true,"state":"Active"}\' ;;\n' +
        '*/launch) [ -f $D/fixes ] && echo com.webos.app.home > $D/fg; echo \'{"returnValue":true}\' ;;\n' +
        '*/killApp) rm -f $D/running; echo \'{"returnValue":true}\' ;;\n' +
        '*/running) cat $D/running 2>/dev/null || echo \'{"returnValue":true,"running":[]}\' ;;\n' +
        '*) echo \'{"returnValue":true}\' ;;\nesac\n'
    );
    fs.chmodSync(luna, 0o755);
    const standin = o.running ? { gone: true, kill: () => {}, on: () => {} } : cp.spawn('/bin/sh', [exe], { stdio: 'ignore' });
    standin.gone = false;
    standin.on('exit', () => (standin.gone = true));
    const srv = require('http').createServer((q, r) => r.end('{"appId":""}'));
    await new Promise(res => srv.listen(0, '127.0.0.1', res));
    const w = cp.spawn('sh', [path.join(root, 'scripts', 'watchdog.sh')], {
      env: Object.assign({}, process.env, {
        CYTV_DIR: D,
        CYTV_BOOT_LOG: path.join(D, 'boot.log'),
        CYTV_SERVICE_LOG: path.join(D, 'helper.log'),
        CYTV_SERVICE_URL: 'http://127.0.0.1:' + srv.address().port + '/api/foreground',
        CYTV_WATCH_SECS: '1',
        CYTV_STANDIN: path.join(D, 'standin'),
        CYTV_MOUNTS: path.join(D, 'mounts'),
        CYTV_LUNA: luna,
      }),
      stdio: 'ignore',
    });
    w.gone = false;
    w.on('exit', () => (w.gone = true));
    const log = () => text(path.join(D, 'boot.log')),
      calls = () => text(path.join(D, 'calls'));
    const done = await waitFor(() => (o.until ? o.until(calls()) : fixes ? /launch/.test(calls()) : /undo temp/.test(calls())), 25000);
    await sleep(fixes || o.running ? 4000 : 2000); // nothing more happens after that
    const res = { done, log: log(), calls: calls(), standinGone: standin.gone };
    fs.unlinkSync(path.join(D, 'helper.js'));
    await waitFor(() => w.gone, 10000);
    if (!w.gone) w.kill();
    if (!standin.gone) standin.kill();
    srv.close();
    return res;
  };
  let bc = await blankCase('wd-blank', true);
  ok(
    bc.done &&
      bc.standinGone &&
      (bc.log.match(/nothing on screen; Home is set up again \(try 1\)/g) || []).length === 1 &&
      !/try 2/.test(bc.log) &&
      bc.calls.indexOf('killApp') >= 0 &&
      bc.calls.indexOf('killApp') < bc.calls.indexOf('/launch') &&
      !/undo/.test(bc.calls),
    'with the TV on and nothing on screen the watchdog closes the stand-in and the launcher and opens Home again, once'
  );
  bc = await blankCase('wd-blank-stays', false);
  ok(
    bc.done &&
      /try 1/.test(bc.log) &&
      /try 2/.test(bc.log) &&
      /still nothing on screen; LG's Home until the next reboot/.test(bc.log) &&
      (bc.calls.match(/undo temp/g) || []).length === 1,
    "when the screen stays empty after two tries, LG's Home comes back until the next reboot (once)"
  );
  // Home listed as running by the app manager while no stand-in runs (a restart of the app manager can end it too): the Home key does
  // nothing. With another app in front the launcher is only closed; with Home in front it is opened again.
  bc = await blankCase('wd-orphan', false, { running: true, fg: 'youtube.leanback.v4', until: c => /killApp/.test(c) });
  ok(
    bc.done &&
      /Home runs without its stand-in \(the app manager restarted\); the launcher is closed/.test(bc.log) &&
      (bc.calls.match(/killApp/g) || []).length === 1 &&
      !/\/launch/.test(bc.calls) &&
      !/undo/.test(bc.calls),
    'Home running without its stand-in and another app in front: the launcher is closed once, nothing is opened over the app'
  );
  bc = await blankCase('wd-orphan-front', true, { running: true, fg: 'com.webos.app.home' });
  ok(
    bc.done &&
      /Home runs without its stand-in \(the app manager restarted\); Home is set up again/.test(bc.log) &&
      bc.calls.indexOf('killApp') < bc.calls.indexOf('/launch') &&
      !/undo/.test(bc.calls),
    'Home running without its stand-in and in front: the launcher is closed and Home opened again'
  );

  // tools/release.sh: RELEASE-HOLD stops a release (and the move of main) even when the package changed since the last tag
  {
    const rd = path.join(tmp, 'releasetest'),
      g = (...a) => cp.spawnSync('git', ['-C', rd].concat(a), { encoding: 'utf8' });
    cp.spawnSync('mkdir', ['-p', path.join(rd, 'tools'), path.join(rd, 'helper'), path.join(rd, 'app')]);
    fs.copyFileSync(path.join(root, 'tools', 'release.sh'), path.join(rd, 'tools', 'release.sh'));
    fs.writeFileSync(path.join(rd, 'helper', 'helper.js'), "const VERSION = '1.0.0';\n");
    fs.writeFileSync(path.join(rd, 'app', 'version.json'), '{"version":"1.0.0"}');
    g('init', '-q');
    g('config', 'user.email', 'a@b.c');
    g('config', 'user.name', 'T');
    g('add', '-A');
    g('commit', '-q', '-m', 'first');
    g('tag', 'v1.0.0');
    fs.appendFileSync(path.join(rd, 'helper', 'helper.js'), '// changed\n');
    g('commit', '-q', '-am', 'a change in the package');
    fs.writeFileSync(path.join(rd, 'RELEASE-HOLD'), 'trying something\n');
    cp.spawnSync('mkdir', ['-p', path.join(rd, 'tmp')]);
    const outFile = path.join(rd, 'out.txt');
    const run1 = () =>
      cp.spawnSync('sh', ['tools/release.sh'], {
        cwd: rd,
        encoding: 'utf8',
        // RUNNER_TEMP: release.sh writes the release notes there, and in the Release workflow this test runs between the real release.sh and
        // the publishing, so it must not write into the real one (the notes of 1.6.15 and 1.6.16 were these test notes)
        env: Object.assign({}, process.env, { GITHUB_OUTPUT: outFile, CYTV_DRY: '1', RUNNER_TEMP: path.join(rd, 'tmp') }),
      });
    let r1 = run1();
    ok(
      r1.status === 0 && /RELEASE-HOLD is present/.test(r1.stderr) && /^tag=$/m.test(fs.readFileSync(outFile, 'utf8')),
      'release.sh: with RELEASE-HOLD there is no release, tag is empty: ' + r1.stderr.trim().split('\n').pop()
    );
    fs.unlinkSync(path.join(rd, 'RELEASE-HOLD'));
    fs.writeFileSync(outFile, '');
    r1 = run1();
    ok(
      r1.status === 0 && /^tag=v1\.0\.1$/m.test(fs.readFileSync(outFile, 'utf8')),
      'release.sh: without it the same change is released (dry run: v1.0.1)'
    );
    // RELEASE-NOTES.md is the notes, after the line with the versions, in place of the commit subjects
    fs.writeFileSync(path.join(rd, 'RELEASE-NOTES.md'), '## New\n\n- **A thing.** By @someone.\n');
    r1 = run1();
    ok(
      /^Service 1\.0\.1, launcher 1\.0\.0\.\n\n## New\n\n- \*\*A thing\.\*\* By @someone\.$/m.test(r1.stderr) &&
        !/a change in the package/.test(r1.stderr),
      'release.sh: RELEASE-NOTES.md is the release notes, not the commit subjects: ' + r1.stderr.trim().split('\n').slice(-3).join(' | ')
    );
    // and the notes went to the temporary folder of this test, not to the RUNNER_TEMP the test itself runs in
    ok(
      fs.existsSync(path.join(rd, 'tmp', 'release-notes.md')) &&
        /A thing/.test(fs.readFileSync(path.join(rd, 'tmp', 'release-notes.md'), 'utf8')),
      'release.sh: the notes are written to RUNNER_TEMP, which the test points into its own folder'
    );
  }
  // ---- the rules of AGENTS.md rule 3 for Node 8.12 and Chromium 68, checked by tools/lint.js (ESLint, eslint.config.js) and below ----
  // 1. Node 8: ESLint runs on a sample as the file it would be in the repository (--stdin-filename), so the files the rules apply to are
  //    tested as well as the rules. Needs `npm install` and a Node that runs ESLint 9; without them the samples are skipped (tools/lint.js
  //    says so too).
  const eslintJs = path.join(root, 'node_modules', 'eslint', 'bin', 'eslint.js');
  // all samples in one ESLint process (lintText with the file name each would have): a process per sample takes a second each
  const lintAll = samples => {
    const runner =
      'const { ESLint } = require(' +
      JSON.stringify(path.join(root, 'node_modules', 'eslint')) +
      ');\n' +
      "let s = '';\nprocess.stdin.on('data', d => (s += d)).on('end', async () => {\n" +
      '  const eslint = new ESLint({ cwd: ' +
      JSON.stringify(root) +
      ' }), out = [];\n' +
      '  for (const x of JSON.parse(s)) {\n' +
      '    const r = await eslint.lintText(x.code, { filePath: x.file });\n' +
      "    out.push(r[0].messages.filter(m => m.severity === 2).map(m => m.message).join('\\n'));\n" +
      '  }\n  console.log(JSON.stringify(out));\n});\n';
    const r = cp.spawnSync(process.execPath, ['-e', runner], { cwd: root, input: JSON.stringify(samples), encoding: 'utf8' });
    try {
      return JSON.parse(r.stdout);
    } catch (_) {
      return samples.map(() => 'ESLint did not run: ' + (r.stderr || '').slice(0, 300));
    }
  };
  if (!fs.existsSync(eslintJs) || parseInt(process.versions.node, 10) < 18) {
    ok(true, 'the Node 8 lint rules are checked where ESLint runs (npm install, Node 18 or newer): skipped here');
  } else {
    const forbidden = [
      ['optional chaining', 'const a = b?.c;\nmodule.exports = a;\n', /Parsing error/],
      ['??', 'const a = b ?? 1;\nmodule.exports = a;\n', /Parsing error/],
      ['fs.rmSync', "const fs = require('fs');\nfs.rmSync('x');\n", /fs\.rmSync/],
      ['fs.cpSync', "const fs = require('fs');\nfs.cpSync('x', 'y');\n", /fs\.cpSync/],
      ['fs.promises', "const fs = require('fs');\nfs.promises.readFile('x');\n", /fs\.promises/],
      ['rmSync taken out of fs', "const { rmSync } = require('fs');\nrmSync('x');\n", /That fs function/],
      ['fs/promises', "require('fs/promises');\n", /fs\/promises/],
      ['mkdirSync({recursive})', "const fs = require('fs');\nfs.mkdirSync('x', { recursive: true });\n", /mkdir\(\{recursive\}\)/],
      ['crypto.randomInt', "const crypto = require('crypto');\ncrypto.randomInt(5);\n", /crypto\.randomInt/],
      ['the global URL', "module.exports = new URL('http://x');\n", /global URL/],
      [
        'the timeout option of an asynchronous child process, on a line of its own',
        "const cp = require('child_process');\ncp.execFile('x', [], {\n  encoding: 'utf8',\n  timeout: 1000,\n}, () => {});\n",
        /timeout option/,
      ],
      [
        'http.get(url, options, cb)',
        "const http = require('http');\nhttp.get('http://x', { headers: {} }, () => {});\n",
        /http\(s\)\.get\(url, options\)/,
      ],
      [
        'https.request(url, options, cb)',
        "const https = require('https');\nhttps.request('https://x', { method: 'POST' }, () => {});\n",
        /http\(s\)\.get\(url, options\)/,
      ],
    ];
    // each is refused in the service, in a bundled and a catalog add-on's service and in the tools (which run on Node 8 in CI)
    const samples = [];
    for (const where of [
      'helper/sample.js',
      'helper/addons-bundled/x/service.js',
      'addons/catalog/x/service.js',
      'tools/test/sample.test.js',
    ])
      for (const f of forbidden) samples.push({ file: where, code: f[1], name: 'lint refuses ' + f[0] + ' in ' + where, re: f[2] });
    // and accepts what Node 8 has, so the rules do not cry wolf
    const allowed = [
      ['the URL of netcompat', "const { URL } = require('./netcompat');\nmodule.exports = new URL('http://x');\n"],
      ['spawnSync with a timeout', "const cp = require('child_process');\ncp.spawnSync('x', [], { timeout: 1000 });\n"],
      ['a wrapper with a timeout', "const diag = require('./diag');\ndiag.execFile('x', [], { timeout: 1000 }, () => {});\n"],
      [
        'http.get(url, callback) and http.get(options, callback)',
        "const http = require('http');\nhttp.get('http://x', () => {});\nhttp.get({ host: 'x' }, () => {});\n",
      ],
      ['mkdirSync without an option', "const fs = require('fs');\nfs.mkdirSync('x');\n"],
    ];
    for (const f of allowed) samples.push({ file: 'helper/sample.js', code: f[1], name: 'lint accepts ' + f[0], re: null });
    samples.push({
      file: 'helper/netcompat.js',
      code: "const crypto = require('crypto');\nmodule.exports = crypto.randomInt;\n",
      name: 'netcompat.js, which provides the replacements, may name what Node 8 lacks',
      re: null,
    });
    samples.push({
      file: 'addons/catalog/x/src/js/page.js',
      code: 'var a = typeof document;\nwindow.a = a;\n',
      name: 'a page script in an add-on is not linted as a Node file',
      re: null,
    });
    const found = lintAll(samples);
    samples.forEach((x, i) => ok(x.re ? x.re.test(found[i]) : !found[i], x.name + (x.re || !found[i] ? '' : ': ' + found[i])));
  }

  // 2. Chromium 68: the page styles and scripts. git lists the files, so nothing a build leaves behind is read.
  const tracked = ext =>
    cp
      .spawnSync('git', ['ls-files'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 })
      .stdout.split('\n')
      .filter(f => ext.test(f) && !/^(site|docs|node_modules|third-party)\//.test(f));
  // the page sources that tools/build-pages.js builds into one file: the built file only repeats them
  const built = require(path.join(root, 'tools', 'build-pages.js'))
    .PAGES.filter(p => p[0] !== p[1])
    .map(p => p[1]);
  const styles = f => {
    const t = fs.readFileSync(path.join(root, f), 'utf8');
    return (/\.html$/.test(f) ? (t.match(/<style[^>]*>[\s\S]*?<\/style>/g) || []).join('\n') : t).replace(/\/\*[\s\S]*?\*\//g, '');
  };
  const cssFiles = tracked(/\.(css|html)$/).filter(f => built.indexOf(f) < 0 && !/preview|\.min\./.test(f));
  // flex "gap" is ignored before Chromium 84: in every stylesheet, card and add-on page, not only the launcher's and the manager's
  const gaps = [];
  for (const f of cssFiles) {
    const css = styles(f),
      re = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    while ((m = re.exec(css)))
      if (/display:\s*(inline-)?flex/.test(m[2]) && /(^|[;\s])(row-|column-)?gap\s*:/.test(m[2]))
        gaps.push(f + ': ' + m[1].trim().split('\n').pop());
  }
  ok(!gaps.length, 'no flex container in any stylesheet uses gap' + (gaps.length ? ':\n  ' + gaps.join('\n  ') : ''));
  // only transform and opacity animate (the GPU is weak): a transition or keyframes that names another property is a violation. The
  // ones below were there when this check was written; each is a place to fix, and the check fails when one is gone, so the list
  // only gets shorter.
  const KNOWN = [
    'app/src/css/home.css: transition background-color',
    'app/src/css/home.css: transition background-color',
    'manager/src/css/manager.css: transition background',
    'notify/app/index.html: transition color',
    'notify/app/index.html: transition color',
    'notify/app/index.html: transition height',
    'notify/app/index.html: transition stroke-dashoffset',
    'notify/app/index.html: transition width',
  ];
  const animated = [];
  for (const f of cssFiles) {
    const css = styles(f);
    let m;
    const tr = /(?:^|[;{\s])transition(?:-property)?\s*:\s*([^;}]+)/g;
    while ((m = tr.exec(css)))
      m[1]
        .split(/,(?![^(]*\))/)
        .map(x => x.trim().split(/\s+/)[0])
        .filter(p => p && !/^(transform|-webkit-transform|opacity|none|inherit|initial|unset|all-none|[\d.]+m?s|ease|linear)/.test(p))
        .forEach(p => animated.push(f + ': transition ' + p));
    const kf = /@(?:-webkit-)?keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g;
    while ((m = kf.exec(css))) {
      const props = {};
      m[2].replace(/\{([^{}]*)\}/g, (_, b) => b.split(';').forEach(d => (props[d.split(':')[0].trim()] = 1)));
      for (const p of Object.keys(props))
        if (p && !/^(-webkit-)?transform$|^opacity$/.test(p)) animated.push(f + ': keyframes ' + m[1] + ' ' + p);
    }
  }
  const news = animated.filter(a => KNOWN.indexOf(a) < 0),
    gone = KNOWN.filter(a => animated.filter(x => x === a).length < KNOWN.filter(x => x === a).length);
  ok(!news.length, 'only transform and opacity animate, nothing new' + (news.length ? ':\n  ' + news.join('\n  ') : ''));
  ok(
    !gone.length,
    'every known exception to that is still there (remove a fixed one from the list)' + (gone.length ? ':\n  ' + gone.join('\n  ') : '')
  );
  // ES5 in every script a page loads on its own: the built pages are parsed by pages.test.js, but a card's or a drawer's script is
  // not part of one
  const acorn = require(path.join(root, 'tools', 'vendor', 'acorn.js'));
  const standalone = tracked(/\.js$/).filter(f => /(^|\/)(src\/js|cards)\//.test(f) || /^(notify|screensaver)\//.test(f));
  ok(standalone.length > 20, 'the browser scripts are found (' + standalone.length + ')');
  for (const f of standalone) {
    let err = '';
    try {
      acorn.parse(fs.readFileSync(path.join(root, f), 'utf8'), { ecmaVersion: 5 });
    } catch (e) {
      err = e.message;
    }
    ok(!err, 'the browser script ' + f + ' is ES5' + (err ? ': ' + err : ''));
  }
});
