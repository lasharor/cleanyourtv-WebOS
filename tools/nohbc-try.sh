#!/bin/sh
# EXPERIMENTAL and untested on a TV: lets CleanYourTV be tried on a root setup WITHOUT the Homebrew Channel
# (for example Danmoreng/lg-webos-root). Run it on the TV as root (over SSH). It changes nothing unless you say so.
#
#   sh nohbc-try.sh check     read-only: what this TV has (default)
#   sh nohbc-try.sh install   creates /var/lib/webosbrew/init.d and a boot runner, run-initd.sh
#   sh nohbc-try.sh run       runs the boot scripts now (what the Homebrew Channel does at every boot)
#   sh nohbc-try.sh remove    removes what install made (an empty init.d folder only; CleanYourTV's own files stay)
#
# What it does NOT do: nothing runs the boot scripts by itself, because lg-webos-root has no init.d. After every
# power-on you run "sh /var/lib/webosbrew/run-initd.sh" yourself (ssh -p 2222 root@<tv-ip>). Until then the TV shows
# LG's Home, which is also the rollback. The manager app cannot start the setup without the Homebrew Channel: run
# "sh bootstrap.sh install --no-start" over SSH (read what it plans first), then "run" here.
# It does not edit any file of the root method (those are checked against hashes).
set -eu
WB=/var/lib/webosbrew
INITD=$WB/init.d
RUNNER=$WB/run-initd.sh
LOG=/tmp/cytv-initd.log
cmd="${1:-check}"

need_root() { [ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }; }

case "$cmd" in
check)
  echo "user:        $(id -un) (uid $(id -u))"
  echo "luna-send:   $(command -v luna-send || echo MISSING)"
  echo "node:        $(command -v node >/dev/null && node -v || echo MISSING)"
  echo "systemctl:   $(command -v systemctl || echo MISSING)"
  echo "init.d:      $([ -d "$INITD" ] && echo "exists ($(ls "$INITD" 2>/dev/null | wc -l) scripts)" || echo "missing")"
  echo "HBC service: $([ -e /var/luna-service2/services.d/org.webosbrew.hbchannel.service.service ] || [ -d /media/developer/apps/usr/palm/services/org.webosbrew.hbchannel.service ] && echo present || echo "not found")"
  echo "writable:    /media/developer $([ -w /media/developer ] && echo yes || echo NO)"
  ;;
install)
  need_root
  mkdir -p "$INITD"
  cat >"$RUNNER" <<'EOF'
#!/bin/sh
# Runs the boot scripts in /var/lib/webosbrew/init.d in name order, as root, one after another (like the Homebrew Channel).
D=/var/lib/webosbrew/init.d
[ -f /var/lib/webosbrew/skip ] && { echo "skip file present: nothing run"; exit 0; }
for f in "$D"/*; do
  [ -f "$f" ] || continue
  echo "run $f"
  sh "$f" </dev/null >>/tmp/cytv-initd.log 2>&1 || echo "failed: $f (exit $?)"
done
EOF
  chmod 755 "$RUNNER"
  echo "made $INITD and $RUNNER"
  echo "next: sh bootstrap.sh install --no-start   (then: sh $0 run)"
  echo "safe mode: touch $WB/skip makes run-initd.sh do nothing; rm it to run again"
  ;;
run)
  need_root
  [ -x "$RUNNER" ] || { echo "run install first" >&2; exit 1; }
  sh "$RUNNER"
  echo "log: $LOG"
  ;;
remove)
  need_root
  rm -f "$RUNNER"
  rmdir "$INITD" 2>/dev/null || echo "$INITD is not empty: CleanYourTV's scripts are in it; run undo-home.sh and the uninstall first"
  ;;
*)
  echo "usage: sh $0 [check|install|run|remove]" >&2
  exit 1
  ;;
esac
