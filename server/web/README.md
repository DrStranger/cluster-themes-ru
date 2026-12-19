# The owner's web page (`/ui/`)

React, Tailwind and shadcn/ui; served by the receiver (`server/lib/ui_web.js`) under `/ui/`, behind the same login
page as the old pages (since 0.34.0: a session cookie, server/API.md «Login»; the POSTs send the session's CSRF token
as `x-csrf-token`, read from `/ui/api/app`). The login page in the site's look is a second entry, `login.html` with
`src/login.css`, and has no script. The data comes from `/ui/api/*` (server/API.md, «The new look»). Style «Приборка»: matte
black, white figures in PT Sans Narrow, one blue (the car page's), amber for warnings, hairlines, no gradients.
Fonts are PT Sans, PT Sans Narrow and PT Mono (ParaType, OFL 1.1), bundled: the page asks nothing of other sites.

```sh
cd server/web
npm ci
npm run build              # -> dist/, which the receiver serves (RECV_WEB_DIR elsewhere)
npm run check              # types
node dev/seed.cjs --fresh  # a local receiver on 127.0.0.1:8091 with made-up trips (login dev / dev-password-12)
npm run dev                # optional: Vite on :5173, /ui/api proxied to the seeded receiver
```

`dev/seed.cjs` writes only `server/data-dev/` (ignored by git); its trips are synthetic, around 10N 10E.
Checks: `node tools/ui_check.js` (the server side: login, files, CSP, the JSON, no coordinates, the buttons).
