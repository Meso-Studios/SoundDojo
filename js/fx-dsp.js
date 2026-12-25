// Effects. Pure DSP. process(iL,iR,oL,oR,n,T,sL,sR). T = {bpm, beat, playing}
import { TAU, m2f, f2m, clamp, fft, hann, Yin, parab, Psola } from './dsp-core.js';
import { EFFECTS, defaults, SYNC_BEATS, SCALES, SCALE_NAMES } from './plugin-defs.js';
import { Filt } from './synth-dsp.js';
const db = x => 10 ** (x / 20), frac = x => x - Math.floor(x), lerp = (a, b, t) => a + (b - a) * t, coef = (ms, sr) => 1 - Math.exp(-1 / (Math.max(.01, ms) * .001 * sr));
const herm = (b, M, r) => { const i = Math.floor(r), f = r - i, a = b[i - 1 & M], c = b[i & M], d = b[i + 1 & M], e = b[i + 2 & M], k = (d - a) * .5, v = c - d, w = k + v, q = w + v + (e - c) * .5; return (((q * f - (w + q)) * f + k) * f) + c; };
class BQ { // biquad
  constructor() { this.b0 = 1; this.b1 = this.b2 = this.a1 = this.a2 = 0; this.x1 = this.x2 = this.y1 = this.y2 = 0; }
  set(t, f, q, g, sr) { f = clamp(f, 10, sr * .48); const w = TAU * f / sr, c = Math.cos(w), s = Math.sin(w), A = 10 ** (g / 40), al = s / (2 * q); let b0, b1, b2, a0, a1, a2;
    if (t === 'lp') { b1 = 1 - c; b0 = b2 = b1 / 2; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; } else if (t === 'hp') { b1 = -(1 + c); b0 = b2 = (1 + c) / 2; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; } else if (t === 'bp') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
    else if (t === 'pk') { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = b1; a2 = 1 - al / A; } else { const m = t === 'ls' ? 1 : -1, r = 2 * Math.sqrt(A) * al; b0 = A * (A + 1 - m * (A - 1) * c + r); b1 = m * 2 * A * (A - 1 - m * (A + 1) * c); b2 = A * (A + 1 - m * (A - 1) * c - r); a0 = A + 1 + m * (A - 1) * c + r; a1 = -2 * m * (A - 1 + m * (A + 1) * c); a2 = A + 1 + m * (A - 1) * c - r; }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0; return this; }
  run(x) { const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2; this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = Math.abs(y) < 1e-20 ? 0 : y; return y; }
}
const pair = () => [new BQ, new BQ];
class Fx { constructor(sr, p) { this.sr = sr; this.p = p; this.init(); this.up(); } init() { } up() { } }

// ---- EQ ----
class Eq extends Fx {
  init() { this.f = Array.from({ length: 9 }, pair); this.act = []; }
  up() { const p = this.p, s = this.sr, ty = ['hp', 'ls', 'pk', 'pk', 'pk', 'hs', 'lp']; this.act = []; for (let i = 0; i < 7; i++) if (p['on' + i] && (i % 6 === 0 || Math.abs(p['g' + i]) > .02)) { this.act.push(i); this.f[i].forEach(b => b.set(ty[i], p['f' + i], p['q' + i], p['g' + i], s)); if (i % 6 === 0) { const j = i ? 8 : 7; this.act.push(j); this.f[j].forEach(b => b.set(ty[i], p['f' + i], .7, 0, s)); } } this.g = db(p.out); }
  process(l, r, L, R, n) { for (let i = 0; i < n; i++) { let a = l[i], b = r[i]; for (const k of this.act) { a = this.f[k][0].run(a); b = this.f[k][1].run(b); } L[i] = a * this.g; R[i] = b * this.g; } }
}
// ---- Compressor ----
class Comp extends Fx {
  init() { this.g = 0; this.e = 0; this.h = pair(); this.g2 = 0; }
  up() { const p = this.p, s = this.sr, m = p.type; this.at = coef(p.att * (m === 1 ? 2.5 : m === 2 ? .3 : 1), s); this.rl = coef(p.rel, s); this.slow = coef(p.rel * 6, s); this.h.forEach(b => b.set('hp', p.hpf, .7, 0, s)); this.mk = db(p.gain); }
  process(l, r, L, R, n, T, sl, sr) {
    const p = this.p, sc = sl || l, sd = sl ? sr : r, k = p.knee, th = p.thr, sl0 = 1 - 1 / p.rat, m = p.type; let mn = 0;
    for (let i = 0; i < n; i++) { const a = this.h[0].run(sc[i]), b = this.h[1].run(sd[i]), x = 20 * Math.log10(Math.max(Math.abs(a), Math.abs(b), 1e-6)) - th; let gr = x < -k / 2 ? 0 : x > k / 2 ? x * sl0 : sl0 * (x + k / 2) ** 2 / (2 * k || 1); if (gr > this.g) this.g += (gr - this.g) * this.at; else this.g += (gr - this.g) * this.rl * (m === 3 || m === 1 ? .35 + .65 * Math.min(1, Math.abs(this.g - this.g2) / 4) : 1); this.g2 += (this.g - this.g2) * this.slow; const v = 10 ** (-this.g / 20) * this.mk; let q = l[i] * v, w = r[i] * v; if (m === 2) { q = Math.tanh(q * 1.15) * .93; w = Math.tanh(w * 1.15) * .93; } L[i] = q; R[i] = w; if (this.g > mn) mn = this.g; }
    this.meter = -mn;
  }
}
// ---- Look-ahead limiter ----
class Lim { constructor(sr) { this.N = 256; this.d = [new Float32Array(256), new Float32Array(256)]; this.w = 0; this.la = Math.min(200, Math.round(sr * .0025)); this.g = 1; this.h = 0; this.t = 1; this.rl = coef(90, sr); this.at = 1 - Math.exp(-5 / this.la); this.pl = 0; this.pr = 0; }
  run(l, r, c) { const d = this.d, w = this.w; const pk = Math.max(Math.abs(l), Math.abs(r), Math.abs((l + this.pl) * .5) * 1.12, Math.abs((r + this.pr) * .5) * 1.12); this.pl = l; this.pr = r; d[0][w] = l; d[1][w] = r; const need = pk > c ? c / pk : 1; if (need <= this.t) { this.t = need; this.h = this.la + 8; } else if (this.h > 0) this.h--; else this.t += (1 - this.t) * this.rl; if (need < this.t) this.t = need; this.g += (this.t - this.g) * (this.t < this.g ? this.at : .25); const q = w - this.la & 255; this.w = w + 1 & 255; this.a = clamp(d[0][q] * this.g, -c, c); this.b = clamp(d[1][q] * this.g, -c, c); } }
// ---- MaxForge ----
class Maxi extends Fx {
  init() { this.x = Array.from({ length: 12 }, pair); this.e = [0, 0, 0]; this.lim = new Lim(this.sr); this.b = new Float32Array(6); this.meter = [0, 0, 0, 0]; }
  up() { const p = this.p, s = this.sr; ['lp', 'lp', 'hp', 'hp'].forEach((t, i) => this.x[i].forEach(b => b.set(t, p.x1, .7071, 0, s))); ['lp', 'lp', 'hp', 'hp'].forEach((t, i) => this.x[4 + i].forEach(b => b.set(t, p.x2, .7071, 0, s))); ['lp', 'lp', 'hp', 'hp'].forEach((t, i) => this.x[8 + i].forEach(b => b.set(t, p.x2, .7071, 0, s))); this.at = [0, 1, 2].map(i => coef(p['a' + i], s)); this.rl = [0, 1, 2].map(i => coef(p['l' + i], s)); this.gg = [0, 1, 2].map(i => db(p['g' + i])); this.sl = [0, 1, 2].map(i => 1 - 1 / p['r' + i]); this.gi = db(p.in); this.c = db(p.ceil); }
  process(l, r, L, R, n) {
    const p = this.p, X = this.x, b = this.b, m = [0, 0, 0, 0], sat = [p.s0, p.s1, p.s2], th = [p.t0, p.t1, p.t2];
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 2; c++) { const x = (c ? r : l)[i] * this.gi, lo = X[1][c].run(X[0][c].run(x)), rest = X[3][c].run(X[2][c].run(x)); b[c] = X[9][c].run(X[8][c].run(lo)) + X[11][c].run(X[10][c].run(lo)); b[2 + c] = X[5][c].run(X[4][c].run(rest)); b[4 + c] = X[7][c].run(X[6][c].run(rest)); }
      let a = 0, z = 0; for (let k = 0; k < 3; k++) { const q = 20 * Math.log10(Math.max(Math.abs(b[k * 2]), Math.abs(b[k * 2 + 1]), 1e-6)) - th[k], gr = q > 0 ? q * this.sl[k] : 0; this.e[k] += (gr - this.e[k]) * (gr > this.e[k] ? this.at[k] : this.rl[k]); if (this.e[k] > m[k]) m[k] = this.e[k]; const g = 10 ** (-this.e[k] / 20) * this.gg[k]; let u = b[k * 2] * g, v = b[k * 2 + 1] * g; if (sat[k] > .001) { const d = 1 + sat[k] * 5, o = 1 / (1 + sat[k] * 1.6); u = Math.tanh(u * d) * o; v = Math.tanh(v * d) * o; } if (k === 2 && p.wid !== 1) { const M = (u + v) / 2, S = (u - v) / 2 * p.wid; u = M + S; v = M - S; } a += u; z += v; }
      this.lim.run(a, z, this.c); L[i] = this.lim.a; R[i] = this.lim.b; const q = -20 * Math.log10(this.lim.g + 1e-9); if (q > m[3]) m[3] = q;
    } this.meter = m;
  }
}
// ---- Goodify: preset of MaxForge ----
class Good extends Fx {
  init() { this.m = new Maxi(this.sr, defaults(EFFECTS.maxforge)); }
  up() { const a = this.p.amt, F = [[2, -.5, 1.5, .5, .2, .1], [3, 0, 1, .4, .5, .2], [0, .5, 4, .1, .2, .5], [2, 1.5, 2.5, .6, .6, .4]][this.p.mode], q = this.m.p; for (let k = 0; k < 3; k++) { q['g' + k] = F[k] * a + 5 * a; q['s' + k] = F[3 + k] * a; q['t' + k] = -12 - a * 14; q['r' + k] = 1.5 + a * 3.5; } q.in = a * (this.p.mode === 3 ? 7 : 4); q.x1 = 200; q.x2 = 3200; this.m.up(); }
  process(...a) { this.m.process(...a); this.meter = this.m.meter[3]; }
}
// ---- Reverb: 16 line FDN with shimmer ----
class Verb extends Fx {
  init() { this.N = 16; this.B = 1 << 15; this.M = this.B - 1; this.d = Array.from({ length: 16 }, () => new Float32Array(this.B)); this.pre = [new Float32Array(1 << 14), new Float32Array(1 << 14)]; this.w = 0; this.z = new Float32Array(16); this.o = new Float32Array(16); this.ap = Array.from({ length: 8 }, () => new Float32Array(2048)); this.apl = [142, 107, 379, 277, 159, 113, 391, 263]; this.ph = Float32Array.from({ length: 16 }, (_, i) => i / 16); this.lc = pair(); this.sh = new Float32Array(1 << 14); this.sp = 0; this.shz = 0; this.en = 0; this.len = new Float32Array(16); this.ct = new Float32Array(16); }
  up() { const p = this.p, s = this.sr, base = [[743, 811, 887, 953, 1021, 1097, 1163, 1231, 1297, 1373, 1451, 1523, 1601, 1669, 1741, 1811], [1493, 1621, 1747, 1889, 2017, 2143, 2281, 2411, 2539, 2677, 2801, 2939, 3067, 3191, 3331, 3461], [613, 701, 787, 857, 941, 1019, 1103, 1187, 1259, 1361, 1439, 1511, 1607, 1693, 1777, 1861], [2203, 2447, 2689, 2917, 3167, 3407, 3643, 3889, 4127, 4373, 4603, 4861, 5101, 5347, 5581, 5827], [3001, 3407, 3823, 4231, 4649, 5059, 5471, 5881, 6287, 6701, 7109, 7517, 7927, 8329, 8737, 9151]][p.type]; for (let i = 0; i < 16; i++) { this.ct[i] = base[i] * p.size * s / 44100; this.g = this.g || new Float32Array(16); } this.dec(); this.dk = 1 - Math.exp(-TAU * p.damp / s); this.lc.forEach(b => b.set('hp', p.lc, .7, 0, s)); }
  dec() { for (let i = 0; i < 16; i++) this.g[i] = 10 ** (-3 * this.ct[i] / this.sr / this.p.dec); }
  process(l, r, L, R, n) {
    const p = this.p, M = this.M, pr = Math.round(p.pre * .001 * this.sr), d = this.d, o = this.o, z = this.z, mod = p.mod * 9, dk = this.dk, PM = 16383; if (this.len[0] === 0) this.len.set(this.ct); for (let i = 0; i < 16; i++) { this.ph[i] += n / this.sr * (.13 + i * .031); this.len[i] += clamp(this.ct[i] - this.len[i], -8, 8) * .5; }
    const dl = this.len.map((v, i) => v + mod * (1 + Math.sin(TAU * this.ph[i])));
    if (!this.dl0) this.dl0 = dl.slice(); const st = dl.map((v, i) => (v - this.dl0[i]) / n);
    for (let i = 0; i < n; i++) {
      const w = this.w; this.pre[0][w & PM] = this.lc[0].run(l[i]); this.pre[1][w & PM] = this.lc[1].run(r[i]); let a = this.pre[0][w - pr & PM], b = this.pre[1][w - pr & PM]; const dry = Math.abs(l[i]) + Math.abs(r[i]); this.en += (dry - this.en) * (dry > this.en ? .01 : .0003);
      for (let k = 0; k < 4; k++) { let D = this.ap[k], q = D[w - this.apl[k] & 2047], v = a - .62 * q; D[w & 2047] = v; a = q + .62 * v; D = this.ap[k + 4]; q = D[w - this.apl[k + 4] - 7 & 2047]; v = b - .62 * q; D[w & 2047] = v; b = q + .62 * v; }
      let sum = 0; for (let k = 0; k < 16; k++) { this.dl0[k] += st[k]; const t = w - this.dl0[k], j = Math.floor(t), f = t - j; const x = d[k][j & M] * (1 - f) + d[k][j + 1 & M] * f; z[k] += (x - z[k]) * dk; o[k] = z[k] * this.g[k]; sum += o[k]; }
      sum *= .125; let sh = 0; if (p.shim > .001) { const S = 4096; this.sh[w & PM] = (o[0] + o[5] + o[10] + o[15]) * .5; this.sp = (this.sp + 1) % S; const g1 = .5 - .5 * Math.cos(TAU * this.sp / S), p2 = (this.sp + S / 2) % S, g2 = .5 - .5 * Math.cos(TAU * p2 / S); sh = (this.sh[w - S + this.sp - 2 & PM] * g1 + this.sh[w - S + p2 - 2 & PM] * g2) * p.shim * .55; this.shz += (sh - this.shz) * .4; sh = this.shz; }
      let ol = 0, or = 0; for (let k = 0; k < 16; k++) { const y = o[k]; d[k][w & M] = y - sum + ((k & 1 ? b : a) * (k & 2 ? -.5 : .5)) + sh * (k & 4 ? -.5 : .5); if (k & 1) or += k & 4 ? -y : y; else ol += k & 4 ? -y : y; } this.w = w + 1 & 0x3fffffff;
      const m = (ol + or) * .5, s = (ol - or) * .5 * p.wid, du = 1 - p.duck * Math.min(1, this.en * 4); L[i] = (m + s) * .55 * du; R[i] = (m - s) * .55 * du;
    } this.dl0 = dl;
  }
}
// ---- Delay ----
class Delay extends Fx {
  init() { this.B = 1 << 18; this.d = [new Float32Array(this.B), new Float32Array(this.B)]; this.w = 0; this.t = 0; this.f = [pair(), pair()]; this.ph = 0; this.en = 0; this.rp = 0; }
  up() { this.f[0].forEach(b => b.set('hp', this.p.lo, .7, 0, this.sr)); this.f[1].forEach(b => b.set('lp', this.p.hi, .7, 0, this.sr)); }
  process(l, r, L, R, n, T) {
    const p = this.p, M = this.B - 1, tg = clamp(p.sync ? SYNC_BEATS[p.div] * 60 / T.bpm * this.sr : p.ms * .001 * this.sr, 32, this.B - 4000), d = this.d; if (!this.t) this.t = tg; const g = 1 + p.drv * 4, ig = 1 / (1 + p.drv * 2);
    for (let i = 0; i < n; i++) { this.t += (tg - this.t) * (p.mode === 2 ? .00025 : .003); this.ph += (p.mode === 2 ? .9 : .5) / this.sr; const wob = Math.sin(TAU * this.ph) * p.mod * this.sr * .0018 + (p.mode === 2 ? Math.sin(TAU * this.ph * 7.3) * p.mod * this.sr * .00016 : 0), w = this.w; let a, b; if (p.mode === 3) { const S = Math.round(tg); this.rp = (this.rp + 1) % S; const x = this.rp / S, g1 = Math.min(1, x * 20, (1 - x) * 20); a = d[0][w - 2 * this.rp - 1 & M] * g1; b = d[1][w - 2 * this.rp - 1 & M] * g1; } else { a = herm(d[0], M, w - this.t - wob - 3); b = herm(d[1], M, w - this.t + wob - 3); }
      a = this.f[1][0].run(this.f[0][0].run(a)); b = this.f[1][1].run(this.f[0][1].run(b)); if (p.drv > .01) { a = Math.tanh(a * g) * ig; b = Math.tanh(b * g) * ig; } const dry = Math.abs(l[i]) + Math.abs(r[i]); this.en += (dry - this.en) * (dry > this.en ? .01 : .0002);
      if (p.mode === 1) { d[0][w & M] = Math.tanh((l[i] + r[i]) * .6 + b * p.fb); d[1][w & M] = Math.tanh(a * p.fb); } else { d[0][w & M] = Math.tanh(l[i] + a * p.fb); d[1][w & M] = Math.tanh(r[i] + b * p.fb); } this.w++; const du = 1 - p.duck * Math.min(1, this.en * 4); L[i] = a * du; R[i] = b * du; }
  }
}
// ---- Distortion, 4x oversampled ----
const OS = 4, FIR = (() => { const N = 48, h = new Float32Array(N); let s = 0; for (let i = 0; i < N; i++) { const t = (i - (N - 1) / 2) / OS * .9; h[i] = (Math.sin(Math.PI * t) / (Math.PI * t)) * (.42 - .5 * Math.cos(TAU * i / (N - 1)) + .08 * Math.cos(2 * TAU * i / (N - 1))); s += h[i]; } return h.map(v => v / s); })();
class Dist extends Fx {
  init() { this.h = pair(); this.t = pair(); this.cab = [pair(), pair(), pair()]; this.ub = [new Float32Array(16), new Float32Array(16)]; this.db = [new Float32Array(64), new Float32Array(64)]; this.uw = 0; this.dw = 0; this.dc = [0, 0, 0, 0]; }
  up() { const p = this.p, s = this.sr; this.h.forEach(b => b.set('hp', p.pre, .7, 0, s)); this.t.forEach(b => b.set('lp', p.tone, .7, 0, s)); this.cab[0].forEach(b => b.set('hp', 90, .8, 0, s)); this.cab[1].forEach(b => b.set('pk', 2600, 1.1, 6, s)); this.cab[2].forEach(b => b.set('lp', 4600, .9, 0, s)); this.o = db(p.out); }
  sh(x) { const p = this.p, m = p.mode, d = p.drv, b = p.bias * .5; switch (m) { case 0: { const g = 1 + d * d * 30, y = x * g + b; return (y > 0 ? 1 - Math.exp(-y) : -1.2 * (1 - Math.exp(y / 1.2))) / (1 + d * .4); } case 1: { const g = 1 + d * 8; return Math.tanh(x * g + b) / Math.sqrt(g) * 1.15; } case 2: { const g = 1 + d * d * 160, y = x * g + b; return Math.sign(y) * (1 - Math.exp(-Math.abs(y) * 1.4)) * .7; } case 3: { const g = 1 + d * d * 50; return clamp(x * g + b, -.7, .7); } case 4: { const g = 1 + d * 9; return Math.sin((x * g + b) * 1.5708) * .75; } case 5: { const g = 2 + d * d * 140; let y = Math.tanh(x * g + b * .6); return Math.tanh(y * 1.6 + .15) * .62; } default: return Math.tanh((Math.abs(x) * d + x * (1 - d) + b) * (1 + d * 5)) * .8; } }
  process(l, r, L, R, n) {
    const K = FIR.length / OS; for (let i = 0; i < n; i++) { this.uw = this.uw + 1 & 15; for (let c = 0; c < 2; c++) { const U = this.ub[c], D = this.db[c]; U[this.uw] = this.h[c].run((c ? r : l)[i]); let y = 0; for (let k = 0; k < OS; k++) { let s = 0; for (let j = 0; j < K; j++) s += U[this.uw - j & 15] * FIR[j * OS + k]; D[(this.dw + k) & 63] = this.sh(s * OS); } const e = this.dw + OS - 1; for (let j = 0; j < FIR.length; j++) y += D[e - j & 63] * FIR[j]; const q = y - this.dc[c] + .9975 * this.dc[c + 2]; this.dc[c] = y; this.dc[c + 2] = q; y = q; if (this.p.mode === 5) for (const F of this.cab) y = F[c].run(y); y = this.t[c].run(y) * this.o; if (c) R[i] = y; else L[i] = y; } this.dw = this.dw + OS & 63; }
  }
}
// ---- Swirl ----
class Swirl extends Fx {
  init() { this.d = [new Float32Array(8192), new Float32Array(8192)]; this.w = 0; this.ph = 0; this.a = [new Float32Array(16), new Float32Array(16)]; this.z = [0, 0]; }
  process(l, r, L, R, n, T) {
    const p = this.p, s = this.sr, m = p.mode, hz = p.sync ? T.bpm / 60 / SYNC_BEATS[p.div] : p.rate; const D = this.d;
    for (let i = 0; i < n; i++) { this.ph += hz / s; if (this.ph >= 1) this.ph -= 1; const w = this.w++; for (let c = 0; c < 2; c++) { const x = (c ? r : l)[i], q = this.ph + c * p.wid * (m > 3 ? .5 : .25), lf = Math.sin(TAU * q); let y = x;
      if (m < 2) { D[c][w & 8191] = x + this.z[c] * p.fb * .5; const b = s * .011, dp = p.dep * s * (m ? .0035 : .005); y = herm(D[c], 8191, w - b - dp * lf - 2); if (m) { y = (y + herm(D[c], 8191, w - b * 1.3 - dp * Math.sin(TAU * (q * 1 + .333)) - 2) + herm(D[1 - c], 8191, w - b * 1.6 - dp * Math.sin(TAU * (q + .667)) - 2)) * .62; } this.z[c] = y; }
      else if (m === 2) { D[c][w & 8191] = Math.tanh(x + this.z[c] * p.fb); y = herm(D[c], 8191, w - s * (.0004 + .0045 * p.dep * (.5 + .5 * lf)) - 2); this.z[c] = y; }
      else if (m === 3) { const f = 200 * 2 ** ((.5 + .5 * lf) * p.dep * 5.5), t = Math.tan(Math.PI * Math.min(f, s * .4) / s), g = (t - 1) / (t + 1), A = this.a[c]; y = x + this.z[c] * p.fb; for (let k = 0; k < 6; k++) { const o = g * y + A[k * 2] - g * A[k * 2 + 1]; A[k * 2] = y; A[k * 2 + 1] = o; y = o; } this.z[c] = y; }
      else if (m === 4) y = x * (1 - p.dep * (.5 + .5 * lf)); else if (m === 5) y = x * (1 - p.dep * (.5 + .5 * (c ? lf : Math.sin(TAU * this.ph)))); else y = x * Math.sin(TAU * (this.rg = frac((this.rg || 0) + (c ? 0 : (20 + p.dep * 1800 * (.5 + .5 * lf * .3)) / s))));
      if (c) R[i] = y; else L[i] = y; } }
  }
}
// ---- Dusty ----
class Dusty extends Fx {
  init() { this.d = [new Float32Array(8192), new Float32Array(8192)]; this.w = 0; this.t = 0; this.h = [0, 0]; this.c = 0; this.f = [pair(), pair(), pair()]; this.nz = 0; this.ck = 0; this.wr = 0; this.dp = 1; this.dt = 1; this.cv = 0; this.ev = 0; }
  up() { const p = this.p, s = this.sr; this.f[0].forEach(b => b.set('hp', p.lo, .7, 0, s)); this.f[1].forEach(b => b.set('lp', p.hi, .8, 0, s)); this.f[2].forEach(b => b.set('bp', 3200, .8, 0, s)); }
  process(l, r, L, R, n) {
    const p = this.p, s = this.sr, q = 2 ** (p.bits - 1), st = p.rate / s, g = 1 + p.sat * 4, ig = 1 / (1 + p.sat * 2.2); this.wr += (Math.random() - .5 - this.wr * .02) * .05;
    if (Math.random() < p.drop * n / s * 3) this.dt = .15 + Math.random() * .4; else if (Math.random() < n / s * 9) this.dt = 1;
    let pk = 0; for (let i = 0; i < n; i += 2) pk = Math.max(pk, Math.abs(l[i]), Math.abs(r[i])); const live = pk > 1e-4 ? 1 : 0, ek = live ? .002 : 1 / (s * .7);
    for (let i = 0; i < n; i++) { this.ev += (live - this.ev) * ek; this.t += 1 / s; const w = this.w++; const wob = 60 + p.wow * s * .0022 * (1 + .75 * Math.sin(TAU * .55 * this.t) + .25 * Math.sin(TAU * 1.31 * this.t + this.wr)) + p.flut * s * .00022 * (1 + Math.sin(TAU * 7.7 * this.t) * .7 + .3 * Math.sin(TAU * 13.1 * this.t)); this.c += st; const S = this.c >= 1; if (S) this.c -= Math.floor(this.c); this.dp += (this.dt - this.dp) * .002; const ns = Math.random() * 2 - 1; if (Math.random() < p.crk * 9 / s) this.ck = (.3 + Math.random()) * (Math.random() < .5 ? -1 : 1); this.ck *= .82; const cr = this.ck * p.crk * .32 + (Math.random() < .002 * p.crk ? ns * .05 : 0);
      for (let c = 0; c < 2; c++) { this.d[c][w & 8191] = (c ? r : l)[i]; let y = herm(this.d[c], 8191, w - wob - 2); if (p.sat > .001) y = Math.tanh(y * g) * ig; if (st < .999) { if (S) this.h[c] = y; y = this.h[c]; } if (p.bits < 15.9) y = Math.round(y * q) / q; y = y * this.dp + (this.f[2][c].run((c ? Math.random() * 2 - 1 : ns) * p.hiss * .05) + cr * (c ? .8 : 1)) * this.ev; y = this.f[1][c].run(this.f[0][c].run(y)); if (c) R[i] = y; else L[i] = y; } }
  }
}
// ---- Love Filter ----
const sh = (s, q, o) => s === 0 ? Math.sin(TAU * q) : s === 1 ? 1 - 4 * Math.abs(frac(q + .25) - .5) : s === 2 ? 2 * q - 1 : s === 3 ? 1 - 2 * q : s === 4 ? (q < .5 ? 1 : -1) : s === 5 ? o.r : o.q + (o.r - o.q) * q;
class Love extends Fx {
  init() { this.f = [new Filt(this.sr), new Filt(this.sr)]; this.ph = 0; this.r = 0; this.q = 0; this.e = 0; this.cv = null; }
  process(l, r, L, R, n, T) { const p = this.p; let e = 0; for (let i = 0; i < n; i++) { const a = Math.max(Math.abs(l[i]), Math.abs(r[i])); this.e += (a - this.e) * (a > this.e ? .02 : 1 / (p.es * .001 * this.sr)); } const o = this.ph; if (p.sync && T.playing) this.ph = frac(T.beat / SYNC_BEATS[p.div]); else this.ph = frac(this.ph + n / this.sr * (p.sync ? T.bpm / 60 / SYNC_BEATS[p.div] : p.lr)); if (this.ph < o) { this.q = this.r; this.r = Math.random() * 2 - 1; } const tg = Math.log2(p.cut) + sh(p.ls, this.ph, this) * p.ld * 3 + Math.min(1, this.e * 2) * p.ed * 6; this.cv = this.cv == null ? tg : this.cv + (tg - this.cv) * .5; this.f[0].set(p.ft, 2 ** this.cv, p.res, p.drv); this.f[1].set(p.ft, 2 ** this.cv, p.res, p.drv); for (let i = 0; i < n; i++) { L[i] = this.f[0].run(l[i]); R[i] = this.f[1].run(r[i]); } this.meter = clamp((this.cv - 4.3) / 10, 0, 1); }
}
// ---- Gate / de-ess ----
class Gate extends Fx {
  init() { this.g = 0; this.h = 0; this.f = pair(); this.e = 0; this.hp = pair(); } up() { this.f.forEach(b => b.set('hp', this.p.essf, .7, 0, this.sr)); }
  process(l, r, L, R, n) { const p = this.p, t = db(p.thr), fl = p.floor <= -79 ? 0 : db(p.floor), at = coef(p.att, this.sr), rl = coef(p.rel, this.sr); for (let i = 0; i < n; i++) { const a = Math.max(Math.abs(l[i]), Math.abs(r[i])); if (a > t) this.h = p.hold * .001 * this.sr + 64; else if (this.h > 0) this.h--; const tg = this.h > 0 ? 1 : fl; this.g += (tg - this.g) * (tg > this.g ? at : rl); let x = l[i], y = r[i]; if (p.ess > .001) { const u = this.f[0].run(x), v = this.f[1].run(y), q = Math.max(Math.abs(u), Math.abs(v)); this.e += (q - this.e) * (q > this.e ? .05 : .002); const k = Math.min(1, Math.max(0, this.e * 14 - .25)) * p.ess; x -= u * k; y -= v * k; } L[i] = x * this.g; R[i] = y * this.g; } this.meter = 20 * Math.log10(this.g + 1e-4); }
}
// ---- Width ----
class Wide extends Fx {
  init() { this.f = pair(); this.t = [pair(), pair()]; this.d = new Float32Array(4096); this.w = 0; } up() { const p = this.p; this.f.forEach(b => b.set('hp', p.mono, .6, 0, this.sr)); this.t[0].forEach(b => b.set('ls', 600, .6, -p.tilt, this.sr)); this.t[1].forEach(b => b.set('hs', 1600, .6, p.tilt, this.sr)); this.g = db(p.gain); }
  process(l, r, L, R, n) { const p = this.p, h = Math.round(p.haas * .001 * this.sr); for (let i = 0; i < n; i++) { this.d[this.w & 4095] = r[i]; const y = h ? this.d[this.w - h & 4095] : r[i]; this.w++; const m = (l[i] + y) * .5, s = this.f[0].run((l[i] - y) * .5) * p.wid; let a = m + s, b = m - s; if (p.tilt) { a = this.t[1][0].run(this.t[0][0].run(a)); b = this.t[1][1].run(this.t[0][1].run(b)); } L[i] = a * this.g; R[i] = (p.inv ? -b : b) * this.g; } }
}
// ---- Isolator ----
class Iso extends Fx {
  init() { this.f = Array.from({ length: 8 }, pair); const s = this.sr; ['lp', 'lp', 'hp', 'hp'].forEach((t, i) => { this.f[i].forEach(b => b.set(t, 250, .7071, 0, s)); this.f[4 + i].forEach(b => b.set(t, 3500, .7071, 0, s)); }); this.g = [1, 1, 1]; }
  process(l, r, L, R, n) { const p = this.p, F = this.f, t = [p.lo, p.mi, p.hi]; for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) this.g[k] += (t[k] ** 2 - this.g[k]) * .004; for (let c = 0; c < 2; c++) { const x = (c ? r : l)[i], lo = F[1][c].run(F[0][c].run(x)), q = F[3][c].run(F[2][c].run(x)), m = F[5][c].run(F[4][c].run(q)), h = F[7][c].run(F[6][c].run(q)), y = lo * this.g[0] + m * this.g[1] + h * this.g[2]; if (c) R[i] = y; else L[i] = y; } } }
}
// ---- DJ looper ----
class Looper extends Fx {
  init() { this.B = 1 << 18; this.d = [new Float32Array(this.B), new Float32Array(this.B)]; this.w = 0; this.on = 0; this.st = 0; this.ps = 0; this.sp = 1; }
  process(l, r, L, R, n, T) { const p = this.p, M = this.B - 1, len = Math.max(200, p.len * 60 / T.bpm * this.sr); for (let i = 0; i < n; i++) { if (!p.hold) { this.d[0][this.w & M] = l[i]; this.d[1][this.w & M] = r[i]; this.w++; this.on += (0 - this.on) * .01; this.ps = 0; } else { this.on += (1 - this.on) * .01; this.sp += (p.spd - this.sp) * .002; this.ps += this.sp; if (this.ps >= len) this.ps -= len; if (this.ps < 0) this.ps += len; } if (this.on > .001) { const e = Math.min(1, this.ps / 90, (len - this.ps) / 90), q = this.w - len + this.ps - 4; L[i] = lerp(l[i], herm(this.d[0], M, q) * Math.max(0, e), this.on); R[i] = lerp(r[i], herm(this.d[1], M, q) * Math.max(0, e), this.on); } else { L[i] = l[i]; R[i] = r[i]; } } this.meter = this.ps / len; }
}
// ---- Resonator ----
class Reso extends Fx {
  init() { this.d = Array.from({ length: 8 }, () => new Float32Array(4096)); this.z = new Float32Array(8); this.w = 0; }
  process(l, r, L, R, n) { const p = this.p, C = [[0, 12, 0, 12], [0, 7, 12, 19], [0, 3, 7, 12], [0, 4, 7, 12], [0, 3, 7, 10]][p.chord], P = C.map(c => this.sr / m2f(48 + p.root + c) - 1.5), b = .15 + p.brt * .8; for (let i = 0; i < n; i++) { const w = this.w++; let a = 0, z = 0; for (let k = 0; k < 4; k++) for (let c = 0; c < 2; c++) { const D = this.d[k * 2 + c], t = w - P[k] - c * .7, j = Math.floor(t), f = t - j, y = D[j & 4095] * (1 - f) + D[j + 1 & 4095] * f; this.z[k * 2 + c] += (y - this.z[k * 2 + c]) * b; D[w & 4095] = Math.tanh((c ? r : l)[i] * .35 + this.z[k * 2 + c] * p.fb); if (c) z += y; else a += y; } L[i] = a * .5; R[i] = z * .5; } }
}
// ---- Vocoder ----
class Robo extends Fx {
  init() { this.N = 20; const mk = () => Array.from({ length: 20 }, () => [new BQ, new BQ]); this.a = mk(); this.c = mk(); this.c2 = mk(); this.e = new Float32Array(20); this.ph = new Float64Array(5); this.y = new Yin(512); this.b = new Float32Array(2048); this.bw = 0; this.f0 = 57; this.k = 0; this.ds = 0; }
  up() { for (let i = 0; i < 20; i++) { const f = 110 * (9500 / 110) ** (i / 19), g = f * 2 ** (this.p.shift / 12); this.a[i].forEach(b => b.set('bp', f, this.p.q, 0, this.sr)); this.c[i].forEach(b => b.set('bp', g, this.p.q, 0, this.sr)); this.c2[i].forEach(b => b.set('bp', g * 1.01, this.p.q, 0, this.sr)); } this.at = coef(this.p.att, this.sr); this.rl = coef(this.p.rel, this.sr); }
  process(l, r, L, R, n) {
    const p = this.p, C = [[0], [0, 12, -12], [0, 7, 12], [0, 3, 7, 12], [0, 4, 7, 12], [0, 3, 7, 10], [0, 12]][p.chord]; if (p.chord === 6) { for (let i = 0; i < n; i += 4) { this.b[this.bw++] = (l[i] + r[i]) * .5; if (this.bw === 1280) { const d = this.y.run(this.b, 0), R4 = this.sr / 4; let t = Math.floor(R4 / 700); const hi = Math.min(510, R4 / 70); for (; t < hi; t++) if (d[t] < .18 && d[t] <= d[t + 1]) break; if (t < hi && this.y.rms > .004) this.f0 = f2m(R4 / parab(d, t)); this.b.copyWithin(0, 256, 1280); this.bw = 1024; } } }
    const base = p.chord === 6 ? this.f0 : 12 + p.oct * 12 + p.root, inc = C.map(c => m2f(base + c) / this.sr), sg = p.saw * 1.4 / Math.sqrt(C.length);
    for (let i = 0; i < n; i++) { const m = (l[i] + r[i]) * .5; let s = 0, s2 = 0; for (let k = 0; k < C.length; k++) { let q = this.ph[k] += inc[k]; if (q >= 1) q = this.ph[k] -= 1; const y = 1 - 2 * q; if (k & 1) s2 += y; else s += y; } const ns = (Math.random() * 2 - 1) * p.nse; const cl = (s + s2 * .5) * sg + ns, cr = (s * .7 + s2) * sg + ns; let a = 0, b = 0; for (let k = 0; k < 20; k++) { const x = Math.abs(this.a[k][1].run(this.a[k][0].run(m))), e = this.e; e[k] += (x - e[k]) * (x > e[k] ? this.at : this.rl); const g = e[k] * (1 + k * .16); a += this.c[k][1].run(this.c[k][0].run(cl)) * g; b += this.c2[k][1].run(this.c2[k][0].run(cr)) * g; } L[i] = Math.tanh(a * 11); R[i] = Math.tanh(b * 11); }
  }
}
// ---- TimeBend ---- two 32-point curves: time offset (back, 0..1 of a bar... steps) and volume
const ringer = (sr, sec = 12) => 1 << Math.ceil(Math.log2(sr * sec));
class TimeBend extends Fx {
  init() { this.B = ringer(this.sr); this.d = [new Float32Array(this.B), new Float32Array(this.B)]; this.w = 0; this.of = 0; this.v = 1; this.fb = 0; this.x = 1; this.old = 0; this.tc = new Float32Array(64); this.vc = new Float32Array(64).fill(1); }
  data(d) { if (d.time) this.tc = Float32Array.from(d.time); if (d.vol) this.vc = Float32Array.from(d.vol); }
  process(l, r, L, R, n, T) {
    const p = this.p, M = this.B - 1, lb = [4, 8, 2][p.len], spb = 60 / T.bpm * this.sr, k = .0008 + (1 - p.smooth) ** 2 * .06; if (!T.playing) { this.fb += n / spb; } let beat = T.playing ? T.beat : this.fb; const N = this.tc.length, V = this.vc.length;
    for (let i = 0; i < n; i++) { const w = this.w++; this.d[0][w & M] = l[i]; this.d[1][w & M] = r[i]; const q = frac(beat / lb), a = q * N, j = Math.floor(a), c0 = this.tc[j], c1 = this.tc[(j + 1) % N], f = a - j; beat += 1 / spb; const jump = c1 - c0 < -.02 || c1 - c0 > .08, tt = (jump ? c0 : lerp(c0, c1, f)) * lb * spb * p.time; if (Math.abs(tt - this.of) > 600 && this.x >= 1) { this.old = this.of; this.of = tt; this.x = 0; } else if (this.x >= 1) this.of = tt; else { this.of += tt - (this.lt ?? tt); } this.lt = tt; this.x = Math.min(1, this.x + 1 / (80 + p.smooth * 900)); const b = q * V, vv = lerp(1, this.vc[Math.floor(b) % V], p.vol); this.v += (vv - this.v) * k; const r1 = w - Math.min(this.of, this.B - 8) - 2; let x = herm(this.d[0], M, r1), y = herm(this.d[1], M, r1); if (this.x < 1) { const r2 = w - this.old - 2; x = lerp(herm(this.d[0], M, r2), x, this.x); y = lerp(herm(this.d[1], M, r2), y, this.x); } L[i] = x * this.v; R[i] = y * this.v; } this.meter = frac(beat / lb);
  }
}
// ---- U-GFX Grid ---- 8 lanes x 16 steps
class Ugfx extends Fx {
  init() { this.B = ringer(this.sr, 6); this.d = [new Float32Array(this.B), new Float32Array(this.B)]; this.w = 0; this.g = Array.from({ length: 8 }, () => new Uint8Array(16)); this.m = new Float32Array(8); this.last = -1; this.s0 = 0; this.run0 = new Int32Array(8); this.f = [new Filt(this.sr), new Filt(this.sr)]; this.h = [0, 0]; this.hc = 0; this.ts = 0; this.fb = 0; this.v = new Verb(this.sr, { ...defaults(EFFECTS.verb), type: 3, dec: 9, pre: 0 }); this.vi = [new Float32Array(128), new Float32Array(128)]; this.vo = [new Float32Array(128), new Float32Array(128)]; this.pp = 0; }
  data(d) { if (d.grid) this.g = d.grid.map(r => Uint8Array.from(r)); }
  process(l, r, L, R, n, T) {
    const p = this.p, M = this.B - 1, bars = [4, 8, 2][p.len], spb = 60 / T.bpm * this.sr, sl = bars / 16 * spb; if (!T.playing) this.fb += n / spb; let beat = T.playing ? T.beat : this.fb; const G = this.g, m = this.m, k = .002 + (1 - p.smooth) * .03, st0 = Math.floor(frac(beat / bars) * 16);
    if (G[3][st0]) { const c = 200 * 2 ** (p.a3 * 6.5 * (.5 + .5 * Math.sin(TAU * (beat / bars * 4)))); this.f.forEach(f => f.set(0, c, .72, .2)); } const vo = this.vo, vi = this.vi, useV = m[7] > .001 || G[7][st0];
    for (let i = 0; i < n; i++) {
      const w = this.w++; this.d[0][w & M] = l[i]; this.d[1][w & M] = r[i]; const q = frac(beat / bars) * 16, s = Math.floor(q), pos = (q - s) * sl; beat += 1 / spb; if (s !== this.last) { for (let c = 0; c < 8; c++) if (G[c][s] && !(this.last >= 0 && G[c][this.last] && s !== 0)) this.run0[c] = w; this.last = s; this.s0 = w; }
      for (let c = 0; c < 8; c++) m[c] += ((G[c][s] ? 1 : 0) - m[c]) * k; let x = l[i], y = r[i];
      if (m[0] > .001) { const z = Math.max(200, spb / [1, 2, 3, 4, 6, 8, 12, 16][Math.floor(p.a0 * 7.99)]), t = (w - this.run0[0]) % z, e = Math.min(1, t / 60, (z - t) / 60), o = this.run0[0] - (G[0][s] ? 0 : 0) + t; const rd = o <= w ? o : w; x = lerp(x, this.d[0][rd & M] * e, m[0]); y = lerp(y, this.d[1][rd & M] * e, m[0]); }
      if (m[1] > .001) { const o = this.run0[1] - (w - this.run0[1]) % (sl * 4); x = lerp(x, herm(this.d[0], M, o - 2), m[1]); y = lerp(y, herm(this.d[1], M, o - 2), m[1]); }
      if (m[2] > .001) { const t = (w - this.run0[2]) / spb, sp = 1.2 + (1 - p.a2) * 3, u = Math.min(t, sp), o = this.run0[2] + (u - u * u / (2 * sp)) * spb, g = 1 - u / sp; x = lerp(x, herm(this.d[0], M, o - 2) * Math.sqrt(g), m[2]); y = lerp(y, herm(this.d[1], M, o - 2) * Math.sqrt(g), m[2]); }
      if (m[6] > .001) { const S = 3000, rt = 2 ** ((p.a6 * 2 - 1)), t = this.pp = frac(this.pp + (1 - rt) / S), a = t * S, b = frac(t + .5) * S, g = .5 - .5 * Math.cos(TAU * t); const P = c => herm(this.d[c], M, w - a - 2) * g + herm(this.d[c], M, w - b - 2) * (1 - g); x = lerp(x, P(0), m[6]); y = lerp(y, P(1), m[6]); }
      if (m[3] > .001) { x = lerp(x, this.f[0].run(x), m[3]); y = lerp(y, this.f[1].run(y), m[3]); }
      if (m[4] > .001) { this.hc += 1 - p.a4 * .97; if (this.hc >= 1) { this.hc -= 1; const b = 2 ** (9 - p.a4 * 6); this.h[0] = Math.round(x * b) / b; this.h[1] = Math.round(y * b) / b; } x = lerp(x, this.h[0], m[4]); y = lerp(y, this.h[1], m[4]); }
      if (m[5] > .001) { const z = sl / [1, 2, 3, 4][Math.floor(p.a5 * 3.99)], t = pos % z / z; this.gv = (this.gv ?? 1) + ((t < .5 ? 1 : 0) - (this.gv ?? 1)) * .02; const g = lerp(1, this.gv, m[5]); x *= g; y *= g; } vi[0][i] = x * m[7]; vi[1][i] = y * m[7]; L[i] = x; R[i] = y;
    }
    if (useV || this.vt > 0) { this.vt = useV ? this.sr * 6 : this.vt - n; this.v.process(vi[0], vi[1], vo[0], vo[1], n); for (let i = 0; i < n; i++) { L[i] = L[i] * (1 - m[7] * .5) + vo[0][i] * p.a7 * 1.3; R[i] = R[i] * (1 - m[7] * .5) + vo[1][i] * p.a7 * 1.3; } } this.meter = frac(beat / bars);
  }
}
// ---- VocalDojo: live pitch correction ----
const VR = [[65, 900], [65, 420], [100, 700], [160, 1100], [50, 1300]];
class Tune extends Fx {
  init() { this.ds = Math.max(1, Math.round(this.sr / 11025)); this.W = 256; this.b = new Float32Array(4096); this.bw = 0; this.acc = 0; this.ac = 0; this.y = new Yin(256); this.H = Math.round(this.sr / this.ds * .0058); this.per = 0; this.m = 0; this.cur = 0; this.tg = 0; this.on = 0; this.mean = 0; this.lt = 0; this.ps = null; this.mono = new Float32Array(128); this.o = [0, 1, 2].map(() => new Float32Array(128)); this.dl = new Float32Array(8192); this.dw = 0; this.up(); }
  up() { const p = this.p; if (!this.y) return; const [lo, hi] = VR[p.range]; if (this.lo !== lo) { this.lo = lo; this.W = lo < 60 ? 256 : 256; this.ps = [0, 1, 2].map(() => new Psola(this.sr, Math.max(lo, 60))); } this.hi = hi; this.set = p.scale < SCALE_NAMES.length ? SCALES[SCALE_NAMES[p.scale]].map(s => (s + p.key) % 12) : [...Array(12).keys()].filter(i => p['n' + i]); if (!this.set.length) this.set = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; }
  snap(m) { let b = m, bd = 99; const o = Math.round(m); for (let i = o - 6; i <= o + 6; i++) if (this.set.includes((i % 12 + 12) % 12)) { const d = Math.abs(i - m) - (i === this.tg ? .18 : 0); if (d < bd) { bd = d; b = i; } } return b; }
  deg(m, st) { let i = m, c = 0; while (c < st && i < m + 24) { i++; if (this.set.includes((i % 12 + 12) % 12)) c++; } return i - m; }
  detect() {
    const p = this.p, R = this.sr / this.ds, W = 256, o = this.bw - 2 * W; if (o < 0) return; const x = this.b, d = this.y.run(x, o), lo = Math.max(3, Math.floor(R / this.hi)), hi = Math.min(W - 2, Math.ceil(R / this.lo)); let t = -1; for (let i = lo; i <= hi; i++) if (d[i] < .16 && d[i] <= d[i + 1]) { t = i; break; } if (t < 0) { let g = 1; for (let i = lo; i <= hi; i++) if (d[i] < g) { g = d[i]; t = i; } if (g > .32) t = -1; }
    if (t < 0 || this.y.rms < .0025) { if (++this.miss > 2) { this.per = 0; this.on = 0; this.m = 0; } return; } this.miss = 0; const pr = parab(d, t) * this.ds, m = f2m(this.sr / pr) - 12 * Math.log2(p.ref / 440);
    if (this.per && Math.abs(m - this.m) > 7 && this.jump < 2) { this.jump++; return; } this.jump = 0; this.per = pr; this.m = m; const dt = this.H * this.ds / this.sr; if (!this.on) { this.on = 1; this.mean = m; this.cur = 0; this.hold = 0; } this.mean += (m - this.mean) * (Math.abs(m - this.mean) > .8 ? .5 : 1 - Math.exp(-dt / .09)); const tn = this.snap(this.mean); if (tn !== this.tg) { this.tg = tn; this.hold = 0; } this.hold += dt;
    const vb = (m - this.mean) * p.vibk, dev = this.tg - this.mean; let goal = dev; const fl = p.flex / 100; if (fl > 0 && Math.abs(dev) > .5 - fl * .5) goal *= clamp(1 - (Math.abs(dev) - (.5 - fl * .5)) / (.5 * fl + .01), 0, 1); goal = this.tg - this.mean === goal ? (this.tg - m) + vb : goal - (m - this.mean) * (1 - p.vibk); goal *= p.amt; const sp = p.speed * (1 + p.human * 6 * Math.min(1, this.hold * 2.5)); this.cur += (goal - this.cur) * (sp < 1 ? 1 : 1 - Math.exp(-dt / (sp * .001)));
  }
  process(l, r, L, R, n) {
    const p = this.p, mono = this.mono; for (let i = 0; i < n; i++) { mono[i] = (l[i] + r[i]) * .5; this.acc += mono[i]; if (++this.ac === this.ds) { this.b[this.bw++] = this.acc / this.ds; this.acc = 0; this.ac = 0; if (this.bw >= 4096) { this.b.copyWithin(0, 4096 - 1024); this.bw = 1024; } if (++this.hc >= this.H || this.hc === undefined || Number.isNaN(this.hc)) { this.hc = 0; this.detect(); } } }
    this.lt += n / this.sr; const vib = p.vibd / 100 * Math.sin(TAU * p.vibr * this.lt) * clamp((this.hold - p.vibo) * 4, 0, 1) || 0, sh = this.per ? this.cur + p.shift + p.detn / 100 + vib : 0, form = 2 ** (p.form / 12); this.ps[0].process(mono, this.o[0], n, this.per, 2 ** (sh / 12), form); const H = [[], [2], [4], [2, 4], [-12], [12]][p.harm]; for (let i = 0; i < n; i++) L[i] = R[i] = this.o[0][i];
    H.forEach((h, k) => { const iv = Math.abs(h) === 12 ? h : this.deg(this.tg, h); this.ps[k + 1].process(mono, this.o[k + 1], n, this.per, 2 ** ((sh + iv + (k ? -.06 : .05)) / 12), form * (h < 0 ? .97 : 1.02)); const pn = (k ? 1 : -1) * p.harmw * (H.length > 1 ? 1 : .6), a = p.harml * (1 - pn) * .8, b = p.harml * (1 + pn) * .8, q = this.o[k + 1]; for (let i = 0; i < n; i++) { L[i] += q[i] * a; R[i] += q[i] * b; } });
    this.meter = [this.per ? this.m : 0, this.per ? this.tg : 0, this.per ? this.m + this.cur : 0];
  }
  get latency() { return this.ps[0].delay; }
}
export const FX = { eq: Eq, comp: Comp, maxforge: Maxi, goodify: Good, verb: Verb, delay: Delay, dist: Dist, swirl: Swirl, dusty: Dusty, lovefilter: Love, gate: Gate, wide: Wide, isolator: Iso, looper: Looper, resonate: Reso, robodojo: Robo, timebend: TimeBend, ugfx: Ugfx, tune: Tune };
// host: bypass, mix, params. Shared by worklet and tests
export class Host {
  constructor(sr, type, params, on = true, C) { this.p = { ...(EFFECTS[type] ? defaults(EFFECTS[type]) : {}), ...params }; this.type = type; this.on = on ? 1 : 0; this.g = this.on; this.mx = this.p.mix ?? 1; this.fx = C ? new C(sr, this.p) : new FX[type](sr, this.p); this.bL = new Float32Array(128); this.bR = new Float32Array(128); this.add = type === 'verb' || type === 'delay'; }
  set(k, v) { this.p[k] = v; if (k !== 'mix' && this.fx.up) this.fx.up(k); }
  process(l, r, L, R, n, T, sl, sr) {
    if (!this.on && this.g < .001) { for (let i = 0; i < n; i++) { L[i] = l[i]; R[i] = r[i]; } this.fx.meter = null; return; }
    this.fx.process(l, r, this.bL, this.bR, n, T, sl, sr); const M = this.p.mix ?? 1;
    for (let i = 0; i < n; i++) { this.g += (this.on - this.g) * .004; this.mx += (M - this.mx) * .004; const w = this.mx, a = this.add ? Math.min(1, w * 2) : w, d = this.add ? Math.min(1, 2 - w * 2) : 1 - w; let x = l[i] * d + this.bL[i] * a, y = r[i] * d + this.bR[i] * a; if (!(x > -32 && x < 32)) x = 0; if (!(y > -32 && y < 32)) y = 0; L[i] = l[i] + (x - l[i]) * this.g; R[i] = r[i] + (y - r[i]) * this.g; }
  }
}
