# CarPlay mirror helper (dormant build 0.4.0)

Store tool `cat-clusters-mirror` of Cat Clusters: a root service on the head unit. **No longer needed.** Its probe
builds (0.1.0 - 0.3.0) checked on the car what a CarPlay map mirror would need (BMW's centre-screen grabber,
CarPlay's screen state over SOME/IP) and, in 0.3.0, which Bluetooth stack the head unit runs (read only). All of it is
answered: Maps on cluster copies CarPlay's map itself, and the Bluetooth stack is BMW's own, so Cat Clusters 0.36 asks
the helper nothing.

This build runs **no check at all**: no grabber, no SOME/IP child process, no Bluetooth probe, no socket for the app.
At start it removes what the earlier builds left (`/var/opt/cat-clusters-mirror/probe-last.json` and `bt-last.json`;
the grabber's scratch files and `ctl.sock` in `/run/cat-clusters-mirror`), writes
`/run/cat-clusters-mirror/status.json` (`{ "tool", "version": "0.4.0", "dormant": true, ... }`) and waits. The service
never exits by itself: a stopped service off the head unit's list restarts the head unit.

Why it is still there: Cat Clusters 0.36 keeps it in `requires` so the Store replaces 0.3.0, which probed at every
start. Cat Clusters 0.37 drops it from `requires`; then it can be removed in the Store. Until then it can't be removed
on its own while Cat Clusters is installed; removing Cat Clusters offers to remove it too.

Checks: `node tools/mirror_helper_check.js` (also under `node:8.16.2`): it starts `probe.js` on a temporary
`/run` and `/var/opt`, and checks the status, the tidying, that nothing listens or starts, and that it stays up.

The probe builds' code is in the repository's history (Cat Clusters 0.35.0 and earlier). Everything here is our own
code (MIT).
