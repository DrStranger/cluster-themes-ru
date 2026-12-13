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

Status: `/run/cat-clusters-mirror/status.json`; the last full test also in
`/var/opt/cat-clusters-mirror/probe-last.json`. Requests: one JSON line on
`/run/cat-clusters-mirror/ctl.sock` (the group of the app whose package is named `cat_clusters`, else `tm_oap_app`):
`{"op":"status"}`, `{"op":"grab"}`, `{"op":"probe"}`.

Cat Clusters requires it (app.json `requires`), so the Store installs it together with the app, from the same source
(DrStranger/idrive7-apps), first; if it fails to install, the app's install stops with the reason. It starts
after the next head unit restart. It can't be removed on its own while Cat Clusters is installed; removing Cat Clusters
offers to remove it too. The service never exits by itself; a crash restarts only the service.

Replaces `cluster-themes-ru-mirror` 0.1.0, the probe of Cluster Themes RU: remove that one in the Store (it is no longer
listed by the source, but stays removable). It answers on `/run/cluster-themes-ru-mirror`, where Cat Clusters never
looks, so it would only run for nothing.

Everything here is our own code (MIT). Facts about the grabber and CarPlayManager come from other projects' notes and
code (IterioDev, JustAnotherPU, Vizualyse, isaakbruno2): no code of theirs is copied.
