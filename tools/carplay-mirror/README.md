# CarPlay mirror helper (probe build)

Store tool `cat-clusters-mirror` of Cat Clusters: a root service on the head unit. The coming mirror will copy
CarPlay's map from the centre screen into the cluster theme's map window (the phone's own cluster map, from Maps on
cluster, stays under it for whenever the centre screen shows something else). This **probe build mirrors nothing**:
it checks on the car what the mirror needs and shows the results on the **Map** tab of the app's Cluster section.

- **Grabber** (`grab.js`): BMW's `/usr/bin/winston-grabber` under this unit: one JPEG, one raw frame, whether
  `--geometry` scales or crops. The **Run test** button on the Map tab adds a 60 s raw stream at the theme window's
  size and a 30 s one at 1920x720 (8 fps): frames per second, CPU of the grabber, this process and winston,
  temperature. Keep CarPlay's map on the centre screen while it runs (about 3 minutes, parked).
- **CarPlay screen** (`someip_child.js`, a child process): CarPlayManager's `onScreenChange` (PROJECTED / NATIVE) and
  `projectedGuidanceActive` over SOME/IP, read only; HMIContext's graphical context where a description of it is on
  the unit. Switch between CarPlay and BMW's menu a few times, then photograph the Map tab.

- **Bluetooth probe** (`bt_probe.js`, 0.3.0, **read only**): which Bluetooth stack the head unit runs and whether a
  BLE central (for a RaceBox) could live beside CarPlay. It reads `/proc` and `/sys` only (processes and the libraries
  they map, e.g. `/usr/lib/wicome/libpal_bt.so`; who holds a UART, `/dev/rfkill` or a Bluetooth socket;
  `/sys/class/bluetooth/hci*` and its links; rfkill; the serial ports' traffic; the Wi-Fi chip; debugfs `manufacturer`,
  `hci_version`, `features` when mounted), lists `/lib/firmware/bcm/4359`, `/usr/lib/wicome` and counts
  `/var/lib/bluetooth`, and asks the system D-Bus through `dbus_lite.js`: `ListNames`, `ListActivatableNames`,
  `GetNameOwner`, `GetConnectionUnixProcessID` and, only when BlueZ already runs, `GetManagedObjects` on BlueZ's unique
  name (counts and flags kept: powered, discovering, roles, devices known / paired / connected, their profiles). Every
  call carries NO_AUTO_START and `dbus_lite.js` refuses any other member, so nothing is started, paired, scanned,
  connected or written. No address, device name, device path or key is kept. It runs once 150 s after the head unit
  starts and on request (**Проверить снова**); the result is in the status (`bt`), in
  `/var/opt/cat-clusters-mirror/bt-last.json` and one line in the journal. In the app: **Ещё › Проверки ›
  Подробности для разработчика › Bluetooth** (a photo of it), its one-line verdict under the helper's lines on
  **Проверки**, every line in the app's log.

Status: `/run/cat-clusters-mirror/status.json`; the last full test also in
`/var/opt/cat-clusters-mirror/probe-last.json`. Requests: one JSON line on
`/run/cat-clusters-mirror/ctl.sock` (the group of the app whose package is named `cat_clusters`, else `tm_oap_app`):
`{"op":"status"}`, `{"op":"grab"}`, `{"op":"probe"}`, `{"op":"bt"}` (0.3.0: the Bluetooth probe again; a result
under 10 s old is kept). Checks: `node tools/bt_probe_check.js` (also under `node:8.16.2`).

Cat Clusters requires it (app.json `requires`), so the Store installs it together with the app, from the same source
(DrStranger/idrive7-apps), first; if it fails to install, the app's install stops with the reason. It starts
after the next head unit restart. It can't be removed on its own while Cat Clusters is installed; removing Cat Clusters
offers to remove it too. The service never exits by itself; a crash restarts only the service.

Replaces `cluster-themes-ru-mirror` 0.1.0, the probe of Cluster Themes RU: remove that one in the Store (it is no longer
listed by the source, but stays removable). It answers on `/run/cluster-themes-ru-mirror`, where Cat Clusters never
looks, so it would only run for nothing.

Everything here is our own code (MIT). Facts about the grabber and CarPlayManager come from other projects' notes and
code (IterioDev, JustAnotherPU, Vizualyse, isaakbruno2): no code of theirs is copied.
