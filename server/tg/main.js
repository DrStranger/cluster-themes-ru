'use strict';
/**
 * tg/main.js - the Telegram bridge (server/REPORTS.md "The bridge"): its own process and container, outbound only (long
 * polling to api.telegram.org), sees only data/tg. The receiver prepares every text; the bridge binds a chat by the
 * owner's code, answers /status, /last and /help from tg/in/answers.json, and sends the queue tg/queue/ in name order.
 *
 *   node server/tg/main.js                      TG_DATA (default /data/tg), RECV_TG_TOKEN (empty: off, no request at all)
 *   const B = require('./server/tg/main');      tests: const b = B.start({ env, over, sink }); ... await b.close();
 *     over: now, sleep(ms) (a virtual clock), api ('http://127.0.0.1:<port>', a fake Bot API), pollTimeoutS,
 *           queueEveryMs (5000), pulseMs (300000)
 *
 * Files (one writer each, CONTRACT §3.3): it writes only tg/out/* (through its tmp tg/tmp-n) and deletes the files of
 * tg/queue/ it sent or refused; it reads tg/in/control.json, tg/in/answers.json and the queue. The token lives in this
 * process's memory only: never in a log line, a file, an error text or a message. The chat id is in tg/out/chat.json
 * only. The binding code is never seen here, only its sha256 (tg/in/control.json).
 */
const path = require('path');
const crypto = require('crypto');
const Log = require('../lib/log');
const IO = require('../lib/report_io');
const B = require('./bot');

const VERSION = '0.33.2';
const UA = 'catrec-tg/' + VERSION;
const API = 'https://api.telegram.org';
const TOKEN_RE = /^\d{1,20}:[A-Za-z0-9_-]{20,100}$/;
const QUEUE_RE = /^(trip|test)-[A-Za-z0-9-]{1,110}\.json$/;
const DAY = 86400000, HOUR = 3600000, MIN = 60000;
const SENT_KEEP = 200;
const FAILS_MAX = 5;
const IN_MAX = 256 * 1024;
const TEXTS = {
    bound: 'Готово. Сюда будут приходить отчёты о поездках. Команды: /status, /last.',
    wrong: 'Код не подошёл или устарел. Получите новый на странице Telegram на своём сервере.',
    burned: 'Код больше не действует. Получите новый на странице Telegram на своём сервере.',
    none: 'Пока нет поездок',
    help: '/status — запас, пробег и шины на последнем выключении; /last — последняя поездка'
};
const LOG_FIELDS = ['method', 'sent_n', 'failed_n', 'wait_s', 'updates'];
const REFUSED = Log.allow(LOG_FIELDS);
const isNum = (v) => typeof v === 'number' && isFinite(v);
const isInt = (v) => typeof v === 'number' && Math.floor(v) === v;
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function start(opts) {
    const o = opts || {};
    const env = o.env || process.env;
    const over = o.over || {};
    const log = Log.make(o.sink);
    const now = typeof over.now === 'function' ? over.now : Date.now;
    const dir = path.resolve(env.TG_DATA ? String(env.TG_DATA) : '/data/tg');
    const out = path.join(dir, 'out'), tmp = path.join(dir, 'tmp-n'), inDir = path.join(dir, 'in'), queue = path.join(dir, 'queue');
    const token = String(env.RECV_TG_TOKEN || '').trim();
    const pollS = isNum(over.pollTimeoutS) ? over.pollTimeoutS : 50;
    const queueMs = isNum(over.queueEveryMs) ? over.queueEveryMs : 5000;
    const pulseMs = isNum(over.pulseMs) ? over.pulseMs : 5 * MIN;
    const bot = B.make({ token, base: over.api || API, allowLocal: !!over.api, ua: UA });

    const st = {
        status: { v: 1, on: false, why: 'starting', bot: null, at: null, last_ok: null, last_err: null, chat: false, sent_n: 0, failed_n: 0, burned_n: null },
        chat: { chat_id: null, bound_at: null, bind_n: null },
        sent: [],
        state: { offset: 0, applied: { bind_n: 0, unbind_n: 0, test_n: 0 }, fails_n: 0, fails_for: null },
        requests: 0, closed: false, badUntil: 0, needMe: true, ready: false
    };

    /* ---------------- sleeping that close() cuts short ---------------- */

    const sleepers = new Set();
    function sleep(ms) {
        if (st.closed) return Promise.resolve();
        return new Promise((resolve) => {
            const s = { resolve, timer: null };
            sleepers.add(s);
            const done = () => { if (sleepers.delete(s)) { if (s.timer) clearTimeout(s.timer); resolve(); } };
            s.done = done;
            if (typeof over.sleep === 'function') Promise.resolve(over.sleep(ms)).then(done, done);
            else s.timer = setTimeout(done, Math.max(0, ms));
        });
    }

    /* ---------------- files ---------------- */

    async function save(name, obj) {
        try { await IO.writeJson(path.join(out, name), obj, tmp); return true; } catch (e) {
            log.warn('tg_file', { name, reason: e.code || 'error' });
            return false;
        }
    }
    const writeStatus = () => { st.status.at = now(); st.status.chat = st.chat.chat_id !== null; return save('status.json', st.status); };
    const writeChat = () => save('chat.json', st.chat);
    const writeSent = () => save('sent.json', { v: 1, sent: st.sent });
    const writeState = () => save('state.json', st.state);

    /** out/ and tmp-n/: made, tmp emptied; a folder that cannot be written is said in the log once a minute, tried again. */
    async function dirsReady() {
        let warned = -Infinity;
        while (!st.closed) {
            try {
                await IO.ensureDir(out);
                await IO.clearTmp(tmp);
                await IO.writeJson(path.join(out, '.probe.json'), {}, tmp);
                await IO.removeFile(out, '.probe.json');
                return true;
            } catch (e) {
                if (now() - warned >= MIN) {
                    warned = now();
                    log.warn('tg_dir', { reason: e.code || 'error', msg: e.code === 'unsafe_dir' ? 'not a plain folder' : 'на сервере: sudo chown -R 1000:1000 data' });
                }
                await sleep(MIN);
            }
        }
        return false;
    }

    async function load() {
        const s = await IO.readJson(path.join(out, 'state.json'));
        const ctl = await readControl();
        if (s && typeof s === 'object') {
            st.state.offset = isInt(s.offset) && s.offset >= 0 ? s.offset : 0;
            const a = s.applied || {};
            st.state.applied = { bind_n: isInt(a.bind_n) ? a.bind_n : 0, unbind_n: isInt(a.unbind_n) ? a.unbind_n : 0, test_n: isInt(a.test_n) ? a.test_n : 0 };
            st.state.fails_n = isInt(s.fails_n) ? s.fails_n : 0;
            st.state.fails_for = isInt(s.fails_for) ? s.fails_for : null;
        } else if (ctl && isInt(ctl.unbind_n)) {
            st.state.applied.unbind_n = ctl.unbind_n;       // a first start: the unbindings before it are history
        }
        const c = await IO.readJson(path.join(out, 'chat.json'));
        if (c && (isInt(c.chat_id) || c.chat_id === null)) st.chat = { chat_id: c.chat_id, bound_at: isNum(c.bound_at) ? c.bound_at : null, bind_n: isInt(c.bind_n) ? c.bind_n : null };
        const se = await IO.readJson(path.join(out, 'sent.json'));
        if (se && Array.isArray(se.sent)) st.sent = se.sent.filter((x) => x && typeof x.id === 'string').slice(-SENT_KEEP);
        const old = await IO.readJson(path.join(out, 'status.json'));
        if (old) {
            ['sent_n', 'failed_n'].forEach((k) => { if (isInt(old[k]) && old[k] >= 0) st.status[k] = old[k]; });
            if (isInt(old.burned_n)) st.status.burned_n = old.burned_n;
            if (isNum(old.last_ok)) st.status.last_ok = old.last_ok;
        }
    }

    async function readControl() {
        if (!(await IO.realDir(inDir))) return null;
        const c = await IO.readJson(path.join(inDir, 'control.json'), IN_MAX);
        return c && typeof c === 'object' ? c : null;
    }
    async function readAnswers() {
        if (!(await IO.realDir(inDir))) return null;
        return IO.readJson(path.join(inDir, 'answers.json'), IN_MAX);
    }

    /** The owner's «Отвязать» (unbind_n grew) and «Проверить» (test_n: nothing here, the test comes through the queue). */
    async function applyControl(ctl) {
        if (!ctl) return;
        const a = st.state.applied;
        let changed = false;
        if (isInt(ctl.unbind_n) && ctl.unbind_n > a.unbind_n) {
            a.unbind_n = ctl.unbind_n;
            changed = true;
            if (st.chat.chat_id !== null) {
                st.chat = { chat_id: null, bound_at: null, bind_n: st.chat.bind_n };
                await writeChat();
                await writeStatus();
                log.info('tg_unbind', { n: a.unbind_n });
            }
        }
        if (isInt(ctl.test_n) && ctl.test_n > a.test_n) { a.test_n = ctl.test_n; changed = true; }
        if (changed) await writeState();
    }

    /* ---------------- the Bot API ---------------- */

    const bad = () => now() < st.badUntil;

    /** One call; 401 stops every request for an hour (then getMe again). Never logs the token, the text or the chat. */
    async function call(method, params, timeoutMs) {
        st.requests++;
        const r = await bot.call(method, params, timeoutMs);
        if (st.closed) return r;
        if (r.status === 401) {
            st.badUntil = now() + HOUR;
            st.needMe = true;
            st.status.on = false;
            st.status.why = 'bad_token';
            st.status.last_err = 'bad_token';
            await writeStatus();
            log.error('tg_api', { method, status: 401, why: 'bad_token', msg: 'Telegram не принял токен: проверьте RECV_TG_TOKEN; повтор через час' });
        } else if (!r.ok && method !== 'getUpdates') {
            log.warn('tg_api', { method, status: r.status, code: r.net, ms: r.ms });
        } else if (!r.ok) {
            if (r.status !== 409 || !st.warned409) log.warn('tg_api', { method, status: r.status, code: r.net, ms: r.ms });
        }
        return r;
    }

    let mePromise = null;
    /** getMe until it answers: the bot's name for the page; on. -> true when ready. */
    function ensureMe() {
        if (!st.needMe) return Promise.resolve(true);
        if (!mePromise) {
            mePromise = (async () => {
                const r = await call('getMe', {}, 30000);
                if (r.ok && r.json && r.json.result) {
                    const name = r.json.result.username;
                    st.status.bot = typeof name === 'string' && /^[A-Za-z0-9_]{3,64}$/.test(name) ? name : null;
                    st.status.on = true;
                    st.status.why = null;
                    if (st.status.last_err === 'bad_token') st.status.last_err = null;
                    st.needMe = false;
                    await writeStatus();
                    log.info('tg_on', { result: 'ok' });
                    return true;
                }
                return false;
            })().finally(() => { mePromise = null; });
        }
        return mePromise;
    }

    /** A reply to a command, out of the queue: 429 waits, a server error or the network is tried twice more. */
    async function reply(chatId, text) {
        for (let i = 0; i < 3 && !st.closed && !bad(); i++) {
            const r = await call('sendMessage', { chat_id: chatId, text, link_preview_options: { is_disabled: true } }, 30000);
            if (r.ok) return true;
            if (r.status === 429) { await sleep(Math.min(60, Math.max(1, r.retryAfter || 1)) * 1000); continue; }
            if (r.status === 403) { st.status.last_err = 'blocked'; await writeStatus(); return false; }
            if (r.status >= 500 || r.status === 0) { await sleep(5000 * (i + 1)); continue; }
            return false;
        }
        return false;
    }

    /* ---------------- commands ---------------- */

    const sameChat = (a, b) => a !== null && b !== null && String(a) === String(b);

    /** /start <code>: the code's sha256 against control.json's, unexpired, unused, fewer than 5 wrong tries. */
    async function tryBind(chatId, code, ctl) {
        const b = ctl && ctl.bind;
        const live = b && isInt(b.n) && typeof b.code_sha256 === 'string' && /^[0-9a-f]{64}$/.test(b.code_sha256) && b.n > st.state.applied.bind_n;
        if (!live) return false;
        if (st.state.fails_for !== b.n) { st.state.fails_for = b.n; st.state.fails_n = 0; }
        if (st.state.fails_n >= FAILS_MAX) return true;                       // burned: silent until a new code
        const good = /^\d{8}$/.test(code) && isNum(b.exp) && now() <= b.exp &&
            crypto.timingSafeEqual(Buffer.from(sha256(code), 'hex'), Buffer.from(b.code_sha256, 'hex'));
        if (good) {
            st.chat = { chat_id: chatId, bound_at: now(), bind_n: b.n };
            st.state.applied.bind_n = b.n;
            st.state.fails_n = 0;
            await writeChat();
            await writeState();
            await writeStatus();
            log.info('tg_bind', { result: 'ok', n: b.n });
            await reply(chatId, TEXTS.bound);
            return true;
        }
        st.state.fails_n++;
        await writeState();
        if (st.state.fails_n >= FAILS_MAX) {
            st.status.burned_n = b.n;
            await writeStatus();
            log.warn('tg_bind', { result: 'burned', n: b.n });
            await reply(chatId, TEXTS.burned);
        } else {
            log.info('tg_bind', { result: 'wrong', n: b.n });
            await reply(chatId, TEXTS.wrong);
        }
        return true;
    }

    async function onMessage(m) {
        if (!m || !m.chat || !(isInt(m.chat.id)) || typeof m.text !== 'string') return;
        const chatId = m.chat.id;
        const textIn = m.text.trim().slice(0, 200);
        const ctl = await readControl();
        await applyControl(ctl);
        const fromBound = sameChat(chatId, st.chat.chat_id);
        const s = /^\/start(?:@[A-Za-z0-9_]+)?\s+([0-9][0-9 -]{0,30})$/.exec(textIn);       // «1234 5678» as the page shows it, too
        if (s && await tryBind(chatId, s[1].replace(/[ -]/g, ''), ctl)) return;
        if (!fromBound) return;                                            // not our chat: no answer at all
        const c = /^\/([a-z]+)(?:@[A-Za-z0-9_]+)?(?:\s|$)/i.exec(textIn);
        const cmd = c ? c[1].toLowerCase() : null;
        const ans = await readAnswers();
        const pick = (k, dflt) => (ans && typeof ans[k] === 'string' && ans[k] ? ans[k].slice(0, 4000) : dflt);
        const kind = cmd === 'status' || cmd === 'last' ? cmd : 'help';
        log.info('tg_cmd', { kind });
        await reply(chatId, kind === 'status' ? pick('status', TEXTS.none) : kind === 'last' ? pick('last', TEXTS.none) : pick('help', TEXTS.help));
    }

    /* ---------------- the loops ---------------- */

    async function pollLoop() {
        let backoff = 5000, webhookDone = false;
        while (!st.closed) {
            if (bad()) { await sleep(Math.min(st.badUntil - now(), 10 * MIN)); continue; }
            if (!(await ensureMe())) { if (!bad()) { await sleep(backoff); backoff = Math.min(backoff * 2, 10 * MIN); } continue; }
            const r = await call('getUpdates', { offset: st.state.offset, timeout: pollS, allowed_updates: ['message'] }, (pollS + 15) * 1000);
            if (st.closed) break;
            if (r.ok && r.json && Array.isArray(r.json.result)) {
                backoff = 5000;
                webhookDone = false;
                const list = r.json.result.filter((u) => u && isInt(u.update_id));
                if (!list.length) continue;
                list.forEach((u) => { st.state.offset = Math.max(st.state.offset, u.update_id + 1); });
                await writeState();                                     // first: a crash re-answers nothing twice
                for (const u of list) {
                    try { await onMessage(u.message); } catch (e) { log.error('tg_msg', { msg: String(e && (e.code || e.message) || e).slice(0, 60) }); }
                }
                continue;
            }
            if (r.status === 401) continue;
            if (r.status === 409) {
                if (!webhookDone) { webhookDone = true; await call('deleteWebhook', {}, 30000); }
                st.warned409 = true;
                await sleep(MIN);
                continue;
            }
            if (r.status === 429) { await sleep(Math.min(HOUR, Math.max(1, r.retryAfter || 5) * 1000)); continue; }
            if (r.status >= 500 || r.status === 0) { await sleep(backoff); backoff = Math.min(backoff * 2, 10 * MIN); continue; }
            await sleep(MIN);
        }
    }

    async function recordSent(id, ok, code) {
        st.sent.push(Object.assign({ id, at: now(), ok }, code !== undefined ? { code } : {}));
        if (st.sent.length > SENT_KEEP) st.sent = st.sent.slice(-SENT_KEEP);
        if (ok) { st.status.sent_n++; st.status.last_ok = now(); } else st.status.failed_n++;
        await writeSent();                                              // before the queue file goes (receiver: no second message)
        await writeStatus();
    }

    /** One pass over the queue: -> the pause before the next pass (ms). */
    async function queuePass() {
        await applyControl(await readControl());
        if (bad()) return 0;
        if (!(await ensureMe())) return bad() ? 0 : -1;
        let names = [];
        try { names = await IO.listFiles(queue, QUEUE_RE); } catch (e) { log.warn('tg_queue', { reason: e.code || 'error' }); return 0; }
        for (const name of names) {
            if (st.closed || bad()) return 0;
            const id = name.slice(0, -5);
            const msg = await IO.readJson(path.join(queue, name), 64 * 1024);
            const drop = async (code, result) => {
                await recordSent(id, false, code);
                await IO.removeFile(queue, name).catch(() => false);
                log.warn('tg_send', { kind: id.slice(0, 4), result, status: typeof code === 'number' ? code : null });
            };
            if (!msg || typeof msg.text !== 'string' || !msg.text) { await drop('bad', 'bad'); continue; }
            if (!isNum(msg.created) || now() - msg.created > DAY) { await drop('expired', 'expired'); continue; }
            if (st.chat.chat_id === null) return 0;                    // no chat: they wait (and expire after a day)
            const r = await call('sendMessage', {
                chat_id: st.chat.chat_id, text: msg.text.slice(0, 4096), link_preview_options: { is_disabled: true }, disable_notification: msg.silent === true
            }, 30000);
            if (r.ok) {
                await recordSent(id, true);
                await IO.removeFile(queue, name).catch(() => false);
                log.info('tg_send', { kind: id.slice(0, 4), result: 'ok', sent_n: st.status.sent_n });
                continue;
            }
            if (r.status === 429) return Math.min(HOUR, Math.max(1, r.retryAfter || 5) * 1000);
            if (r.status === 400) { await drop(400, 'refused'); continue; }
            if (r.status === 403) { st.status.last_err = 'blocked'; await drop(403, 'blocked'); continue; }
            if (r.status === 401) return 0;
            return -1;                                                  // a server error, the network: back off
        }
        return 0;
    }

    async function queueLoop() {
        let backoff = 5000;
        while (!st.closed) {
            await sleep(queueMs);
            if (st.closed) break;
            let wait = 0;
            try { wait = await queuePass(); } catch (e) { log.error('tg_queue', { msg: String(e && (e.code || e.message) || e).slice(0, 60) }); }
            if (wait === -1) { await sleep(backoff); backoff = Math.min(backoff * 2, 10 * MIN); } else {
                backoff = 5000;
                if (wait > 0) await sleep(wait);
            }
        }
    }

    async function pulseLoop() {
        while (!st.closed) {
            await sleep(pulseMs);
            if (!st.closed) await writeStatus();
        }
    }

    async function main() {
        if (REFUSED.length) log.warn('tg_log', { msg: 'refused log fields: ' + REFUSED.join(',') });
        if (!(await dirsReady())) return;
        await load();
        if (!token || !TOKEN_RE.test(token) || !bot.usable) {
            st.status.on = false;
            st.status.why = !token ? 'no_token' : 'bad_token';
            st.status.bot = null;
            await writeStatus();
            log.info('tg_start', { version: VERSION, result: 'off', why: st.status.why });
            st.ready = true;
            await pulseLoop();                                          // asleep: not one request
            return;
        }
        // a token: on from the start, 'connecting' until getMe answers (Telegram may be out of reach at a boot): the receiver
        // queues the messages and they wait, the page says so (review O-4 of 17.12.2026); off only for no or a refused token
        st.status.on = true;
        st.status.why = 'connecting';
        await writeStatus();
        log.info('tg_start', { version: VERSION, result: 'on' });
        st.ready = true;
        await Promise.all([pollLoop(), queueLoop(), pulseLoop()]);
    }

    const running = main().catch((e) => log.error('tg_main', { msg: String(e && (e.code || e.message) || e).slice(0, 60) }));

    async function close() {
        if (st.closed) return running;
        st.closed = true;
        bot.close();
        sleepers.forEach((s) => s.done());
        await running;
        log.info('tg_stop', {});
    }

    return { close, state: st, running };
}

module.exports = { start, VERSION, TEXTS, LOG_FIELDS, REFUSED, QUEUE_RE, TOKEN_RE };

if (require.main === module) {
    const log = Log.make();
    process.on('uncaughtException', (e) => log.error('uncaught', { msg: String(e && (e.code || e.message) || e).slice(0, 60) }));
    process.on('unhandledRejection', (e) => log.error('unhandled', { msg: String(e && (e.code || e.message) || e).slice(0, 60) }));
    const b = start({ env: process.env });
    const stop = (sig) => { log.info('stop', { reason: sig }); b.close().then(() => process.exit(0)); };
    process.on('SIGTERM', () => stop('SIGTERM'));
    process.on('SIGINT', () => stop('SIGINT'));
}
