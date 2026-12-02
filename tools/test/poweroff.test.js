// The power-off section of the report (issue 302): what tvpowerd logged, the power state, the jails that carry the Home mount, criu.
// Stand-ins for the log, luna and the shell: nothing here needs a TV.
const cp = require('child_process');
const { ok, req, run } = require('./lib');

run(async () => {
  const sl = req('sharelog');
  const LOG = [
    '2026-12-01T10:00:00 tvpowerd: other line',
    '2026-12-01T10:00:01 tvpowerd: NL_POWER_STATE old=Active new=Suspend PowerOffReason=remoteKey',
    '2026-12-01T10:05:00 tvpowerd: NL_POWER_STATE old=Active new=Reboot PowerOffReason=rebootByFault from 192.168.1.20 mac 00:11:22:33:44:55',
    '2026-12-01T10:05:01 someone-else: NL_POWER_STATE not ours',
  ].join('\n');
  const deps = (over, state) =>
    Object.assign(
      {
        read: f => (f === '/syslog' ? LOG : f === '/tv.json' ? '{"criu":true}' : '(not present)'),
        syslog: '/syslog',
        tvJson: '/tv.json',
        luna: () => '{"returnValue": true, "state": "Active", "processing": "Screen Saver"}',
        sh: () => 'jails with the Home mount: 2\nnamed by a process in each: WebAppMgr WebAppMgr',
      },
      over || {}
    );

  let t = sl.powerOff(deps());
  ok(/NL_POWER_STATE old=Active new=Suspend PowerOffReason=remoteKey/.test(t), 'the last power state changes are shown with the reason');
  ok(/new=Reboot PowerOffReason=rebootByFault/.test(t), 'a reboot at power-off is shown with its reason');
  ok(!/other line|someone-else/.test(t), 'only tvpowerd lines about the power state are taken');
  ok(/power state now: Active \(Screen Saver\)/.test(t), 'the power state now comes from tvpower');
  ok(/jails with the Home mount: 2/.test(t), 'the number of jails with the Home mount is shown');
  ok(/criu \(tvprofile\): true/.test(t), 'the criu flag of the TV profile is shown');

  // masking: the report passes this text through redact()
  const masked = sl.redact(t);
  ok(
    !/192\.168\.1\.20|00:11:22:33:44:55/.test(masked) && /x\.x\.x\.x/.test(masked) && /xx:xx:xx:xx:xx:xx/.test(masked),
    'addresses in the log lines are masked'
  );

  // the logs are missing, luna does not answer, the shell fails, tv.json is not there
  t = sl.powerOff(deps({ read: () => '(not present)', luna: () => '', sh: () => '' }));
  ok(/\(none found in the system log\)/.test(t), 'a missing system log is said, not an error');
  ok(/power state now: \(no answer\)/.test(t), 'a TV that does not answer is said');
  ok(/jails with the Home mount: \(could not be read\)/.test(t), 'jails that cannot be read are said');
  ok(/criu \(tvprofile\): \(unknown\)/.test(t), 'a missing TV profile is said');
  let threw = false;
  try {
    sl.powerOff(deps({ read: () => 'not json at all' }));
  } catch (_) {
    threw = true;
  }
  ok(!threw, 'a broken TV profile does not break the report');

  // the shell part: valid syntax, and it changes nothing (only reads /proc)
  const syn = cp.spawnSync('/bin/sh', ['-n', '-c', sl.JAILS_SH]);
  ok(syn.status === 0, 'the jail check is valid shell');
  const real = cp.spawnSync('/bin/sh', ['-c', sl.JAILS_SH], { encoding: 'utf8' });
  ok(real.status === 0 && /^jails with the Home mount: \d+/.test(real.stdout), 'the jail check runs and prints a count');
  const script = sl.JAILS_SH.replace(/2>\/dev\/null/g, '').replace(/echo "[^"]*"/g, '');
  ok(!/>|\b(rm|mv|umount|kill|reboot|tee|mkdir|touch)\b|\bmount\s/.test(script), 'the jail check only reads');
});
