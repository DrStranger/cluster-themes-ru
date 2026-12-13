'use strict';
/**
 * The driver's own layouts on the bench (bench/studio/API.md §3, §5): my_*.json in each engine's data folder
 * (bench/.data/cat_clusters/<panel|hud>/layouts/, where the engine itself loads overrides from) and a copy of every
 * save under bench/.data/cat_clusters/history/<target>/<name>/. Writes go only there, under names /^my_[a-z0-9_]+$/,
 * atomically (a temp file in history/, then a rename), never through a symlink. Nothing under apps/, shared/, kit/
 * or tools/ is ever written. Bench only.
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

    /** The my_* files of a target, newest first: [{ name, title, base, preview, mtime }]. */
    function mine(target) {
        let files = [];
        try { files = fs.readdirSync(dir(target)); } catch (e) { return []; }
        const out = [];
        files.forEach((f) => {
            const m = /^(my_[a-z0-9_]{1,40})\.json$/.exec(f);
            if (!m) return;
            const file = path.join(dir(target), f);
            if (!isFile(file)) return;
            let j = null;
            try { j = readJson(file); } catch (e) { /* a broken file still shows, by its name */ }
            const st = j && j._studio && typeof j._studio === 'object' ? j._studio : {};
            const base = typeof st.base === 'string' && sec.isReadName(st.base) ? st.base : null;
            out.push({ name: m[1], title: typeof st.title === 'string' && st.title ? st.title : (j && typeof j.name === 'string' && j.name) || m[1],
                base, preview: base && res.hasPreview(target, base) ? '/api/preview/' + target + '/' + base + '.png' : null,
                mtime: Math.round(res.mtime(file)) });
        });
        return out.sort((a, b) => b.mtime - a.mtime);
    }

    /** A non-my_ file of that name in the data folder overrides the built-in one (make_track.py --bench). */
    function overridden(target, name) { return !/^my_/.test(name) && isFile(path.join(dir(target), name + '.json')); }

    /** { kind: 'mine' | 'override' | 'builtin', layout } or null. A broken file throws. */
    function read(target, name) {
        if (!sec.isTarget(target) || !sec.isReadName(name)) return null;
        const own = path.join(dir(target), name + '.json');
        if (/^my_/.test(name)) return isFile(own) ? { kind: 'mine', layout: readJson(own) } : null;
        if (isFile(own)) return { kind: 'override', layout: readJson(own) };
        const b = res.builtinLayout(target, name);
        return b ? { kind: 'builtin', layout: JSON.parse(JSON.stringify(b)) } : null;
    }

    function exists(target, name) { return sec.isWriteName(name) && isFile(path.join(dir(target), name + '.json')); }

    /** The name a copy of `from` gets: my_<from>, else my_<from>_2, _3... (the suffix also goes into the title). */
    function copyName(target, from) {
        const stem = ('my_' + from).slice(0, 43);
        for (let i = 1; i < 1000; i++) {
            const name = i === 1 ? stem : stem.slice(0, 43 - String(i).length - 1) + '_' + i;
            if (!sec.isWriteName(name)) continue;
            if (!fs.existsSync(path.join(dir(target), name + '.json'))) return { name, n: i };
        }
        throw new Error('no free name for a copy of ' + from);
    }

    function stamp(d) {
        const p = (n, k) => String(n).padStart(k || 2, '0');
        return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '-' + p(d.getMilliseconds(), 3);
    }

    /**
     * Writes my_<name>.json into the engine's layouts folder and a copy into history. engineDir: the folder the engine
     * itself reports (engineUp / the save reply), which must be this one. Returns { file, history } (absolute).
     * Throws { code, message } on a refusal.
     */
    function write(target, name, layout, engineDir) {
        const refuse = (message) => { const e = new Error(message); e.code = 'bad_request'; throw e; };
        if (!sec.isTarget(target)) refuse('Неизвестный дисплей');
        if (!sec.isWriteName(name)) refuse('Имя файла: my_ и дальше латинские буквы, цифры и _');
        const base = dir(target);
        if (!engineDir || path.resolve(engineDir) !== base) refuse('Папка тем движка (' + engineDir + ') не та, что у стенда (' + base + ')');
        const file = path.join(base, name + '.json');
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
        const hdir = path.join(historyRoot, target, name);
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

    return { dir, historyRoot, mine, overridden, read, exists, copyName, write, stamp };
}

module.exports = { make, MAX_LAYOUT };
