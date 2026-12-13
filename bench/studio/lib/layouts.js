'use strict';
/**
 * The driver's own layouts on the bench (bench/studio/API.md §3, §5): my_*.json in each engine's data folder
 * (bench/.data/cat_clusters/<panel|hud>/layouts/, where the engine itself loads overrides from) and a copy of every
 * save under bench/.data/cat_clusters/history/<target>/<name>/. Writes go only there, under names /^my_[a-z0-9_]+$/,
 * atomically (a temp file in history/, then a rename), never through a symlink. Nothing under apps/, shared/, kit/
 * or tools/ is ever written. Bench only.
 *
 * A HUD of another size than the design's 800x480 (the F40's 480x240, docs/F_SERIES_HUD.md) has layouts of its own,
 * "<name>@<WxH>.json" next to the plain ones (built-in, overrides and my_*): `key` below is that 'WxH', or null for
 * the design size. A my_ name with both files is one theme (listed once, with `sizes`).
 */
const fs = require('fs');
const path = require('path');
const sec = require('./security');

const MAX_LAYOUT = 1024 * 1024;

function make(dataDir, res) {
    const historyRoot = path.join(dataDir, 'history');
    const dir = (target) => path.join(dataDir, target, 'layouts');

    function readJson(f) { return JSON.parse(fs.readFileSync(f, 'utf8')); }
    function isFile(f) { try { return fs.lstatSync(f).isFile(); } catch (e) { return false; } }
    const KEY = /^\d{2,4}x\d{2,4}$/;
    const stem = (name, key) => name + (key ? '@' + key : '');        // a file's name without .json
    const designKey = (target) => (target === 'panel' ? '1920x720' : '800x480');
    const ownFile = (target, name, key) => path.join(dir(target), stem(name, key) + '.json');

    /**
     * The my_* themes of a target, newest first: [{ name, title, base, preview, mtime, sizes, sized, source }]. A name
     * with a plain file and "@<WxH>" files is one entry; `sizes` lists its files' sizes ('800x480' for the plain one).
     * key: the HUD's size now when it is not the design's (null otherwise). Listed: an entry with a file for that size
     * (`sized`, drawn as it is) or a design file (drawn fitted); title and base from the file for the size now, else
     * the design one.
     */
    function mine(target, key) {
        let files = [];
        try { files = fs.readdirSync(dir(target)); } catch (e) { return []; }
        const by = new Map();
        files.forEach((f) => {
            const m = /^(my_[a-z0-9_]{1,40})(?:@(\d{2,4}x\d{2,4}))?\.json$/.exec(f);
            if (!m) return;
            const file = path.join(dir(target), f);
            if (!isFile(file)) return;
            const e = by.get(m[1]) || { name: m[1], files: {} };
            e.files[m[2] || designKey(target)] = file;
            by.set(m[1], e);
        });
        const out = [];
        by.forEach((e) => {
            const sizes = Object.keys(e.files).sort((a, b) => (a === designKey(target) ? -1 : b === designKey(target) ? 1 : a.localeCompare(b)));
            const sized = !!key && !!e.files[key];
            const file = sized ? e.files[key] : e.files[designKey(target)];
            if (!file) return;                       // only files for other sizes: nothing to draw now
            let j = null;
            try { j = readJson(file); } catch (e2) { /* a broken file still shows, by its name */ }
            const st = j && j._studio && typeof j._studio === 'object' ? j._studio : {};
            const base = typeof st.base === 'string' && sec.isReadName(st.base) ? st.base : null;
            const pic = base ? res.previewName(target, base, key) : null;
            out.push({ name: e.name, title: typeof st.title === 'string' && st.title ? st.title : (j && typeof j.name === 'string' && j.name) || e.name,
                base, preview: pic ? '/api/preview/' + target + '/' + pic + '.png' : null,
                mtime: Math.round(Math.max.apply(null, Object.keys(e.files).map((k) => res.mtime(e.files[k])))),
                sizes, sized, source: !key ? 'design' : sized ? 'hand' : 'fit' });
        });
        return out.sort((a, b) => b.mtime - a.mtime);
    }

    /**
     * A non-my_ file of that name in the data folder overrides the built-in one (make_track.py --bench). At another
     * size (key) its "@<key>" file does; the plain one reaches that HUD only when no "@<key>" file exists anywhere
     * (the engine fits it then).
     */
    function overridden(target, name, key) {
        if (/^my_/.test(name)) return false;
        if (!key) return isFile(ownFile(target, name));
        if (isFile(ownFile(target, name, key))) return true;
        return !res.builtinLayout(target, stem(name, key)) && isFile(ownFile(target, name));
    }

    /** { kind: 'mine' | 'override' | 'builtin', layout } or null. A broken file throws. */
    function read(target, name) {
        if (!sec.isTarget(target) || !sec.isReadName(name)) return null;
        const own = ownFile(target, name);
        if (/^my_/.test(name)) return isFile(own) ? { kind: 'mine', layout: readJson(own) } : null;
        if (isFile(own)) return { kind: 'override', layout: readJson(own) };
        const b = res.builtinLayout(target, name);
        return b ? { kind: 'builtin', layout: JSON.parse(JSON.stringify(b)) } : null;
    }

    /**
     * The "@<key>" layout of a name, as the engine looks for it (data folder first, then the built-in):
     * { kind: 'mine' | 'override' | 'builtin', layout, file: '<name>@<key>.json' } or null. A broken file throws.
     */
    function readSized(target, name, key) {
        if (!sec.isTarget(target) || !sec.isReadName(name) || !KEY.test(String(key))) return null;
        const own = ownFile(target, name, key);
        if (isFile(own)) return { kind: /^my_/.test(name) ? 'mine' : 'override', layout: readJson(own), file: stem(name, key) + '.json' };
        if (/^my_/.test(name)) return null;
        const b = res.builtinLayout(target, stem(name, key));
        return b ? { kind: 'builtin', layout: JSON.parse(JSON.stringify(b)), file: stem(name, key) + '.json' } : null;
    }
    /** Whether a name has an "@<key>" layout (in the data folder or built in). */
    function hasSized(target, name, key) {
        return !!key && sec.isReadName(name) && (isFile(ownFile(target, name, key)) || (!/^my_/.test(name) && !!res.builtinLayout(target, stem(name, key))));
    }

    /** A my_ file: the plain one (key null) or the "@<key>" one. */
    function exists(target, name, key) { return sec.isWriteName(name) && (!key || KEY.test(String(key))) && isFile(ownFile(target, name, key)); }
    /** A my_ theme the engine can draw on a HUD of `key` (null: the design size): a file for that size, or a design file. */
    function existsFor(target, name, key) { return exists(target, name, null) || (!!key && exists(target, name, key)); }

    /**
     * The name a copy of `from` gets: my_<from>, else my_<from>_2, _3... (the suffix also goes into the title). At another
     * size (key) a name is taken when its "@<key>" file exists: my_track@480x240.json may join a my_track.json.
     */
    function copyName(target, from, key) {
        const base = ('my_' + from).slice(0, 43);
        for (let i = 1; i < 1000; i++) {
            const name = i === 1 ? base : base.slice(0, 43 - String(i).length - 1) + '_' + i;
            if (!sec.isWriteName(name)) continue;
            if (!fs.existsSync(ownFile(target, name, key || null))) return { name, n: i };
        }
        throw new Error('no free name for a copy of ' + from);
    }

    function stamp(d) {
        const p = (n, k) => String(n).padStart(k || 2, '0');
        return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '-' + p(d.getMilliseconds(), 3);
    }

    /**
     * Writes my_<name>.json (with key: my_<name>@<key>.json) into the engine's layouts folder and a copy into history
     * (history/<target>/<name>[@<key>]/). engineDir: the folder the engine itself reports (engineUp / the save reply),
     * which must be this one. Returns { file, history } (absolute). Throws { code, message } on a refusal.
     */
    function write(target, name, layout, engineDir, key) {
        const refuse = (message) => { const e = new Error(message); e.code = 'bad_request'; throw e; };
        if (!sec.isTarget(target)) refuse('Неизвестный дисплей');
        if (!sec.isWriteName(name)) refuse('Имя файла: my_ и дальше латинские буквы, цифры и _');
        if (key && !KEY.test(String(key))) refuse('Неверный размер HUD');
        const base = dir(target);
        if (!engineDir || path.resolve(engineDir) !== base) refuse('Папка тем движка (' + engineDir + ') не та, что у стенда (' + base + ')');
        const file = path.join(base, stem(name, key) + '.json');
        if (path.dirname(file) !== base) refuse('Плохое имя файла');
        const bytes = JSON.stringify(layout, null, 2) + '\n';
        if (Buffer.byteLength(bytes) > MAX_LAYOUT) refuse('Тема больше 1 МиБ');
        let had = false;
        try {
            const st = fs.lstatSync(file);
            if (st.isSymbolicLink()) refuse('На месте файла темы ссылка: не пишу через неё');
            if (!st.isFile()) refuse('На месте файла темы не файл');
            had = true;
        } catch (e) { if (e.code === 'bad_request') throw e; }
        fs.mkdirSync(base, { recursive: true });
        fs.mkdirSync(historyRoot, { recursive: true });
        const hdir = path.join(historyRoot, target, stem(name, key));
        const real = fs.realpathSync(historyRoot), realData = fs.realpathSync(dataDir);
        if (real !== path.join(realData, 'history')) refuse('Папка истории ведёт за пределы данных стенда');
        const when = stamp(new Date());
        const firstSave = !fs.existsSync(hdir);
        fs.mkdirSync(hdir, { recursive: true });
        // a hand-made file overwritten for the first time: keep what was there
        if (had && firstSave) fs.copyFileSync(file, path.join(hdir, when + '-before.json'));
        const tmp = path.join(historyRoot, '.tmp-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.json');
        fs.writeFileSync(tmp, bytes, { mode: 0o644 });
        try { fs.renameSync(tmp, file); } catch (e) { try { fs.unlinkSync(tmp); } catch (x) { /* gone */ } throw e; }
        const hist = path.join(hdir, when + '.json');
        fs.writeFileSync(hist, bytes, { mode: 0o644 });
        return { file, history: hist };
    }

    return { dir, historyRoot, mine, overridden, read, readSized, hasSized, exists, existsFor, copyName, write, stamp, designKey };
}

module.exports = { make, MAX_LAYOUT };
