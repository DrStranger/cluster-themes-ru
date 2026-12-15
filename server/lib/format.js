'use strict';
/**
 * format.js - the segment format the car writes: shared/rec_format.js, the very file the car runs (one contract, never
 * written twice). In the repo it is ../../shared/rec_format.js from here; the image keeps the same layout
 * (/app/server/lib, /app/shared/rec_format.js: server/Dockerfile copies both from the repo root).
 */
const path = require('path');

let F;
try {
    F = require(path.join(__dirname, '..', '..', 'shared', 'rec_format.js'));
} catch (e) {
    const err = new Error('shared/rec_format.js is missing next to server/: build from the repo root (docker compose -f server/compose.yaml up -d --build)');
    err.code = 'config';
    throw err;
}

module.exports = F;
