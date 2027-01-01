// Ritaglio automatico della copertina: trova i 4 angoli, li affina sui bordi, raddrizza e comprime.
// Gli angoli ("quad") sono sempre [altoSx, altoDx, bassoDx, bassoSx], ognuno [x,y] da 0 a 1.
const Crop = (() => {
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  const shrink = (src, max) => {
    const k = Math.min(1, max / Math.max(src.width, src.height)), c = mk(src.width * k, src.height * k), g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height); return c;
  };
  // HEIC/HEIF (iPhone e alcuni Android): il browser non li apre, serve un decodificatore, scaricato solo al primo uso
  let heic;
  const isHeic = async b => { const t = new TextDecoder('latin1').decode(await b.slice(0, 64).arrayBuffer()); return t.slice(4, 8) === 'ftyp' && /hei[cfmsx]|hev[cmsx]|mif1|msf1/.test(t.slice(8)) && !/avi[fs]/.test(t.slice(8)); };
  const heicLib = () => heic ||= new Promise((ok, no) => { const s = document.createElement('script'); s.crossOrigin = 'anonymous'; s.src = 'https://cdn.jsdelivr.net/npm/heic-to@1.6.7/dist/iife/heic-to.js'; s.onload = () => ok(self.HeicTo); s.onerror = () => { heic = null; s.remove(); no({ code: 'offline' }); }; document.head.append(s); });
  async function load(blob, max) {
    let img;
    if (await isHeic(blob)) try { img = await createImageBitmap(blob); } catch { const dec = await heicLib(); img = await dec({ blob, type: 'bitmap' }); }
    else try { img = await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
    catch { // alcuni formati passano solo da <img>
      const u = URL.createObjectURL(blob);
      try { img = new Image(); img.src = u; await img.decode(); } finally { setTimeout(() => URL.revokeObjectURL(u), 3000); }
      const c = mk(img.naturalWidth, img.naturalHeight); c.getContext('2d').drawImage(img, 0, 0); img = c;
    }
    const c = shrink(img, max); img.close?.(); return c;
  }
  const area = q => Math.abs(q.reduce((s, p, i) => { const n = q[(i + 1) % 4]; return s + p[0] * n[1] - n[0] * p[1]; }, 0)) / 2;
  function valid(q) {
    if (!Array.isArray(q) || q.length !== 4 || !q.every(p => Array.isArray(p) && p.length === 2 && p.every(v => Number.isFinite(v) && v > -.1 && v < 1.1))) return false;
    let s = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4], z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (!z || (s && Math.sign(z) !== s)) return false; s = Math.sign(z);
    }
    return s > 0 && area(q) > .04;
  }
  // Stima senza AI: tutto cio' che ha un colore diverso dal bordo della foto.
  function detect(src) {
    const c = shrink(src, 240), W = c.width, H = c.height, d = c.getContext('2d').getImageData(0, 0, W, H).data, m = Math.max(2, Math.round(Math.min(W, H) * .03));
    const px = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < m || y < m || x >= W - m || y >= H - m) { const i = (y * W + x) * 4; px.push([d[i], d[i + 1], d[i + 2]]); }
    px.sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2]);
    let cen = [.15, .5, .85].map(f => px[Math.floor(px.length * f)].slice());
    const near = (r, g, b) => { let k = 0, best = 1e9; for (let j = 0; j < 3; j++) { const e = (r - cen[j][0]) ** 2 + (g - cen[j][1]) ** 2 + (b - cen[j][2]) ** 2; if (e < best) { best = e; k = j; } } return [k, Math.sqrt(best)]; };
    for (let t = 0; t < 6; t++) { const s = cen.map(() => [0, 0, 0, 0]); for (const p of px) { const k = near(...p)[0]; s[k][0] += p[0]; s[k][1] += p[1]; s[k][2] += p[2]; s[k][3]++; } cen = cen.map((o, k) => s[k][3] ? s[k].slice(0, 3).map(v => v / s[k][3]) : o); }
    const spread = px.map(p => near(...p)[1]).sort((a, b) => a - b)[Math.floor(px.length * .9)], T = Math.max(26, spread * 1.35);
    // riempimento dello sfondo partendo dai bordi
    const bg = new Uint8Array(W * H), st = [], push = (x, y) => { const i = y * W + x; if (bg[i]) return; if (near(d[i * 4], d[i * 4 + 1], d[i * 4 + 2])[1] < T) { bg[i] = 1; st.push(i); } };
    for (let x = 0; x < W; x++) { push(x, 0); push(x, H - 1); } for (let y = 0; y < H; y++) { push(0, y); push(W - 1, y); }
    while (st.length) { const i = st.pop(), x = i % W, y = (i - x) / W; if (x) push(x - 1, y); if (x < W - 1) push(x + 1, y); if (y) push(x, y - 1); if (y < H - 1) push(x, y + 1); }
    // erosione leggera, poi la macchia piu' grande
    const fg = new Uint8Array(W * H); for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; fg[i] = !bg[i] && !bg[i - 1] && !bg[i + 1] && !bg[i - W] && !bg[i + W]; }
    let best = []; for (let i = 0; i < fg.length; i++) if (fg[i]) { const comp = [i]; fg[i] = 0; for (let k = 0; k < comp.length; k++) for (const n of [comp[k] - 1, comp[k] + 1, comp[k] - W, comp[k] + W]) if (fg[n]) { fg[n] = 0; comp.push(n); } if (comp.length > best.length) best = comp; }
    if (best.length < W * H * .1) return null;
    const ex = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { let m = -1e9, r; for (const i of best) { const x = i % W, y = (i - x) / W, v = a * x + b * y; if (v > m) { m = v; r = [x, y]; } } return [(r[0] + .5 + a) / W, (r[1] + .5 + b) / H]; });
    const fill = best.length / (area(ex) * W * H);
    return valid(ex) && area(ex) < .97 && fill > .8 && fill < 1.25 ? ex : null;
  }
  // Sposta ogni lato, di poco, dove il contrasto e' piu' netto lungo tutta la linea.
  function refine(src, quad, range = .035) {
    const c = shrink(src, 640), W = c.width, H = c.height, d = c.getContext('2d').getImageData(0, 0, W, H).data, R = Math.round(Math.hypot(W, H) * range);
    const q = quad.map(([x, y]) => [x * W, y * H]), N = 44, lines = []; let total = 0;
    for (let s = 0; s < 4; s++) {
      const a = q[s], b = q[(s + 1) % 4], L = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = (b[1] - a[1]) / L, ny = -(b[0] - a[0]) / L; // verso l'esterno
      const at = (x, y) => { x = x < 0 ? 0 : x > W - 1 ? W - 1 : x | 0; y = y < 0 ? 0 : y > H - 1 ? H - 1 : y | 0; return (y * W + x) * 4; };
      // contrasto per ogni punto lungo il lato e per ogni spostamento
      const M = 2 * R + 1, E = new Float32Array(N * M);
      for (let k = 0; k < N; k++) { const t = .04 + .92 * k / (N - 1), x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t; for (let o = -R; o <= R; o++) { const i = at(x + nx * (o + 2), y + ny * (o + 2)), j = at(x + nx * (o - 2), y + ny * (o - 2)); E[k * M + o + R] = Math.min(70, Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2])); } }
      let best = -1, oa = 0, ob = 0;
      for (let u = -R; u <= R; u++) for (let v = -R; v <= R; v++) { let z = 0; for (let k = 0; k < N; k++) { const t = .04 + .92 * k / (N - 1); z += E[k * M + Math.round(u + (v - u) * t) + R]; } z = z / N - 7 * (Math.abs(u) + Math.abs(v)) / (2 * R); if (z > best) { best = z; oa = u; ob = v; } }
      if (best < 9) { oa = ob = 0; best = 0; } total += best;
      lines.push([a[0] + nx * oa, a[1] + ny * oa, b[0] + nx * ob, b[1] + ny * ob]);
    }
    const X = (l, m) => { const [a, b, e, f] = l, [g, h, i, j] = m, D = (a - e) * (h - j) - (b - f) * (g - i); if (Math.abs(D) < 1e-6) return null; const p = a * f - b * e, r = g * j - h * i; return [(p * (g - i) - (a - e) * r) / D / W, (p * (h - j) - (b - f) * r) / D / H]; };
    const out = [0, 1, 2, 3].map(i => X(lines[(i + 3) % 4], lines[i]));
    return out.every(Boolean) && valid(out) ? { quad: out, score: total / 4 } : { quad, score: 0 };
  }
  // Cerca i quattro bordi del libro come linee nette, scegliendo la combinazione con proporzioni da libro.
  const K = { edge: .8, border: 51, aspect: 33, size: 41, tilt: 22.5 }; // pesi tarati su 200 foto vere
  function lines(src) {
    const c = shrink(src, 210), W = c.width, H = c.height, d = c.getContext('2d').getImageData(0, 0, W, H).data, gx = new Float32Array(W * H), gy = new Float32Array(W * H);
    const df = (i, j) => Math.min(80, Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (x > 0 && x < W - 1) gx[i] = df((i - 1) * 4, (i + 1) * 4); if (y > 0 && y < H - 1) gy[i] = df((i - W) * 4, (i + W) * 4); }
    const seg = (g, a, b) => { const n = Math.max(8, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2)); let z = 0, hit = 0; for (let k = 0; k <= n; k++) { const t = .03 + .94 * k / n, x = Math.min(W - 1, Math.max(0, Math.round(a[0] + (b[0] - a[0]) * t))), y = Math.min(H - 1, Math.max(0, Math.round(a[1] + (b[1] - a[1]) * t))), v = g[y * W + x]; z += v; if (v > 14) hit++; } return z / (n + 1) * (.35 + .65 * hit / (n + 1)); };
    const L = W, S = H; // lati orizzontali: y a sinistra e a destra; verticali: x in alto e in basso
    function pick(g, n, mk, lo, hi, tilt) { const all = []; for (let u = lo; u <= hi; u++) for (let v = Math.max(lo, u - tilt); v <= Math.min(hi, u + tilt); v++) all.push([seg(g, ...mk(u, v)), u, v]); all.sort((a, b) => b[0] - a[0]); const out = []; for (const a of all) { if (out.every(o => Math.abs(o[1] - a[1]) + Math.abs(o[2] - a[2]) > 7)) out.push(a); if (out.length >= n) break; } return out; }
    const hz = (u, v) => [[W * .12, u + (v - u) * .12], [W * .88, u + (v - u) * .88]], vt = (u, v) => [[u + (v - u) * .25, H * .25], [u + (v - u) * .72, H * .72]];
    const T = pick(gy, 7, hz, 0, Math.round(H * .55), Math.round(W * .2)), B = pick(gy, 7, hz, Math.round(H * .45), H - 1, Math.round(W * .2)), A = pick(gx, 6, vt, 0, Math.round(W * .48), Math.round(W * .22)), R = pick(gx, 6, vt, Math.round(W * .52), W - 1, Math.round(W * .22));
    A.push([0, 0, 0, 1]); R.push([0, W - 1, W - 1, 1]); T.push([0, 0, 0, 1]); B.push([0, H - 1, H - 1, 1]);
    const X = (h, v) => { const [, yl, yr] = h, [, xt, xb] = v, m = (yr - yl) / W, k = (xb - xt) / H, y = (yl + m * xt) / (1 - m * k); return [xt + k * y, y]; };
    let best = null, bs = -1e9;
    for (const t of T) for (const b of B) { if ((b[1] + b[2] - t[1] - t[2]) / 2 < H * .3) continue; for (const l of A) for (const r of R) {
      if ((r[1] + r[2] - l[1] - l[2]) / 2 < W * .35) continue; const q = [X(t, l), X(t, r), X(b, r), X(b, l)], e = (g, a, z, s) => s[3] ? K.border : seg(g, a, z), w = (Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) + Math.hypot(q[2][0] - q[3][0], q[2][1] - q[3][1])) / 2, h = (Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]) + Math.hypot(q[2][0] - q[1][0], q[2][1] - q[1][1])) / 2;
      const ar = Math.max(w, h) / Math.min(w, h), cut = (l[3] || 0) + (r[3] || 0) + (t[3] || 0) + (b[3] || 0), off = ar < 1.28 ? 1.28 - ar : ar > 1.68 ? ar - 1.68 : 0, E = [e(gy, q[0], q[1], t), e(gy, q[3], q[2], b), e(gx, q[0], q[3], l), e(gx, q[1], q[2], r)];
      const s = K.edge * (E[0] + E[1] + E[2] + E[3]) / 4 + .4 * Math.min(...E) - K.aspect * Math.min(1.2, off * 4) * (cut ? .6 : 1) + K.size * w * h / (W * H) - K.tilt * (Math.abs((t[2] - t[1]) - (b[2] - b[1])) / H + Math.abs((l[2] - l[1]) - (r[2] - r[1])) / W) * .5 - 1.5 * cut;
      if (s > bs) { bs = s; best = q; } } }
    if (!best) return null; const q = best.map(([x, y]) => [Math.min(1, Math.max(0, x / (W - 1))), Math.min(1, Math.max(0, y / (H - 1)))]); return valid(q) ? { quad: q, score: bs } : null;
  }
  function auto(src) { const l = lines(src), d = detect(src); if (!l) return d ? refine(src, d, .02).quad : null; const q = refine(src, l.quad, .02).quad.map((p, i) => p.map((v, k) => l.quad[i][k] <= .004 || l.quad[i][k] >= .996 ? l.quad[i][k] : Math.min(1, Math.max(0, v)))); return valid(q) ? q : l.quad; }
  const far = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));
  // hint = angoli indicati dall'AI (possono anche dire che la foto e' girata)
  function find(src, hint) {
    if (!valid(hint)) return auto(src) || [[0, 0], [1, 0], [1, 1], [0, 1]];
    const local = detect(src), L = local && refine(src, local, .02);
    const A = refine(src, hint);
    if (L) for (let r = 0; r < 4; r++) { const q = L.quad.map((_, i) => L.quad[(i + r) % 4]); if (far(q, hint) < .09 && L.score >= A.score - 1) return q; }
    return A.quad;
  }
  function warp(src, quad, outW) {
    const W = src.width, H = src.height, p = quad.map(([x, y]) => [x * W, y * H]), len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const w = (len(p[0], p[1]) + len(p[3], p[2])) / 2, h = (len(p[0], p[3]) + len(p[1], p[2])) / 2, ar = Math.min(2.6, Math.max(.5, h / w));
    const ow = Math.round(outW), oh = Math.round(outW * ar), S = 2, tw = ow * S, th = oh * S;
    // omografia dal quadrato unitario al quad
    const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = p, dx1 = x1 - x2, dx2 = x3 - x2, sx = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, sy = y0 - y1 + y2 - y3, D = dx1 * dy2 - dx2 * dy1;
    const g = (sx * dy2 - dx2 * sy) / D, k = (dx1 * sy - sx * dy1) / D, a = x1 - x0 + g * x1, b = x3 - x0 + k * x3, c = y1 - y0 + g * y1, e = y3 - y0 + k * y3;
    const s = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data, t = mk(tw, th), tg = t.getContext('2d'), im = tg.createImageData(tw, th), o = im.data, IN = .006;
    for (let y = 0, i = 0; y < th; y++) for (let x = 0; x < tw; x++, i += 4) {
      const u = IN + (1 - 2 * IN) * (x + .5) / tw, v = IN + (1 - 2 * IN) * (y + .5) / th, z = g * u + k * v + 1;
      const X = Math.min(W - 1.001, Math.max(0, (a * u + b * v + x0) / z - .5)), Y = Math.min(H - 1.001, Math.max(0, (c * u + e * v + y0) / z - .5)), xi = X | 0, yi = Y | 0, fx = X - xi, fy = Y - yi, n = (yi * W + xi) * 4, r = n + (xi < W - 1 ? 4 : 0), q = n + (yi < H - 1 ? W * 4 : 0), qr = q + r - n;
      for (let m = 0; m < 3; m++) o[i + m] = (s[n + m] * (1 - fx) + s[r + m] * fx) * (1 - fy) + (s[q + m] * (1 - fx) + s[qr + m] * fx) * fy;
      o[i + 3] = 255;
    }
    tg.putImageData(im, 0, 0);
    const out = mk(ow, oh), og = out.getContext('2d'); og.imageSmoothingQuality = 'high'; og.drawImage(t, 0, 0, ow, oh); return out;
  }
  const enc = (c, type, q) => new Promise(r => c.toBlob(r, type, q));
  async function pack(c, q) { const b = await enc(c, 'image/webp', q); return b && b.type === 'image/webp' ? b : enc(c, 'image/jpeg', q); }
  return { K, lines, auto, load, shrink, valid, detect, refine, find, warp, pack };
})();
