# Receiver for the trip recorder

Cat Clusters 0.29.0 «Самописец» records each drive on the head unit (speed, revs, boost, temperatures, G, GPS, ...)
in 60-second segments and sends them, when iDrive has internet, to **your own server**. This folder is that server:
a small Node program in Docker that keeps the segments and shows the trips on a Russian web page (charts, the GPS
track, CSV and GPX downloads). Nothing goes anywhere else.

- `receiver.js`, `lib/`: the server (Node 24, only Node's own modules). It uses `../shared/rec_format.js`, the same
  segment format file the car runs.
- `API.md`: what the car and the server say to each other.
- `compose.yaml` + `Caddyfile`: the server with Caddy in front, which gets a Let's Encrypt certificate by itself.
- `compose.proxy.yaml`: the server alone on 127.0.0.1:8080, for a host that already runs a proxy.
- `Dockerfile` (+ `Dockerfile.dockerignore`, and the repo root's `.dockerignore` for Docker's classic builder):
  built from the repo root; it copies `receiver.js`, `lib/` and `shared/rec_format.js` only, so the image never holds
  `.env` or `data/`, whichever builder runs.
- Tests: `node tools/receiver_check.js` from the repo root (Node 20 or later).

## Быстрый старт

Нужны: любой VPS с Linux и Docker (хватит 1 ядра и 512 МБ), свой домен.

1. **DNS.** Сделайте у домена A-запись на IPv4-адрес VPS, например `rec.example.com`. Откройте на VPS порты 80 и 443.
2. **Файлы.** На VPS:
   ```sh
   git clone https://github.com/DrStranger/idrive7-apps.git dash
   cd dash/server
   ```
   Если git нет: `sudo apt install -y git`.
3. **Настройки.**
   ```sh
   cp .env.example .env
   nano .env
   ```
   Впишите `RECV_DOMAIN` (ваш домен), `RECV_UI_PASS` (пароль от страницы, не короче 12 символов) и, если нужно,
   `RECV_TZ` (например `Europe/Moscow`). Логин — `RECV_UI_USER`, по умолчанию `owner`.
   Не используйте в пароле символ `$` — или возьмите значение в одинарные кавычки: `RECV_UI_PASS='…'`. Иначе Docker
   Compose примет `$` за начало переменной и обрежет пароль (сервер тогда не запустится или войти не получится).
4. **Папка для поездок.**
   ```sh
   mkdir -p data && sudo chown 1000:1000 data
   ```
5. **Запуск.**
   ```sh
   docker compose up -d --build
   ```
   Проверка: `curl https://rec.example.com/healthz` отвечает `{"ok":true}`.
   Если хотите заранее убедиться, что машина (Node 8) примет сертификат:
   ```sh
   docker run --rm node:8.16.2-alpine node -e "const t=require('tls');require('https').get({host:'rec.example.com',path:'/healthz',checkServerIdentity:(h,c)=>t.checkServerIdentity(h,c&&!c.subject?Object.assign({},c,{subject:{}}):c)},r=>console.log(r.statusCode,r.socket.getCipher().name)).on('error',e=>console.log('ERR',e.code||e.message))"
   ```
   Должно быть `200` и имя шифра. (Проверка имени — та же, что в машине: сертификаты Let's Encrypt без поля subject
   Node 8 сам по себе не принимает.)
6. **Страница.** Откройте `https://rec.example.com` на телефоне, войдите (логин и пароль из `.env`), перейдите в
   «Машины и сопряжение» и нажмите **«Открыть сопряжение на 10 минут»**.
7. **Машина.** У iDrive должен быть интернет (например, раздача с телефона). В машине: «Ещё › Самописец» →
   включите «Записывать поездки» → «Сервер» → наберите домен (`rec.example.com`) → не уходите со страницы, пока
   машина не покажет код.
8. **Подтверждение.** На телефоне обновите страницу «Машины и сопряжение»: там тот же код. Нажмите **«Принять»**.
9. Поездки появляются на `https://rec.example.com/` после каждой поездки, когда у iDrive есть интернет.

**Если данные приложения стёрлись** (например, после сбоя): в машине снова включите «Записывать поездки», нажмите
«Сервер» и наберите домен; на странице «Машины и сопряжение» — «Открыть сопряжение» и «Принять». Машина вернётся
под тем же именем, если приложение может прочитать machine-id блока; иначе появится как новая. «Подключить заново»
нужна, когда машина пишет «Сервер не принял машину» (например, ключ отключили на сервере).

**Отключить ключ** (например, продали машину): «Машины и сопряжение» → «Отключить ключ».

**Резервная копия.** Поездки — это папка `data/`, пароль — файл `.env`. Копируйте их, например:
```sh
sudo tar czf ~/catrec-$(date +%F).tgz -C ~/dash/server data .env
```
или `sudo rsync -a ~/dash/server/data/ backup-host:catrec/`. Сегменты после записи не меняются, так что копировать
можно на ходу.

**Обновление.**
```sh
cd ~/dash && git pull && cd server && docker compose up -d --build
```

**Журнал сервера:** `docker compose logs -f receiver`. Ключей, паролей и координат в нём нет.

## Settings (.env)

| variable | default | meaning |
|---|---|---|
| `RECV_DOMAIN` | (required for Caddy) | the domain; Caddy gets its certificate, the page's POSTs are checked against it |
| `RECV_UI_USER` | `owner` | the page's login |
| `RECV_UI_PASS` | (required) | the page's password, 12+ characters; without it the receiver does not start |
| `RECV_TZ` | `UTC` | time zone of the dates on the page and in the CSV |
| `RECV_MAX_BYTES` | `4294967296` (4 GiB) | how much the trips may take; then 507 (the car keeps its segments) |
| `RECV_MIN_FREE` | `1073741824` (1 GiB) | free disk space to keep; below it 507 and /healthz 503 |
| `RECV_ON_FULL` | `refuse` | `prune`: delete the oldest trips down to 90 % instead of refusing |
| `RECV_PAIR` | `on` | `off`: no new cars at all. Even `on` pairs only while «Открыть сопряжение» is open |
| `RECV_TOKENS` | (none) | tests only: static keys `car:token,...` for curl; the car always pairs |
| `RECV_MAX_BODY` | `1048576` | the largest upload |
| `RECV_TRUST_PROXY` | `1` in compose | take the client address from the proxy's X-Forwarded-For (rightmost entry) |
| `RECV_DATA`, `PORT`, `RECV_HOST` | `/data`, `8080`, `0.0.0.0` | set by compose (tests listen on 127.0.0.1) |

## Behind your own proxy

Use `docker compose -f compose.proxy.yaml up -d --build`: the receiver listens on 127.0.0.1:8080 only. nginx example:

```nginx
server {
    listen 443 ssl;
    server_name rec.example.com;
    # Mozilla "intermediate": the car needs TLS 1.2 with ECDHE-AES-GCM, and a chain ending at ISRG Root X1
    ssl_protocols TLSv1.2 TLSv1.3;
    add_header Strict-Transport-Security "max-age=31536000" always;
    client_max_body_size 2m;
    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_request_buffering off;
    }
}
```

Never a TLS-1.3-only ("modern") profile: the car's Node 8 has OpenSSL 1.0.2.

## Security

- The page: Basic auth (put it behind HTTPS only), no script, a strict Content-Security-Policy, nothing cached; its
  buttons are POSTs checked to come from the page itself (Sec-Fetch-Site / Origin). 20 wrong passwords from one
  address lock it out for 15 minutes.
- The car: a key made on the car, approved by you on /cars with a 6-digit code while you have opened pairing. The
  server stores only the key's SHA-256.
- Ids from the car must match strict patterns, so a path never leaves `data/`; every value shown is escaped.
- The container runs as uid 1000, read-only, without capabilities, with 256 MB of memory; a 3-hour trip's page and
  downloads need about 20 MB.
