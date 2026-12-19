'use strict';
/**
 * es2017_check.js - the car's Node is 8.16.2: every file Cat Clusters runs there must be ES2017 and call nothing newer
 * than Node 8. The repo's own check, with no parser from outside (a tokenizer of its own, below):
 *
 *   node tools/es2017_check.js [--verbose] [file.js ...]
 *
 * What it reads (unless files are given): every file app.json "shared" lists (shared/), every kit/runtime/*.js, and
 * apps/cat_clusters/main.js; then the car-side checks that are meant to run under node:8.16.2 too (tools/rec_check.js,
 * tools/upload_check.js, tools/rec_e2e_check.js, tools/lib/test_pki.js; 0.31.0: tools/runs_check.js, tools/sig_check.js,
 * kit/tools/test_settings.js; 0.32: tools/map_check.js; 0.33: tools/cams_car_check.js, tools/cams_show_check.js; 0.34: tools/gball_check.js, tools/hud_auto_check.js;
 * 0.36: tools/page_style_check.js, tools/mirror_helper_check.js), and the root helper's files (tools/carplay-mirror, its component.json
 * list: probe.js alone in its dormant build 0.4.0). The receiver (server/) is Node 24 and not read, but for shared/rec_format.js, which both
 * run.
 *
 * Per file:
 *   1. It compiles (vm.Script, the file as Node wraps a module): no syntax error at all.
 *   2. No syntax newer than ES2017, found on the tokens (comments, strings, templates and regular expressions told
 *      apart): object rest / spread, for await, async generators, regex flags s / d / v, lookbehind, named groups and
 *      \p{...}, optional catch binding, ?. and ??, logical assignment, BigInt, numeric separators, class fields,
 *      private names and static blocks, import() / import.meta / ES module syntax.
 *   3. No library call newer than Node 8 (the review's R2.6 list and more; looked for in the code with comments,
 *      strings and regular expressions blanked out), and in the car's files no string that only newer Node reads
 *      ('base64url', require('node:...')).
 * First the tokenizer proves itself on a corpus of snippets (each newer construct found, each ES2017 one let through).
 * With ACORN=/path/to/acorn set, the files are also parsed with it at ecmaVersion 2017 (an extra, never needed).
 * And every require('./x') of the car's shared files and main.js is a file app.json "shared" lists (0.30.0); I5: the
 * two new files of 0.30.0 (car_clock.js, tyres.js) among them; I5 (0.31.0): lazy_watch.js and sig_probe.js listed and
 * required (main.js the probe, the probe its lazy group), runs.js still listed, now main.js's (hud.js no longer
 * requires it: the engines get the process's one timer as ctx.runs).
 * One line per check ("ok", "FAIL"; per file only with --verbose or on a failure), exit 1 on any failure.
 * Node 8 or later; ES2017 and core modules only.
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const VERBOSE = process.argv.indexOf('--verbose') >= 0;
const ARGS = process.argv.slice(2).filter((a) => a[0] !== '-');

let failed = 0, passed = 0;
function ok(cond, what, why) {
    if (cond) { passed++; if (VERBOSE || !what.startsWith('  ')) console.log('ok   ' + what.trim()); } else { failed++; console.log('FAIL ' + what.trim() + (why ? ': ' + why : '')); }
}
process.on('uncaughtException', (e) => { console.log('FAIL uncaught exception: ' + (e && e.stack || e)); process.exit(1); });
process.on('unhandledRejection', (e) => { console.log('FAIL unhandled rejection: ' + (e && e.stack || e)); process.exit(1); });

/* ---------------- the tokenizer ---------------- */

const PUNCS = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.',
    '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>'];
const SINGLE = '{}()[];,<>+-*/%&|^!~?:=.@';
// after these a '/' starts a regular expression (else it divides)
const RE_AFTER_NAME = ['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await'];
const isIdStart = (c) => /[A-Za-z_$]/.test(c) || c > '\x7f' || c === '\\';
const isId = (c) => /[A-Za-z0-9_$]/.test(c) || c > '\x7f' || c === '\\';

/**
 * tokenize(src) -> { toks: [{ t: 'name'|'num'|'str'|'tpl'|'re'|'punc'|'priv', v, line, nl }], code, bare, error }.
 * code: the source with every comment, string, template text and regular expression blanked (line breaks kept), for
 * the library scan; bare: only the comments blanked. error: where the tokenizer lost its way (an unterminated
 * string, comment or expression).
 */
function tokenize(src) {
    const toks = [];
    const code = src.split('');
    const bare = src.split('');
    const blankComment = (a, b) => { for (let k = a; k < b; k++) if (bare[k] !== '\n') bare[k] = ' '; };
    const braces = [];               // '{' or 'tpl' (a template's ${ ... })
    let i = 0, line = 1, nl = true, error = null;
    const blank = (a, b) => { for (let k = a; k < b; k++) if (code[k] !== '\n') code[k] = ' '; };
    const push = (t, v, extra) => { const o = { t, v, line, nl }; if (extra) Object.keys(extra).forEach((k) => { o[k] = extra[k]; }); toks.push(o); nl = false; };
    const count = (a, b) => { for (let k = a; k < b; k++) if (src[k] === '\n') { line++; nl = true; } };
    const prevSig = () => toks[toks.length - 1] || null;
    const regexAllowed = () => {
        const p = prevSig();
        if (!p) return true;
        if (p.t === 'num' || p.t === 'str' || p.t === 'tpl' || p.t === 're' || p.t === 'priv') return false;
        if (p.t === 'name') return RE_AFTER_NAME.indexOf(p.v) >= 0;
        return [')', ']', '}'].indexOf(p.v) < 0 && p.v !== '++' && p.v !== '--';
    };
    /** A template's text from i (after ` or }), to its end (`) or the next ${. */
    const templ = () => {
        const a = i;
        for (;;) {
            if (i >= src.length) { error = error || 'an unterminated template at line ' + line; return; }
            const c = src[i];
            if (c === '\\') { i += 2; continue; }
            if (c === '`') { blank(a, i); count(a, i); i++; push('tpl', 'end'); return; }
            if (c === '$' && src[i + 1] === '{') { blank(a, i); count(a, i); i += 2; braces.push('tpl'); push('punc', '${'); return; }
            i++;
        }
    };
    if (src.slice(0, 2) === '#!') { while (i < src.length && src[i] !== '\n') i++; blank(0, i); }
    while (i < src.length && !error) {
        const c = src[i];
        if (c === '\n') { line++; nl = true; i++; continue; }
        if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v' || c === '\ufeff' || c === '\u00a0' || c === '\u2028' || c === '\u2029') { i++; continue; }
        if (c === '/' && src[i + 1] === '/') { const a = i; while (i < src.length && src[i] !== '\n') i++; blank(a, i); blankComment(a, i); continue; }
        if (c === '/' && src[i + 1] === '*') {
            const a = i, e = src.indexOf('*/', i + 2);
            if (e < 0) { error = 'an unterminated comment at line ' + line; break; }
            i = e + 2; blank(a, i); blankComment(a, i); count(a, i); continue;
        }
        if (c === '\'' || c === '"') {
            const a = i;
            i++;
            let sep = false;
            while (i < src.length && src[i] !== c) {
                if (src[i] === '\\') i++;
                else if (src[i] === '\n') { error = 'an unterminated string at line ' + line; break; }
                else if (src[i] === '\u2028' || src[i] === '\u2029') sep = true;
                i++;
            }
            if (error) break;
            i++;
            blank(a + 1, i - 1);
            push('str', src.slice(a, i), { sep });
            continue;
        }
        if (c === '`') { i++; push('tpl', 'start'); templ(); continue; }
        if (c === '#' && isIdStart(src[i + 1] || '')) {
            const a = i;
            i++;
            while (i < src.length && isId(src[i])) i++;
            push('priv', src.slice(a, i));
            continue;
        }
        if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
            const m = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:[0-9][0-9_]*\.?[0-9_]*|\.[0-9][0-9_]*)(?:[eE][+-]?[0-9][0-9_]*)?)n?/.exec(src.slice(i, i + 400));
            const s = m ? m[0] : c;
            i += s.length;
            push('num', s);
            continue;
        }
        if (isIdStart(c)) {
            const a = i;
            while (i < src.length && isId(src[i])) { if (src[i] === '\\') i++; i++; }
            push('name', src.slice(a, i));
            continue;
        }
        if (c === '/' && regexAllowed()) {
            const a = i;
            let cls = false;
            i++;
            while (i < src.length) {
                const d = src[i];
                if (d === '\\') { i += 2; continue; }
                if (d === '\n') { error = 'an unterminated regular expression at line ' + line; break; }
                if (d === '[') cls = true;
                else if (d === ']') cls = false;
                else if (d === '/' && !cls) break;
                i++;
            }
            if (error) break;
            const body = src.slice(a + 1, i);
            i++;
            const f0 = i;
            while (i < src.length && isId(src[i])) i++;
            blank(a + 1, f0 - 1);
            push('re', src.slice(a, i), { body, flags: src.slice(f0, i) });
            continue;
        }
        if (c === '}' && braces.length && braces[braces.length - 1] === 'tpl') {
            braces.pop();
            push('punc', '}tpl');
            i++;
            templ();
            continue;
        }
        let p = null;
        for (let k = 0; k < PUNCS.length; k++) if (src.substr(i, PUNCS[k].length) === PUNCS[k]) { p = PUNCS[k]; break; }
        if (p === '?.' && /[0-9]/.test(src[i + 2] || '')) p = null;          // a ? .5 : 1
        if (!p && SINGLE.indexOf(c) >= 0) p = c;
        if (!p) { error = 'an unexpected character ' + JSON.stringify(c) + ' at line ' + line; break; }
        if (p === '{') braces.push('{');
        else if (p === '}') braces.pop();
        i += p.length;
        push('punc', p);
    }
    if (!error && braces.length) error = 'unbalanced braces at the end';
    return { toks, code: code.join(''), bare: bare.join(''), error };
}

/* ---------------- ES2018+ syntax on the tokens ---------------- */

const isP = (tk, v) => !!tk && tk.t === 'punc' && tk.v === v;
const isN = (tk, v) => !!tk && tk.t === 'name' && tk.v === v;
const OPEN = { '(': ')', '[': ']', '{': '}', '${': '}tpl' };

/** The index of the token that closes the bracket at k (or toks.length). */
function matching(toks, k) {
    let depth = 0;
    for (let j = k; j < toks.length; j++) {
        const tk = toks[j];
        if (tk.t !== 'punc') continue;
        if (OPEN[tk.v]) depth++;
        else if (tk.v === ')' || tk.v === ']' || tk.v === '}' || tk.v === '}tpl') {
            depth--;
            if (depth === 0) return j;
        }
    }
    return toks.length;
}

/** A regular expression's body and flags -> what is newer than ES2017 in it. */
function regexProblems(body, flags) {
    const out = [];
    if (/s/.test(flags)) out.push('regex flag s (ES2018)');
    if (/d/.test(flags)) out.push('regex flag d (ES2022)');
    if (/v/.test(flags)) out.push('regex flag v (ES2024)');
    let cls = false;
    for (let k = 0; k < body.length; k++) {
        const ch = body[k];
        if (ch === '\\') {
            const n = body[k + 1];
            if ((n === 'p' || n === 'P') && body[k + 2] === '{') out.push('regex \\p{...} (ES2018)');
            if (n === 'k' && body[k + 2] === '<') out.push('regex \\k<name> (ES2018)');
            k++;
            continue;
        }
        if (cls) { if (ch === ']') cls = false; continue; }
        if (ch === '[') { cls = true; continue; }
        if (ch === '(' && body[k + 1] === '?' && body[k + 2] === '<') {
            const n = body[k + 3];
            out.push(n === '=' || n === '!' ? 'regex lookbehind (ES2018)' : 'regex named group (ES2018)');
        }
        if (ch === '(' && /^\(\?[ims]*-?[ims]+:/.test(body.slice(k, k + 10))) out.push('regex modifiers (ES2025)');
    }
    return out;
}

/** The members of a class body (open: its '{'): a field, a static block. -> problems [{ line, what }]. */
function classProblems(toks, open, close) {
    const out = [];
    let k = open + 1;
    while (k < close) {
        const tk = toks[k];
        if (isP(tk, ';')) { k++; continue; }
        if (isN(tk, 'static') && isP(toks[k + 1], '{')) { out.push({ line: tk.line, what: 'class static block (ES2022)' }); k = matching(toks, k + 1) + 1; continue; }
        let j = k, method = false;
        while (j < close) {
            const t = toks[j];
            if (isP(t, '[')) { j = matching(toks, j) + 1; continue; }
            if (isP(t, '(')) {
                j = matching(toks, j) + 1;
                if (isP(toks[j], '{')) j = matching(toks, j) + 1;
                method = true;
                break;
            }
            if (isP(t, '=') || isP(t, ';') || (j > k && t.nl && t.t === 'name' && toks[j - 1].t === 'name' && ['static', 'get', 'set', 'async'].indexOf(toks[j - 1].v) < 0)) {
                out.push({ line: toks[k].line, what: 'class field (ES2022)' });
                return out;                  // one is enough; the rest of this body is not read
            }
            j++;
        }
        if (!method) { if (j > k) out.push({ line: toks[k].line, what: 'class field (ES2022)' }); return out; }
        k = j;
    }
    return out;
}

/** The syntax newer than ES2017 in one file's tokens -> [{ line, what }]. */
function syntaxProblems(toks) {
    const out = [];
    const add = (tk, what) => out.push({ line: tk.line, what });
    const stack = [];
    for (let k = 0; k < toks.length; k++) {
        const tk = toks[k], prev = toks[k - 1], next = toks[k + 1];
        if (tk.t === 'punc') {
            if (OPEN[tk.v]) stack.push(tk.v);
            else if (tk.v === ')' || tk.v === ']' || tk.v === '}' || tk.v === '}tpl') stack.pop();
            else if (tk.v === '...' && stack[stack.length - 1] === '{') add(tk, 'object rest / spread (ES2018)');
            else if (tk.v === '?.') add(tk, 'optional chaining ?. (ES2020)');
            else if (tk.v === '??') add(tk, 'nullish ?? (ES2020)');
            else if (tk.v === '??=' || tk.v === '||=' || tk.v === '&&=') add(tk, 'logical assignment ' + tk.v + ' (ES2021)');
            if (tk.v === '*' && isN(prev, 'async')) add(tk, 'async generator method (ES2018)');
            continue;
        }
        if (tk.t === 'priv') { add(tk, 'private name ' + tk.v + ' (ES2022)'); continue; }
        if (tk.t === 'str' && tk.sep) { add(tk, 'a raw U+2028 / U+2029 in a string (ES2019; write \\u2028)'); continue; }
        if (tk.t === 'num') {
            if (/n$/.test(tk.v)) add(tk, 'BigInt literal (ES2020)');
            if (tk.v.indexOf('_') >= 0) add(tk, 'numeric separator (ES2021)');
            continue;
        }
        if (tk.t === 're') { regexProblems(tk.body, tk.flags).forEach((w) => add(tk, w)); continue; }
        if (tk.t !== 'name') continue;
        const member = isP(prev, '.') || isP(prev, '?.');
        const key = isP(next, ':') && (isP(prev, '{') || isP(prev, ','));
        if (member || key) continue;
        if (tk.v === 'catch' && isP(next, '{')) add(tk, 'catch without a binding (ES2019)');
        else if (tk.v === 'for' && isN(next, 'await')) add(tk, 'for await (ES2018)');
        else if (tk.v === 'async' && isN(next, 'function') && isP(toks[k + 2], '*')) add(tk, 'async generator function (ES2018)');
        else if (tk.v === 'import') add(tk, isP(next, '(') ? 'import() (ES2020)' : isP(next, '.') ? 'import.meta (ES2020)' : 'ES module import (the car runs CommonJS)');
        else if (tk.v === 'export') add(tk, 'ES module export (the car runs CommonJS)');
        else if (tk.v === 'class') {
            // the body: the first '{' after "class [Name] [extends ...]" at this depth
            let j = k + 1, depth = 0;
            for (; j < toks.length; j++) {
                const t = toks[j];
                if (t.t !== 'punc') continue;
                if (t.v === '{' && depth === 0) break;
                if (OPEN[t.v]) depth++;
                else if (t.v === ')' || t.v === ']' || t.v === '}' || t.v === '}tpl') depth--;
                if (depth < 0) break;
            }
            if (isP(toks[j], '{')) classProblems(toks, j, matching(toks, j)).forEach((p) => out.push(p));
        }
    }
    return out;
}

/* ---------------- library calls newer than Node 8 ---------------- */

// looked for in the code with comments, strings and regular expressions blanked
const LIB = [
    [/\.flat(Map)?\(/, 'Array flat / flatMap (Node 11)'], [/\bObject\.fromEntries\b/, 'Object.fromEntries (Node 12)'], [/\.finally\(/, 'Promise finally (Node 10)'],
    [/\.trim(Start|End)\(/, 'trimStart / trimEnd (Node 10)'], [/\.matchAll\(/, 'matchAll (Node 12)'], [/\.replaceAll\(/, 'replaceAll (Node 15)'],
    [/\bglobalThis\b/, 'globalThis (Node 12)'], [/\bPromise\.(allSettled|any|withResolvers|try)\b/, 'Promise.allSettled / any / withResolvers (Node 12.9+)'],
    [/\.at\(\s*-?\d/, 'Array / String at() (Node 16.6)'], [/\bObject\.(hasOwn|groupBy)\(|\bMap\.groupBy\(/, 'Object.hasOwn / groupBy (Node 16.9+)'],
    [/\.(findLast|findLastIndex|toSorted|toReversed|toSpliced)\(/, 'findLast / toSorted ... (Node 18+)'],
    [/recursive\s*:\s*true/, 'recursive mkdir / rmdir (Node 10.12)'], [/\bfs\.promises\b/, 'fs.promises (Node 10)'], [/\bstructuredClone\(/, 'structuredClone (Node 17)'],
    [/\bIntl\./, 'Intl (the car\'s Node 8: no time zones, no full ICU; tz.js and getUTC*)'],
    [/\.toLocale(Date|Time)?String\(\s*[^)\s]/, 'toLocale*String with locales or a time zone (no ICU on the car)'],
    [/\bnew URL\(|\bURLSearchParams\b/, 'URL / URLSearchParams as globals (Node 10: require(\'url\'))'],
    [/\bprocess\.hrtime\.bigint\b/, 'process.hrtime.bigint (Node 10.7)'], [/\bfs\.rm(Sync)?\(/, 'fs.rm / rmSync (Node 14.14)'], [/\bwithFileTypes\b/, 'readdir withFileTypes (Node 10.10)'],
    [/\bfs\.opendir(Sync)?\(/, 'fs.opendir (Node 12.12)'], [/\bdns\.promises\b/, 'dns.promises (Node 10.6)'], [/\bnew\s+dns\.Resolver\(\s*\{/, 'dns.Resolver options (Node 16.7)'],
    [/\bstream\.(pipeline|finished)\b|\bReadable\.from\(/, 'stream.pipeline / finished / Readable.from (Node 10+)'],
    [/\bevents\.once\(|\bEventEmitter\.once\(/, 'events.once (Node 11.13)'],
    [/\bhttps?\.(request|get)\(\s*['"`]/, 'http.request(url, ...) (a URL string first: Node 10.9)'],
    [/\brandomUUID\(|\brandomInt\(/, 'crypto.randomUUID / randomInt (Node 14.10+)'], [/\bcrypto\.(scrypt|generateKeyPair|hkdf)/, 'crypto scrypt / generateKeyPair / hkdf (Node 10.5+)'],
    [/\b(AbortController|AbortSignal)\b/, 'AbortController (Node 15)'], [/\bnew\s+Text(En|De)coder\b/, 'TextEncoder / TextDecoder as globals (Node 11)'],
    [/\bqueueMicrotask\(/, 'queueMicrotask (Node 11)'], [/\bSymbol\b[^;\n]*\.description\b/, 'Symbol description (Node 11)'], [/\bSymbol\.asyncIterator\b/, 'Symbol.asyncIterator (Node 10)'],
    [/\b(WeakRef|FinalizationRegistry|AggregateError)\b/, 'WeakRef / FinalizationRegistry / AggregateError (Node 14.6+)'],
    [/\b(read|write)Big(U)?Int64(LE|BE)?\(/, 'BigInt buffer reads (Node 12)'], [/\bBigInt\(/, 'BigInt (Node 10.4)'],
    [/\b(brotliCompress|brotliDecompress|createBrotli)/, 'zlib brotli (Node 11.7)'], [/\bmaxOutputLength\b/, 'zlib maxOutputLength (Node 14.5)'],
    [/\.reusedSocket\b/, 'req.reusedSocket (Node 13: track the sockets seen)'], [/\.(writableEnded|writableFinished|readableEnded)\b/, 'writableEnded / readableEnded (Node 12.9)'],
    [/(^|[^.\w$])(fetch|btoa|atob)\(/, 'fetch / btoa / atob as globals (Node 16+)'], [/(^|[^.\w$])performance\./, 'performance as a global (Node 16: require(\'perf_hooks\'))'],
];
// looked for in the source as it is, strings included: the modules Node 8 lacks, in every file
const RAW = [[/\brequire\(\s*['"]node:/, 'require(\'node:...\') (Node 14.18)'],
    [/\brequire\(\s*['"](worker_threads|fs\/promises|dns\/promises|stream\/promises|timers\/promises|readline\/promises|http2|trace_events|diagnostics_channel)['"]/,
        'a core module Node 8 lacks (or has only as experimental)']];
// ... and in the car's own files, a string only newer Node reads (the checks name it in their own lists)
const RAW_CAR = [[/['"`]base64url['"`]/, '\'base64url\' (Node 15.7: base64 and two replaces)']];

/** The library calls newer than Node 8 in one file -> [{ line, what }]. src: comments blanked; car: also RAW_CAR. */
function libraryProblems(src, code, car) {
    const out = [];
    const raw = car ? RAW.concat(RAW_CAR) : RAW;
    code.split('\n').forEach((ln, i) => LIB.forEach((r) => { if (r[0].test(ln)) out.push({ line: i + 1, what: r[1] }); }));
    src.split('\n').forEach((ln, i) => raw.forEach((r) => { if (r[0].test(ln)) out.push({ line: i + 1, what: r[1] }); }));
    return out;
}

/** It compiles as Node wraps a module (any syntax error at all). -> null or the message. */
function compiles(src, file) {
    try {
        // eslint-disable-next-line no-new
        new vm.Script('(function (exports, require, module, __filename, __dirname) {' + src.replace(/^#!.*/, '') + '\n})', { filename: file });
        return null;
    } catch (e) { return String(e && e.message || e).split('\n')[0]; }
}

/** One file -> { syntax: [..], lib: [..], compile: null|msg, token: null|msg }. */
function checkSource(src, file, raw) {
    const tk = tokenize(src);
    return {
        compile: compiles(src, file),
        token: tk.error,
        syntax: tk.error ? [] : syntaxProblems(tk.toks),
        lib: libraryProblems(tk.error ? src : tk.bare, tk.error ? src : tk.code, raw),
    };
}

/* ---------------- the tokenizer proves itself ---------------- */

// [source, what it must find (a part of the message) or null for nothing]
const CORPUS = [
    // ES2017 and older: nothing to find
    ['const a = [...b, ...c]; f(...a); function g(...r) { return [r, ...r]; }', null],
    ['const o = { a: 1, b() { return [...x]; }, get c() { return 1; }, set c(v) {}, [k]: 2, async d() { await e; }, *gen() { yield 1; } };', null],
    ['class A extends B { constructor() { super(); } static s() {} get g() { return 1; } set g(v) {} async a() {} *gen() {} [k]() {} \'q\'() {} 5() {} }', null],
    ['class A {\n  m() {}\n\n  static async n() {}\n}', null],
    ['const x = y ? .5 : 1; const z = y?.5:1; const r = a / b / c; const s = (a) / 2; const t = a[1] / 2;', null],
    ['const re = /a[/]b\\/c/g; const q = x.replace(/\\s+/g, \' \'); if (/^\\d+$/.test(s)) {}', null],
    ['const t = `a ${b} c ${ { d: 1 }.d } ${`n ${m}`} ...`; const u = `?. ?? ... #x`;', null],
    ['// a ?. b ?? c ...{} catch {} #x\n/* class A { x = 1 } */ const s = \'?. ?? ...\' + "{ ...a }";', null],
    ['try { f(); } catch (e) { g(); } for (const x of y) {} async function f() { for (const p of q) await p; }', null],
    ['const n = 0x1F + 0b101 + 0o17 + 1e3 + .5 + 5.; const big = 2 ** 10; x **= 2;', null],
    ['const o = { import: 1, export: 2, class: 3 }; o.import; o.class; x.catch(() => {});', null],
    ['const y = (a, b,) => a; f(a, b,); async (x) => { await x; };', null],
    ['#!/usr/bin/env node\nconst a = 1;', null],
    ['const fn = function () { return /=/.test(x); }; const v = a ? /x/ : /y/i;', null],
    // newer: each must be found
    ['const o = { ...a };', 'object rest / spread'],
    ['const { a, ...rest } = o;', 'object rest / spread'],
    ['f({ x: 1, ...y });', 'object rest / spread'],
    ['try { f(); } catch { g(); }', 'catch without a binding'],
    ['const v = a?.b;', 'optional chaining'],
    ['const v = a?.[0];', 'optional chaining'],
    ['const v = a ?? b;', 'nullish'],
    ['a ??= b;', 'logical assignment'], ['a ||= b;', 'logical assignment'], ['a &&= b;', 'logical assignment'],
    ['async function f() { for await (const x of y) {} }', 'for await'],
    ['async function* g() { yield 1; }', 'async generator'],
    ['const o = { async *g() { yield 1; } };', 'async generator'],
    ['const r = /a.b/s;', 'flag s'], ['const r = /a/d;', 'flag d'], ['const r = /[a]/v;', 'flag v'],
    ['const r = /(?<=a)b/;', 'lookbehind'], ['const r = /(?<!a)b/;', 'lookbehind'], ['const r = /(?<y>\\d{4})/;', 'named group'],
    ['const r = /\\k<y>/;', '\\k<name>'], ['const r = /\\p{L}/u;', '\\p{'], ['const r = /\\P{L}/u;', '\\p{'],
    ['const n = 10n;', 'BigInt literal'], ['const n = 0xffn;', 'BigInt literal'], ['const n = 1_000;', 'numeric separator'],
    ['class A { x = 1; }', 'class field'], ['class A { static x = 1; m() {} }', 'class field'], ['class A { m() {} y; }', 'class field'],
    ['class A {\n  x\n  m() {}\n}', 'class field'], ['class A { #p() {} }', 'private name'], ['class A { m() { return this.#x; } }', 'private name'],
    ['class A { static { init(); } }', 'static block'], ['const C = class extends B { z = 2 };', 'class field'],
    ['const m = import(\'x\');', 'import()'], ['const u = import.meta.url;', 'import.meta'], ['import fs from \'fs\';', 'ES module import'],
    ['export const a = 1;', 'ES module export'],
    ['const s = \'a\u2028b\';', 'U+2028'],
    ['const t = `x ${ { ...a } }`;', 'object rest / spread'],
];
// the library list on its own corpus: [code, found?]
const LIB_CORPUS = [
    ['p.finally(() => {});', true], ['a.flat();', true], ['Object.fromEntries(x);', true], ['s.trimStart();', true], ['x.at(-1);', true],
    ['fs.mkdirSync(d, { recursive: true });', true], ['fs.promises.readFile(f);', true], ['new Intl.DateTimeFormat();', true],
    ['d.toLocaleString(\'ru-RU\');', true], ['new URL(u);', true], ['process.hrtime.bigint();', true], ['fs.rmSync(d);', true],
    ['fs.readdir(d, { withFileTypes: true }, cb);', true], ['dns.promises.resolve4(h);', true], ['stream.pipeline(a, b, cb);', true],
    ['events.once(e, \'x\');', true], ['https.request(\'https://x\', cb);', true], ['crypto.randomUUID();', true], ['crypto.randomInt(6);', true],
    ['new AbortController();', true], ['new TextEncoder();', true], ['queueMicrotask(f);', true], ['req.reusedSocket', true],
    ['zlib.gunzip(b, { maxOutputLength: 1 }, cb);', true], ['fetch(u);', true], ['performance.now();', true],
    ['new dns.Resolver({ timeout: 1 });', true], ['structuredClone(o);', true], ['Object.hasOwn(o, k);', true], ['arr.findLast(f);', true],
    ['require(\'fs/promises\');', true], ['require("' + 'worker_threads");', true], ['require(\'node' + ':fs\');', true],
    ['// require(\'node' + ':fs\')\nconst a = 1;', false],
    ['s.padStart(2, \'0\'); Object.entries(o); a.includes(1); util.promisify(f); new util.TextEncoder(); perf_hooks.performance.now();', false],
    ['d.toLocaleString(); new dns.Resolver(); fs.mkdirSync(d); x.catch(f); require(\'url\').parse(u); Buffer.from(s, \'base64\');', false],
    ['https.request(opts, cb); crypto.randomBytes(32); p.then(f, g); this.fetch(u);', false],
];
// the car's own files only: a string only newer Node reads
const RAW_CORPUS = [['b.toString(\'base64url\');', true], ['b.toString("base64url");', true], ['b.toString(\'base64\');', false]];

function selfTest() {
    const wrong = [];
    CORPUS.forEach((c) => {
        const tk = tokenize(c[0]);
        const found = tk.error ? ['tokenizer: ' + tk.error] : syntaxProblems(tk.toks).map((p) => p.what);
        const err = compiles(c[0], 'corpus');
        if (c[1] === null) {
            if (found.length) wrong.push('false alarm in ' + JSON.stringify(c[0]) + ': ' + found.join('; '));
            if (err) wrong.push('the ES2017 corpus does not compile: ' + JSON.stringify(c[0]) + ': ' + err);
        } else if (!found.some((w) => w.indexOf(c[1]) >= 0)) wrong.push('missed ' + c[1] + ' in ' + JSON.stringify(c[0]) + (found.length ? ' (found ' + found.join('; ') + ')' : ''));
    });
    ok(!wrong.length, 'the tokenizer on its corpus: ' + CORPUS.filter((c) => c[1] === null).length + ' ES2017 snippets let through, ' +
        CORPUS.filter((c) => c[1] !== null).length + ' newer constructs found', wrong.join(' | '));
    const lw = [];
    LIB_CORPUS.forEach((c) => {
        const tk = tokenize(c[0]);
        const n = libraryProblems(tk.error ? c[0] : tk.bare, tk.error ? c[0] : tk.code, false).length;
        if ((n > 0) !== c[1]) lw.push((c[1] ? 'missed ' : 'false alarm ') + JSON.stringify(c[0]));
    });
    RAW_CORPUS.forEach((c) => {
        const tk = tokenize(c[0]);
        const n = libraryProblems(tk.bare, tk.code, true).length;
        if ((n > 0) !== c[1]) lw.push((c[1] ? 'missed ' : 'false alarm ') + JSON.stringify(c[0]));
    });
    ok(!lw.length, 'the Node 8 library list on its corpus: ' + LIB_CORPUS.length + ' code and ' + RAW_CORPUS.length + ' string cases', lw.join(' | '));
    // blanking: a call named in a comment or a string is not one
    const tk = tokenize('// p.finally(f)\nconst s = \'x.flat()\'; const r = /\\.finally\\(/; const t = `${a.b}.flat()`;\nq.finally(f);');
    const lib = libraryProblems('', tk.code, false);
    ok(!tk.error && lib.length === 1 && lib[0].line === 3, 'comments, strings, regular expressions and template text are blanked for the library scan (lines kept)', JSON.stringify(lib));
}

/* ---------------- the files ---------------- */

function carFiles() {
    const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'app.json'), 'utf8'));
    const shared = (app.shared || []).map((f) => path.join(ROOT, 'shared', f));
    const kit = fs.readdirSync(path.join(ROOT, 'kit', 'runtime')).filter((f) => /\.js$/.test(f)).sort().map((f) => path.join(ROOT, 'kit', 'runtime', f));
    return shared.concat(kit, [path.join(ROOT, 'apps', 'cat_clusters', 'main.js')]);
}
const TESTS = ['tools/rec_check.js', 'tools/upload_check.js', 'tools/rec_e2e_check.js', 'tools/lib/test_pki.js', 'tools/es2017_check.js',
    'tools/runs_check.js', 'tools/sig_check.js', 'kit/tools/test_settings.js', 'tools/map_check.js', 'tools/cams_car_check.js', 'tools/cams_show_check.js',
    'tools/gball_check.js', 'tools/hud_auto_check.js', 'tools/page_style_check.js', 'tools/mirror_helper_check.js'].map((f) => path.join(ROOT, f));
/** 0.35: the root helper's files (Store tool cat-clusters-mirror, run by the car's /usr/bin/node): its component.json list. */
function helperFiles() {
    const dir = path.join(ROOT, 'tools', 'carplay-mirror');
    let c = null;
    try { c = JSON.parse(fs.readFileSync(path.join(dir, 'component.json'), 'utf8')); } catch (e) { return []; }
    return (c.files || []).map((f) => f.from).filter((f) => /\.js$/.test(f)).map((f) => path.join(dir, f));
}

let acorn = null;
if (process.env.ACORN) {
    try { acorn = require(process.env.ACORN); } catch (e) { console.log('info ACORN=' + process.env.ACORN + ' did not load: ' + (e && e.message)); }
}

function checkFiles(label, files, raw) {
    const bad = [];
    let n = 0;
    files.forEach((file) => {
        const rel = path.relative(ROOT, file);
        let src;
        try { src = fs.readFileSync(file, 'utf8'); } catch (e) { ok(false, '  ' + rel + ': readable', e.code || e.message); bad.push(rel); return; }
        n++;
        const r = checkSource(src, file, raw);
        ok(!r.compile, '  ' + rel + ': compiles', r.compile);
        ok(!r.token && !r.syntax.length, '  ' + rel + ': ES2017 syntax only', r.token ? 'the tokenizer: ' + r.token : r.syntax.map((p) => rel + ':' + p.line + ' ' + p.what).join(', '));
        ok(!r.lib.length, '  ' + rel + ': no library call newer than Node 8', r.lib.map((p) => rel + ':' + p.line + ' ' + p.what).join(', '));
        if (acorn) {
            let msg = null;
            try { acorn.parse(src, { ecmaVersion: 2017, sourceType: 'script', allowHashBang: true, allowReturnOutsideFunction: true }); } catch (e) { msg = e.message; }
            ok(!msg, '  ' + rel + ': acorn ecmaVersion 2017', msg);
        }
        if (r.compile || r.token || r.syntax.length || r.lib.length) bad.push(rel);
    });
    ok(!bad.length, label + ': ' + n + ' files compile, ES2017 syntax only, no library call newer than Node 8' + (acorn ? ', acorn 2017 too' : ''), bad.join(', '));
}

/**
 * Every require('./x') of a car file in shared/ (app.json "shared") and of main.js names a file that "shared" lists (or
 * the kit's './kit/x'): a shared file the build leaves out is a throw at the car's start, and that wipes data/ (0.30.0:
 * car_clock.js, required by main.js and found nowhere else).
 */
function requiresShipped() {
    const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'cat_clusters', 'app.json'), 'utf8'));
    const shared = app.shared || [];
    const files = shared.map((f) => path.join(ROOT, 'shared', f)).concat([path.join(ROOT, 'apps', 'cat_clusters', 'main.js')]);
    const missing = [];
    let n = 0;
    files.forEach((file) => {
        let src = '';
        try { src = fs.readFileSync(file, 'utf8'); } catch (e) { return; }
        const re = /\brequire\(\s*'\.\/([^']+)'\s*\)/g;
        let m;
        while ((m = re.exec(src))) {
            if (/^kit\//.test(m[1])) continue;
            n++;
            const f = /\.js$/.test(m[1]) ? m[1] : m[1] + '.js';
            if (shared.indexOf(f) < 0) missing.push(path.relative(ROOT, file) + ' -> ' + f);
        }
    });
    ok(n > 50 && !missing.length, 'every require(\'./x\') of the car\'s shared files and main.js (' + n + ') is a file app.json "shared" lists (the build ships only those)', missing.join(', '));
    // I5 (0.30.0 integration): the two new files of 0.30.0 are listed and are what needs them requires
    const src = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } };
    const main = src(path.join(ROOT, 'apps', 'cat_clusters', 'main.js')), hud = src(path.join(ROOT, 'shared', 'hud.js'));
    ok(shared.indexOf('car_clock.js') >= 0 && shared.indexOf('tyres.js') >= 0 && /require\(\s*'\.\/car_clock'\s*\)/.test(main) && /require\(\s*'\.\/tyres'\s*\)/.test(hud),
        'I5 app.json "shared" lists car_clock.js (main.js requires it) and tyres.js (hud.js requires it)', JSON.stringify(shared.filter((f) => /car_clock|tyres/.test(f))));
    // I5 (0.31.0 integration): the signal probe's two files are listed and required by what needs them; runs.js stays
    // listed and is main.js's now (one timer for the process), not hud.js's
    const probe = src(path.join(ROOT, 'shared', 'sig_probe.js'));
    ok(shared.indexOf('lazy_watch.js') >= 0 && shared.indexOf('sig_probe.js') >= 0 && shared.indexOf('runs.js') >= 0 && /require\(\s*'\.\/sig_probe'\s*\)/.test(main) &&
        /require\(\s*'\.\/lazy_watch'\s*\)/.test(probe) && /require\(\s*'\.\/runs'\s*\)/.test(main) && !/require\(\s*'\.\/runs'\s*\)/.test(hud),
        'I5 (0.31.0) app.json "shared" lists lazy_watch.js and sig_probe.js (main.js requires the probe, the probe its lazy group) and runs.js (main.js\'s now, not hud.js\'s)',
        JSON.stringify(shared.filter((f) => /lazy_watch|sig_probe|runs/.test(f))));
}

function main() {
    selfTest();
    if (ARGS.length) {
        checkFiles('the files given', ARGS.map((f) => path.resolve(f)), true);
    } else {
        const car = carFiles();
        const kitN = car.filter((f) => f.indexOf(path.join('kit', 'runtime')) >= 0).length;
        ok(car.length >= 60 && kitN >= 20, 'what the car runs: ' + (car.length - kitN - 1) + ' shared files (app.json), ' + kitN + ' kit/runtime files, main.js');
        checkFiles('the car\'s files', car, true);
        requiresShipped();
        checkFiles('the car-side checks (meant for node:8.16.2 too)', TESTS.filter((f) => fs.existsSync(f)), false);
        const helper = helperFiles();
        // 0.36: the helper's dormant build ships probe.js alone (tools/mirror_helper_check.js)
        ok(helper.length >= 1 && helper.some((f) => path.basename(f) === 'probe.js'), 'the root helper\'s files (tools/carplay-mirror/component.json): ' + helper.length);
        checkFiles('the root helper\'s files', helper, true);
    }
    console.log('\n' + passed + ' ok, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
}

module.exports = { tokenize, syntaxProblems, libraryProblems, checkSource };
if (require.main === module) main();
