'use strict';
/**
 * test_pki.js - a throwaway PKI for tools/upload_check.js (and tools/rec_e2e_check.js): a test CA and server
 * certificates made at test time with the openssl CLI, in a temporary folder that is deleted afterwards. Nothing here is
 * committed and no key of anything real is involved.
 *
 *   const pki = require('./lib/test_pki');
 *   const p = pki.make({ host: 'rec.test' })   // null (and pki.why) when there is no openssl
 *   p.ca            the test CA (PEM), what the uploader is given as `ca`
 *   p.ok            { cert, key }: valid now, for host
 *   p.wrongName     { cert, key }: valid, for other.test
 *   p.expired       { cert, key }: 2020-01-01 .. 2021-01-01
 *   p.future        { cert, key }: valid from in 5 years
 *   p.otherCa       { cert, key, ca }: valid, for host, signed by a second CA the uploader does not know
 *   p.noSubject     { cert, key }: valid, for host in the SAN only, with an empty subject (no CN), as Let's Encrypt's
 *                   leaves are since 2026; null when this openssl cannot make one
 *   pki.cleanup(p)
 *
 *   node tools/lib/test_pki.js --out DIR    writes them as files (ca.pem, ok.pem, ok.key, ...) into DIR, so a machine
 *                                           without openssl (a node:8 image) can run the checks with TEST_PKI_DIR=DIR
 * make() reads such a folder instead when TEST_PKI_DIR is set. Keys are EC P-256 (SEC1 PEM), signatures SHA-256:
 * OpenSSL 1.0.2 (the car's Node 8) and 3.x / 4.x read them alike. Node 8 and later; core modules only.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const NAMES = ['ok', 'wrongName', 'expired', 'future', 'otherCa'];
const OPTIONAL = ['noSubject'];

function rmrf(p) {
    let st = null;
    try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isDirectory()) {
        fs.readdirSync(p).forEach((f) => rmrf(path.join(p, f)));
        try { fs.rmdirSync(p); } catch (e) { /* best effort */ }
    } else {
        try { fs.unlinkSync(p); } catch (e) { /* best effort */ }
    }
}

function ssl(dir, args) {
    cp.execFileSync('openssl', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
}

/** YYMMDDHHMMSSZ (UTCTime; every date here is before 2050). */
function utc(ms) {
    const d = new Date(ms);
    const two = (n) => (n < 10 ? '0' : '') + n;
    return two(d.getUTCFullYear() % 100) + two(d.getUTCMonth() + 1) + two(d.getUTCDate()) + two(d.getUTCHours()) +
        two(d.getUTCMinutes()) + two(d.getUTCSeconds()) + 'Z';
}

function config(dir, host) {
    return [
        '[ req ]', 'distinguished_name = dn', 'prompt = no', '[ dn ]', 'CN = test',
        '[ v3_ca ]', 'basicConstraints = critical, CA:TRUE', 'keyUsage = critical, keyCertSign, cRLSign',
        'subjectKeyIdentifier = hash',
        '[ ca ]', 'default_ca = test_ca',
        '[ test_ca ]', 'dir = ' + dir, 'database = ' + path.join(dir, 'index.txt'), 'new_certs_dir = ' + path.join(dir, 'newcerts'),
        'serial = ' + path.join(dir, 'serial'), 'default_md = sha256', 'policy = pol', 'unique_subject = no', 'copy_extensions = none',
        'default_days = 30',
        '[ pol ]', 'commonName = supplied',
        '[ pol_none ]', 'commonName = optional',
        '[ leaf ]', 'basicConstraints = critical, CA:FALSE', 'keyUsage = critical, digitalSignature, keyEncipherment',
        'extendedKeyUsage = serverAuth', 'subjectAltName = DNS:' + host, 'authorityKeyIdentifier = keyid',
        '[ leaf_other ]', 'basicConstraints = critical, CA:FALSE', 'keyUsage = critical, digitalSignature, keyEncipherment',
        'extendedKeyUsage = serverAuth', 'subjectAltName = DNS:other.test', 'authorityKeyIdentifier = keyid', ''
    ].join('\n');
}

function makeCa(dir, name, cnf) {
    const d = path.join(dir, name);
    fs.mkdirSync(d);
    fs.mkdirSync(path.join(d, 'newcerts'));
    fs.writeFileSync(path.join(d, 'index.txt'), '');
    fs.writeFileSync(path.join(d, 'serial'), name === 'ca' ? '1000\n' : '2000\n');
    fs.writeFileSync(path.join(d, 'openssl.cnf'), config(d, cnf.host));
    ssl(d, ['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'ca.key']);
    ssl(d, ['req', '-x509', '-new', '-key', 'ca.key', '-config', 'openssl.cnf', '-extensions', 'v3_ca', '-days', '3650', '-sha256',
        '-subj', '/CN=Cat Clusters ' + name + ' (test only)', '-out', 'ca.pem']);
    return d;
}

/** A leaf signed by the CA in caDir; cn null: an empty subject (the name only in the SAN). */
function makeLeaf(caDir, name, cn, ext, from, to) {
    ssl(caDir, ['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', name + '.key']);
    ssl(caDir, ['req', '-new', '-key', name + '.key', '-config', 'openssl.cnf', '-subj', cn === null ? '/' : '/CN=' + cn, '-out', name + '.csr']);
    ssl(caDir, ['ca', '-batch', '-config', 'openssl.cnf', '-name', 'test_ca', '-cert', 'ca.pem', '-keyfile', 'ca.key', '-in', name + '.csr',
        '-out', name + '.pem', '-extensions', ext, '-startdate', utc(from), '-enddate', utc(to), '-notext'].concat(cn === null ? ['-policy', 'pol_none'] : []));
    return { cert: fs.readFileSync(path.join(caDir, name + '.pem'), 'utf8'), key: fs.readFileSync(path.join(caDir, name + '.key'), 'utf8') };
}

/** Read a folder written by --out. */
function readDir(dir) {
    const r = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
    const p = { dir, own: false, ca: r('ca.pem') };
    NAMES.forEach((n) => { p[n] = { cert: r(n + '.pem'), key: r(n + '.key') }; });
    OPTIONAL.forEach((n) => { try { p[n] = { cert: r(n + '.pem'), key: r(n + '.key') }; } catch (e) { p[n] = null; } });
    p.otherCa.ca = r('otherCa.ca.pem');
    return p;
}

/** make({ host, now }) -> the PKI, or null when openssl is missing or fails (module.exports.why says why). */
function make(opts) {
    const o = opts || {};
    const host = typeof o.host === 'string' ? o.host : 'rec.test';
    if (process.env.TEST_PKI_DIR) {
        try { return readDir(process.env.TEST_PKI_DIR); } catch (e) { module.exports.why = 'TEST_PKI_DIR unreadable: ' + (e.code || e.message); return null; }
    }
    let dir = null;
    try {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cat-test-pki-'));
        const now = typeof o.now === 'number' ? o.now : Date.now();
        const day = 86400000;
        const ca = makeCa(dir, 'ca', { host });
        const ca2 = makeCa(dir, 'ca2', { host });
        const p = { dir, own: true, ca: fs.readFileSync(path.join(ca, 'ca.pem'), 'utf8') };
        p.ok = makeLeaf(ca, 'ok', host, 'leaf', now - day, now + 30 * day);
        p.wrongName = makeLeaf(ca, 'wrongname', 'other.test', 'leaf_other', now - day, now + 30 * day);
        p.expired = makeLeaf(ca, 'expired', host, 'leaf', Date.UTC(2020, 0, 1), Date.UTC(2021, 0, 1));
        p.future = makeLeaf(ca, 'future', host, 'leaf', now + 5 * 365 * day, now + 6 * 365 * day);
        p.otherCa = makeLeaf(ca2, 'other', host, 'leaf', now - day, now + 30 * day);
        p.otherCa.ca = fs.readFileSync(path.join(ca2, 'ca.pem'), 'utf8');
        try { p.noSubject = makeLeaf(ca, 'nosubject', null, 'leaf', now - day, now + 30 * day); } catch (e) { p.noSubject = null; }
        return p;
    } catch (e) {
        module.exports.why = e && e.code === 'ENOENT' ? 'no openssl' : 'openssl failed: ' + String(e && (e.stderr || e.message) || e).slice(0, 200);
        if (dir) rmrf(dir);
        return null;
    }
}

function cleanup(p) {
    if (p && p.own && p.dir) rmrf(p.dir);
}

/** Write a PKI as plain files (for TEST_PKI_DIR). */
function writeOut(p, out) {
    try { fs.mkdirSync(out); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    fs.writeFileSync(path.join(out, 'ca.pem'), p.ca);
    NAMES.forEach((n) => {
        fs.writeFileSync(path.join(out, n + '.pem'), p[n].cert);
        fs.writeFileSync(path.join(out, n + '.key'), p[n].key, { mode: 0o600 });
    });
    OPTIONAL.forEach((n) => {
        if (!p[n]) return;
        fs.writeFileSync(path.join(out, n + '.pem'), p[n].cert);
        fs.writeFileSync(path.join(out, n + '.key'), p[n].key, { mode: 0o600 });
    });
    fs.writeFileSync(path.join(out, 'otherCa.ca.pem'), p.otherCa.ca);
}

module.exports = { make, cleanup, writeOut, rmrf, why: null };

if (require.main === module) {
    const i = process.argv.indexOf('--out');
    if (i < 0 || !process.argv[i + 1]) { console.log('usage: node tools/lib/test_pki.js --out DIR'); process.exit(2); }
    const p = make({});
    if (!p) { console.log('test_pki: ' + module.exports.why); process.exit(1); }
    writeOut(p, process.argv[i + 1]);
    cleanup(p);
    console.log('test_pki: written to ' + process.argv[i + 1]);
}
