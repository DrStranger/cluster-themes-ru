'use strict';
/**
 * previews.js - the theme pictures the settings page shows (page.js). Made on the bench by
 * tools/previews.py into <target>/previews/<layout>.json (panel/ for the cluster: { big, small }; hud/ for the HUD:
 * { big, small, full }: w, h, z = base64 of the deflated RGBA rows), packed with the rest of that folder by the
 * build. The two folders have pictures of the same name (track, sport...) of different layouts, so a picture is
 * asked for with its target. Each one is inflated on first use and handed to
 * the kit as a pixel image (record.js setImage): the renderer gets it once as a pixmap (renderd.js).
 */
const zlib = require('zlib');
const hudData = require('./hud_data');
const rec = require('./kit/record');

const BASE = 0x48500000;            // our image ids ('HP' + n): clear of the kit's own; one count for both targets
const cache = Object.create(null);
let next = 0;

/** { id, w, h } of `target`'s ('panel' or 'hud') layout `name`'s picture ('big', 'small', 'full'), or null when there is none. */
function get(name, size, target) {
    const dir = hudData.dirOf(target);
    const key = dir + ':' + name + ':' + size;
    if (cache[key] !== undefined) return cache[key];
    let out = null;
    try {
        const p = (hudData.of(dir).json('previews/' + name + '.json') || {})[size];
        if (p && p.z) {
            const px = zlib.inflateSync(Buffer.from(p.z, 'base64'));
            if (px.length === p.w * p.h * 4) {
                const id = BASE + next++;
                rec.setImage(id, p.w, p.h, px);
                out = { id, w: p.w, h: p.h };
            }
        }
    } catch (e) { out = null; }
    cache[key] = out;
    return out;
}

module.exports = { get };
