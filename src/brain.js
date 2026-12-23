// The AI itself: a small convolutional network, and how it packs into bytes.
// There are no weights in this file. They arrive by sound.
(function (root) {
  'use strict';
  const C1 = 6, C2 = 12, C3 = 16, WB = 3, BB = 4;   // channels; 3-bit weights, 4-bit thresholds
  const SHAPE = k => [C1 * 9, C1 * 9, C2 * C1, C2 * 9, C3 * C2, C3 * 16, C1, C2, C3, C3, k * C3];
  // order of layers: conv, depthwise, mix, depthwise, mix, where-is-it, four sets of thresholds, words
  const ABC = '\0abcdefghijklmnopqrstuvwxyz -\'.?';   // 5 bits a letter; \0 ends a word
  const HEAD_BITS = 13, WORD = 10, MAXK = 31;
  const isBias = l => l >= 6 && l <= 9;

  const blank = k => ({ words: [], gain: 1, w: SHAPE(k).map(n => new Float32Array(n)) });
  const level = (v, b) => { const n = 1 << (b - 1); return Math.max(-n, Math.min(n - 1, Math.round(v * n - .5))); };
  const quant = (v, b) => (level(v, b) + .5) / (1 << (b - 1));
  const snap = net => ({ words: net.words, gain: net.gain, w: net.w.map((a, l) => a.map(v => quant(v, isBias(l) ? BB : WB))) });

  // ---------- bytes ----------
  function pack(net) {
    const bits = [], put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push(v >> i & 1); };
    const w = (v, b) => put(level(v, b) + (1 << (b - 1)), b), k = net.words.length;
    put(k, 5); put(Math.max(1, Math.min(255, Math.round(net.gain * 16))), 8);
    for (let l = 0; l < 10; l++) for (const v of net.w[l]) w(v, isBias(l) ? BB : WB);
    net.words.forEach((s, j) => {                    // each word travels with its own weights, so words arrive one at a time
      for (const c of s.slice(0, WORD) + '\0') put(Math.max(0, ABC.indexOf(c)), 5);
      for (let i = 0; i < C3; i++) w(net.w[10][j * C3 + i], WB);
    });
    const o = new Uint8Array(Math.ceil(bits.length / 8));
    bits.forEach((b, i) => o[i >> 3] |= b << (7 - (i & 7)));
    return o;
  }
  // Works on half a message too: whatever hasn't arrived stays zero.
  function unpack(bytes) {
    const n = bytes.length * 8; let p = 0;
    const get = c => { if (p + c > n) { p = n + 1; return null; } let v = 0; while (c--) { v = v << 1 | (bytes[p >> 3] >> (7 - (p & 7)) & 1); p++; } return v; };
    const w = b => { const v = get(b); return v === null ? 0 : (v - (1 << (b - 1)) + .5) / (1 << (b - 1)); };
    const k = get(5) || 0, net = blank(k); net.gain = (get(8) || 16) / 16; net.of = k;
    for (let l = 0; l < 10; l++) for (let i = 0; i < net.w[l].length; i++) net.w[l][i] = w(isBias(l) ? BB : WB);
    for (let j = 0; j < k && p <= n; j++) {
      let s = '', c; while ((c = get(5))) s += ABC[c];
      if (c === null || p + C3 * WB > n) break;
      for (let i = 0; i < C3; i++) net.w[10][j * C3 + i] = w(WB);
      net.words.push(s);
    }
    return net;
  }
  const count = net => net.w.reduce((a, x) => a + x.length, 0);

  // ---------- thinking ----------
  function conv(x, w, ci, co, n, s, dw) {            // 3x3, padding 1
    const m = Math.ceil(n / s), o = new Float32Array(co * m * m);
    for (let c = 0; c < co; c++) for (let y = 0; y < m; y++) for (let X = 0; X < m; X++) {
      let v = 0; const src = (dw ? c : 0) * n * n;
      for (let a = 0; a < 3; a++) {
        const yy = y * s + a - 1; if (yy < 0 || yy >= n) continue;
        for (let b = 0; b < 3; b++) { const xx = X * s + b - 1; if (xx >= 0 && xx < n) v += w[c * 9 + a * 3 + b] * x[src + yy * n + xx]; }
      }
      o[c * m * m + y * m + X] = v;
    }
    return o;
  }
  function convBack(d, x, w, gw, co, n, s, dw) {
    const m = Math.ceil(n / s), g = new Float32Array(x.length);
    for (let c = 0; c < co; c++) for (let y = 0; y < m; y++) for (let X = 0; X < m; X++) {
      const v = d[c * m * m + y * m + X]; if (!v) continue; const src = (dw ? c : 0) * n * n;
      for (let a = 0; a < 3; a++) {
        const yy = y * s + a - 1; if (yy < 0 || yy >= n) continue;
        for (let b = 0; b < 3; b++) { const xx = X * s + b - 1; if (xx >= 0 && xx < n) { const i = src + yy * n + xx, j = c * 9 + a * 3 + b; gw[j] += v * x[i]; g[i] += v * w[j]; } }
      }
    }
    return g;
  }
  function mix(x, w, ci, co) {
    const n = x.length / ci, o = new Float32Array(co * n);
    for (let c = 0; c < co; c++) for (let k = 0; k < ci; k++) { const v = w[c * ci + k]; for (let i = 0; i < n; i++) o[c * n + i] += v * x[k * n + i]; }
    return o;
  }
  function mixBack(d, x, w, gw, ci, co) {
    const n = x.length / ci, g = new Float32Array(x.length);
    for (let c = 0; c < co; c++) for (let k = 0; k < ci; k++) {
      const v = w[c * ci + k]; let s = 0;
      for (let i = 0; i < n; i++) { const q = d[c * n + i]; s += q * x[k * n + i]; g[k * n + i] += q * v; }
      gw[c * ci + k] += s;
    }
    return g;
  }
  const even = x => { let s = 0; for (const v of x) s += v * v; const r = Math.sqrt(s / x.length + 1e-4); return [x.map(v => v / r), r]; };
  const evenBack = (d, y, r) => { let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * y[i]; s /= d.length; return d.map((v, i) => (v - y[i] * s) / r); };
  const gate = (y, b) => { const n = y.length / b.length; return y.map((v, i) => Math.max(0, v + b[i / n | 0])); };
  const gateBack = (d, z, gb) => { const n = z.length / gb.length; return d.map((v, i) => { if (z[i] <= 0) return 0; gb[i / n | 0] += v; return v; }); };
  const where = (x, w) => { const o = new Float32Array(C3); for (let i = 0; i < 256; i++) o[i >> 4] += w[i] * x[i]; return o; };

  function run(net, img) {                           // img: 784 values, 0 to 1
    const w = net.w, t = { img }, k = w[10].length / C3;
    [t.y1, t.r1] = even(conv(img, w[0], 1, C1, 28, 2)); t.z1 = gate(t.y1, w[6]);
    t.d1 = conv(t.z1, w[1], C1, C1, 14, 2, true);
    [t.y2, t.r2] = even(mix(t.d1, w[2], C1, C2)); t.z2 = gate(t.y2, w[7]);
    t.d2 = conv(t.z2, w[3], C2, C2, 7, 2, true);
    [t.y3, t.r3] = even(mix(t.d2, w[4], C2, C3)); t.z3 = gate(t.y3, w[8]);
    [t.y4, t.r4] = even(where(t.z3, w[5])); t.z4 = gate(t.y4, w[9]);
    t.score = mix(t.z4, w[10], C3, k).map(v => v * net.gain);
    return t;
  }
  const softmax = s => { const m = Math.max(...s), e = Array.from(s, v => Math.exp(v - m)), z = e.reduce((a, b) => a + b, 0); return e.map(v => v / z); };
  // -> [{word, p}], best first. Only counts words that have arrived.
  function guess(net, img) {
    if (!net.words.length) return [];
    return softmax(run(net, img).score.slice(0, net.words.length)).map((p, i) => ({ word: net.words[i], p })).sort((a, b) => b.p - a.p);
  }

  // ---------- learning ----------
  function back(net, t, d, G) {                      // d: error at the output; adds to gradients G
    const w = net.w; d = d.map(v => v * net.gain);
    d = mixBack(d, t.z4, w[10], G[10], C3, d.length);
    d = evenBack(gateBack(d, t.z4, G[9]), t.y4, t.r4);
    const g3 = new Float32Array(256); for (let i = 0; i < 256; i++) { G[5][i] += d[i >> 4] * t.z3[i]; g3[i] = d[i >> 4] * w[5][i]; }
    d = evenBack(gateBack(g3, t.z3, G[8]), t.y3, t.r3);
    d = mixBack(d, t.d2, w[4], G[4], C2, C3);
    d = convBack(d, t.z2, w[3], G[3], C2, 7, 2, true);
    d = evenBack(gateBack(d, t.z2, G[7]), t.y2, t.r2);
    d = mixBack(d, t.d1, w[2], G[2], C1, C2);
    d = convBack(d, t.z1, w[1], G[1], C1, 14, 2, true);
    d = evenBack(gateBack(d, t.z1, G[6]), t.y1, t.r1);
    convBack(d, t.img, w[0], G[0], C1, 28, 2);
  }

  // Teach new words from a few drawings. sample() -> {img, y}. Starts from `from`'s
  // eyes if given. Trains through the 3-bit rounding, so what gets sent is what was taught.
  function* teach(words, sample, from, steps = 260, batch = 24) {
    const net = blank(words.length), lr0 = .012; net.words = words; net.gain = 3;
    net.w.forEach((a, l) => { for (let i = 0; i < a.length; i++) a[i] = from && l < 10 ? from.w[l][i] : (Math.random() - .5) * (isBias(l) ? .1 : 1); });
    const M = net.w.map(a => new Float32Array(a.length)), V = net.w.map(a => new Float32Array(a.length));
    let avg = 0;
    for (let s = 1; s <= steps; s++) {
      const q = snap(net), G = net.w.map(a => new Float32Array(a.length)); let hit = 0;
      for (let b = 0; b < batch; b++) {
        const { img, y } = sample(), t = run(q, img), p = softmax(t.score);
        if (p.indexOf(Math.max(...p)) === y) hit++;
        back(q, t, Float32Array.from(p, (v, i) => (v - (i === y ? .95 : .05 / Math.max(1, p.length - 1))) / batch), G);
      }
      avg = s === 1 ? hit / batch : avg * .9 + hit / batch * .1;
      const lr = lr0 * (1 - s / (steps + 1));
      net.w.forEach((a, l) => { for (let i = 0; i < a.length; i++) {
        const g = G[l][i], m = M[l][i] = M[l][i] * .9 + g * .1, v = V[l][i] = V[l][i] * .99 + g * g * .01;
        a[i] = Math.max(-1.1, Math.min(1.1, a[i] - lr * m / (1 - .9 ** s) / (Math.sqrt(v / (1 - .99 ** s)) + 1e-8)));
      } });
      if (s % 5 === 0 || s === steps) yield { net: snap(net), done: s / steps, right: avg };
    }
  }

  // ---------- drawings ----------
  // strokes: [[x,y,x,y,...], ...] -> 28x28, centred and scaled the way Quick, Draw! does it.
  function raster(strokes, warp) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    const S = strokes.map(s => { const o = []; for (let i = 0; i < s.length; i += 2) { const [x, y] = warp ? warp(s[i], s[i + 1]) : [s[i], s[i + 1]]; o.push(x, y); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return o; });
    const img = new Float32Array(784); if (x1 < x0) return img;
    const k = 24 / Math.max(x1 - x0, y1 - y0, 1e-3), ox = 14 - (x0 + x1) / 2 * k, oy = 14 - (y0 + y1) / 2 * k, R = .85;
    for (const s of S) for (let i = 0; i < Math.max(2, s.length - 2); i += 2) {
      const ax = s[i] * k + ox, ay = s[i + 1] * k + oy, bx = i + 2 < s.length ? s[i + 2] * k + ox : ax, by = i + 3 < s.length ? s[i + 3] * k + oy : ay;
      const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1e-9;
      for (let y = Math.max(0, Math.floor(Math.min(ay, by) - 2)); y <= Math.min(27, Math.max(ay, by) + 2); y++)
        for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - 2)); x <= Math.min(27, Math.max(ax, bx) + 2); x++) {
          const px = x + .5, py = y + .5, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L));
          const v = Math.max(0, Math.min(1, R + .5 - Math.hypot(px - ax - t * dx, py - ay - t * dy)));
          if (v > img[y * 28 + x]) img[y * 28 + x] = v;
        }
    }
    return img;
  }
  // A slightly different drawing of the same thing: turned, stretched, slanted, wobbled.
  function redraw(strokes, r = Math.random) {
    const u = a => (r() - .5) * 2 * a, a = u(.25), sx = 1 + u(.18), sy = 1 + u(.18), sh = u(.18), c = Math.cos(a), s = Math.sin(a);
    const f = 1 + r() * 2, p = r() * 7, q = r() * 7, amp = r() * .05; let m = 1; for (const t of strokes) for (const v of t) m = Math.max(m, Math.abs(v));
    return raster(strokes, (x, y) => { x += Math.sin(y / m * 6 * f + p) * amp * m; y += Math.sin(x / m * 6 * f + q) * amp * m; const X = x * sx + y * sh, Y = y * sy; return [X * c - Y * s, X * s + Y * c]; });
  }

  const api = { pack, unpack, guess, run, back, teach, raster, redraw, snap, count, blank, softmax, ABC, WORD, MAXK };
  if (typeof module !== 'undefined') module.exports = api; else root.Brain = api;
})(this);
