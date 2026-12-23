// The page: a worm, a drawing pad, a microphone and a speaker.
(function () {
  'use strict';
  const $ = id => document.getElementById(id), B = Brain, M = Modem;
  const INK = '#1d1420', WORM = '#ff6f9f', DEEP = '#b3204f', SUN = '#ffd23f', PAPER = '#fffdf5';
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let film = false, clock = () => performance.now() / 1000;

  // ---------- state ----------
  let net = null;              // the AI in this page's head, or null
  let arriving = null;         // a half-heard AI
  let strokes = [], odds = {}; // the drawing, and what the AI makes of it
  let mode = 'idle';           // idle | listen | teach | learning
  let playing = null, ear = null, level = 0;
  let lessons = {};            // word -> list of drawings
  let roll = null;             // { cols: [[8 tones]...], of, at() }
  const born = {};             // when each word turned up, for the pop
  const say = t => { if ($('say').textContent !== t) $('say').textContent = t; };
  const note = t => { $('note').textContent = t || ''; };
  const Big = w => w[0].toUpperCase() + w.slice(1);

  function think() {
    const n = arriving || net; odds = {};
    if (!strokes.length || !n || !n.words.length) return null;
    const g = B.guess(n, B.raster(strokes)); for (const { word, p } of g) odds[word] = p;
    return g;
  }
  function speak() {
    const g = think();
    if (mode === 'learning') return;
    if (mode === 'teach') {
      const w = Object.keys(lessons), few = w.filter(k => lessons[k].length < 3);
      return say(!w.length ? 'Draw something, then tell me what it is.'
        : few.length ? `Show me ${3 - lessons[few[0]].length} more of “${few[0]}”.`
        : w.length < 2 ? 'Good. Now teach me a second thing.' : 'Ready to learn. More drawings make me better.');
    }
    if (arriving) {
      const n = arriving.words.length;
      return say(!arriving.eyes ? 'I hear something. Growing eyes…' : !n ? 'I can see! Now the words…'
        : g && n > 1 ? `${n} words so far. ${Big(g[0].word)}?` : `I just learned “${arriving.words[n - 1]}”.`);
    }
    if (mode === 'listen') return say(net ? 'Listening for another AI…' : 'I’m all ears.');
    if (!net) return say(strokes.length ? 'No idea. My head is empty.' : 'My head is empty. I know 0 words.');
    if (!g) return say(`I know ${net.words.length} words. Draw one of them.`);
    say(g[0].p > .6 || !g[1] ? `${Big(g[0].word)}!` : g[0].p > .4 ? `${Big(g[0].word)}, I think?` : `Not sure. ${Big(g[0].word)} or ${g[1].word}?`);
  }
  function buttons() {
    const teach = mode === 'teach' || mode === 'learning';
    $('teach').hidden = !teach; $('main').hidden = teach;
    $('listen').textContent = mode === 'listen' ? 'Stop listening' : 'Listen';
    $('listen').className = 'big ' + (mode === 'listen' ? 'on' : 'go');
    $('play').textContent = playing ? 'Stop' : mode === 'listen' ? 'Play it to myself' : net ? 'Pass it on' : 'Play the AI';
    $('play').className = 'big' + (playing ? ' on' : '');
    $('toTeach').textContent = teach ? 'Stop teaching' : 'Teach it your own words';
    $('save').hidden = teach; document.querySelector('.file').hidden = teach;
    $('reset').hidden = teach || !net; $('wipe').hidden = !strokes.length; $('hint').hidden = !!strokes.length;
    const w = Object.keys(lessons);
    $('learn').disabled = mode === 'learning' || w.length < 2 || w.some(k => lessons[k].length < 3);
    $('add').disabled = mode === 'learning';
    $('roll').hidden = !roll;
  }
  const refresh = () => { buttons(); speak(); };

  // ---------- hearing ----------
  function heard(e) {
    if (e.type === 'sync') { roll = { cols: [], of: 0 }; note('That’s the start signal.'); }
    if (e.type === 'length') { arriving = B.unpack(new Uint8Array(0)); arriving.got = 0; roll.of = e.symbols; note(`${e.bytes} bytes on the way. About ${Math.round(e.seconds)} seconds.`); }
    if (e.type === 'tick') { roll.cols.push(e.tones); return; }
    if (e.type === 'part') {
      const before = arriving ? arriving.words.length : 0;
      arriving = B.unpack(e.bytes); arriving.got = e.bytes.length / e.of; arriving.eyes = e.bytes.length * 8 >= EYES;
      arriving.words.slice(before).forEach((w, i) => born[w] = clock() + i * .12);
      note(`${e.bytes.length} of ${e.of} bytes`);
    }
    if (e.type === 'done') {
      const had = arriving ? arriving.words.length : 0, n = B.unpack(e.bytes);
      n.words.slice(had).forEach((w, i) => born[w] = clock() + i * .12);
      net = n; arriving = null; stopEar(); mode = 'idle';
      note(`Got it: ${e.bytes.length} bytes, ${B.count(net).toLocaleString('en')} numbers, every bit correct.`);
    }
    if (e.type === 'fail') {
      arriving = null;
      if (e.why === 'checksum') note('I missed a bit. Play it again: two tries add up.');
      else if (roll) { roll = null; note('False start. Still listening.'); }
    }
    refresh();
  }
  const EYES = 13 + 736 * 3 + 50 * 4;               // bits before the first word

  async function startEar() {
    const A = window.AudioContext || window.webkitAudioContext;
    if (!navigator.mediaDevices || !A) return note('This browser won’t give the page a microphone. Try “Open a sound file”.');
    let stream; const ctx = new A(); ctx.resume();
    note('Waiting for the microphone…');
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
    catch (err) { ctx.close(); return note(err.name === 'NotFoundError' ? 'I can’t find a microphone. Try “Open a sound file”.' : 'I need the microphone to hear it. Allow it in your browser, then press Listen again.'); }
    const src = ctx.createMediaStreamSource(stream), re = new M.Resampler(ctx.sampleRate), L = new M.Listener(heard);
    const take = x => { if (!ear) return; let s = 0; for (const v of x) s += v * v; level = Math.max(level * .8, Math.sqrt(s / x.length)); L.push(re.push(x)); };
    let node;
    try {
      const code = 'registerProcessor("ear",class extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(2048);this.n=0}process(i){const x=i[0][0];if(x){this.b.set(x,this.n);this.n+=x.length;if(this.n>=2048){this.port.postMessage(this.b.slice());this.n=0}}return true}})';
      const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
      node = new AudioWorkletNode(ctx, 'ear'); node.port.onmessage = e => take(e.data);
    } catch (_) {
      node = ctx.createScriptProcessor(4096, 1, 1); node.onaudioprocess = e => take(e.inputBuffer.getChannelData(0).slice());
    }
    const mute = ctx.createGain(); mute.gain.value = 0; src.connect(node); node.connect(mute); mute.connect(ctx.destination);
    ear = { stop() { stream.getTracks().forEach(t => t.stop()); ctx.close(); } };
    mode = 'listen'; roll = null; note('Now play the AI on another device, near this one.'); refresh();
  }
  function stopEar() { if (ear) ear.stop(); ear = null; arriving = null; level = 0; if (mode === 'listen') mode = 'idle'; }

  // ---------- playing ----------
  // The page asks for the ready-made AI only now. A page that listens never loads it.
  function readyMade() {
    if (window.DOODLES) return Promise.resolve(B.unpack(Uint8Array.from(atob(window.DOODLES), c => c.charCodeAt(0))));
    return new Promise((ok, no) => {
      const s = document.createElement('script'); s.src = 'doodles.js'; s.onerror = no;
      s.onload = () => ok(readyMade()); document.head.append(s);
    });
  }
  async function play() {
    if (playing) return playing.stop();
    const A = window.AudioContext || window.webkitAudioContext, ctx = new A(); ctx.resume();
    let n = net;
    try { n = n || await readyMade(); } catch (_) { ctx.close(); return note('Couldn’t load the AI to play. Check your connection.'); }
    const self = mode === 'listen', bytes = B.pack(n), x = M.encode(bytes);
    const buf = ctx.createBuffer(1, x.length, M.FS); buf.copyToChannel(x, 0);
    const s = ctx.createBufferSource(); s.buffer = buf; s.connect(ctx.destination); s.start(ctx.currentTime + .15);
    const t0 = ctx.currentTime + .15;
    if (!self) {
      if (!net) { net = n; n.words.forEach((w, i) => born[w] = clock() + i * .04); }
      roll = { cols: M.tones(bytes).slice(M.HEAD), at: () => (ctx.currentTime - t0 - (M.CHIRP + M.GAP) / M.FS) * M.FS / M.SYM - M.HEAD }; roll.of = roll.cols.length;
      note(`Playing ${bytes.length} bytes. Turn it up, and hold the other device close.`);
    }
    playing = { stop() { if (!playing) return; playing = null; s.onended = null; try { s.stop(); } catch (_) {} ctx.close(); if (!self) { roll = null; note(''); } refresh(); } };
    s.onended = () => { playing.stop(); if (!self) note('Played. Did the other one get it? If not, play it again.'); };
    refresh();
  }

  // ---------- teaching ----------
  function learn() {
    const words = Object.keys(lessons); mode = 'learning'; buttons();
    readyMade().catch(() => null).then(eyes => {
      const it = B.teach(words, () => { const y = Math.random() * words.length | 0, d = lessons[words[y]]; return { img: B.redraw(d[Math.random() * d.length | 0]), y }; }, eyes);
      (function go() {
        const t = performance.now(); let r;
        do r = it.next(); while (!r.done && performance.now() - t < 40);
        if (r.value) { net = r.value.net; think(); say(`Learning… ${Math.round(r.value.right * 100)}% right`); }
        if (!r.done) return setTimeout(go);
        mode = 'idle'; strokes = []; words.forEach((w, i) => born[w] = clock() + i * .12);
        note(`Your own AI, ${B.pack(net).length} bytes. Try it, then pass it on.`); refresh(); drawPad();
      })();
    });
  }

  // ---------- pictures ----------
  function fit(c) {
    const d = film ? 2 : Math.min(3, devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h); return [g, w, h];
  }
  function drawPad() {
    const [g, w] = fit($('pad')); g.lineWidth = w / 48; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = INK;
    for (const s of strokes) { g.beginPath(); g.moveTo(s[0] * w, s[1] * w); for (let i = 0; i < s.length; i += 2) g.lineTo(s[i] * w, s[i + 1] * w); g.stroke(); }
  }
  const ease = t => t <= 0 ? 0 : t >= 1 ? 1 : 1 - (1 - t) ** 3 * Math.cos(t * 5);
  const puff = {};
  function drawWorm(t) {
    const [g, W, H] = fit($('worm')), n = arriving || net, teach = mode === 'teach';
    const names = teach ? Object.keys(lessons) : n ? n.words : [];
    const slots = Math.max(teach ? Math.max(2, names.length) : n ? n.of || names.length : 0, 0);
    const per = 4, rows = Math.max(1, Math.ceil(slots / per)), top = Math.max(0, ...Object.values(odds)), gx = W / 4.35, r0 = Math.min(gx * .44, (H - 26) / (rows * 2 + .3)), wide = Math.min(per, slots);
    const rowH = Math.min((H - 26 - r0 * 2) / Math.max(1, rows - 1), r0 * 2.05), y0 = (H + 22) / 2 - rowH * (rows - 1) / 2;
    const live = mode === 'listen' ? Math.min(1, level * 12) : playing ? .5 : 0, go = calm ? 0 : t;
    const spot = i => { const row = i / per | 0, c = i % per, x = row & 1 ? per - 1 - c : c; return [W / 2 + gx * (x - (wide - 1) / 2), y0 + row * rowH + Math.sin(go * 1.7 + i * .8) * (2 + live * 4)]; };
    const empty = !slots, pts = empty ? [0, 1, 2].map(i => [W * (.36 + i * .13), H / 2 + Math.sin(go * 1.7 + i * .8) * (3 + live * 8)]) : Array.from({ length: slots }, (_, i) => spot(i));
    // body
    g.lineCap = g.lineJoin = 'round'; g.strokeStyle = WORM; g.lineWidth = r0 * 1.15;
    const upto = empty ? pts.length : teach ? Math.max(1, names.length) : Math.max(1, names.length);
    g.beginPath(); pts.slice(0, upto).forEach((p, i) => i ? g.lineTo(...p) : g.moveTo(p[0] - .1, p[1])); g.stroke();
    // places for words still to come
    g.lineWidth = 2.5; g.strokeStyle = INK; g.setLineDash([5, 6]);
    for (let i = names.length; i < slots; i++) { g.beginPath(); g.arc(...pts[i], r0 * .72, 0, 7); g.stroke(); }
    g.setLineDash([]);
    // segments
    const order = names.map((_, i) => i).sort((a, b) => (odds[names[a]] || 0) - (odds[names[b]] || 0));
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const i of order) {
      const w = names[i], p = odds[w] || 0, best = p === top && p > .2, goal = p * .24;
      puff[w] = (puff[w] || 0) + (goal - (puff[w] || 0)) * .18;
      const r = r0 * (.98 + puff[w]) * ease((t - (born[w] || 0)) / .6); if (r < 1) continue;
      g.fillStyle = best ? INK : i & 1 ? '#ff86ae' : WORM; g.beginPath(); g.arc(...pts[i], r, 0, 7); g.fill();
      g.fillStyle = best ? SUN : INK;
      let s = r0 * .42; g.font = `600 ${s}px system-ui,-apple-system,"Segoe UI",sans-serif`; const tw = g.measureText(w).width; if (tw > r0 * 1.8) s *= r0 * 1.8 / tw;
      g.font = `600 ${s * r / r0}px system-ui,-apple-system,"Segoe UI",sans-serif`; g.fillText(w, pts[i][0], pts[i][1] + (teach ? -r0 * .1 : 0));
      if (teach) for (let k = 0; k < Math.max(3, Math.min(8, lessons[w].length)); k++) { const m = Math.max(3, Math.min(8, lessons[w].length)); g.beginPath(); g.arc(pts[i][0] + (k - (m - 1) / 2) * 9, pts[i][1] + r0 * .42, 3, 0, 7); g.lineWidth = 1.5; g.strokeStyle = INK; g.stroke(); if (k < lessons[w].length) g.fill(); }
    }
    // face: on its own bump past the newest segment
    const last = pts[upto - 1], row = (upto - 1) / per | 0, edge = !empty && upto % per === 0 && upto < slots, dir = empty ? 1 : row & 1 ? -1 : 1;
    const hr = r0 * .5, hx = last[0] + (empty ? r0 * .85 : dir * (edge || upto === slots ? r0 * .55 : r0 * .8)), hy = last[1] - (empty ? r0 * .3 : r0 * .86);
    g.fillStyle = WORM; g.beginPath(); g.arc(hx, hy, hr, 0, 7); g.fill();
    const open = net && !arriving || arriving && arriving.eyes || teach || mode === 'learning', blink = !calm && (t % 4.3) < .12;
    g.strokeStyle = g.fillStyle = INK; g.lineWidth = 2.5;
    for (const s of [-1, 1]) {
      const ex = hx + s * hr * .42 + dir * hr * .15, ey = hy - hr * .12;
      g.beginPath(); if (open && !blink) { g.arc(ex, ey, hr * .17, 0, 7); g.fill(); } else { g.arc(ex, ey - hr * .08, hr * .2, .3, Math.PI - .3); g.stroke(); }
    }
    g.beginPath();
    if (playing && !mode.startsWith('l')) { g.arc(hx + dir * hr * .15, hy + hr * .42, hr * (.16 + .1 * Math.abs(Math.sin(t * 19))), 0, 7); g.fill(); }
    else { g.arc(hx + dir * hr * .15, hy + hr * .25, hr * .24, .4, Math.PI - .4); g.stroke(); }
    if (mode === 'listen' || playing && mode !== 'teach') {              // rings: in when listening, out when playing
      g.strokeStyle = DEEP; g.lineWidth = 3;
      for (let k = 0; k < 3; k++) { let q = (go * 1.1 + k / 3) % 1; if (mode === 'listen') q = 1 - q; g.globalAlpha = (1 - q) * (mode === 'listen' ? .25 + live * .75 : .8); g.beginPath(); g.arc(hx, hy, hr * (1.15 + q * 1.1), -Math.PI * .95, -Math.PI * .05); g.stroke(); }
      g.globalAlpha = 1;
    }
  }
  function drawRoll() {                                                  // every tone of the sound, like a player piano
    if (!roll) return;
    const [g, W, H] = fit($('roll')), n = roll.of || 220, now = roll.at ? roll.at() : roll.cols.length, cw = (W - 20) / n, ch = (H - 16) / 128;
    roll.cols.forEach((c, i) => {
      const on = i <= now; g.fillStyle = on ? (Math.abs(i - now) < 3 ? PAPER : WORM) : '#ffffff38';
      c.forEach((tone, k) => g.fillRect(10 + i * cw, H - 8 - (k * 16 + tone + 1) * ch, Math.max(1.4, cw), Math.max(1.8, ch * 2)));
    });
  }
  function frame() { const t = clock(); if (mode === 'listen') level *= .97; drawWorm(t); drawRoll(); }

  // ---------- hands ----------
  const pad = $('pad'); let pen = null;
  const at = e => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.width]; };
  pad.onpointerdown = e => { if (mode === 'learning') return; e.preventDefault(); pad.setPointerCapture(e.pointerId); pen = e.pointerId; strokes.push(at(e)); refresh(); drawPad(); };
  pad.onpointermove = e => {
    if (e.pointerId !== pen) return; const s = strokes[strokes.length - 1];
    for (const v of e.getCoalescedEvents && e.getCoalescedEvents().length ? e.getCoalescedEvents() : [e]) { const [x, y] = at(v), k = s.length; if (Math.hypot(x - s[k - 2], y - s[k - 1]) > .006) s.push(x, y); }
    drawPad(); speak();
  };
  pad.onpointerup = pad.onpointercancel = e => { if (e.pointerId === pen) { pen = null; speak(); } };
  const wipe = () => { strokes = []; refresh(); drawPad(); };
  $('wipe').onclick = wipe;
  $('listen').onclick = () => { if (mode === 'listen') { stopEar(); roll = null; note(''); refresh(); } else { if (playing) playing.stop(); startEar(); } };
  $('play').onclick = play;
  $('reset').onclick = () => { net = null; if (playing) playing.stop(); roll = null; note(''); refresh(); };
  $('toTeach').onclick = () => {
    if (mode === 'learning') return;
    if (mode === 'teach') mode = 'idle'; else { if (playing) playing.stop(); stopEar(); mode = 'teach'; }
    roll = null; note(mode === 'teach' ? 'Two to six things, three or more drawings each.' : ''); wipe();
  };
  $('teach').onsubmit = e => {
    e.preventDefault(); if (mode !== 'teach') return;
    const w = [...$('name').value.toLowerCase().trim()].filter(c => B.ABC.indexOf(c) > 0).join('').slice(0, B.WORD);
    if (!strokes.length) return note('Draw it first.');
    if (!w) return note('Give it a name, using the letters a to z.');
    if (!lessons[w] && Object.keys(lessons).length >= 6) return note('Six things is the most I can learn at once.');
    if (!lessons[w]) born[w] = clock();
    (lessons[w] = lessons[w] || []).push(strokes); note(''); wipe();
    const c = lessons[w].length; $('name').value = c < 3 ? w : ''; 
  };
  $('learn').onclick = learn;
  $('save').onclick = async () => {
    try {
      const n = net || await readyMade(), a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([M.wav(M.encode(B.pack(n)))], { type: 'audio/wav' })); a.download = 'earworm.wav'; a.click();
      note('Saved. Send it to someone, and they can open it here or play it out loud.');
    } catch (_) { note('Couldn’t load the AI to save. Check your connection.'); }
  };
  $('file').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    stopEar(); if (playing) playing.stop(); note('Listening to the file…');
    try {
      const c = new (window.AudioContext || window.webkitAudioContext)(), b = await c.decodeAudioData(await f.arrayBuffer()); c.close();
      let ok = false; const re = new M.Resampler(b.sampleRate), L = new M.Listener(v => { ok = ok || v.type === 'done'; if (!ok || v.type === 'done') heard(v); }), x = new Float32Array(b.length);
      for (let k = 0; k < b.numberOfChannels; k++) b.getChannelData(k).forEach((v, i) => x[i] += v / b.numberOfChannels);
      for (let i = 0; i < x.length && !ok; i += 48000) { L.push(re.push(x.subarray(i, i + 48000))); await new Promise(r => setTimeout(r)); }
      if (!ok) { L.push(new Float32Array(M.FS)); }
      if (!ok) { arriving = null; roll = null; refresh(); note('I couldn’t find an AI in that file.'); }
    } catch (_) { note('I can’t open that file. Try an audio or video file.'); }
  };
  addEventListener('resize', () => { drawPad(); frame(); });

  // The video maker drives the page by hand through this.
  window.Earworm = {
    film() { const t = { now: 0 }; clock = () => t.now; film = true; return t; }, frame, heard,
    listen() { mode = 'listen'; ear = { stop() {} }; note('Now play the AI on another device, near this one.'); refresh(); }, hum(v) { level = v; },
    async know() { net = await readyMade(); for (const w of net.words) born[w] = -9; refresh(); },
    async sing(at) { net = await readyMade(); playing = { stop() {} }; const b = B.pack(net); roll = { cols: M.tones(b).slice(M.HEAD), at }; roll.of = roll.cols.length; note(`Playing ${b.length} bytes. Turn it up, and hold the other device close.`); refresh(); return M.encode(b); },
    hush() { playing = null; roll = null; note('Played. Did the other one get it? If not, play it again.'); refresh(); }, draw(s) { strokes = s; refresh(); drawPad(); },
  };
  (function loop() { if (!film) { frame(); requestAnimationFrame(loop); } })();
  drawPad(); refresh();
})();
