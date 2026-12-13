'use strict';
/**
 * The layout pictures (apps/cat_clusters/<target>/previews/<name>.json, tools/previews.py: { big, small[, full]:
 * { w, h, z } }, z = base64 of the zlib-deflated RGBA rows) as PNG files for the studio's gallery <img>.
 * A plain PNG writer: IHDR (8-bit RGBA), one IDAT, IEND, CRC32 from its own table. Bench only.
 */
const zlib = require('zlib');

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
}

/** A PNG of w x h RGBA pixels (a Buffer of w*h*4 bytes). */
function encode(w, h, rgba) {
    if (!(w > 0 && h > 0) || rgba.length !== w * h * 4) throw new Error('png: ' + rgba.length + ' bytes is not ' + w + 'x' + h + ' RGBA');
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;      // bit depth
    ihdr[9] = 6;      // colour type: RGBA
    ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;   // compression, filter, interlace
    const stride = w * 4 + 1, raw = Buffer.alloc(stride * h);
    for (let y = 0; y < h; y++) {
        raw[y * stride] = 0;                    // filter: none
        rgba.copy(raw, y * stride + 1, y * w * 4, (y + 1) * w * 4);
    }
    return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** One picture of a preview file ({ w, h, z }) as PNG bytes. */
function fromPreview(p) {
    if (!p || !(p.w > 0) || !(p.h > 0) || typeof p.z !== 'string') throw new Error('png: not a picture');
    return encode(p.w, p.h, zlib.inflateSync(Buffer.from(p.z, 'base64')));
}

module.exports = { encode, fromPreview, crc32 };
