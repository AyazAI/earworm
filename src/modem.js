// Earworm modem: bytes <-> sound.
//
// A rising chirp says "start here". Then every 53 ms, 8 tones play at once,
// one from each group of 16, so each moment carries 32 bits. Half of those bits
// are redundancy (a convolutional code), which lets the listener repair the
// parts a cough or a clattering cup wiped out.
(function (root) {
  'use strict';
  const FS = 24000, N = 1024, GUARD = 256, SYM = N + GUARD;
  const BIN0 = 48, GROUPS = 8, TONES = 16;          // 1.1 to 7.1 kHz
  const CHIRP = 6144, GAP = 960;                    // 256 ms chirp, 40 ms rest
  const HEAD = 5;                                   // header symbols
  const BLOCK = 24;                                 // symbols shuffled together
  const BITS = GROUPS * 4;                          // coded bits per symbol
  const K = 11, STATES = 1 << (K - 1), G1 = 0o3345, G2 = 0o3613;
  const SKIP = 154;                                 // where in a symbol we start measuring

  // ---------- small helpers ----------
  function rng(a) {
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function crc32(b) {
    let c = -1;
    for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); }
    return ~c >>> 0;
  }
  const toBits = b => { const o = []; for (const x of b) for (let i = 7; i >= 0; i--) o.push(x >> i & 1); return o; };
  const toBytes = bits => {
    const o = new Uint8Array(bits.length >> 3);
    for (let i = 0; i < o.length * 8; i++) o[i >> 3] |= bits[i] << (7 - (i & 7));
    return o;
  };
  const parity = x => { x ^= x >> 8; x ^= x >> 4; x ^= x >> 2; x ^= x >> 1; return x & 1; };

  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let b = n >> 1;
      for (; j & b; b >>= 1) j ^= b;
      j ^= b;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const h = len >> 1, a = -2 * Math.PI / len;
      for (let k = 0; k < h; k++) {
        const c = Math.cos(a * k), s = Math.sin(a * k);
        for (let i = k; i < n; i += len) {
          const j = i + h, x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c;
          re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y;
        }
      }
    }
  }

  // ---------- error correction ----------
  const OUT = new Uint8Array(STATES * 2);
  for (let s = 0; s < STATES * 2; s++) OUT[s] = parity(s & G1) * 2 + parity(s & G2);

  function convEncode(bits) {
    const o = []; let r = 0;
    for (const b of [...bits, ...new Array(K - 1).fill(0)]) {
      r = (r >> 1) | (b << (K - 1));
      o.push(OUT[r] >> 1, OUT[r] & 1);
    }
    return o;
  }
  // llr > 0 means "probably 1". Without `ended`, decodes a message still arriving.
  function viterbi(llr, ended) {
    const steps = llr.length >> 1, back = new Uint8Array(steps * STATES);
    let m = new Float32Array(STATES).fill(-1e9), n = new Float32Array(STATES); m[0] = 0;
    const half = STATES >> 1;
    for (let t = 0; t < steps; t++) {
      const a = llr[2 * t], b = llr[2 * t + 1], g = [0, b, a, a + b];
      for (let s = 0; s < STATES; s++) {            // s = register's top K-1 bits after the shift
        const lo = (s << 1) & (STATES - 1), top = (s >> (K - 2)) << (K - 1);
        const r0 = top | lo, r1 = r0 | 1;           // the two registers that could lead here
        const p0 = m[lo] + g[OUT[r0]], p1 = m[lo | 1] + g[OUT[r1]];
        if (p1 > p0) { n[s] = p1; back[t * STATES + s] = 1; } else n[s] = p0;
      }
      const x = m; m = n; n = x;
    }
    let s = 0;
    if (!ended) for (let i = 1; i < STATES; i++) if (m[i] > m[s]) s = i;
    const bits = new Uint8Array(steps);
    for (let t = steps - 1; t >= 0; t--) {
      bits[t] = s >> (K - 2);
      s = ((s << 1) & (STATES - 1)) | back[t * STATES + s];
    }
    return bits;
  }

  // ---------- layout ----------
  const perms = {};
  function perm(n) {                                // same shuffle on both ends
    if (perms[n]) return perms[n];
    const p = Array.from({ length: n }, (_, i) => i), r = rng(n * 7 + 1);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
    return perms[n] = p;
  }
  const whiten = bytes => { const r = rng(1234); return Uint8Array.from(bytes, b => b ^ Math.floor(r() * 256)); };
  const headBytes = len => { const h = [len >> 8, len & 255]; return [...h, crc32([0xEA, ...h]) & 255]; };
  const codedBits = len => ((len + 4) * 8 + K - 1) * 2;
  const dataSymbols = len => Math.ceil(codedBits(len) / BITS);
  const seconds = len => (CHIRP + GAP + (HEAD + dataSymbols(len)) * SYM) / FS;

  function* blocks(len) {                           // [first symbol, symbols] of each shuffled block
    const total = dataSymbols(len);
    for (let s = 0; s < total;) {
      let n = Math.min(BLOCK, total - s);
      if (total - s - n < 8) n = total - s;         // no tiny leftover block
      yield [s, n]; s += n;
    }
  }

  function chirpWave() {
    const o = new Float32Array(CHIRP), f0 = 1100, f1 = 7100, T = CHIRP / FS;
    for (let i = 0; i < CHIRP; i++) {
      const t = i / FS, e = Math.min(1, i / 240, (CHIRP - i) / 240);
      o[i] = Math.sin(2 * Math.PI * (f0 * t + (f1 - f0) * t * t / (2 * T))) * e;
    }
    return o;
  }
  const binOf = (sym, g, tone) => BIN0 + (g * TONES + tone) * 2 + (sym & 1); // odd symbols sit between even ones, so echoes miss

  // Which tones play when. Also used to draw the sound.
  function tones(bytes) {
    const h = convEncode(toBits(headBytes(bytes.length))), hb = [];
    for (let i = 0; i < HEAD * BITS; i++) hb.push(h[i % h.length]);
    const p = perm(HEAD * BITS), out = [], cut = bits => {
      for (let i = 0; i < bits.length; i += BITS) {
        const s = [];
        for (let g = 0; g < GROUPS; g++) s.push(bits[i + g * 4] * 8 + bits[i + g * 4 + 1] * 4 + bits[i + g * 4 + 2] * 2 + bits[i + g * 4 + 3]);
        out.push(s);
      }
    };
    cut(p.map(j => hb[j]));
    const c = crc32(bytes), body = whiten([...bytes, c >>> 24, c >>> 16 & 255, c >>> 8 & 255, c & 255]);
    const code = convEncode(toBits(body));
    for (const [s, n] of blocks(bytes.length)) {
      const q = perm(n * BITS);
      cut(q.map(j => code[s * BITS + j] || 0));
    }
    return out;
  }

  function encode(bytes) {
    const syms = tones(bytes), off = CHIRP + GAP;
    const o = new Float32Array(off + syms.length * SYM + 2400), ch = chirpWave();
    for (let i = 0; i < CHIRP; i++) o[i] = ch[i] * .7;
    const r = rng(99), buf = new Float32Array(SYM);
    syms.forEach((s, k) => {
      let best = null, bestPeak = 1e9;
      for (let tries = 0; tries < 6; tries++) {     // pick phases that keep the peaks low, so it can be louder
        buf.fill(0);
        for (let g = 0; g < GROUPS; g++) {
          const w = 2 * Math.PI * binOf(k, g, s[g]) / N, ph = r() * 7;
          for (let i = 0; i < SYM; i++) buf[i] += Math.sin(w * i + ph);
        }
        let pk = 0; for (const x of buf) pk = Math.max(pk, Math.abs(x));
        if (pk < bestPeak) { bestPeak = pk; best = buf.slice(); }
      }
      for (let i = 0; i < SYM; i++) o[off + k * SYM + i] = best[i] * .15 * Math.min(1, (i + 1) / 96, (SYM - i) / 96);
    });
    return o;
  }

  // ---------- listening ----------
  class Listener {
    // on({type:'sync'|'length'|'part'|'done'|'fail', ...})
    constructor(on) {
      this.on = on; this.buf = new Float32Array(FS * 4); this.len = 0; this.base = 0;
      this.look = 0; this.lock = null; this.kept = {};
      const F = this.F = 16384, c = chirpWave();
      this.cr = new Float64Array(F); this.ci = new Float64Array(F); this.cr.set(c);
      fft(this.cr, this.ci);
      this.ce = Math.sqrt(c.reduce((a, x) => a + x * x, 0));
    }
    push(x) {
      if (this.len + x.length > this.buf.length) {
        const b = new Float32Array((this.len + x.length) * 2); b.set(this.buf.subarray(0, this.len)); this.buf = b;
      }
      this.buf.set(x, this.len); this.len += x.length;
      while (this.lock ? this.read() : this.search());
      const keep = (this.lock ? this.lock.at : this.look) - 4800;      // forget what we no longer need
      if (keep - this.base > FS * 8) {
        this.buf.copyWithin(0, keep - this.base, this.len);
        this.len -= keep - this.base; this.base = keep;
      }
    }
    // Slide the known chirp along the recording and find where it matches.
    search() {
      const F = this.F, a = this.look - this.base;
      if (this.len - a < F) return false;
      const re = new Float64Array(F), im = new Float64Array(F), sum = new Float64Array(F + 1);
      for (let i = 0; i < F; i++) { re[i] = this.buf[a + i]; sum[i + 1] = sum[i] + re[i] * re[i]; }
      fft(re, im);
      for (let i = 0; i < F; i++) {                 // correlate, keeping only positive frequencies: gives the envelope
        const w = i > 0 && i < F / 2 ? 2 : 0;
        const x = (re[i] * this.cr[i] + im[i] * this.ci[i]) * w, y = (im[i] * this.cr[i] - re[i] * this.ci[i]) * w;
        re[i] = x; im[i] = -y;
      }
      fft(re, im);
      const span = F - CHIRP; let best = 0, at = 0;
      for (let i = 0; i < span; i++) {
        const v = Math.hypot(re[i], im[i]) / F / (this.ce * Math.sqrt(sum[i + CHIRP] - sum[i] + 1e-7));
        if (v > best) { best = v; at = i; }
      }
      if (best > .16 && at < span - 480) {
        this.lock = { at: this.look + at, start: this.look + at + CHIRP + GAP, sym: 0, E: [], len: 0, score: best };
        this.on({ type: 'sync', score: best });
      } else this.look += best > .16 ? at - 480 : span - 480;
      return true;
    }
    measure(k) {
      const L = this.lock, a = L.start + k * SYM + SKIP - this.base;
      const re = new Float64Array(N), im = new Float64Array(N);
      for (let i = 0; i < N; i++) re[i] = this.buf[a + i];
      fft(re, im);
      const e = new Float64Array(GROUPS * TONES);
      for (let g = 0; g < GROUPS; g++) for (let t = 0; t < TONES; t++) {
        const b = binOf(k, g, t); e[g * TONES + t] = re[b] * re[b] + im[b] * im[b];
      }
      return e;
    }
    // Turn tone loudness into "how sure am I about each bit".
    soften(from, n) {
      const E = this.lock.E, avg = [new Float64Array(GROUPS * TONES), new Float64Array(GROUPS * TONES)], cnt = [0, 0];
      E.forEach((e, k) => { cnt[k & 1]++; for (let i = 0; i < e.length; i++) avg[k & 1][i] += e[i]; });
      // Groups where one tone clearly stands out can be trusted. A group lost to a cheap
      // speaker or heavy compression looks like mush, and gets a small vote.
      const trust = Array.from({ length: GROUPS }, (_, g) => {
        let r = 0;
        for (const e of E) { let top = 0, sum = 1e-12; for (let t = 0; t < TONES; t++) { const v = e[g * TONES + t]; sum += v; if (v > top) top = v; } r += top / sum; }
        return Math.max(.03, r / E.length - .22);
      });
      const out = new Float32Array(n * BITS);
      for (let k = 0; k < n; k++) {
        const e = E[from + k], A = avg[from + k & 1], c = cnt[from + k & 1];
        for (let g = 0; g < GROUPS; g++) {
          let gm = 1e-12, sum = 1e-12; const v = [];
          for (let t = 0; t < TONES; t++) gm += A[g * TONES + t] / c / TONES;
          for (let t = 0; t < TONES; t++) {         // a tone that is always loud (a fan, a whistle) counts for less
            const x = Math.sqrt(e[g * TONES + t] / (gm + A[g * TONES + t] / c)); v.push(x); sum += x * x;
          }
          const s = 1 / Math.sqrt(sum);
          for (let b = 0; b < 4; b++) {
            let one = 0, zero = 0;
            for (let t = 0; t < TONES; t++) if (t >> (3 - b) & 1) one = Math.max(one, v[t]); else zero = Math.max(zero, v[t]);
            out[k * BITS + g * 4 + b] = (one - zero) * s * trust[g];
          }
        }
      }
      return out;
    }
    read() {
      const L = this.lock, a = L.start + L.sym * SYM + SKIP + N;
      if (this.base + this.len < a) return false;
      L.E.push(this.measure(L.sym)); L.sym++;
      if (L.sym === HEAD) {
        const v = this.soften(0, HEAD), p = perm(HEAD * BITS), n = (24 + K - 1) * 2, llr = new Float32Array(n);
        p.forEach((j, i) => llr[j % n] += v[i]);
        const h = toBytes(viterbi(llr, true).subarray(0, 24)), len = h[0] << 8 | h[1];
        if (h[2] !== headBytes(len)[2] || !len || len > 2048) return this.giveUp('header');
        L.len = len; L.blocks = [...blocks(len)]; L.b = 0; L.llr = new Float32Array(dataSymbols(len) * BITS);
        this.on({ type: 'length', bytes: len, symbols: dataSymbols(len), seconds: dataSymbols(len) * SYM / FS });
      } else if (L.sym > HEAD) {
        const [s, n] = L.blocks[L.b], got = L.sym - HEAD;
        const e = L.E[L.sym - 1], loud = [];         // the loudest tone in each group, for drawing
        for (let g = 0; g < GROUPS; g++) { let b = 0; for (let t = 1; t < TONES; t++) if (e[g * TONES + t] > e[g * TONES + b]) b = t; loud.push(b); }
        this.on({ type: 'tick', symbol: got, of: dataSymbols(L.len), tones: loud });
        if (got === s + n) {
          const v = this.soften(HEAD + s, n), q = perm(n * BITS);
          q.forEach((j, i) => L.llr[s * BITS + j] = v[i]);
          L.b++;
          if (L.b === L.blocks.length) return this.finish();
          const bits = viterbi(L.llr.subarray(0, got * BITS), false);
          const sure = Math.max(0, bits.length - 60) >> 3;             // the newest bits aren't settled yet
          this.on({ type: 'part', bytes: whiten(toBytes(bits.subarray(0, sure * 8))).subarray(0, L.len), of: L.len });
        }
      }
      return true;
    }
    finish() {
      const L = this.lock, n = codedBits(L.len), tryIt = llr => {
        const b = whiten(toBytes(viterbi(llr.subarray(0, n), true).subarray(0, (L.len + 4) * 8)));
        const body = b.subarray(0, L.len), c = b.subarray(L.len);
        return ((c[0] << 24 | c[1] << 16 | c[2] << 8 | c[3]) >>> 0) === crc32(body) ? body : null;
      };
      let ok = tryIt(L.llr);
      const old = this.kept[L.len];                 // two bad copies can add up to one good one
      if (!ok && old) { for (let i = 0; i < old.length; i++) L.llr[i] += old[i]; ok = tryIt(L.llr); }
      if (!ok) { this.kept[L.len] = L.llr; return this.giveUp('checksum'); }
      this.kept = {}; this.look = L.start + L.sym * SYM; this.lock = null;
      this.on({ type: 'done', bytes: ok });
      return true;
    }
    giveUp(why) {
      const L = this.lock;
      this.look = why === 'header' ? L.at + 480 : L.start + L.sym * SYM; this.lock = null;
      this.on({ type: 'fail', why });
      return true;
    }
  }

  // Any sample rate in, 24 kHz out, chunk by chunk.
  class Resampler {
    constructor(rate) {
      this.step = rate / FS; this.pos = 0; this.tail = new Float32Array(0);
      this.cut = Math.min(1, FS / rate) * .94; this.half = Math.ceil(12 / this.cut);
    }
    push(x) {
      const b = new Float32Array(this.tail.length + x.length); b.set(this.tail); b.set(x, this.tail.length);
      const o = [], H = this.half, c = this.cut; let p = this.pos;
      for (; p + H + 1 < b.length; p += this.step) {
        const i0 = Math.floor(p); let v = 0;
        for (let i = Math.max(0, i0 - H + 1); i <= i0 + H; i++) {
          const d = (i - p) * c, w = Math.cos(Math.PI * (i - p) / (2 * H + 2));
          v += b[i] * (d ? Math.sin(Math.PI * d) / (Math.PI * d) : 1) * w * w;
        }
        o.push(v * c);
      }
      const drop = Math.max(0, Math.floor(p) - H - 1);
      this.tail = b.slice(drop); this.pos = p - drop;
      return Float32Array.from(o);
    }
  }

  function wav(x, rate = FS) {
    const b = new DataView(new ArrayBuffer(44 + x.length * 2)), s = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
    s(0, 'RIFF'); b.setUint32(4, 36 + x.length * 2, true); s(8, 'WAVEfmt '); b.setUint32(16, 16, true);
    b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true);
    b.setUint16(32, 2, true); b.setUint16(34, 16, true); s(36, 'data'); b.setUint32(40, x.length * 2, true);
    x.forEach((v, i) => b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 32767, true));
    return new Uint8Array(b.buffer);
  }

  const api = { FS, SYM, CHIRP, GAP, HEAD, GROUPS, TONES, encode, tones, binOf, N, seconds, Listener, Resampler, wav };
  if (typeof module !== 'undefined') module.exports = api; else root.Modem = api;
})(this);
