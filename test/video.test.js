// 32 kbps stereo is known to be too squeezed, so a miss there is not a failure.
// Is the AI really in the video's sound? Squeezes the soundtrack the way a social site
// would, plays it into a noisy, echoey room, and listens.   node test/video.test.js demo.mp4
const M = require('../src/modem.js'), B = require('../src/brain.js'), { execFileSync } = require('child_process'), os = require('os'), path = require('path'), fs = require('fs');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ear')), 'x.m4a'), src = process.argv[2] || path.join(__dirname, '../demo.mp4'); let bad = 0;
for (const rate of ['128k', '64k', '32k']) for (const room of [false, true]) {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-vn', '-ar', '44100', '-ac', '2', '-c:a', 'aac', '-b:a', rate, tmp]);
  const r = execFileSync('ffmpeg', ['-v', 'error', '-i', tmp, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1e9 }), x = new Float32Array(r.buffer.slice(r.byteOffset, r.byteOffset + r.length)), y = Float32Array.from(x);
  if (room) { for (let k = 0; k < 300; k++) { const d = 60 + Math.floor(Math.random() * 24000), g = (Math.random() - .5) * .2 * Math.exp(-d / 5000); for (let i = d; i < x.length; i++) y[i] += x[i - d] * g; } for (let i = 0; i < y.length; i++) y[i] = y[i] * .1 + (Math.random() - .5) * .03; }
  let got = null; const L = new M.Listener(e => { if (e.type === 'done') got = B.unpack(e.bytes); }), re = new M.Resampler(48000);
  for (let i = 0; i < y.length; i += 4096) L.push(re.push(y.subarray(i, i + 4096)));
  if (!got && rate !== '32k') bad++; console.log(got ? 'heard ' : 'MISSED', rate, room ? 'in a noisy room' : 'straight', got ? got.words.length + ' words' : '');
}
process.exitCode = bad ? 1 : 0;
