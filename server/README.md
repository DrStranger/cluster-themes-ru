# Receiver for the trip recorder

Cat Clusters 0.29.0 «Самописец» records each drive on the head unit (speed, revs, boost, temperatures, G, GPS, ...)
in 60-second segments and sends them, when iDrive has internet, to **your own server**. This folder is that server:
a small Node program in Docker that keeps the segments and shows the trips on a Russian web page (charts, the GPS
track, CSV and GPX downloads). Nothing goes anywhere else.

Since receiver 0.31.0 the same image runs two helpers next to it, each in its own container: the **camera builder**
(`cams`), which collects speed-camera places from open sources (OpenStreetMap and official lists, never Waze, Google
or paid bases) and makes packs for the car, and the **Telegram bridge** (`tg`), which sends you one message per trip.
The receiver itself also makes a report of every finished trip (runs 0–100 and 80–120, temperatures, tyres) and keeps
records.

- `receiver.js`, `lib/`: the server (Node 24, only Node's own modules). It uses `../shared/rec_format.js`, the same
  segment format file the car runs, and `../shared/runs.js`, the car's own run timer (the trip report takes the car's
  0-100 and 80-120 from the segments and times older apps' trips with that same file). `lib/cams_*.js` (the page
  «Камеры» and the cameras' API), `lib/report_*.js` (trip reports, «Рекорды», «Telegram») and `lib/racebox*.js` (the
  page «RaceBox»: a RaceBox session lined up with the car's trip, `RACEBOX.md`) are modules it loads by itself.
- `cams/`: the camera builder (`CAMS.md`); `../shared/cams_pack.js` is the pack format the car will read.
- `tg/`: the Telegram bridge (`REPORTS.md`).
- `replay/`: the trips on the server through the car's camera matcher, run by hand in a one-off container («Прогон
  поездок» below, `CAMS.md` «Replay»); not in the image, it runs from the repo checkout.
- `API.md`: what the car and the server say to each other.
- `compose.yaml` + `Caddyfile`: the server with Caddy in front, which gets a Let's Encrypt certificate by itself.
- `compose.proxy.yaml`: the same without Caddy, the receiver on 127.0.0.1:8080, for a host that already runs a proxy.
- `Dockerfile` (+ `Dockerfile.dockerignore`, and the repo root's `.dockerignore` for Docker's classic builder):
  built from the repo root; it copies `receiver.js`, `lib/`, `cams/`, `tg/`, `shared/rec_format.js`,
  `shared/runs.js` and `shared/cams_pack.js` only, so the image never holds `.env`, `data/` or the docs, whichever
  builder runs.
- `NOTICE`: the licences of the camera data and whose it is.
- Tests: `node tools/receiver_check.js`, `node tools/cams_check.js`, `node tools/report_check.js` and
  `node tools/replay_check.js` from the repo root (Node 20 or later, offline).

## Быстрый старт

Нужны: VPS с Linux и Docker, 1 ядро и 1 ГБ памяти, свой домен. На VPS с 512 МБ — только со swap-файлом на 1 ГБ:
четыре контейнера вместе с Docker в 512 МБ без swap не помещаются (раз в неделю сборщик камер берёт до 256 МБ, с
купленными файлами камер у их предела — до 400 МБ; compose даёт ему 640 МБ).
Swap-файл (один раз):
```sh
sudo fallocate -l 1G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

1. **DNS.** Сделайте у домена A-запись на IPv4-адрес VPS, например `rec.example.com`. Откройте на VPS порты 80 и 443.
   AAAA-запись (IPv6) не делайте, если не включали IPv6 в Docker: без него Docker приводит всех посетителей по IPv6
   к одному внутреннему адресу (`172.x.0.1`), и защита входа от перебора считает их одним (см. «Пароль»).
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
   Впишите `RECV_DOMAIN` (ваш домен) и `RECV_TZ` (ваш часовой пояс, например `Europe/Belgrade`; без него даты на
   страницах будут по UTC). Пароль от страницы можно вписать сюда же (`RECV_UI_PASS`, не короче 12 символов; логин —
   `RECV_UI_USER`, по умолчанию `owner`): при первом запуске сервер сохранит его у себя, и строку потом можно удалить.
   Или оставьте `RECV_UI_PASS` пустым и задайте пароль командой после шага 5 (см. «Пароль» ниже).
   Не используйте в пароле символ `$` — или возьмите значение в одинарные кавычки: `RECV_UI_PASS='…'`. Иначе Docker
   Compose примет `$` за начало переменной и обрежет пароль (сервер тогда не запустится или войти не получится).
4. **Папки для данных.**
   ```sh
   mkdir -p data/cams/in data/tg && sudo chown -R 1000:1000 data
   ```
   `data/` — поездки и ключи, `data/cams` — база камер, `data/tg` — Telegram. Их хозяин — пользователь 1000 из
   контейнеров. Если Docker сам создаст папку (от root), контейнер не сможет в неё писать.
5. **Запуск.**
   ```sh
   docker compose up -d --build
   ```
   Проверка: `curl https://rec.example.com/healthz` отвечает `{"ok":true}`, а `docker compose ps` показывает четыре
   контейнера: `receiver`, `cams`, `tg`, `caddy`.
   Если хотите заранее убедиться, что машина (Node 8) примет сертификат:
   ```sh
   docker run --rm node:8.16.2-alpine node -e "const t=require('tls');require('https').get({host:'rec.example.com',path:'/healthz',checkServerIdentity:(h,c)=>t.checkServerIdentity(h,c&&!c.subject?Object.assign({},c,{subject:{}}):c)},r=>console.log(r.statusCode,r.socket.getCipher().name)).on('error',e=>console.log('ERR',e.code||e.message))"
   ```
   Должно быть `200` и имя шифра. (Проверка имени — та же, что в машине: сертификаты Let's Encrypt без поля subject
   Node 8 сам по себе не принимает.)
6. **Страница.** Откройте `https://rec.example.com` на телефоне, войдите на странице входа (логин и пароль — те, что
   вы задали; менеджер паролей предложит их сохранить), перейдите в «Машины и сопряжение» и нажмите **«Открыть
   сопряжение на 10 минут»**.
7. **Машина.** У iDrive должен быть интернет (например, раздача с телефона). В машине: «Ещё › Самописец» →
   включите «Записывать поездки» → «Сервер» → наберите домен (`rec.example.com`) → не уходите со страницы, пока
   машина не покажет код.
8. **Подтверждение.** На телефоне обновите страницу «Машины и сопряжение»: там тот же код. Нажмите **«Принять»**.
9. Поездки появляются на `https://rec.example.com/` после каждой поездки, когда у iDrive есть интернет.
10. **Telegram** (по желанию): отчёт о каждой поездке в Telegram — см. «Telegram по шагам» ниже.

Камеры настраивать не нужно: сборщик начнёт сам после запуска. Через несколько минут на странице «Камеры» появится
Сербия, через час — остальная Европа (см. «Камеры» ниже).

**Если данные приложения стёрлись** (например, после сбоя): в машине снова включите «Записывать поездки», нажмите
«Сервер» и наберите домен; на странице «Машины и сопряжение» — «Открыть сопряжение» и «Принять». Машина вернётся
под тем же именем, если приложение может прочитать machine-id блока; иначе появится как новая. «Подключить заново»
нужна, когда машина пишет «Сервер не принял машину» (например, ключ отключили на сервере).

**Отключить ключ** (например, продали машину): «Машины и сопряжение» → «Отключить ключ».

**Карта под треком** (с 0.33.2): поездки, файлы RaceBox и отметки «Камер» лежат на тёмной карте OpenStreetMap. Тайлы
браузер берёт только у вашего сервера: сервер сам спрашивает tile.openstreetmap.org по правилам OSM (свой User-Agent
с контактом — впишите в `.env` `RECV_TILES_CONTACT=ваш@почта`, Referer сайта, кэш по заголовкам OSM, не чаще раза
в час для тайла) и хранит их в `data/tiles` (до 200 МБ). Так места ваших поездок не уходят к OSM с вашего телефона;
сам сервер просит у OSM только тайлы, которых ещё нет в кэше. Подпись «© участники OpenStreetMap» на карте обязательна.
Выключить — `RECV_TILES=off` (останется трек без подложки).

**Вид страниц.** С 0.33.0 сайт показывает новый вид («Приборка»): поездки, рекорды, камеры, RaceBox, машины и Telegram
на телефоне, планшете и ноутбуке. Адреса прежние. Прежний вид — ссылка «Прежний вид» внизу меню (или `?old=1` в адресе):
сайт запомнит выбор, вернуться — «Новый вид» в шапке (`?old=0`). Если образ собран без страницы, сайт сам показывает
прежний вид. Страница собирается при `docker compose up -d --build` (первый раз — около минуты и ~400 МБ памяти
сверх работающих контейнеров); в образ попадает только готовая страница (~1 МБ).

**Резервная копия.** Поездки, отчёты, свои камеры, привязка Telegram и пароль страницы (`data/auth`, с 0.34.0) — это
папка `data/`, токен бота — файл `.env`. Копируйте их, например:
```sh
sudo tar czf ~/catrec-$(date +%F).tgz -C ~/dash/server data .env
```
или `sudo rsync -a ~/dash/server/data/ backup-host:catrec/`. Сегменты после записи не меняются, так что копировать
можно на ходу.

**Обновление.**
```sh
cd ~/dash && git pull && cd server
mkdir -p data/cams/in data/tg && sudo chown -R 1000:1000 data
docker compose up -d --build
```
Вторая строка нужна при переходе на сервер 0.31.0 (появились папки `data/cams`, `data/cams/in` и `data/tg`); повторять
её можно всегда. Если её пропустить, Docker создаст папки от root, и на страницах «Камеры» и «Telegram» будет «нет
доступа к папке» — тогда выполните её и `docker compose restart`. При переходе на 0.34.0 логин и пароль из `.env`
сервер переносит к себе сам, войти можно с прежними (см. «Пароль»).

**Журнал сервера:** `docker compose logs -f receiver` (сборщик камер — `cams`, Telegram — `tg`). Ключей, паролей,
токена, кук и координат в нём нет.

## Пароль

С 0.34.0 на сайт входят через его собственную страницу входа, а не через окно браузера. Логин и пароль прежние,
менеджер паролей (iCloud, Google, 1Password) их сохранит и подставит. Вход держится 30 дней с последнего посещения,
но не дольше 90 дней подряд; потом страница попросит войти снова. Кнопка **«Выйти»** — вверху на телефоне, внизу
меню на компьютере и в шапке прежнего вида. Машина от входа не зависит: поездки приходят всегда.

**Переход с 0.33 и старше.** Делать ничего не нужно. При первом запуске 0.34.0 сервер сам переносит `RECV_UI_USER` и
`RECV_UI_PASS` из `.env` в `data/auth/owner.json` (только хэш scrypt, сам пароль не хранится нигде) и пишет в журнал
`auth_migrated`. Дальше главный — этот файл: правка `RECV_UI_PASS` в `.env` пароль уже не меняет (в журнале
`auth_env_ignored`). Менять пароль — только командой ниже. Саму строку `RECV_UI_PASS` не удаляйте, пока не убедились,
что 0.34 работает: приёмник 0.33 без неё не запускается, и откат на 0.33 без этой строки оставит машину без приёма
поездок. Если строку уже удалили — перед откатом впишите её обратно. После отката действует пароль из `.env`, а не
заданный командой.

**Сменить пароль** (или задать первый, или если забыли старый). На сервере, в папке `~/dash/server`:
```sh
docker compose exec receiver node server/lib/passwd.js
```
Команда дважды спросит новый пароль (не короче 12 символов, на экране не виден). Логин остаётся прежним (на новой
установке — `RECV_UI_USER` из `.env`, без него `owner`), другой — `--user ИМЯ`. Пароль не попадает ни в журнал, ни в историю команд, ни в `.env`. После смены все входы на всех
устройствах закрываются за пару секунд — войдите заново.

Ещё ключи той же команды:
- `--logout-all` — закрыть все входы (например, потерялся телефон); пароль остаётся.
- `--unlock` — снять блокировку после неверных попыток (сама она снимается через 15 минут).
- `--status` — логин, когда задан пароль, сколько открыто входов. Сам пароль и хэш не показывает.
- `--stdin` — пароль одной строкой из скрипта: `docker compose exec -T receiver node server/lib/passwd.js --stdin`.

Если приёмник остановлен: `docker compose run --rm receiver node server/lib/passwd.js` с теми же ключами.
Запускайте команду как здесь, без `-u root`: в контейнере у root нет прав на файлы приёмника, и команда ответит «не
читается (EACCES)», хотя с владельцем всё в порядке.

**Защита от перебора.** 10 разных неверных паролей с одного адреса за 15 минут — этот адрес ждёт 15 минут (страница
скажет сколько); другие адреса и машина работают как прежде. С IPv6 считается вся сеть /64, и не больше 20 попыток в
минуту на /48. Против ботнета с тысячами адресов это не спасает: открытые входы работают, а новое устройство может
ждать, пока атака не кончится.

Всё это работает, только если сервер видит настоящие адреса. Если у домена есть AAAA-запись, а IPv6 в Docker не
включён, все посетители по IPv6 приходят с одного адреса `172.x.0.1`: один чужой по IPv6 может держать страницу входа
закрытой и для вас. Признак — строка `login_ip_private` в журнале (`docker compose logs receiver | grep login_`) или
`docker-proxy` на `[::]:443` в `sudo ss -ltnp 'sport = :443'`. Что делать: убрать AAAA-запись (проще всего) или
включить IPv6 в Docker (`"ipv6": true`, `"ip6tables": true` в `/etc/docker/daemon.json` и IPv6-сеть для compose).
Вход проверяйте с телефона или другого компьютера, а не с самого сервера: запрос с сервера на свой же домен может
прийти в Caddy с адреса моста Docker `172.x.0.1`, и тогда строка `login_ip_private` после такого входа ничего не
значит.

**Сообщение в Telegram.** Если Telegram подключён («Telegram по шагам»), о каждом новом входе приходит сообщение:
устройство и время, например «Вход на сайт: iPhone · Safari, 19.12 в 03:15». Адреса в нём нет. Если это были не вы —
смените пароль командой выше: все чужие входы закроются. Больше 200 неверных попыток за час — тоже сообщение.

Если страница пишет «Пароль ещё не задан» или «Файл пароля повреждён» — задайте пароль той же командой. «Нет доступа
к файлам пароля» на странице или «не читается» в ответе команды — у `data/auth` не тот владелец (например, после
восстановления из копии): `sudo chown -R 1000:1000 data`. Перезапуск не нужен: приёмник сам увидит файлы через пару
секунд, открытые входы останутся.

## Камеры

Сервер сам собирает базу камер скорости из открытых источников и готовит её для машины. Waze и Google не
используются. Купленную базу камер (SCDB) можно добавить своими файлами — по своей лицензии («Купленная база (SCDB)»
ниже).

**Откуда данные.** Основа — OpenStreetMap (по всем странам). Для Сербии ещё участки средней скорости между пунктами
оплаты на четырёх платных автострадах: их нет в открытых данных, они построены по сообщениям прессы и помечены
«неофициально». Для поездок дальше — официальные списки Польши, Франции, Норвегии, Люксембурга, Брюсселя и
Финляндии. Южный Тироль (мобильные посты дня) — выключен, включается в «Источниках». Источники, лицензии и даты
последнего прихода — на странице «Камеры».

**Когда обновляется.** Сербия — каждую ночь между 03:00 и 05:00 (по `RECV_TZ`), соседи — раз в 3 дня, остальная
Европа и официальные списки — раз в неделю. После первого запуска база собирается постепенно, с паузами между
запросами: Сербия — за несколько минут, вся Европа — примерно за час. Большие страны (Германия, Франция, Италия, Россия
и другие) сервер просит у Overpass частями. Если страна не собралась, сервер пробует снова через 12 часов, дважды, потом —
в обычный срок. Кнопка «Обновить сейчас» внеочередно собирает Сербию и соседей.

**Страница «Камеры»** (ссылка в шапке):
- Вверху — когда база обновлялась и сколько камер в пакете. «Сейчас: OSM, Россия, попытка 3» — сборщик ждёт ответа
  источника, это нормально (большая страна при занятом Overpass собирается час-два). Если там «Сборщик камер не
  отвечает» — на сервере: `docker compose ps cams` и `docker compose logs cams`.
- «Страны» — все 56 стран и территорий (с Receiver 0.31.2; на сервере старше Словакии и Кипра в списке нет — обновите
  его, «Обновление» выше), режим для каждой: «Предупреждать», «Только зона» (в машине нет точных мест, только участок
  дороги вокруг камеры — так во Франции), «Выключено» (данных страны в машине нет вовсе). «Мобильные» — можно ли
  предупреждать о местах мобильных камер (в Норвегии нельзя). «Собирать» — скачивать ли страну. Изменения — кнопкой
  «Сохранить»; сервер запоминает только то, что вы поменяли. Посты дня Южного Тироля (если включены в «Источниках»)
  уходят в машину только при «Предупреждать»; при «Только зона» сервер их не отдаёт вовсе — ни точками, ни зонами.

  По умолчанию выключены 14 стран и территорий. Германия, Швейцария и Турция — там это запрещено; Лихтенштейн — закон
  неясен, считаем так же. Германию, Швейцарию, Лихтенштейн и Турцию не включайте: там это запрещено водителю.
  Казахстан и 5 территорий (Фарерские острова, Гибралтар, остров Мэн, Джерси, Гернси) — законы там не изучены. Босния, Северная Македония, Словакия и Кипр — закон неясен, их можно включить: «Режим» —
  «Предупреждать», для Словакии и Кипра ещё «Собирать». Машина с Cat Clusters 0.33 и новее возьмёт новую базу при
  проверке раз в сутки или по кнопке «Обновить базу сейчас» (Cat Clusters › «Камеры»); 0.32 базу камер ещё не берёт.
- «Внимание» — если источник вдруг прислал намного меньше камер, чем раньше, сервер не берёт новое и оставляет старую
  базу. Если уверены, что камеры правда убрали, — «Принять новое». «Пакет europe не обновлён» — новый пакет больше
  2 МБ, столько машина не берёт: она получает прежний, без новых камер. Выключите дальние страны в «Страны».
- «Правило стран обновлено: …» (вверху, три дня после обновления сервера) — страну камер из файлов SCDB сервер теперь
  определяет по границам стран, а не по ближайшей камере OpenStreetMap. Он сам пересчитал страны и снял «Принять новое»,
  которые оставило старое правило; нажимать ничего не нужно. У небольших соседей больших стран камер SCDB может стать
  меньше: раньше к ним попадали камеры соседей (рамка Словакии, например, задевает восток Чехии). Если набор файлов
  к этому времени новый или в нём намного меньше камер, чем в базе, сервер берёт его с обычными проверками — об этом
  та же строка; уменьшения тогда ждут «Принять новое». Так же остаётся «Принять новое» страны, из файлов которой
  пропала большая часть камер («Задержанное осталось: …»): проверьте файлы, прежде чем нажать.
- «Отметки из машины» — то, что водитель отметил кнопкой: «здесь камера», «камеры нет», «мобильный пост». «Принять»
  добавляет камеру в базу (место уже сдвинуто назад на 2 секунды хода — водитель жмёт, когда проехал) или скрывает
  камеру, которой нет. «Отклонить» — ничего не меняет. Скрытую камеру можно «Вернуть».
- «Свои записи» — свои камеры и участки: место вставкой «44.81234, 20.45678», лимит, направление (градусы, «оба» или
  пусто), страна. Сюда удобно вносить камеры Белграда и «суперрадары» из новостей. Если место у границы, выберите
  страну из списка.
- «Источники» — у каждого источника: сколько записей пришло, сколько из них совпало с камерами других источников
  («Совпали») и сколько камер есть только у него («Новых»). Одна камера из нескольких источников (и из двух стран у
  границы) в машине одна; строка под «Пакетами» показывает, сколько повторов сведено при сборке (осталось всегда 0).

**Купленная база (SCDB).** Если у вас есть лицензия SCDB.info, сервер может добавить её камеры к открытым. Файлы
кладёте вы сами — страница их не принимает.
1. На scdb.info скачайте выгрузку в формате ASC (zip).
2. Распакуйте из него только файлы `.asc` в новую пустую папку (картинки `.bmp` не нужны).
3. Скопируйте их на сервер во временную папку и одной командой поставьте на место (`сервер` и путь к `server` — ваши):
   ```
   ssh сервер 'mkdir -p ~/dash/server/data/cams/in/paid/.scdb-new'
   scp -p *.asc сервер:~/dash/server/data/cams/in/paid/.scdb-new/
   ssh -t сервер 'cd ~/dash/server/data/cams/in/paid && [ -d .scdb-new ] && { chown -R 1000:1000 . 2>/dev/null || sudo chown -R 1000:1000 .; } && chmod 700 . .scdb-new && chmod 600 .scdb-new/*.asc && rm -rf .scdb-old && { [ ! -d scdb ] || mv scdb .scdb-old; } && mv .scdb-new scdb && rm -rf .scdb-old'
   ```
   `-p` сохраняет дату файлов: по ней страница считает их возраст. Последняя команда сначала даёт права новому
   набору и только потом ставит его на место: если она оборвалась (например, sudo спросил пароль), прежний набор не
   тронут — просто повторите её. Сборщик берёт папку `scdb`, только когда она не менялась хотя бы полминуты, так что
   недокопированный набор он не возьмёт. Если «Камеры» пишет, что сборщику не хватает прав на чтение, дайте их
   набору, который уже на месте:
   ```
   ssh -t сервер 'cd ~/dash/server/data/cams/in/paid && { chown -R 1000:1000 . 2>/dev/null || sudo chown -R 1000:1000 .; } && chmod 700 . scdb && chmod 600 scdb/*.asc'
   ```
4. Обычно через минуту-две (если сервер в это время ждёт ответа по большой стране — через несколько минут, а если
   качает её частями — когда докачает, у России это бывает до часа-двух) на «Камеры» под «Источниками» появится строка
   «SCDB: файл от …, в базе … (совпали …, новых …)». До того там «SCDB: файлы найдены (…), сборщик прочитает их в
   ближайшие минуты»; перезапускать сборщик не нужно.
   Камеры SCDB сливаются с OpenStreetMap и официальными списками: где камера есть в обоих, она одна (место,
   направление и лимит — из OpenStreetMap или официального списка; SCDB добавляет лимит, если его там нет); камеры
   только из SCDB — без направления (машина предупреждает о них, когда камера с вашей стороны дороги: справа, а где
   движение левостороннее (Великобритания, Ирландия, Мальта, Кипр, острова Мэн, Джерси, Гернси) — слева).
5. Обновляйте файлы раз в месяц тем же способом: после 30 дней страница напомнит, после года (лицензия годовая)
   камеры SCDB выключатся сами.
6. Выключить — снять галочку у `scdb` в «Источниках» (под таблицей будет «SCDB: выключен»); убрать совсем — удалить
   папки `data/cams/in/paid/scdb`, `data/cams/out/src/scdb` и `data/cams/out/held/scdb` (если есть);
   пакеты с SCDB сервер удалит сам после пяти новых сборок каждого набора.
7. База и пакеты с SCDB — только для вашей машины: не выкладывайте ни файлы, ни пакеты.

**Важно.** База только для вашей машины: не публикуйте её и не выкладывайте пакеты (лицензия OpenStreetMap и законы
стран). Предупреждения по базе мест — не радар-детектор; режимы стран — не юридическая консультация.

**Настройки в `.env`:** `RECV_CAMS=off` выключает камеры целиком (сборщик не ходит в сеть, машина получает «пакетов
нет»). `RECV_CAMS_OVERPASS` — свои зеркала Overpass через запятую (только https), обычно не нужно.

## Прогон поездок

Сервер может прогнать уже записанные поездки через тот же алгоритм камер, что в машине, и посчитать, сколько
предупреждений было по делу, сколько лишних, сколько поздних и сколько камер машина пропустила; ещё — насколько курс
машины расходится с её движением и есть ли координаты в тоннелях. Нужно для настройки камер, на страницах ничего не
меняется. Поездки и купленные камеры с сервера не уходят: наружу выходят только итоговые числа (без мест, времени,
номеров поездок и камер).

Прогон идёт в отдельном одноразовом контейнере из образа приёмника: репозиторий и `data` только на чтение, без сети,
под пользователем 1000 (владелец файлов). Живой приёмник не трогается. Сначала обновите сервер («Обновление»), потом
(`сервер` — ваш):
```
ssh root@сервер 'cd /root/dash/server && IMG=$(docker compose images -q receiver | head -1) &&
  docker run --rm --pull never --network none --read-only --memory 512m --cpus 1 --cap-drop ALL \
    --security-opt no-new-privileges --user 1000:1000 -v /root/dash:/src:ro -v /root/dash/server/data:/data:ro \
    -w /src "$IMG" node server/replay/main.js --data /data --variants base' > s2a.json
```
Без `-t`: иначе в файл попадут служебные строки. В `s2a.json` одна строка JSON; в окне — короткая строка с числом
поездок и сегментов. Дополнительно: `--since 2026-12-01` и `--until 2026-12-31` (поездки, начатые в эти дни по UTC),
`--set balkans` (другой пакет камер), `--car car-xxxxxx` (одна машина). `--variants base,c1` сравнит сегодняшний
алгоритм с фильтром по маршруту. Для него репозиторий на сервере должен быть обновлён до версии с Cat Clusters 0.36
(иначе ответ `no_route_gate` и код 2; версия приложения в машине здесь ни при чём). Маршрут есть только в поездках,
записанных машиной с 0.36 (тогда в `s2a.json` `turns.samples` больше нуля); на более старых поездках c1 совпадает с
base. Ошибка — код 1 и строка `replay: error …` (например, `no_pack`, если сборщик камер ещё не сделал пакет).

## Отчёты о поездках и Telegram

После каждой поездки сервер сам делает короткий отчёт: путь, время, средняя и наибольшая скорость, разгоны 0–100 с
места и 80–120, температуры масла, антифриза и КПП, давление в шинах. Строка с ⚠ появляется, только если что-то не
так: перегрев, высокие обороты на холодном масле, колесо три поездки подряд ниже соседнего на той же оси.

- Отчёт — на странице поездки (блок «Отчёт») и на странице «Рекорды»: лучшие разгоны с условиями (передача, снаружи,
  масло, режим), десятка лучших, наибольшая скорость и перегрузки, шины за последние поездки.
- Отчёт появляется, когда пришёл последний сегмент поездки. Если он не пришёл (машина потеряла связь или сегменты),
  отчёт делается через 6 часов по тому, что есть (`RECV_REPORT_WAIT_H`). Досланные позже сегменты отчёт уточняют;
  второго сообщения не будет.
- «Неточно» у разгона: скорость приходила реже 8 раз в секунду; в рекорды такие не идут.
- «Машина» у разгона: время замерила сама машина (Cat Clusters 0.31 и новее); в рекордах такие идут первыми. Без
  пометки — разгон нашёл сервер в записи поездки старой версии приложения.
- После обновления сервер заново считает старые отчёты, по три в минуту. Сообщение о поездке, которая закончится в
  это время, придёт, когда он закончит.
- Время в сообщениях — по часам машины; на страницах — по `RECV_TZ`. Впишите в `.env` `RECV_TZ=Europe/Belgrade`,
  иначе на страницах будет UTC.

### Telegram по шагам

1. В Telegram откройте **@BotFather**, отправьте `/newbot`, придумайте имя бота и его адрес (должен кончаться на
   `bot`). BotFather пришлёт токен вида `123456789:AAE…`. Никому его не показывайте.
2. На сервере впишите токен в `.env`:
   ```sh
   cd ~/dash/server
   nano .env
   ```
   строка `RECV_TG_TOKEN=123456789:AAE…` (без кавычек и пробелов).
3. Примените: `docker compose up -d`.
4. На странице сервера откройте **«Telegram»**. Там должно быть «Бот: @имя_бота». Нажмите **«Получить код»**.
5. Нажмите **«Открыть бота с кодом»** на телефоне — или отправьте боту `/start` и код из 8 цифр. Код действует 10
   минут; после 5 неверных попыток получите новый.
6. Бот ответит «Готово…», страница «Telegram» покажет «Отчёты приходят в чат ••••1234». Кнопка **«Проверить»**
   пришлёт пробное сообщение.

Команды бота: `/status` — пробег, запас хода, бак и шины на момент выключения; `/last` — последняя поездка. Бот
отвечает только привязанному чату. Отвязать — кнопка «Отвязать» на странице «Telegram». Выключить Telegram совсем —
очистите `RECV_TG_TOKEN` в `.env` и `docker compose up -d`.

Сообщение приходит, если поездка не короче 0,5 км или минуты в движении и кончилась не раньше чем сутки назад. Если
машина была без связи больше часа, сообщение придёт без звука. Каждая поездка — одно сообщение.

Если что-то не так:
- «Telegram не принял токен» — токен вписан неверно: поправьте `RECV_TG_TOKEN`, затем `docker compose up -d`.
- «Мост Telegram не отвечает» — `docker compose ps tg`, `docker compose logs tg`.
- «Мост запущен, но связи с Telegram пока нет» — сервер не достучался до api.telegram.org (сеть, DNS, сбой у Telegram).
  Сообщения ждут и уйдут, когда связь появится (поездки не старше суток). Если надолго — `docker compose logs tg`.
- «Нет доступа к папке data/tg» — `sudo chown -R 1000:1000 data`.

## Settings (.env)

| variable | default | meaning |
|---|---|---|
| `RECV_DOMAIN` | (required for Caddy) | the domain; Caddy gets its certificate, the page's POSTs are checked against it |
| `RECV_UI_USER` | `owner` | the page's login, read once: on the first start without `data/auth/owner.json` (README «Пароль»); `passwd.js` takes it too while there is no such file |
| `RECV_UI_PASS` | (empty) | optional since 0.34.0: read once, on the first start without `data/auth/owner.json`, and stored there as a scrypt hash; ignored afterwards (`auth_env_ignored`). Keep the line until 0.34 is confirmed: receiver 0.33 does not start without it, so put it back before any rollback to 0.33 (which then knows only this password). When set it must have 12+ characters, or the receiver does not start. Empty: set the password with `node server/lib/passwd.js` (README «Пароль») |
| `RECV_TZ` | `UTC` | time zone of the dates on the page and in the CSV; Serbia's camera update runs between 03:00 and 05:00 in it; a trip's Telegram message uses it when the car gave no zone |
| `RECV_MAX_BYTES` | `4294967296` (4 GiB) | how much the trips may take; then 507 (the car keeps its segments) |
| `RECV_MIN_FREE` | `1073741824` (1 GiB) | free disk space to keep; below it 507 and /healthz 503 |
| `RECV_ON_FULL` | `refuse` | `prune`: delete the oldest trips down to 90 % instead of refusing |
| `RECV_PAIR` | `on` | `off`: no new cars at all. Even `on` pairs only while «Открыть сопряжение» is open |
| `RECV_CAMS` | `on` | `off`: the camera builder sleeps and makes no request at all, «Камеры» says so, the car gets 404 `none_yet`. Read by the receiver and the `cams` container |
| `RECV_CAMS_OVERPASS` | (the built-in list) | your own Overpass mirrors, https only, comma-separated; usually not needed. Read by the `cams` container |
| `RECV_REPORT_WAIT_H` | `6` | hours to wait for a trip's last segment before its report is made from what came (1-72) |
| `RECV_TILES` | `on` | the map under the tracks: OpenStreetMap's tiles through the receiver and its cache (the browser never asks a tile server); `off`: no map, the track alone |
| `RECV_TILES_CONTACT` | (the site's address) | an e-mail or https address in the tile requests' User-Agent, so the provider can reach you (its policy asks for one) |
| `RECV_TILES_MAX_MB` | `200` | the tiles' cache on disk (`data/tiles`), MB (10-10000); past it the least recently used go |
| `RECV_TILES_URL` | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | another raster tile provider (https, with `{z}`, `{x}`, `{y}`); mind its terms and attribution |
| `RECV_TG_TOKEN` | (empty) | the Telegram bot's token from @BotFather; empty: Telegram off. Read by the `tg` container only |
| `RECV_TOKENS` | (none) | tests only: static keys `car:token,...` for curl; the car always pairs |
| `RECV_MAX_BODY` | `1048576` | the largest upload |
| `RECV_TRUST_PROXY` | `1` in compose | take the client address from the proxy's X-Forwarded-For (rightmost entry) |
| `RECV_DATA`, `PORT`, `RECV_HOST` | `/data`, `8080`, `0.0.0.0` | set by compose (tests listen on 127.0.0.1) |
| `CAMS_DATA`, `TG_DATA` | `/data/cams`, `/data/tg` | set by compose for the `cams` and `tg` containers |

## Behind your own proxy

Use `docker compose -f compose.proxy.yaml up -d --build` (after the same `mkdir`/`chown` as in step 4): the receiver
listens on 127.0.0.1:8080 only; `cams` and `tg` run as with Caddy and listen on nothing. nginx example:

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
    # a RaceBox file (server/RACEBOX.md): up to 40 MiB
    location = /racebox/upload {
        client_max_body_size 50m;
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_request_buffering off;
    }
}
```

Never a TLS-1.3-only ("modern") profile: the car's Node 8 has OpenSSL 1.0.2.

## Security

- The page: a login page of its own since 0.34.0 (lib/login.js, «Пароль» above; HTTPS only). The password is kept
  only as a scrypt hash in `data/auth/owner.json` (0600, the folder 0700); a login gives a session cookie
  `__Host-cc_sid` (HttpOnly, Secure, SameSite=Strict; the server keeps only its SHA-256, in `data/auth/sessions.json`),
  good for 30 days without a visit and 90 days at most. A strict Content-Security-Policy, nothing cached; its buttons
  are POSTs checked to come from the page itself (Sec-Fetch-Site / Origin) and to carry the session's CSRF token. 10
  different wrong passwords from one address lock that address out for 15 minutes (the car's key is counted apart);
  a new login is told in Telegram with the device, never the address. The log never holds the password, a cookie, a
  session id or a token. The login page has no script at all. The new look (server/web) runs one script and one style sheet of its own, fonts bundled, nothing
  from another site (its CSP: script, style, font, image and fetch from this site only). Its data (`/ui/api/*`, GET
  only) carries coordinates only in a track's map points and the «на карте» link (the list's pictures and the log never);
  the map's tiles come through the receiver (`/ui/tiles/`, lib/tiles.js), so the browser never asks a tile server, and
  the log never names a tile. The old pages (`?old=1`) have no script at all.
- The car: a key made on the car, approved by you on /cars with a 6-digit code while you have opened pairing. The
  server stores only the key's SHA-256.
- Ids from the car must match strict patterns, so a path never leaves `data/`; every value shown is escaped.
- The container runs as uid 1000, read-only, without capabilities, with 256 MB of memory; a 3-hour trip's page and
  downloads need about 20 MB.
- Three processes, one image, each in its own container (uid 1000, read-only, no capabilities, `no-new-privileges`):
  `receiver` takes requests (through Caddy) and makes one kind of outbound connection only: a GET of a map tile from
  the tile provider over https (`RECV_TILES`, lib/tiles.js: the tile's address and the site's User-Agent and Referer,
  never a cookie, a key or a trip; `RECV_TILES=off`: none at all); `cams` (640 MB: room for the camera
  files' budget, server/CAMS.md) only fetches from Overpass and the official open-data portals over https and sees only
  `data/cams`; `tg` (128 MB) is below. Neither
  helper gets `.env` (no password, no car keys), sees a trip or listens on a port. They talk to the receiver through
  files only, each file with one writer: the receiver writes `data/cams/in` (mounted read-only into `cams`), the builder
  `data/cams/out`. The receiver treats the builder's files as untrusted too: folders must be real folders, files are
  opened without following links and with a size cap that also bounds what parsing them takes (1-2 MiB, read one after
  the other), its tmp files there are cleaned by name only, and every value shown is escaped. The builder refuses an
  answer that would take more memory to parse than it has, and a job that killed it is not run again at once.
- The Telegram bridge is its own container (`tg`): it sees only `data/tg`, talks only to api.telegram.org, and is the
  only one that gets `RECV_TG_TOKEN` (compose sets it empty for the receiver, so the process that faces the internet
  never holds it). The token is in no log line and no file. The receiver writes `data/tg/in` and `data/tg/queue`, the bridge
  `data/tg/out`; the receiver treats the bridge's files as untrusted (no links followed, at most 1 MiB, its own tmp in
  `data/reports/tmp`, never in `data/tg`). Messages carry no coordinates, places or addresses, and link previews are off
  (Telegram does not fetch the trip page).
