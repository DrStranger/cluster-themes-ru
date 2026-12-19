'use strict';
/**
 * passwd.js - the owner sets the web page's password himself, inside the receiver's container (server/README.md,
 * «Пароль»). Nobody else sees it: typed twice without echo, never in argv, the environment, the log, the output or a
 * file other than its scrypt hash in data/auth/owner.json (password.js).
 *
 *   docker compose exec receiver node server/lib/passwd.js               set or change it (asks twice, no echo)
 *   docker compose exec receiver node server/lib/passwd.js --user NAME   the same with another login name
 * Without --user the login stays the file's; without a good file (a fresh install) it is RECV_UI_USER from .env (the
 * container has it through env_file), else 'owner', as the migration in password.js would have taken it.
 *   docker compose exec -T receiver node server/lib/passwd.js --stdin    one line from stdin (for a script on the host)
 *   docker compose exec receiver node server/lib/passwd.js --logout-all  ends every session; the password stays
 *   docker compose exec receiver node server/lib/passwd.js --unlock      clears the login blocks
 *   docker compose exec receiver node server/lib/passwd.js --status      login, date, parameters, sessions; never the hash
 * With the receiver stopped: docker compose run --rm receiver node server/lib/passwd.js ...
 *
 * The folder is RECV_DATA (/data in the container). A new password gets a new generation: every session on the site
 * ends (a running receiver sees it within 2 s) and the login blocks are cleared. It lives in lib/ so the image's COPY
 * lines stay as they are. Run as root (on the host), it hands the files to the data folder's owner, so the receiver
 * (uid 1000) can still read them.
 *
 * Exit codes: 0 done, 1 refused (the rules, the two did not match, cancelled), 2 wrong arguments or no terminal,
 * 3 the file could not be read or written (or another writer held data/auth/lock for 20 s: password.js).
 *
 * Run with `docker compose exec -u root` it is root without rights: the container drops every capability (cap_drop:
 * ALL), so root cannot read the receiver's 0600 files and gets EACCES although their owner is right. Every message
 * about access says so when it ran as root (rootHint), so it does not send the owner to chown for nothing.
 */
const fs = require('fs');
const fsp = fs.promises;
const { StringDecoder } = require('string_decoder');
const P = require('./password');
const S = require('./session');

const USAGE = 'Использование: node server/lib/passwd.js [--user ИМЯ] [--stdin] | --logout-all | --unlock | --status\n';
const MAX_LINE = 1024;
const WHY = {
    short: 'Пароль короче 12 символов.',
    long: 'Пароль длиннее 256 символов.',
    control: 'В пароле есть управляющие символы.',
    same_as_user: 'Пароль совпадает с логином.',
    not_text: 'Пароль не введён.',
    encoding: 'В пароле есть байты, которые не читаются как UTF-8: проверьте кодировку терминала.',
    user: 'Логин: от 1 до 64 символов, без «:».'
};

const UNREADABLE = (code) => 'Файл пароля не читается (' + code + '): проверьте владельца и права data/auth/owner.json (0600, владелец — пользователь приёмника).\n';
const BUSY = 'Файл пароля сейчас записывает приёмник или другая такая же команда. Повторите через минуту; ничего не изменено.\n';

/** Run as root and refused access: the likely cause is `exec -u root` in a container without capabilities. */
function rootHint(io, code) {
    if (!io.getuid || io.getuid() !== 0 || (code !== 'EACCES' && code !== 'EPERM')) return '';
    return 'Команда запущена от root: в контейнере приёмника у root нет прав на чужие файлы (cap_drop: ALL). ' +
        'Запустите её без -u root: docker compose exec receiver node server/lib/passwd.js\n';
}

function parseArgs(argv) {
    const o = { cmd: 'set', user: null, stdin: false };
    let cmds = 0;
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--user') {
            if (i + 1 >= argv.length) return { error: 'После --user нужен логин.' };
            o.user = argv[++i];
        } else if (a === '--stdin') o.stdin = true;
        else if (a === '--logout-all' || a === '--unlock' || a === '--status') { o.cmd = a.slice(2); cmds++; }
        else if (a === '--help' || a === '-h') { o.cmd = 'help'; cmds++; }
        else return { error: 'Неизвестный ключ.' };
    }
    if (cmds > 1) return { error: 'Нужна одна команда.' };
    if (o.cmd !== 'set' && (o.user !== null || o.stdin)) return { error: '--user и --stdin только для смены пароля.' };
    return o;
}

/**
 * Lines from a stream. raw (a terminal in raw mode, nothing echoed): Enter ends a line, Backspace takes the last
 * character back, Ctrl-C (or Ctrl-D on an empty line) cancels, escape sequences (arrows) and other control characters
 * are ignored. Otherwise (--stdin): lines split on \n, a trailing \r dropped, the last line also without \n.
 * Bytes go through one UTF-8 decoder, so a character split between two reads (a slow link, a long paste) stays whole.
 * next() -> a Promise of the line, or null (cancelled, the input ended, or longer than MAX_LINE).
 */
class Typed {
    constructor(stream, raw) {
        this.stream = stream;
        this.raw = raw;
        this.cur = '';
        this.lines = [];
        this.waiters = [];
        this.over = false;
        this.done = false;
        this.esc = false;
        this.lastCr = false;
        this.dec = new StringDecoder('utf8');
        this.onData = (d) => this.feed(typeof d === 'string' ? d : this.dec.write(d));
        this.onEnd = () => {
            const rest = this.dec.end();
            if (rest && !this.done) this.feed(rest);
            if (!this.done && !this.raw && this.cur) this.push();
            this.done = true;
            this.flush();
        };
        stream.on('data', this.onData);
        stream.on('end', this.onEnd);
        stream.on('close', this.onEnd);
    }
    push() {
        this.lines.push(this.over ? null : this.cur);
        this.cur = '';
        this.over = false;
    }
    feed(s) {
        for (const ch of s) {
            if (this.done) break;
            if (this.raw) {
                if (ch === '\n' && this.lastCr) { this.lastCr = false; continue; }
                this.lastCr = ch === '\r';
                if (ch === '\r' || ch === '\n') { this.push(); continue; }
                if (ch === '\u0003' || (ch === '\u0004' && !this.cur)) { this.done = true; break; }
                if (ch === '\u007f' || ch === '\b') { this.cur = Array.from(this.cur).slice(0, -1).join(''); continue; }
                if (ch === '\u001b') { this.esc = true; continue; }
                if (this.esc) { if (/[A-Za-z~]/.test(ch)) this.esc = false; continue; }
                if (ch < ' ' || ch === '\u007f') continue;
            } else if (ch === '\n') {
                if (this.cur.slice(-1) === '\r') this.cur = this.cur.slice(0, -1);
                this.push();
                continue;
            }
            if (this.cur.length >= MAX_LINE) this.over = true;
            else this.cur += ch;
        }
        this.flush();
    }
    flush() {
        while (this.waiters.length && (this.lines.length || this.done)) {
            const w = this.waiters.shift();
            w(this.lines.length ? this.lines.shift() : null);
        }
    }
    next() {
        return new Promise((resolve) => { this.waiters.push(resolve); this.flush(); });
    }
    close() {
        this.stream.removeListener('data', this.onData);
        this.stream.removeListener('end', this.onEnd);
        this.stream.removeListener('close', this.onEnd);
    }
}

function iso(ms) {
    return ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '—';
}

/** Run as root: owner.json and its folders go to the data folder's owner (the receiver's uid). */
async function handOver(io, owner, data) {
    if (!io.getuid || io.getuid() !== 0) return;
    try {
        const st = await fsp.stat(data);
        for (const p of [owner.dir, owner.tmp, owner.file]) await fsp.chown(p, st.uid, st.gid).catch(() => {});
    } catch (e) { /* the folder was just written; nothing to hand over */ }
}

/**
 * main(argv, io) -> a Promise of the exit code. io: { stdin, stdout, stderr, env, now?, getuid?, scrypt?, lock? }
 * (scrypt, lock: the tests' small parameters and short wait; never from the environment).
 */
async function main(argv, io) {
    const out = (s) => io.stdout.write(s);
    const err = (s) => io.stderr.write(s);
    const a = parseArgs(argv);
    if (a.error) { err(a.error + '\n' + USAGE); return 2; }
    if (a.cmd === 'help') { out(USAGE); return 0; }
    const env = io.env || {};
    const data = env.RECV_DATA ? String(env.RECV_DATA) : '/data';
    const cfg = { data, now: io.now || Date.now };
    if (io.scrypt) cfg.scrypt = io.scrypt;
    if (io.lock) cfg.lock = io.lock;
    const owner = new P.Owner(cfg, null);
    try {
        // the data folder must already be there (the receiver's volume): a mistyped RECV_DATA makes nothing
        const dst = await fsp.stat(data);
        if (!dst.isDirectory()) throw Object.assign(new Error('not a folder'), { code: 'ENOTDIR' });
        // run as root: each new owner.json is the receiver's before it is renamed in, so it never meets one it cannot read
        if (io.getuid && io.getuid() === 0) owner.chownTo = { uid: dst.uid, gid: dst.gid };
        if (a.cmd !== 'status') await owner.ensureDir();
        await owner.read();
    } catch (e) {
        const c = String(e && e.code || 'error');
        err('Нет доступа к папке данных ' + data + ' (' + c + ').\n' + rootHint(io, c));
        return 3;
    }

    if (a.cmd === 'status') {
        const st = owner.status();
        if (st.state === 'none') { out('Пароль не задан.\n'); return 0; }
        if (st.state === 'bad' && owner.readErr) { err(UNREADABLE(st.why) + rootHint(io, st.why)); return 3; }
        if (st.state === 'bad') { err('Файл пароля повреждён (' + st.why + '). Задайте пароль заново: node server/lib/passwd.js\n'); return 3; }
        const n = await S.Sessions.peek(cfg, st.gen);
        out('Логин: ' + st.user + '\n' + 'Пароль задан: ' + iso(st.set) + ' (' + st.by + ')\n' + 'scrypt: N=' + st.N + ' r=' + st.r + ' p=' + st.p + '\n' +
            'Входов на сайт сейчас: ' + n + '\n' + 'Последняя разблокировка: ' + iso(st.unlock) + '\n');
        return 0;
    }

    if (a.cmd === 'logout-all' || a.cmd === 'unlock') {
        try {
            if (a.cmd === 'logout-all') await owner.logoutAll(); else await owner.unlock();
        } catch (e) {
            const c = String(e && e.code || 'error');
            if (c === 'not_set') { err('Пароль не задан: сначала задайте его.\n'); return 1; }
            if (c === 'bad' && owner.readErr) { err(UNREADABLE(owner.why) + rootHint(io, owner.why)); return 3; }
            if (c === 'bad') { err('Файл пароля повреждён. Задайте пароль заново: node server/lib/passwd.js\n'); return 3; }
            if (c === 'busy') { err(BUSY); return 3; }
            err('Не удалось записать файл пароля (' + c + ').\n' + rootHint(io, c));
            return 3;
        }
        await handOver(io, owner, data);
        out(a.cmd === 'logout-all' ? 'Все входы на сайт закрыты; пароль прежний.\n' : 'Блокировки входа сняты.\n');
        return 0;
    }

    // set
    const envUser = env.RECV_UI_USER === undefined || env.RECV_UI_USER === null || env.RECV_UI_USER === '' ? 'owner' : String(env.RECV_UI_USER).normalize('NFC');
    const user = a.user !== null ? P.validUser(a.user) && a.user : owner.rec ? owner.rec.user : P.validUser(envUser) && envUser;
    if (!user) {
        err((a.user === null ? 'RECV_UI_USER из .env не подходит как логин. ' + WHY.user + ' Задайте логин ключом --user ИМЯ.' : WHY.user) + '\n');
        return 2;
    }
    const tty = !!io.stdin.isTTY && typeof io.stdin.setRawMode === 'function';
    if (!a.stdin && !tty) { err('Нет терминала: запустите без -T или передайте пароль строкой через --stdin.\n'); return 2; }
    const raw = !a.stdin;
    const typed = new Typed(io.stdin, raw);
    let pass = null;
    try {
        if (raw) io.stdin.setRawMode(true);
        if (typeof io.stdin.resume === 'function') io.stdin.resume();
        if (raw) {
            err('Новый пароль для «' + user + '»: ');
            const p1 = await typed.next();
            err('\n');
            if (p1 === null) { err('Отменено, ничего не изменено.\n'); return 1; }
            err('Ещё раз: ');
            const p2 = await typed.next();
            err('\n');
            if (p2 === null) { err('Отменено, ничего не изменено.\n'); return 1; }
            if (p1 !== p2) { err('Пароли не совпали, ничего не изменено.\n'); return 1; }
            pass = p1;
        } else {
            pass = await typed.next();
            if (pass === null) { err('Пароль не получен (пустой ввод или длиннее ' + MAX_LINE + ' символов).\n'); return 1; }
        }
    } finally {
        typed.close();
        if (raw) { try { io.stdin.setRawMode(false); } catch (e) { /* gone */ } }
        if (typeof io.stdin.pause === 'function') io.stdin.pause();
    }
    const why = P.rules(pass, user);
    if (why) { err((WHY[why] || 'Пароль не подходит.') + ' Ничего не изменено.\n'); return 1; }
    try {
        await owner.set(user, pass);
    } catch (e) {
        const c = String(e && e.code || 'error');
        err(c === 'busy' ? BUSY : 'Не удалось записать файл пароля (' + c + ').\n' + rootHint(io, c));
        return 3;
    }
    pass = null;
    await handOver(io, owner, data);
    out('Пароль задан для «' + user + '». Все входы на сайт закрыты: войдите заново.\n');
    return 0;
}

module.exports = { main, parseArgs, Typed, rootHint };

if (require.main === module) {
    main(process.argv.slice(2), { stdin: process.stdin, stdout: process.stdout, stderr: process.stderr, env: process.env, getuid: process.getuid ? () => process.getuid() : null })
        .then((code) => { process.exitCode = code; }, (e) => {
            process.stderr.write('passwd: ' + String(e && e.code || 'error') + '\n');
            process.exitCode = 3;
        });
}
