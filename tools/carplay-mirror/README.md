# CarPlay mirror helper (probe build)

Store tool `cluster-themes-ru-mirror` of Cluster Themes RU: a root service on the head unit. The coming mirror will
copy CarPlay's map from the centre screen into the theme's map window (the phone's own cluster map, from Maps on
cluster, stays under it for whenever the centre screen shows something else). This **probe build mirrors nothing**:
it checks on the car what the mirror needs and shows the results on the theme's **Map** tab.

- **Grabber** (`grab.js`): BMW's `/usr/bin/winston-grabber` under this unit: one JPEG, one raw frame, whether
  `--geometry` scales or crops. The **Run test** button on the Map tab adds a 60 s raw stream at the theme window's
  size and a 30 s one at 1920x720 (8 fps): frames per second, CPU of the grabber, this process and winston,
  temperature. Keep CarPlay's map on the centre screen while it runs (about 3 minutes, parked).
- **CarPlay screen** (`someip_child.js`, a child process): CarPlayManager's `onScreenChange` (PROJECTED / NATIVE) and
  `projectedGuidanceActive` over SOME/IP, read only; HMIContext's graphical context where a description of it is on
  the unit. Switch between CarPlay and BMW's menu a few times, then photograph the Map tab.

Status: `/run/cluster-themes-ru-mirror/status.json`; the last full test also in
`/var/opt/cluster-themes-ru-mirror/probe-last.json`. Requests: one JSON line on
`/run/cluster-themes-ru-mirror/ctl.sock` (the theme's group): `{"op":"status"}`, `{"op":"grab"}`, `{"op":"probe"}`.

Install from the Store (the source DrStranger/cluster-themes-ru, row "CarPlay mirror probe"); it starts after the
next head unit restart. Remove it in the Store. The service never exits by itself; a crash restarts only the service.
Everything here is our own code (MIT). Facts about the grabber and CarPlayManager come from other projects' notes and
code (IterioDev, JustAnotherPU, Vizualyse, isaakbruno2): no code of theirs is copied.
