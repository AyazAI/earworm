// Makes demo.mp4: node tools/film.js out.mp4   (needs playwright and ffmpeg)
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const M = require('../src/modem.js'), root = path.join(__dirname, '..'), out = path.resolve(process.argv[2] || 'demo.mp4'), stills = process.argv[3], FPS = 30, LEN = 24.5, JOBS = 4;
const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'film'));
const srv = http.createServer((q, r) => fs.readFile(path.join(root, q.url), (e, b) => { r.writeHead(e ? 404 : 200, { 'content-type': /js$/.test(q.url) ? 'text/javascript' : 'text/html' }); r.end(b); })).listen(0, async () => {
  const total = Math.round(LEN * FPS), b = await chromium.launch({ channel: process.env.CHANNEL });
  await Promise.all(Array.from({ length: JOBS }, async (_, j) => {
    const p = await (await b.newContext({ viewport: { width: 1080, height: 1080 } })).newPage(); p.on('pageerror', e => console.error(e.message));
    await p.goto(`http://localhost:${srv.address().port}/tools/film.html`); await p.evaluate(() => setup());
    for (let i = 0; i < total; i++) {
      await p.evaluate(t => at(t), i / FPS); const mine = stills ? stills.split(',').some(s => Math.round(s * FPS) === i) && j === 0 : Math.floor(i * JOBS / total) === j;
      if (mine) await p.screenshot({ path: `${dir}/${String(i).padStart(4, '0')}.jpg`, type: 'jpeg', quality: 93 });
      else if (!stills && Math.floor(i * JOBS / total) > j) break;
    }
  }));
  await b.close(); srv.close(); if (stills) return console.log(dir);
  eval(fs.readFileSync(root + '/doodles.js', 'utf8')); const x = M.encode(Uint8Array.from(Buffer.from(DOODLES, 'base64'))), s = new Float32Array(M.FS * LEN);
  s.set(x.map(v => v * .95), Math.round(3.2 * M.FS)); fs.writeFileSync(dir + '/a.wav', M.wav(s));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', FPS, '-i', dir + '/%04d.jpg', '-i', dir + '/a.wav', '-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '-shortest', out]);
  fs.rmSync(dir, { recursive: true }); console.log(out);
});
