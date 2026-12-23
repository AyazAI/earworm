// Plays random messages through simulated bad rooms and counts how many survive.
const M = require('../src/modem.js');
const { execFileSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
let seed = 5; const R = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(R())) * Math.cos(6.283185 * R());
const rms = x => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
const pad = (x, s = 1) => { const o = new Float32Array(x.length + M.FS * s * 2); o.set(x, M.FS * s); return o; };
function room(x, rt, direct) {              // echoes that die away over rt seconds
  const taps = []; for (let i = 0; i < 500; i++) { const t = R() * rt; taps.push([Math.floor(t * M.FS) + 20, gauss() * Math.exp(-6.9 * t / rt)]); }
  const e = Math.sqrt(taps.reduce((a, t) => a + t[1] ** 2, 0)), o = Float32Array.from(x);
  for (const [d, g] of taps) for (let i = d; i < x.length; i++) o[i] += x[i - d] * g / e / direct;
  return o;
}
function noise(x, db, pink) {               // db: speech-band signal over noise
  const n = new Float32Array(x.length); let p = 0;
  for (let i = 0; i < n.length; i++) { const w = gauss(); p = p * .9 + w; n[i] = pink ? p : w; }
  const k = rms(x) / rms(n) / 10 ** (db / 20); return x.map((v, i) => v + n[i] * k);
}
const drift = (x, ppm) => { const o = new Float32Array(x.length - 50); for (let i = 0; i < o.length; i++) { const p = i * (1 + ppm / 1e6), j = Math.floor(p); o[i] = x[j] + (x[j + 1] - x[j]) * (p - j) || 0; } return o; };
function codec(x, args, ext) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ear')), a = d + '/a.wav', b = d + '/b.' + ext;
  fs.writeFileSync(a, M.wav(x)); const q = ['-v', 'error', '-y'];
  execFileSync('ffmpeg', [...q, '-i', a, ...args, b]);
  const r = execFileSync('ffmpeg', [...q, '-i', b, '-ac', '1', '-ar', '' + M.FS, '-f', 'f32le', '-'], { maxBuffer: 1e9 });
  fs.rmSync(d, { recursive: true }); return new Float32Array(r.buffer.slice(r.byteOffset, r.byteOffset + r.length));
}
const bursts = x => { const o = Float32Array.from(x); for (let s = 2; s < x.length / M.FS - 1; s += 2.5) for (let i = 0; i < M.FS * .15; i++) o[Math.floor(s * M.FS) + i] += gauss() * .8; return o; };
const whistle = x => x.map((v, i) => v + .25 * Math.sin(i * 2 * Math.PI * 2510 / M.FS));
const cases = {
  clean: x => x,
  quiet: x => x.map(v => v * .003),
  'white noise 0 dB': x => noise(x, 0), 'white noise -5 dB': x => noise(x, -5), 'rumbly noise -8 dB': x => noise(x, -8, true),
  'living room': x => noise(room(x, .4, 1.5), 8), 'echoey room, far away': x => noise(room(x, .7, .7), 8), 'bathroom': x => noise(room(x, 1.2, .7), 10),
  'clock 200 ppm off': x => drift(x, 200), 'coughs': bursts, whistle: x => noise(whistle(x), 6),
  'clipped speaker': x => x.map(v => Math.max(-.12, Math.min(.12, v * 1.5))),
  'video (AAC 64k)': x => codec(x, ['-ac', '2', '-ar', '44100', '-c:a', 'aac', '-b:a', '64k'], 'm4a'),
  'video, across the room': x => noise(room(codec(x, ['-ar', '44100', '-c:a', 'aac', '-b:a', '96k'], 'm4a'), .5, 1), 5),
  'voice note (Opus 24k)': x => codec(x, ['-ar', '48000', '-c:a', 'libopus', '-b:a', '24k'], 'ogg'),
};
const runs = +process.argv[2] || 5, only = process.argv[3]; let bad = 0;
for (const [name, f] of Object.entries(cases)) {
  if (only && !name.includes(only)) continue;
  let ok = 0, wrong = 0;
  for (let r = 0; r < runs; r++) {
    const msg = Uint8Array.from({ length: 400 }, () => R() * 256); let got = null;
    const L = new M.Listener(e => { if (e.type === 'done') got = e.bytes; });
    const x = pad(f(pad(M.encode(msg), .5)), .5);
    for (let i = 0; i < x.length; i += 2048) L.push(x.subarray(i, i + 2048));
    if (got) Buffer.compare(Buffer.from(got), Buffer.from(msg)) ? wrong++ : ok++;
  }
  if (ok < runs || wrong) bad++;
  console.log(`${ok}/${runs}  ${name}${wrong ? '  WRONG BYTES ' + wrong : ''}`);
}
console.log(`400 bytes take ${M.seconds(400).toFixed(1)} s`);
process.exitCode = bad ? 1 : 0;
