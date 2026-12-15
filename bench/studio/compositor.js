// Drawing what the fake cluster-render holds: the app's own layers composited the way the car does, the backdrop
// (BMW's own cluster or the road behind the windshield) and the car view (what the driver can't see).
// Copied from bench/page.html (compositing 375-412, WebGL 120-214, car view 226-279, backdrops 311-351, events
// 470-500), with its globals turned into parameters: drawView(ctx, target, W, H, t, opt).

export const CLASS_ORDER = { ambient: 0, content: 1, overlay: 2, alert: 3 };

/** What the bench shows now, from the event stream. */
export const bench = {
  scene: [],                 // the layers (server.js sceneMeta)
  images: new Map(),         // layer key -> canvas holding the layer's pixels
  pxAt: new Map(),           // layer key -> performance.now() of its last pixels
  cuts: [],                  // cut-outs: BMW's own picture shows through
  bmw: {},                   // what BMW itself shows under the cut-outs: { popup: [cc numbers], warning }
  geo: null,                 // shared/visible.js geometry from the hello (the HUD's at its size now: the 'hud' event)
  settings: {},              // the app's settings values (c_cameraNotch for the car view)
  targets: { panel: [1920, 720], hud: [800, 480] },
  pixels: 0, pixelCap: 16 * 1048576,
  dirty: true,
};

/* ---------- WebGL for effect layers: the app's real fragment shader ---------- */
const glCanvas = document.createElement('canvas');
const gl = glCanvas.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true, alpha: true });
const VS = 'attribute vec2 a_pos; varying vec2 v_uv; void main(){ v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);  /* top-left, as cluster-render */ gl_Position = vec4(a_pos, 0.0, 1.0); }';
const programs = new Map();   // fs source -> {prog, err}
const shaderErrors = new Set();
let quad = null;
if (gl) {
  quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
} else {
  console.warn('studio: no WebGL, effect layers are not drawn');
}

function compile(fs) {
  if (programs.has(fs)) return programs.get(fs);
  const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const v = mk(gl.VERTEX_SHADER, VS), f = mk(gl.FRAGMENT_SHADER, fs);
  const p = gl.createProgram(); gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
  let entry;
  if (!gl.getShaderParameter(f, gl.COMPILE_STATUS)) entry = { err: 'fragment shader does not compile: ' + gl.getShaderInfoLog(f) };
  else if (!gl.getProgramParameter(p, gl.LINK_STATUS)) entry = { err: 'shader does not link: ' + gl.getProgramInfoLog(p) };
  else entry = { prog: p };
  programs.set(fs, entry);
  return entry;
}

// asset key -> { tex, stamp }: the WebGL texture of an asset's pixels, uploaded again when the canvas changed
const textures = new Map();
function textureOf(key, c) {
  let t = textures.get(key);
  if (!t) { t = { tex: gl.createTexture(), stamp: -1 }; textures.set(key, t); }
  gl.bindTexture(gl.TEXTURE_2D, t.tex);
  if (t.stamp !== (c.stamp || 0)) {
    t.stamp = c.stamp || 0;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  return t.tex;
}
const uniformNotes = new Set();
function noteUniform(l, name, why) {
  const k = l.key + ':' + name + ':' + why;
  if (uniformNotes.has(k)) return;
  uniformNotes.add(k);
  console.warn('bench: layer ' + l.ref + ' uniform ' + name + ': ' + why);
}

/** Runs an effect layer's fragment shader at the layer's size; returns the GL canvas (valid until the next call). */
export function drawEffect(l, t, w, h) {
  if (!gl) return null;
  const e = compile(l.fs);
  if (e.err) {
    if (!shaderErrors.has(l.key)) { shaderErrors.add(l.key); console.warn('bench: layer ' + l.ref + ' ' + e.err); }
    return null;
  }
  glCanvas.width = Math.max(1, w || l.w); glCanvas.height = Math.max(1, h || l.h);
  gl.viewport(0, 0, glCanvas.width, glCanvas.height);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(e.prog);
  const loc = gl.getAttribLocation(e.prog, 'a_pos');
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const n = gl.getProgramParameter(e.prog, gl.ACTIVE_UNIFORMS);
  let unit = 0;
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(e.prog, i);
    if (info.type === gl.SAMPLER_2D) {
      // a sampler reads the asset bound to it (the 'bind' op); its pixels came as an image, R in .r
      const key = l.binds && l.binds[info.name], c = key && bench.images.get(key);
      const u = gl.getUniformLocation(e.prog, info.name);
      if (!c || !u) { if (!c) noteUniform(l, info.name, 'no asset bound'); continue; }
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, textureOf(key, c));
      gl.uniform1i(u, unit++);
      continue;
    }
    // An array uniform is reported as "name[0]" with size > 1; the client sets it by its base name.
    const base = info.name.replace(/\[0\]$/, '');
    const u = gl.getUniformLocation(e.prog, info.name) || gl.getUniformLocation(e.prog, base);
    const uniforms = l.uniforms || {};
    const entry = uniforms[base] || uniforms[info.name];
    let v = entry ? entry.v : null;
    if (info.name === 'u_time' && l.time) v = [t / 1000];
    if (!v || !u) continue;
    const width = { [gl.FLOAT]: 1, [gl.FLOAT_VEC2]: 2, [gl.FLOAT_VEC3]: 3, [gl.FLOAT_VEC4]: 4, [gl.FLOAT_MAT4]: 16 }[info.type];
    if (!width) continue;
    const count = Math.min(info.size, Math.floor(v.length / width));   // whole elements only, up to the shader's array size
    if (count < 1) { noteUniform(l, info.name, v.length + ' numbers do not fill one element of width ' + width); continue; }
    if (entry && entry.v.length > width * info.size) noteUniform(l, info.name, entry.v.length + ' numbers sent, shader holds ' + info.size + ' x ' + width + '; extra ignored');
    const vals = new Float32Array(v.slice(0, count * width));
    if (info.type === gl.FLOAT) gl.uniform1fv(u, vals);
    else if (info.type === gl.FLOAT_VEC2) gl.uniform2fv(u, vals);
    else if (info.type === gl.FLOAT_VEC3) gl.uniform3fv(u, vals);
    else if (info.type === gl.FLOAT_VEC4) gl.uniform4fv(u, vals);
    else if (info.type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(u, false, vals);
  }
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  return glCanvas;
}

/* ---------- the car view ---------- */
function hoodY(x) {
  const H = bench.geo.HOOD;
  if (x <= H[0][0]) return H[0][1];
  for (let i = 1; i < H.length; i++) { const a = H[i - 1], b = H[i]; if (x <= b[0]) return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]); }
  return H[H.length - 1][1];
}
function labelBox(ctx, text, x, y, color, size) {
  const fs = size || 13;
  ctx.font = fs + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const w = ctx.measureText(text).width + 10;
  ctx.fillStyle = 'rgba(0,0,0,.72)'; ctx.fillRect(x, y, w, fs + 6);
  ctx.fillStyle = color; ctx.fillText(text, x + 5, y + fs + 1);
}
const CAR = '#ff8c1a';
/** The parts of the target the driver can't see, drawn over the composited layers. */
function drawCarView(ctx, target, W, H) {
  const geo = bench.geo;
  if (!geo) return;
  if (target === 'panel') {
    // the hood: everything above the curve is hidden (a dark mask), the curve itself in orange
    ctx.beginPath(); ctx.moveTo(0, 0);
    geo.HOOD.forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.lineTo(W, hoodY(W)); ctx.lineTo(W, 0); ctx.closePath();
    ctx.fillStyle = 'rgba(8,8,10,.78)'; ctx.fill();
    ctx.beginPath(); geo.HOOD.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.lineTo(W, hoodY(W));
    ctx.strokeStyle = CAR; ctx.lineWidth = 1.5; ctx.stroke();
    labelBox(ctx, 'капот (выше линии не видно)', 150, 60, CAR, 16);
    // the seat-belt warning light
    const [sx0, sy0, sx1, sy1] = geo.BELT;
    ctx.fillStyle = 'rgba(232,55,44,.55)'; ctx.fillRect(sx0, sy0, sx1 - sx0, sy1 - sy0);
    ctx.strokeStyle = CAR; ctx.strokeRect(sx0 + 0.5, sy0 + 0.5, sx1 - sx0 - 1, sy1 - sy0 - 1);
    labelBox(ctx, 'лампа ремня', sx0 - 10, sy0 - 22, CAR, 14);
    // the driver camera on newer cars: solid while the app's "Leave room for the driver camera" is on
    if (geo.CAMERA) {
      const [cx0, cy0, cx1, cy1] = geo.CAMERA;
      if (bench.settings.c_cameraNotch === true || bench.settings.cameraNotch === true) { ctx.fillStyle = '#000'; ctx.fillRect(cx0, cy0, cx1 - cx0, cy1 - cy0); }
      ctx.setLineDash([5, 4]); ctx.strokeStyle = CAR; ctx.strokeRect(cx0 + 0.5, cy0 + 0.5, cx1 - cx0 - 1, cy1 - cy0 - 1); ctx.setLineDash([]);
      labelBox(ctx, 'камера водителя (новые машины)', cx0 + 4, cy1 + 4, CAR, 14);
    }
  } else if (target === 'hud') {
    // only the window is visible through the windshield; mask the rest. On a HUD of another size (the F40's 480x240)
    // the window and BMW's items are the hello's estimates: «(примерно)»
    const w = geo.HUD_WINDOW;
    const s = Math.max(0.55, W / 800), fs = Math.round(12 * s), lw = Math.max(1, 1.5 * s);
    const approx = geo.HUD_ESTIMATED === true ? ' (примерно)' : '';
    ctx.fillStyle = 'rgba(8,8,10,.78)';
    ctx.fillRect(0, 0, W, w.y); ctx.fillRect(0, w.y + w.h, W, H - w.y - w.h);
    ctx.fillRect(0, w.y, w.x, w.h); ctx.fillRect(w.x + w.w, w.y, W - w.x - w.w, w.h);
    ctx.strokeStyle = CAR; ctx.lineWidth = lw; ctx.strokeRect(w.x + 0.5, w.y + 0.5, w.w - 1, w.h - 1);
    // BMW's own items draw over ours here (its speed, speed-limit sign, gear letter; on the X3 the Sport rev band too)
    const boxes = Array.isArray(geo.HUD_BMW_BOXES) && geo.HUD_BMW_BOXES.length ? geo.HUD_BMW_BOXES
      : geo.HUD_BMW ? [{ id: 'speed', name: 'speed / Sport rev band', box: geo.HUD_BMW }] : [];
    ctx.setLineDash([5 * s, 4 * s]); ctx.strokeStyle = CAR; ctx.lineWidth = lw;
    boxes.forEach((b) => { const [x0, y0, x1, y1] = b.box; ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1); });
    ctx.setLineDash([]);
    boxes.forEach((b) => { const [x0, y0] = b.box; labelBox(ctx, bmwLabel(b), x0 + 4 * s, y0 + 4 * s, CAR, fs); });
    labelBox(ctx, 'видимое окно' + approx, w.x + 2, w.y + w.h - fs - 8, CAR, fs);
  }
}
/** A BMW item's label on the HUD (shared/visible.js HUD_GEOMETRY ids). */
function bmwLabel(b) {
  if (b.id === 'speed' && /Sport/.test(b.name || '')) return 'скорость BMW / полоса Sport';
  return { gear: 'D/M BMW', limit: 'знак BMW', bar: 'полоса BMW', speed: 'скорость BMW' }[b.id] || (b.name || b.id) + ' BMW';
}

/* ---------- backdrops ---------- */
/** The road behind the windshield at the HUD's size W x H: the horizon at 0.45 H, the centre line at W / 2. */
function drawRoad(ctx, night, W, H) {
  const w = W || 800, h = H || 480, s = h / 480;
  const g = ctx.createLinearGradient(0, 0, 0, h);
  if (night) {
    g.addColorStop(0, '#05070b'); g.addColorStop(0.45, '#141a22'); g.addColorStop(0.46, '#0c0d0f'); g.addColorStop(1, '#060607');
  } else {
    g.addColorStop(0, '#2a3340'); g.addColorStop(0.45, '#56606b'); g.addColorStop(0.46, '#2b2d30'); g.addColorStop(1, '#151618');
  }
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = night ? 'rgba(255,255,255,.18)' : 'rgba(255,255,255,.35)'; ctx.lineWidth = 4 * s; ctx.setLineDash([30 * s, 30 * s]);
  ctx.beginPath(); ctx.moveTo(w / 2, Math.round(h * 222 / 480)); ctx.lineTo(w / 2, h); ctx.stroke(); ctx.setLineDash([]);
}
// a rough stand-in for BMW's own cluster: two angular gauges and the map window (416,120 1088x480, from the car photo of Nov 4)
function drawStockCluster(ctx, W, H) {
  const bmw = bench.bmw || {};
  ctx.fillStyle = '#05070a'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#1d3b5c'; ctx.fillRect(416, 120, 1088, 480);
  ctx.strokeStyle = '#2c5a8a'; ctx.lineWidth = 3;
  for (let i = 0; i < 9; i++) { ctx.beginPath(); ctx.moveTo(416 + i * 136, 120); ctx.lineTo(416 + i * 136, 600); ctx.stroke(); }
  ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.font = '28px sans-serif'; ctx.fillText('окно карты BMW', 860, 370);
  [[210, 1], [1710, -1]].forEach(([cx, side]) => {
    ctx.strokeStyle = '#c9ced6'; ctx.lineWidth = 6; ctx.beginPath();
    ctx.moveTo(cx - 120 * side, 60); ctx.lineTo(cx + 60 * side, 60); ctx.lineTo(cx + 150 * side, 360); ctx.lineTo(cx + 60 * side, 640); ctx.lineTo(cx - 120 * side, 640); ctx.stroke();
    ctx.strokeStyle = '#e8372c'; ctx.lineWidth = 18; ctx.beginPath(); ctx.moveTo(cx + 100 * side, 200); ctx.lineTo(cx + 140 * side, 340); ctx.stroke();
  });
  ctx.fillStyle = '#f2c94c'; ctx.beginPath(); ctx.arc(70, 640, 14, 0, 7); ctx.fill();
  ctx.fillStyle = '#e8372c'; ctx.beginPath(); ctx.arc(1850, 640, 14, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.font = '20px sans-serif'; ctx.fillText('лампы', 40, 615); ctx.fillText('лампы', 1820, 615);
  // BMW's own bottom strip (y ~662..720): range, clock, the street, the drive mode, the gear letter, outside temperature.
  // It sits UNDER our layers: a theme drawn over it hides it.
  ctx.fillStyle = 'rgba(235,238,242,.8)'; ctx.font = '30px sans-serif';
  [['310 km', 180], ['16:24', 355], ['ул. Ленина', 860], ['COMFORT', 1180], ['P', 1372], ['+18 °C', 1475]].forEach(([t, x]) => ctx.fillText(t, x, 700));
  // BMW's own Check Control pop-up (where it sat on a G20: x 705..1228, y 601..720) and collision warning, from the
  // manual signals (ccNumbers, wbk): under our layers, seen only through a cut-out, as on the car
  if (bmw.popup && bmw.popup.length) {
    ctx.fillStyle = '#2a2e35'; ctx.fillRect(705, 601, 523, 119);
    ctx.strokeStyle = '#f2c94c'; ctx.lineWidth = 3; ctx.strokeRect(707, 603, 519, 115);
    ctx.fillStyle = '#f2c94c'; ctx.beginPath(); ctx.arc(760, 660, 28, 0, 7); ctx.fill();
    ctx.fillStyle = '#111'; ctx.font = 'bold 36px sans-serif'; ctx.fillText('!', 752, 673);
    ctx.fillStyle = '#eef'; ctx.font = '28px sans-serif'; ctx.fillText('Check Control BMW: ' + bmw.popup.join(', '), 805, 670);
  }
  if (bmw.warning) {
    ctx.fillStyle = '#e8372c'; ctx.beginPath(); ctx.moveTo(960, 230); ctx.lineTo(1060, 420); ctx.lineTo(860, 420); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 90px sans-serif'; ctx.fillText('!', 940, 400);
    ctx.fillStyle = '#e8372c'; ctx.font = 'bold 32px sans-serif'; ctx.fillText('BMW: опасность столкновения', 760, 470);
  }
}
function drawBackdrop(ctx, target, W, H, night) {
  if (target === 'panel') drawStockCluster(ctx, W, H); else drawRoad(ctx, night, W, H);
}
/**
 * A stand-in for the phone's map (Google Maps over CarPlay on an F40, Dec 2026 photos: blue, white streets, a cyan route,
 * the phone's own arrow at about 535,350 of its 1088x480 frame), where cluster-render hosts it: the scene's bmw.map
 * (server.js phoneMap), the frame's part stretched over the rect as on the car. Under every layer. Bench only.
 */
let phoneCanvas = null;
function phoneFrame() {
  if (phoneCanvas) return phoneCanvas;
  const c = document.createElement('canvas'); c.width = 1088; c.height = 480;
  const g = c.getContext('2d');
  g.fillStyle = '#1b8fc0'; g.fillRect(0, 0, 1088, 480);
  g.fillStyle = '#2aa5d4'; g.beginPath(); g.moveTo(560, 0); g.lineTo(1088, 0); g.lineTo(1088, 300); g.lineTo(700, 140); g.closePath(); g.fill();
  g.strokeStyle = 'rgba(235,245,255,.85)'; g.lineCap = 'round';
  [[[-40, 120], [1120, 420]], [[0, 300], [1088, 40]], [[200, 0], [420, 480]], [[760, 0], [640, 480]], [[0, 40], [560, 200]], [[860, 480], [1088, 330]]].forEach((l, i) => {
    g.lineWidth = i < 2 ? 10 : 5; g.beginPath(); g.moveTo(l[0][0], l[0][1]); g.lineTo(l[1][0], l[1][1]); g.stroke();
  });
  g.strokeStyle = '#33e6ff'; g.lineWidth = 14; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(535, 480); g.lineTo(535, 350); g.lineTo(548, 230); g.lineTo(700, 140); g.lineTo(900, 60); g.stroke();
  g.fillStyle = 'rgba(255,255,255,.7)'; g.font = '20px sans-serif'; g.fillText('телефон · 1088x480', 820, 460);
  g.fillStyle = '#ffffff'; g.beginPath(); g.arc(535, 350, 26, 0, 7); g.fill();
  g.fillStyle = '#1a73e8'; g.beginPath(); g.moveTo(535, 328); g.lineTo(552, 366); g.lineTo(535, 356); g.lineTo(518, 366); g.closePath(); g.fill();
  phoneCanvas = c;
  return c;
}
function drawPhoneMap(ctx, target) {
  const m = bench.bmw && bench.bmw.map;
  if (!m || target !== 'panel' || m.into !== 'panel') return;
  ctx.drawImage(phoneFrame(), m.src_x, m.src_y, m.src_w, m.src_h, m.x, m.y, m.w, m.h);
}

/** The layers of one target in the order cluster-render draws them (a layer over the cap, state waiting, never). */
export function layersOf(target) {
  const hud = bench.scene.filter((l) => l.target === target && l.visible && l.state !== 'waiting' && l.kind !== 'asset')
    .sort((a, b) => (CLASS_ORDER[a.class] - CLASS_ORDER[b.class]) || (a.z - b.z));
  let start = 0;
  hud.forEach((l, i) => { if (l.exclusive) start = i; });
  return hud.slice(start);
}

/**
 * Draws one target on ctx: the backdrop, the layers, the cut-outs, the car view.
 * opt: { backdrop: true, car: true, night: false }.
 */
export function drawView(ctx, target, W, H, t, opt) {
  const o = opt || {};
  const backdrop = o.backdrop !== false, car = o.car !== false;
  ctx.clearRect(0, 0, W, H);
  if (backdrop) drawBackdrop(ctx, target, W, H, o.night);
  drawPhoneMap(ctx, target);
  layersOf(target).forEach((l) => {
    ctx.globalAlpha = l.opacity === undefined ? 1 : l.opacity;
    // cluster-render's scale and rotation about the layer's pivot (px, py from its top-left; default its centre)
    const sx = l.sx === undefined ? 1 : l.sx, sy = l.sy === undefined ? 1 : l.sy, rot = l.rotate || 0;
    if (sx !== 1 || sy !== 1 || rot) {
      const pvx = l.x + (l.px === undefined ? l.w / 2 : l.px), pvy = l.y + (l.py === undefined ? l.h / 2 : l.py);
      ctx.save(); ctx.translate(pvx, pvy); ctx.rotate(rot * Math.PI / 180); ctx.scale(sx, sy); ctx.translate(-pvx, -pvy);
    }
    if (l.kind === 'image') { const c = bench.images.get(l.key); if (c) ctx.drawImage(c, l.x, l.y, l.w, l.h); }
    else if (l.kind === 'effect') { const c = drawEffect(l, t); if (c) ctx.drawImage(c, l.x, l.y, l.w, l.h); }
    if (sx !== 1 || sy !== 1 || rot) ctx.restore();
    ctx.globalAlpha = 1;
  });
  // cut-outs: no layer draws inside them, BMW's own picture (the backdrop) shows there
  bench.cuts.filter((c) => c.target === target).forEach((c) => {
    ctx.save(); ctx.beginPath(); ctx.rect(c.x, c.y, c.w, c.h); ctx.clip(); ctx.clearRect(c.x, c.y, c.w, c.h);
    if (backdrop) drawBackdrop(ctx, target, W, H, o.night);
    ctx.restore();
  });
  if (car) drawCarView(ctx, target, W, H);
}

/** Whether a redraw is needed every frame (an effect animated by u_time). */
export function animated() {
  return bench.scene.some((l) => l.kind === 'effect' && l.time && l.visible);
}

/* ---------- the event stream's drawing messages ---------- */
export function onHello(m) {
  bench.geo = m.geometry || bench.geo;
  if (m.targets) bench.targets = Object.assign({}, bench.targets, m.targets);
  if (m.pixelCap !== undefined) bench.pixelCap = m.pixelCap;
  bench.dirty = true;
}
/** The HUD's size (BENCH_HUD, or the header's switch): its target size and the geometry at that size. */
export function onHud(m) {
  if (m.geometry) bench.geo = m.geometry;
  if (m.targets) bench.targets = Object.assign({}, bench.targets, m.targets);
  else if (Array.isArray(m.size)) bench.targets = Object.assign({}, bench.targets, { hud: m.size });
  bench.dirty = true;
}
/** The HUD's size now: { size: [w, h], key: 'WxH', estimated, design: whether it is the 800x480 the layouts are made for }. */
export function hudSize() {
  const s = bench.targets.hud || [800, 480];
  return { size: s, key: s[0] + 'x' + s[1], estimated: !!(bench.geo && bench.geo.HUD_ESTIMATED), design: s[0] === 800 && s[1] === 480 };
}
export function onScene(m) {
  bench.scene = m.layers || [];
  bench.cuts = m.cuts || [];
  bench.bmw = m.bmw || {};
  if (m.pixels !== undefined) bench.pixels = m.pixels;
  const keys = new Set(bench.scene.map((l) => l.key));
  Array.from(bench.images.keys()).forEach((k) => {
    if (keys.has(k)) return;
    bench.images.delete(k); bench.pxAt.delete(k);
    const tx = textures.get(k);
    if (tx && gl) { gl.deleteTexture(tx.tex); textures.delete(k); }
  });
  bench.dirty = true;
}
/** A rect of an image layer changed: fetch its bytes into the layer's canvas. */
export function onPx(m) {
  let c = bench.images.get(m.key);
  if (!c) { c = document.createElement('canvas'); bench.images.set(m.key, c); }
  if (c.width !== m.iw || c.height !== m.ih) { c.width = m.iw; c.height = m.ih; }
  fetch('/px?key=' + encodeURIComponent(m.key) + '&x=' + m.x + '&y=' + m.y + '&w=' + m.w + '&h=' + m.h, { cache: 'no-store' })
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((buf) => {
      if (!buf || bench.images.get(m.key) !== c) return;
      c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(buf), m.w, m.h), m.x, m.y);
      c.stamp = (c.stamp || 0) + 1;
      bench.pxAt.set(m.key, performance.now());
      bench.dirty = true;
    }).catch(() => {});
}

/**
 * The scene layer showing a report entry (a sheet, an own image layer or an effect): API.md §8. Every connection of
 * one engine sends the same hello name and refs restart at 1 per connection, so the rect decides.
 */
export function findLayer(report, ref, x, y, w, h) {
  const p = report.place || { x: 0, y: 0 };
  const px = p.x || 0, py = p.y || 0;
  return bench.scene.find((l) => l.app === report.app && l.target === report.target && l.ref === ref
    && l.w === w && l.h === h && l.x === x + px && l.y === y + py) || null;
}

/**
 * A picture of one widget as it is drawn now, cut from its own layer's pixels (a sheet member: its rect in the sheet;
 * an own image layer: the whole image; an effect: one run of its shader). Returns { canvas, layer } or null.
 */
export function cutWidget(report, rw, t) {
  if (!report || !rw) return null;
  let layer, sx, sy;
  if (rw.sheet >= 0 && report.sheets && report.sheets[rw.sheet]) {
    const s = report.sheets[rw.sheet];
    layer = findLayer(report, s.ref, s.x, s.y, s.w, s.h);
    sx = rw.x - s.x; sy = rw.y - s.y;
  } else {
    layer = findLayer(report, rw.ref, rw.x, rw.y, rw.w, rw.h);
    sx = 0; sy = 0;
  }
  if (!layer) return null;
  const out = document.createElement('canvas');
  out.width = Math.max(1, rw.w); out.height = Math.max(1, rw.h);
  const g = out.getContext('2d');
  if (layer.kind === 'image') {
    const c = bench.images.get(layer.key);
    if (!c) return null;
    if (rw.sheet >= 0) g.drawImage(c, sx, sy, rw.w, rw.h, 0, 0, rw.w, rw.h);
    else g.drawImage(c, 0, 0, rw.w, rw.h);
  } else if (layer.kind === 'effect') {
    const c = drawEffect(layer, t || performance.now());
    if (!c) return null;
    g.drawImage(c, 0, 0, rw.w, rw.h);
  } else return null;
  return { canvas: out, layer };
}
