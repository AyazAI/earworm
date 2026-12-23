// Opens the page in Chrome and plays it a sound through a (fake) microphone.
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), out = process.argv[2] || require('os').tmpdir(), assert = require('assert');
const M = require('../src/modem.js'); eval(fs.readFileSync(root + '/doodles.js', 'utf8'));
const x = M.encode(Uint8Array.from(Buffer.from(DOODLES, 'base64'))), room = new Float32Array(x.length + M.FS * 6);
for (let i = 0; i < x.length; i++) { room[i + M.FS * 4] += x[i] * .3; if (i > 900) room[i + M.FS * 4] += x[i - 900] * .12; }
for (let i = 0; i < room.length; i++) room[i] += (Math.random() - .5) * .05;
fs.writeFileSync(out + '/mic.wav', M.wav(room));
const srv = http.createServer((q, r) => { const f = path.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]); fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { 'content-type': f.endsWith('js') ? 'text/javascript' : 'text/html' }); r.end(b); }); }).listen(0, async () => {
  const url = `http://localhost:${srv.address().port}/`;
  const b = await chromium.launch({ channel: process.env.CHANNEL, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${out}/mic.wav%noloop`, '--autoplay-policy=no-user-gesture-required'] });
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, permissions: ['microphone'] })).newPage();
  const errors = [], asked = []; p.on('pageerror', e => errors.push(e.message)); p.on('request', r => asked.push(r.url()));
  const shot = n => p.screenshot({ path: `${out}/${n}.png` }), text = s => p.textContent(s);
  const draw = async pts => { const r = await p.locator('#pad').boundingBox(); for (const s of pts) { await p.mouse.move(r.x + s[0] * r.width, r.y + s[1] * r.width); await p.mouse.down(); for (let i = 2; i < s.length; i += 2) await p.mouse.move(r.x + s[i] * r.width, r.y + s[i + 1] * r.width, { steps: 3 }); await p.mouse.up(); } };
  const ring = (x, y, r, n = 24) => Array.from({ length: n + 1 }, (_, i) => [x + r * Math.cos(i / n * 6.283), y + r * Math.sin(i / n * 6.283)]).flat();
  const glasses = [ring(.35, .33, .1), ring(.65, .33, .1), [.45, .32, .5, .29, .55, .32], [.25, .3, .15, .25], [.75, .3, .85, .25]];
  await p.goto(url); await shot('1-empty'); await draw(glasses); assert.match(await text('#say'), /No idea/);
  await p.click('#listen'); await p.waitForFunction(() => /bytes/.test(document.getElementById('note').textContent), null, { timeout: 30000 });
  await p.waitForTimeout(5000); await shot('2-hearing'); await p.waitForFunction(() => /words so far/.test(document.getElementById('say').textContent), null, { timeout: 15000 }); await shot('3-words');
  await p.waitForFunction(() => /Got it/.test(document.getElementById('note').textContent), null, { timeout: 15000 }); await p.waitForTimeout(900); await shot('4-done');
  console.log('heard through the microphone:', await text('#note'), '|', await text('#say')); assert.match(await text('#say'), /Glasses/);
  assert(!asked.some(u => u.includes('doodles')), 'the listening page fetched the AI');
  await p.click('#toTeach'); const A = [[.3, .3, .5, .1, .7, .3, .5, .5, .3, .3]], Z = [[.3, .1, .7, .1, .3, .5, .7, .5]];
  for (const [w, d] of [['kite', A], ['zed', Z]]) for (let i = 0; i < 3; i++) { await draw(d.map(s => s.map(v => v * (1 + i * .06)))); await p.fill('#name', w); if (w === 'zed' && i === 1) await shot('5-teach'); await p.click('#add'); }
  await p.click('#learn'); await p.waitForFunction(() => /Your own AI/.test(document.getElementById('note').textContent), null, { timeout: 60000 });
  await draw(Z); await p.waitForTimeout(700); await shot('6-taught'); console.log('taught:', await text('#note'), '|', await text('#say')); assert.match(await text('#say'), /Zed/);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#save')]); await dl.saveAs(out + '/mine.wav');
  await p.click('#reset'); await p.setInputFiles('#file', out + '/mine.wav'); await p.waitForFunction(() => /Got it/.test(document.getElementById('note').textContent), null, { timeout: 20000 });
  console.log('sound file:', await text('#note'), '|', await text('#say')); await p.click('#play'); await p.waitForTimeout(3000); await shot('7-play');
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'page scrolls sideways'); assert.deepStrictEqual(errors, []);
  console.log('page ok'); await b.close(); srv.close();
});
process.on('unhandledRejection', e => { console.error(e); process.exit(1); });
