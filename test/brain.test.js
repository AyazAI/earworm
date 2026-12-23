// Checks the hand-written gradients, the packing, and that teaching works.
const B = require('../src/brain.js'), assert = require('assert');
let s = 7; const R = () => (s = (s * 48271) % 2147483647) / 2147483647;
const net = B.blank(5); net.words = ['cat', 'ice cream', 'dog', "it's", 'z']; net.gain = 2.5;
net.w.forEach(a => a.forEach((_, i) => a[i] = R() * 2 - 1));
const img = Float32Array.from({ length: 784 }, () => R() < .2 ? R() : 0), y = 2;
const loss = n => -Math.log(B.softmax(B.run(n, img).score)[y]);
const G = net.w.map(a => new Float32Array(a.length)), t = B.run(net, img);
B.back(net, t, Float32Array.from(B.softmax(t.score), (p, i) => p - (i === y)), G);
net.w.forEach((a, l) => { let d = 0, n = 0; for (let k = 0; k < 12; k++) {
  const i = Math.floor(R() * a.length), o = a[i], e = 2e-3; a[i] = o + e; const u = loss(net); a[i] = o - e; const v = loss(net); a[i] = o;
  const g = (u - v) / (2 * e); d += (g - G[l][i]) ** 2; n += g * g; }
  assert(Math.sqrt(d / (n + 1e-9)) < .08 || d < 1e-5, `layer ${l}: ${Math.sqrt(d / n)}`); });
const q = B.snap(net), bytes = B.pack(net), back = B.unpack(bytes);
assert.deepStrictEqual(back.words, net.words); q.w.forEach((a, l) => assert.deepStrictEqual([...a], [...back.w[l]]));
for (let n = 0; n <= bytes.length; n++) B.guess(B.unpack(bytes.subarray(0, n)), img);     // half a brain must not crash
const line = [[0, 0, 40, 100]], ring = [Array.from({ length: 26 }, (_, i) => 50 * (i & 1 ? Math.sin((i >> 1) / 2) : Math.cos((i >> 1) / 2)))], cross = [[0, 0, 100, 100], [100, 0, 0, 100]];
const D = [line, ring, cross]; let last; const t0 = Date.now();
for (last of B.teach(['line', 'ring', 'cross'], () => { const y = Math.floor(R() * 3); return { img: B.redraw(D[y], R), y }; }, null));
const right = Array.from({ length: 90 }, (_, i) => B.guess(last.net, B.redraw(D[i % 3], R))[0].word === last.net.words[i % 3]).filter(Boolean).length;
console.log(`gradients ok, packing ok (${bytes.length} bytes for 5 words, ${B.count(net)} weights), taught 3 shapes from nothing in ${Date.now() - t0} ms: ${right}/90 right`);
assert(right > 80);
