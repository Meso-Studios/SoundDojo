// Synth engines. Pure DSP. Used by worklet (live + bounce) and tests.
import { fft, TAU, m2f, clamp } from './dsp-core.js';
import { INSTRUMENTS, defaults, SYNC_BEATS, FMALG } from './plugin-defs.js';

// ---------- wavetables ----------
const SZ = 2048, MIPS = 10, FR = 16;
const FORM = [[730, 1090, 2440], [530, 1840, 2480], [270, 2290, 3010], [570, 840, 2410], [300, 870, 2240]]; // A E I O U
const saw = p => 1 - 2 * p, frac = x => x - Math.floor(x), sin = p => Math.sin(TAU * p), tri = p => 1 - 4 * Math.abs(frac(p + .25) - .5), lerp = (a, b, t) => a + (b - a) * t;
const vowel = v => { const i = Math.min(3, Math.floor(v * 4)), f = v * 4 - i; return FORM[i].map((a, k) => lerp(a, FORM[i + 1][k], f)); };
const vowAmp = (hz, v) => { let s = .02; vowel(v).forEach((F, k) => { s += [1, .6, .35][k] / (1 + ((hz - F) / (70 + k * 40)) ** 2); }); return s; };
const spec = fn => { const o = new Float64Array(SZ); for (let h = 1; h < 400; h++) { const [a, ph = 0] = [].concat(fn(h)); if (Math.abs(a) < 1e-5) continue; for (let i = 0; i < SZ; i++) o[i] += a * Math.sin(TAU * (h * i / SZ % 1 + ph)); } return o; };
const rndA = Float32Array.from({ length: 512 }, (_, i) => frac(Math.sin(i * 127.1 + 3.7) * 43758.5453));
const GEN = [
  f => { const t = f * 3; return p => t < 1 ? lerp(sin(p), tri(p), t) : t < 2 ? lerp(tri(p), saw(p), t - 1) : lerp(saw(p), p < .5 ? 1 : -1, t - 2); },
  f => p => { let s = 0; for (let k = 0; k < 5; k++) s += saw(frac(p * (1 + (k ? Math.round(f * 3) * (k % 2) : 0)) + k * f * .137)) / (1 + k * .4 * (1 - f * .6)); return s * .5; },
  f => p => (p < .5 - f * .46 ? 1 : -1) + (1 - 2 * (.5 - f * .46)),
  f => ({ s: h => vowAmp(h * 110, f) / Math.sqrt(h) }),
  f => ({ s: h => [Math.exp(-(((h % (3 + Math.round(f * 6))) - 1) ** 2) * .6) / h ** (.9 - f * .4) * (.3 + rndA[h] * .9), rndA[h + 9]] }),
  f => p => sin(p + (.1 + f * 1.1) * sin(p * 2 + .1) * .9 + f * .5 * sin(p * 5)) * (1 - .3 * f) + .3 * f * Math.sign(sin(p * 3 + f)),
  f => p => { const q = Math.max(2, Math.round(32 * (1 - f) ** 1.5) + 2); return Math.round(lerp(sin(p), saw(p), f) * q / 2) / (q / 2) * (f > .6 && frac(p * 8) < (f - .6) ? -1 : 1); },
  f => ({ s: h => [[1, 0, .1, .45 * (1 - f), 0, .5 * f, 0, .3, .1, 0, .35 * f, 0, .22, 0, .1, .2 * f, 0, .12][h - 1] || 0, rndA[h]] }),
  f => ({ s: h => ({ 1: 1, 2: .8 * (1 - f * .5), 3: .5 * f, 4: .6, 6: .45 * f, 8: .4, 10: .2 * f, 12: .15 * f, 16: .2 * f })[h] || 0 }),
  f => ({ s: h => [vowAmp(h * 220, .1 + f * .75) * (.6 + rndA[h] * .4) / h ** .6, rndA[h + 40]] }),
  f => { const r = 1 + f * 7; return p => saw(frac(p * r)) * (1 - p * .3); },
  f => ({ s: h => { const c = 1 + f * 60; return (1 / h) / (1 + (h / c) ** 4) + .5 * Math.exp(-((h - c) ** 2) / (2 + c * .4)) / Math.sqrt(h); } }),
];
const tcache = {};
export function buildTable(frames) { // Float32Array[] each 2048 -> band-limited mips
  const re = new Float64Array(SZ), im = new Float64Array(SZ), out = [];
  for (const fr of frames) {
    re.set(fr); im.fill(0); fft(re, im); re[0] = im[0] = 0; const R = re.slice(), I = im.slice(), mm = []; let pk = 0;
    for (let m = 0; m < MIPS; m++) { const top = 1023 >> m; re.fill(0); im.fill(0); for (let h = 1; h <= top; h++) { re[h] = R[h]; im[h] = I[h]; re[SZ - h] = R[SZ - h]; im[SZ - h] = I[SZ - h]; } fft(re, im, true); const a = new Float32Array(SZ + 1); for (let i = 0; i < SZ; i++) a[i] = re[i]; a[SZ] = a[0]; if (!m) for (const v of a) pk = Math.max(pk, Math.abs(v)); mm.push(a); }
    if (pk > 0) for (const a of mm) for (let i = 0; i <= SZ; i++) a[i] /= pk; out.push(mm);
  }
  return out;
}
export function rawFrames(id) { const fr = []; for (let i = 0; i < FR; i++) { const q = GEN[id](i / (FR - 1)); fr.push(q.s ? spec(q.s) : Float64Array.from({ length: SZ }, (_, k) => q(k / SZ))); } return fr; }
export const custom = [null, null];
export const setTable = (id, t) => { if (id >= GEN.length) custom[id - GEN.length] = t; else tcache[id] = t; };
export function getTable(id) { if (id >= GEN.length) return custom[id - GEN.length] || getTable(0); return tcache[id] || (tcache[id] = buildTable(rawFrames(id))); }

// ---------- parts ----------
class Env {
  constructor() { this.v = 0; this.st = 3; }
  on(reset) { this.st = 0; if (reset) this.v = 0; }
  off() { if (this.st < 2) this.st = 2; }
  // step dt seconds
  tick(dt, a, d, s, r) {
    if (this.st === 0) { this.v += dt / a * 1.05; if (this.v >= 1) { this.v = 1; this.st = 1; } }
    else if (this.st === 1) this.v = s + (this.v - s) * Math.exp(-dt * 4.6 / d);
    else if (this.st === 2) { this.v *= Math.exp(-dt * 5.5 / r); if (this.v < 2e-4) { this.v = 0; this.st = 3; } }
    return this.v;
  }
}
const lshape = (s, p, o) => { switch (s) { case 0: return Math.sin(TAU * p); case 1: return tri(p); case 2: return 2 * p - 1; case 3: return 1 - 2 * p; case 4: return p < .5 ? 1 : -1; case 5: return o.a; default: { const t = p * p * (3 - 2 * p); return o.b + (o.a - o.b) * t; } } };
class Lfo { constructor() { this.p = 0; this.a = Math.random() * 2 - 1; this.b = 0; this.t = 0; } tick(dt, hz, sh, fade) { this.p += dt * hz; this.t += dt; if (this.p >= 1) { this.p -= Math.floor(this.p); this.b = this.a; this.a = Math.random() * 2 - 1; } return lshape(sh, this.p, this) * (fade > 0 ? Math.min(1, this.t / fade) : 1); } }
const th = x => x < -3 ? -1 : x > 3 ? 1 : x * (27 + x * x) / (27 + 9 * x * x);
export class Filt { // multi-mode, one channel
  constructor(sr) { this.sr = sr; this.a = this.b = this.c = this.d = 0; this.l = new Float32Array(2048); this.w = 0; this.f = [0, 0, 0, 0, 0, 0]; this.ty = 0; this.g = 0; }
  set(ty, hz, res, drv) {
    this.ty = ty; hz = clamp(hz, 18, this.sr * .45); this.dr = 1 + drv * 6; this.dg = 1 / (1 + drv * 2.2);
    const g = Math.tan(Math.PI * hz / this.sr); this.g = g;
    if (ty === 0) { this.G = g / (1 + g); this.k = res * 3.95; this.cp = 1 + this.k * .45; }
    else if (ty < 5) { this.k = 2 - res * 1.93; this.a1 = 1 / (1 + g * (g + this.k)); }
    else if (ty === 5) { this.dl = clamp(this.sr / hz, 2, 2040); this.k = res * .97; }
    else if (ty === 6) { const v = clamp(Math.log2(hz / 60) / 8, 0, 1), F = vowel(v); this.fc = F.map((q, i) => { const r = Math.exp(-Math.PI * (60 + 50 * i) * (1.6 - res) / this.sr); return [2 * r * Math.cos(TAU * q / this.sr), r * r, (1 - r * r) * [.2, .14, .09][i]]; }); }
  }
  run(x) {
    if (this.ty === 7) return x; x *= this.dr;
    if (this.ty === 0) { // zero-delay ladder with soft clip
      const G = this.G, S = ((this.a * G + this.b) * G + this.c) * G + this.d, s1 = 1 - G; let u = (x * this.cp - this.k * S * s1) / (1 + this.k * G * G * G * G); u = th(u);
      let v = (u - this.a) * G, y = v + this.a; this.a = y + v; v = (y - this.b) * G; y = v + this.b; this.b = y + v; v = (y - this.c) * G; y = v + this.c; this.c = y + v; v = (y - this.d) * G; y = v + this.d; this.d = y + v; return y * this.dg;
    }
    if (this.ty < 5) { const g = this.g, v3 = x - this.b, v1 = this.a1 * (this.a + g * v3), v2 = this.b + g * v1; this.a = 2 * v1 - this.a; this.b = 2 * v2 - this.b; if (this.dr > 1.01) this.a = th(this.a * .5) * 2; const y = this.ty === 1 ? v2 : this.ty === 2 ? x - this.k * v1 - v2 : this.ty === 3 ? v1 * this.k : x - this.k * v1; return (this.dr > 1.01 ? th(y) : y) * this.dg; }
    if (this.ty === 5) { const r = this.w - this.dl, i = Math.floor(r), f = r - i, y = this.l[i & 2047] * (1 - f) + this.l[i + 1 & 2047] * f, o = x + y * this.k; this.l[this.w & 2047] = th(o * .5) * 2; this.w++; if (this.w > 1e9) this.w &= 2047; return o * .6 * this.dg; }
    let s = 0; const f = this.f; for (let i = 0; i < 3; i++) { const c = this.fc[i], y = x * c[2] + c[0] * f[i * 2] - c[1] * f[i * 2 + 1]; f[i * 2 + 1] = f[i * 2]; f[i * 2] = y; s += y; } return s * 2 * this.dg;
  }
}
const CTL = 32; // control rate
// read note expression curve: 50 fps. returns value
const xr = (a, t) => { if (!a || !a.length) return 0; const q = t * 50, i = Math.floor(q); if (i >= a.length - 1) return a[a.length - 1]; if (i < 0) return a[0]; return a[i] + (a[i + 1] - a[i]) * (q - i); };

class Voice {
  constructor(S) { this.S = S; this.sr = S.sr; this.on = false; this.e1 = new Env; this.e2 = new Env; this.e3 = new Env; this.fl = new Filt(S.sr); this.fr = new Filt(S.sr); this.l1 = new Lfo; this.l2 = new Lfo; this.init && this.init(); }
  start(n, v, x, legato) {
    this.n = n; this.v = v; this.x = x; this.t = 0; this.age = this.S.clock++; this.rnd = Math.random() * 2 - 1; const fresh = !this.on;
    if (!legato || fresh) { this.cur = this.S.last != null && this.S.p.glide > 0 ? this.S.last : n; this.e1.on(false); this.e2.on(true); this.e3.on(true); if (this.S.p.l1t) { this.l1.p = 0; } if (this.S.p.l2t) this.l2.p = 0; this.l1.t = this.l2.t = 0; if (fresh) this.trig(); else this.retrig && this.retrig(); }
    else if (!(this.S.p.glide > 0)) this.cur = n;
    this.S.last = n; this.on = true; this.held = true;
  }
  stop() { this.held = false; this.e1.off(); this.e2.off(); this.e3.off(); }
  glide(dt) { const gl = this.S.p.glide; if (gl > .001) { const k = 1 - Math.exp(-dt * 4 / gl); this.cur += (this.n - this.cur) * k; } else this.cur = this.n; return this.cur + this.S.bend + this.S.p.tune + (this.x ? xr(this.x.b, this.t) : 0); }
  ex() { return this.x && this.x.e ? xr(this.x.e, this.t) : 1; }
  trig() {}
}
// ---- WaveForge ----
class WaveV extends Voice {
  init() { this.ph = [new Float64Array(12), new Float64Array(12)]; this.sp = 0; this.nz = 0; this.la = this.lb = 0; this.m = new Float32Array(18); }
  trig() { const p = this.S.p; ['a', 'b'].forEach((k, o) => { for (let i = 0; i < 12; i++) this.ph[o][i] = frac(p[k + 'ph'] + Math.random() * p[k + 'rnd']); }); this.sp = 0; }
  block(L, R, o, n) {
    const p = this.S.p, sr = this.sr, dt = n / sr, note = this.glide(dt), M = this.m, bps = this.S.bpm / 60;
    const e1 = this.e1.v, E1 = this.e1.tick(dt, p.e1a, p.e1d, p.e1s, p.e1r), E2 = this.e2.tick(dt, p.e2a, p.e2d, p.e2s, p.e2r), E3 = this.e3.tick(dt, p.e3a, p.e3d, p.e3s, p.e3r);
    const l1 = this.l1.tick(dt, (p.l1y ? bps / SYNC_BEATS[p.l1d] : p.l1r) * 2 ** (M[16] * 4), p.l1s, p.l1f), l2 = this.l2.tick(dt, p.l2y ? bps / SYNC_BEATS[p.l2d] : p.l2r, p.l2s, p.l2f);
    const src = this.S.src; src[1] = l1; src[2] = l2; src[3] = E2; src[4] = E3; src[5] = this.v; src[6] = (this.n - 60) / 36; src[7] = this.rnd; src[8] = this.S.mod; src[9] = p.mac1; src[10] = p.mac2; src[11] = p.mac3; src[12] = p.mac4;
    M.fill(0); for (let i = 0; i < 8; i++) { const d = p['m' + i + 'd']; if (d) M[d] += src[p['m' + i + 's']] * p['m' + i + 'a']; }
    const am = clamp(1 + M[17], 0, 2) * this.ex() * (.35 + .65 * this.v), g0 = e1 * this.pam || 0, g1 = E1 * am; this.pam = am; const ga = e1 * am;
    const mL = this.S.mL, mR = this.S.mR; for (let i = 0; i < n; i++) mL[i] = mR[i] = 0;
    let A = 0;
    for (let k = 0; k < 2; k++) {
      const c = k ? 'b' : 'a'; if (!p[c + 'on']) continue; const T = getTable(p[c + 'tab']), pos = clamp(p[c + 'pos'] + M[k ? 5 : 1], 0, 1) * (T.length - 1), f0 = Math.floor(pos), ff = pos - f0, wm = p[c + 'wm'], wa = clamp(p[c + 'wa'] + M[k ? 6 : 2], 0, 1), lvl = clamp(p[c + 'lvl'] + M[k ? 7 : 3], 0, 1.5) * .5;
      const U = Math.round(p[c + 'uni']), det = p[c + 'det'] ** 2 * 1, base = note + p[c + 'oct'] * 12 + p[c + 'semi'] + p[c + 'fin'] / 100 + M[12] * 24 + M[k ? 8 : 4] * 24, hz0 = m2f(base), ug = lvl / Math.sqrt(U) * (U > 1 ? 1.15 : 1);
      const wmul = wm === 1 ? 1 + wa * 7 : wm === 2 || wm === 3 || wm === 4 ? 1 + wa * 3 : wm === 6 ? 2 : 1, mip = clamp(Math.ceil(Math.log2(Math.max(1, hz0 * wmul * 1024 / (sr * .5)))), 0, MIPS - 1), t0 = T[f0][mip], t1 = T[Math.min(T.length - 1, f0 + 1)][mip], P = this.ph[k];
      const oth = k ? this.la : this.lb;
      for (let u = 0; u < U; u++) {
        const s = U > 1 ? u / (U - 1) * 2 - 1 : 0, inc = hz0 * 2 ** (s * det / 12 * (1 + .12 * Math.sin(u * 7))) / sr, pan = clamp(p[c + 'pan'] + s * p[c + 'wid'] * (u & 1 ? 1 : -1) * (U > 1 ? 1 : 0), -1, 1), gl = ug * Math.sqrt(.5 * (1 - pan)) * 1.414, gr = ug * Math.sqrt(.5 * (1 + pan)) * 1.414; let ph = P[u];
        for (let i = 0; i < n; i++) {
          let q = ph; ph += inc; if (ph >= 1) ph -= 1;
          switch (wm) { case 1: q = frac(q * (1 + wa * 7)); break; case 2: q = q ** (1 + wa * 3); break; case 3: q = 1 - (1 - q) ** (1 + wa * 3); break; case 4: q = Math.min(1, q / (1 - wa * .94)); break; case 5: q = lerp(q, q < .5 ? q * 2 : 2 - q * 2, wa); break; case 7: { const z = Math.max(2, 64 * (1 - wa) ** 2); q = Math.floor(q * z) / z; break; } case 8: q = frac(q + (k ? this.S.bA[i] : this.S.bB[i]) * wa * 1.2 + 4); }
          if (q >= 1) q = .99999; const x = q * SZ, j = x | 0, f = x - j; let y = t0[j] + (t0[j + 1] - t0[j]) * f; if (ff > .001) y += (t1[j] + (t1[j + 1] - t1[j]) * f - y) * ff;
          if (wm === 6) { y *= 1 + wa * 5; y = Math.sin(y * 1.5708); } else if (wm === 9) y *= 1 - wa + wa * (k ? this.S.bA[i] : this.S.bB[i]) * 1.4;
          mL[i] += y * gl; mR[i] += y * gr; if (!u) (k ? this.S.bB : this.S.bA)[i] = y;
        }
        P[u] = ph;
      }
    }
    if (p.subon) { const hz = m2f(note + p.subo * 12 + M[12] * 24) / sr, g = clamp(p.subl + M[15], 0, 1.2) * .5, w = p.subw; for (let i = 0; i < n; i++) { this.sp += hz; if (this.sp >= 1) this.sp -= 1; const q = this.sp, y = (w === 0 ? Math.sin(TAU * q) : w === 1 ? tri(q) : w === 2 ? saw(q) - blep(q, hz) * -1 : (q < .5 ? 1 : -1) + blep(q, hz) - blep(frac(q + .5), hz)) * g; mL[i] += y; mR[i] += y; } }
    const nl = clamp(p.nl + M[14], 0, 1) * .4; if (nl > .001) { const c = .02 + p.nc ** 2 * .98; for (let i = 0; i < n; i++) { this.nz += (Math.random() * 2 - 1 - this.nz) * c; const y = this.nz * nl / Math.sqrt(c) * .7; mL[i] += y; mR[i] += y; } }
    const cut = p.cut * 2 ** ((this.n - 60) / 12 * p.fkey + (p.fenv * E2 + M[9]) * 8 - (this.x && this.x.e ? (1 - this.ex()) * 1.6 : 0)), rs = clamp(p.res + M[10], 0, 1), dr = clamp(p.drv + M[11], 0, 1); this.fl.set(p.ft, cut, rs, dr); this.fr.set(p.ft, cut, rs, dr);
    const pn = clamp(M[13], -1, 1), pl = pn > 0 ? 1 - pn : 1, pr = pn < 0 ? 1 + pn : 1, st = (g1 - ga) / n; let g = ga;
    for (let i = 0; i < n; i++) { g += st; L[o + i] += this.fl.run(mL[i]) * g * pl; R[o + i] += this.fr.run(mR[i]) * g * pr; }
    this.t += dt; if (this.e1.st === 3) this.on = false;
  }
}
const blep = (t, dt) => { if (t < dt) { t /= dt; return t + t - t * t - 1; } if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; } return 0; };
// ---- TriOsc ----
class TriV extends Voice {
  init() { this.ph = new Float64Array(3); this.z = new Float64Array(3); }
  trig() { for (let i = 0; i < 3; i++) this.ph[i] = i ? Math.random() : 0; }
  block(L, R, o, n) {
    const p = this.S.p, sr = this.sr, dt = n / sr, note = this.glide(dt), e0 = this.e1.v, E1 = this.e1.tick(dt, p.e1a, p.e1d, p.e1s, p.e1r), E2 = this.e2.tick(dt, p.e2a, p.e2d, p.e2s, p.e2r), am = this.ex() * (.35 + .65 * this.v) * .34, mL = this.S.mL, mR = this.S.mR; mL.fill(0, 0, n); mR.fill(0, 0, n);
    for (let k = 0; k < 3; k++) { const l = p['x' + k + 'l']; if (l < .001) continue; const w = p['x' + k + 'w'], pan = p['x' + k + 'p'], gl = l * Math.min(1, 1 - pan), gr = l * Math.min(1, 1 + pan), d = m2f(note + p['x' + k + 'c'] + p['x' + k + 'f'] / 100) / sr; let q = this.ph[k];
      for (let i = 0; i < n; i++) { q += d; if (q >= 1) q -= 1; let y; if (w === 0) y = Math.sin(TAU * q); else if (w === 1) y = tri(q) * 1.1; else if (w === 2) y = (q < .5 ? .8 : -.8) + .8 * (blep(q, d) - blep(frac(q + .5), d)); else if (w === 5) y = Math.random() * 2 - 1; else { y = 1 - 2 * q + blep(q, d); if (w === 4) { this.z[k] += (y - this.z[k]) * Math.min(1, d * 14); y = this.z[k] * 1.3; } } mL[i] += y * gl; mR[i] += y * gr; } this.ph[k] = q; }
    const cut = p.cut * 2 ** ((this.n - 60) / 12 * p.fkey + p.fenv * E2 * 7); this.fl.set(p.ft, cut, p.res, p.drv); this.fr.set(p.ft, cut, p.res, p.drv); let g = e0 * am; const st = (E1 * am - g) / n;
    for (let i = 0; i < n; i++) { g += st; L[o + i] += this.fl.run(mL[i]) * g; R[o + i] += this.fr.run(mR[i]) * g; } this.t += dt; if (this.e1.st === 3) this.on = false;
  }
}
// ---- SixOp ---- mods[i] = who feeds op i ; carriers
const ALG = [ // [mod lists for op1..6, carriers]
  [[[1], [2], [3], [4], [5], []], [0]], [[[1], [], [3], [], [5], []], [0, 2, 4]], [[[1], [2], [], [4], [5], []], [0, 3]], [[[1, 2, 3, 4], [5], [5], [5], [5], []], [0]], [[[5], [5], [5], [5], [5], []], [0, 1, 2, 3, 4]], [[[], [], [], [], [], []], [0, 1, 2, 3, 4, 5]], [[[1], [2], [3], [], [5], []], [0, 4]], [[[1], [], [3, 4, 5], [], [], []], [0, 2]]];
class FmV extends Voice {
  init() { this.ph = new Float64Array(6); this.oe = Array.from({ length: 6 }, () => new Env); this.out = new Float64Array(6); this.pg = new Float64Array(6); this.fb = 0; this.vp = 0; }
  trig() { this.ph.fill(0); this.out.fill(0); this.fb = 0; this.retrig(); }
  retrig() { this.oe.forEach(e => e.on(false)); this.vt = 0; }
  start(...a) { const was = this.on; super.start(...a); if (was && !a[3]) this.oe.forEach(e => e.on(false)); }
  stop() { super.stop(); this.oe.forEach(e => e.off()); }
  block(L, R, o, n) {
    const p = this.S.p, sr = this.sr, dt = n / sr; this.vt += dt; this.vp += dt * p.vibr; const note = this.glide(dt) + Math.sin(TAU * this.vp) * p.vibd * .6 * Math.min(1, this.vt * 2), hz = m2f(note), [mods, car] = ALG[p.alg], P = this.ph, O = this.out, G = this.pg, inc = this.S.inc6, gt = this.S.gt6, dep = p.depth ** 1.6 * 2.2 * (1 - clamp((note - 72) / 70, 0, .7));
    const e0 = this.e1.v, E1 = this.e1.tick(dt, p.e1a, p.e1d, p.e1s, p.e1r), E2 = this.e2.tick(dt, p.e2a, p.e2d, p.e2s, p.e2r); let any = false;
    for (let k = 0; k < 6; k++) { const K = 'o' + k; inc[k] = hz * p[K + 'r'] * 2 ** (p[K + 'f'] / 1200) / sr; const e = this.oe[k].tick(dt, p[K + 'a'], p[K + 'd'], p[K + 's'], p[K + 'e']); gt[k] = e * p[K + 'l'] * (1 - p[K + 'v'] * (1 - this.v)); if (car.includes(k) && this.oe[k].st < 3) any = true; }
    const am = this.ex() * .42 / Math.sqrt(car.length); let g = e0 * am; const st = (E1 * am - g) / n, cut = p.cut * 2 ** ((this.n - 60) / 12 * p.fkey + p.fenv * E2 * 7), flt = p.ft !== 7 && (p.cut < 17000 || p.fenv); if (flt) { this.fl.set(p.ft, cut, p.res, p.drv); this.fr.set(p.ft, cut, p.res, p.drv); }
    for (let i = 0; i < n; i++) {
      for (let k = 5; k >= 0; k--) { G[k] += (gt[k] - G[k]) * .06; let m = 0; const ml = mods[k]; for (let j = 0; j < ml.length; j++) m += O[ml[j]]; m *= dep; if (k === 5) m += this.fb * p.fb * .7; P[k] += inc[k]; if (P[k] >= 1) P[k] -= Math.floor(P[k]); const y = Math.sin(TAU * (P[k] + m)) * G[k]; O[k] = y; if (k === 5) this.fb = (this.fb + y) * .5; }
      let l = 0, r = 0; for (let j = 0; j < car.length; j++) { const s = car.length > 1 ? (j / (car.length - 1) * 2 - 1) * p.spread : 0; l += O[car[j]] * (1 - s * .7); r += O[car[j]] * (1 + s * .7); }
      g += st; L[o + i] += (flt ? this.fl.run(l) : l) * g; R[o + i] += (flt ? this.fr.run(r) : r) * g;
    }
    this.t += dt; if (this.e1.st === 3 || (!any && !this.held)) this.on = false;
  }
}
// ---- Harmonia ---- additive by rotating phasors
const NP = 96;
class AddV extends Voice {
  init() { this.c = Array.from({ length: 3 }, () => new Float64Array(NP)); this.s = Array.from({ length: 3 }, () => new Float64Array(NP)); this.a = new Float64Array(NP); this.rp = Float64Array.from({ length: NP }, () => Math.random()); this.sw = 0; }
  trig() { for (let u = 0; u < 3; u++) for (let k = 0; k < NP; k++) { const f = TAU * this.rp[k] * (u + 1); this.c[u][k] = Math.cos(f); this.s[u][k] = Math.sin(f); } this.a.fill(0); }
  block(L, R, o, n) {
    const p = this.S.p, sr = this.sr, dt = n / sr, note = this.glide(dt), hz = m2f(note), E0 = this.e1.v, E1 = this.e1.tick(dt, p.e1a, p.e1d, p.e1s, p.e1r), E2 = this.e2.tick(dt, p.e2a, p.e2d, p.e2s, p.e2r); this.sw += dt * .35;
    const U = Math.round(p.uni), cut = p.cut * 2 ** ((this.n - 60) / 12 * p.fkey + p.fenv * E2 * 7), sl = p.ft === 0 ? 4 : 2, am = this.ex() * (.35 + .65 * this.v) * .3 / Math.sqrt(U), tl = 2.2 - p.tilt * 2, mL = this.S.mL, mR = this.S.mR; mL.fill(0, 0, n); mR.fill(0, 0, n);
    for (let k = 0; k < NP; k++) {
      const h = k + 1, st = 1 + p.inh * .004 * h * h * .25, rat = (h + p.prism * .25 * Math.sin(h * 1.7) * Math.min(1, k)) * st, f = hz * rat; if (f > sr * .46) { if (this.a[k] < 1e-5) continue; }
      let a = h ** -tl * (k ? (h & 1 ? 1 - Math.max(0, p.odd) : 1 + Math.min(0, p.odd)) : 1); a *= 1 - p.comb * (.5 + .5 * Math.cos(TAU * h / p.combf)); if (p.form > .001) a = lerp(a, vowAmp(f, p.vow) * 1.6 / Math.sqrt(h), p.form); if (p.phz > .001) a *= 1 - p.phz * .8 * (.5 + .5 * Math.sin(TAU * (this.sw + this.rp[k])));
      if (p.ft === 0 || p.ft === 1) { const q = f / cut; a *= 1 / Math.sqrt(1 + q ** (2 * sl)) * (1 + p.res * 3 * Math.exp(-((Math.log2(q) * 4) ** 2))); } else if (p.ft === 2) { const q = cut / f; a /= Math.sqrt(1 + q ** 4); } else if (p.ft === 3) a *= Math.exp(-((Math.log2(f / cut) * 1.5) ** 2)); else if (p.ft === 4) a *= 1 - Math.exp(-((Math.log2(f / cut) * 1.5) ** 2));
      if (f > sr * .46) a = 0; const bl = p.blur > 0 ? 1 - Math.exp(-dt * (4 + 200 * (1 - p.blur) ** 3)) : .5; const a0 = this.a[k], a1 = a0 + (a - a0) * bl; this.a[k] = a1; if (a0 < 1e-5 && a1 < 1e-5) continue; const da = (a1 - a0) / n;
      for (let u = 0; u < U; u++) { const s = U > 1 ? u / (U - 1) * 2 - 1 : 0, w = TAU * f * 2 ** (s * p.det * .4 / 12) / sr, cw = Math.cos(w), sw = Math.sin(w), pn = U > 1 ? s : (k % 2 ? .35 : -.35) * Math.min(1, k * .2); let c = this.c[u][k], si = this.s[u][k], g = a0; const gl = 1 - pn * .6, gr = 1 + pn * .6; for (let i = 0; i < n; i++) { const t = c * cw - si * sw; si = si * cw + c * sw; c = t; g += da; const y = si * g; mL[i] += y * gl; mR[i] += y * gr; } const nr = 1.5 - .5 * (c * c + si * si); this.c[u][k] = c * nr; this.s[u][k] = si * nr; }
    }
    let g = E0 * am; const st = (E1 * am - g) / n; for (let i = 0; i < n; i++) { g += st; L[o + i] += mL[i] * g; R[o + i] += mR[i] * g; } this.t += dt; if (this.e1.st === 3) this.on = false;
  }
}
// ---- SubZero 808 ----
class SubV extends Voice {
  init() { this.ph = 0; this.lp = 0; this.lp2 = 0; this.am = 0; this.g = 0; }
  trig() { this.ph = 0; this.retrig(); }
  retrig() { this.pt = 0; this.dc = 1; this.rl = 1; }
  block(L, R, o, n) {
    const p = this.S.p, sr = this.sr, dt = n / sr, note = this.glide(dt), ex = this.ex(); if (this.t === 0 && this.pt === undefined) this.pt = 0;
    const f = m2f(note), dk = Math.exp(-4.2 / (p.dec * sr)), rk = Math.exp(-5 / (p.rel * sr)), lk = 1 - Math.exp(-TAU * Math.min(p.ton, sr * .4) / sr), dv = 1 + p.drv ** 1.5 * 14, rel = !this.held && !p.hold;
    for (let i = 0; i < n; i++) { this.pt += 1 / sr; const pe = p.pun * 30 * Math.exp(-this.pt * 4 / p.pdec), q = f * 2 ** (pe / 12) / sr; this.ph += q; if (this.ph >= 1) this.ph -= 1; let y = Math.sin(TAU * this.ph); y += p.har * (.5 * Math.sin(TAU * 2 * this.ph) + .3 * Math.sin(TAU * 3 * this.ph)); y = Math.tanh(y * dv) * (dv > 1.2 ? 1 / Math.tanh(dv * .9) : 1); this.dc *= dk; if (rel) this.rl *= rk; const at = Math.min(1, this.pt * 900); y *= this.dc; if (this.pt < .02) y += p.clk * (Math.random() * 2 - 1) * Math.exp(-this.pt * 500) * .8; this.lp += (y - this.lp) * lk; this.lp2 += (this.lp - this.lp2) * Math.min(1, lk * 1.4); this.g += (ex * (.4 + .6 * this.v) - this.g) * .02; const s = this.lp2 * this.rl * this.g * at * .75; L[o + i] += s; R[o + i] += s; }
    this.t += dt; if (this.dc < 3e-4 || this.rl < 3e-4) this.on = false;
  }
}
// ---- StringLab ---- digital waveguide
class StrV extends Voice {
  init() { this.d = [new Float32Array(4096), new Float32Array(4096)]; this.w = 0; this.z = [0, 0]; this.ap = [0, 0]; this.ax = [0, 0]; this.dcx = 0; this.dcy = 0; this.bf = [0, 0, 0, 0, 0, 0]; this.bv = 0; }
  trig() { this.d[0].fill(0); this.d[1].fill(0); this.z = [0, 0]; this.ap = [0, 0]; this.ax = [0, 0]; this.retrig(); }
  retrig() { this.rl = 1; const p = this.S.p, P = this.sr / m2f(this.n + p.tune), L = Math.max(4, Math.round(P)), x = new Float32Array(L), br = [.55, .22, .16, 0][p.exc] * (.35 + this.v * .8) * (1.15 - p.dmp * .7); let z = 0; if (p.exc === 3) return; for (let i = 0; i < L; i++) { const s = p.exc === 2 ? Math.sin(Math.PI * i / L) * 1.6 + (Math.random() - .5) * .5 : Math.random() * 2 - 1; z += (s - z) * br; x[i] = z; } const c = Math.max(1, Math.round(L * p.pos)); let pk = 0; const y = new Float32Array(L); for (let i = 0; i < L; i++) { y[i] = x[i] - x[(i - c + L) % L]; pk = Math.max(pk, Math.abs(y[i])); } for (let u = 0; u < 2; u++) for (let i = 0; i < L; i++) this.d[u][(this.w - L + i) & 4095] += y[i] / (pk || 1) * .8 * (.3 + .7 * this.v); }
  block(L, R, o, n) {
    const p = this.S.p, sr = this.sr, dt = n / sr, note = this.glide(dt), ex = this.ex(), bow = p.exc === 3, U = p.dbl > .01 ? 2 : 1, dm = clamp(p.dmp * .75 + (1 - this.v) * .1, 0, .95), t60 = .15 + p.sus ** 2 * 11; if (!this.held) this.rl *= Math.exp(-dt * 5 / p.rel); const st = -p.stf * .6; this.bv += ((this.held ? (.12 + .2 * this.v) * ex : 0) - this.bv) * .01 * n / 32;
    const S0 = this.bf, bz = p.bsz, B = [[105 / bz, .5], [215 / bz, .42], [430 / bz, .25]].map(([f, a]) => { const r = Math.exp(-Math.PI * f * .22 / sr); return [2 * r * Math.cos(TAU * f / sr), r * r, a * (1 - r * r)]; });
    for (let i = 0; i < n; i++) {
      let s = 0; for (let u = 0; u < U; u++) { const f = m2f(note + (u ? p.dbl * .14 : 0)), P = sr / f - .5 - dm * .9 - (1 - st) / (1 + st) * 0 - 1, ri = this.w - P, j = Math.floor(ri), fr = ri - j, d = this.d[u], y0 = d[j & 4095] * (1 - fr) + d[j + 1 & 4095] * fr; const fg = 10 ** (-3 / (t60 * f)) ; let y = this.z[u] = y0 * (1 - dm * .5) + (this.zz ? this.zz[u] : 0) * dm * .5; (this.zz || (this.zz = [0, 0]))[u] = y0; if (p.stf > .01) { const a = st * .5, q = a * y + this.ax[u] - a * this.ap[u]; this.ax[u] = y; this.ap[u] = q; y = q; } y *= fg; if (bow) { if (!u) this.bp = frac((this.bp || 0) + f / sr); const e = (1 - 2 * this.bp) + (Math.random() - .5) * .5; this.bz = (this.bz || 0) + (e - (this.bz || 0)) * (.12 + this.v * .3); y = y * .93 + this.bz * this.bv * .5; } d[this.w & 4095] = y; s += (u ? p.dbl * .8 : 1) * y0; }
      this.w++; let b = 0; for (let k = 0; k < 3; k++) { const q = B[k], y = s * q[2] + q[0] * S0[k * 2] - q[1] * S0[k * 2 + 1]; S0[k * 2 + 1] = S0[k * 2]; S0[k * 2] = y; b += y; } let y = s * (1 - p.bod * .45) + b * p.bod * 9 * .5; const dc = y - this.dcx + .996 * this.dcy; this.dcx = y; this.dcy = dc; y = dc * this.rl * (bow ? .028 : ex * [.3, .24, .035][p.exc]); L[o + i] += y; R[o + i] += y; this.pk = Math.max(Math.abs(y), (this.pk || 0) * .9998);
    }
    this.t += dt; if (this.rl < 3e-4 || (this.t > .3 && this.pk < 5e-5)) this.on = false;
  }
}
const ENG = { waveforge: WaveV, sixop: FmV, harmonia: AddV, triosc: TriV, sub808: SubV, stringlab: StrV };
export class Synth {
  constructor(sr, type, params) {
    this.sr = sr; this.type = type; this.p = { l1t: 0, l2t: 0, ...defaults(INSTRUMENTS[type]), ...params }; this.bend = 0; this.mod = 0; this.bpm = 120; this.clock = 0; this.last = null; this.stack = []; this.src = new Float32Array(13); this.mL = new Float32Array(CTL); this.mR = new Float32Array(CTL); this.bA = new Float32Array(CTL); this.bB = new Float32Array(CTL); this.inc6 = new Float64Array(6); this.gt6 = new Float64Array(6);
    this.vs = Array.from({ length: type === 'harmonia' ? 8 : 12 }, () => new ENG[type](this));
  }
  set(k, v) { this.p[k] = v; }
  on(id, n, v, x) {
    if (this.p.mono) { const V = this.vs[0]; this.stack = this.stack.filter(s => s.id !== id); const leg = this.stack.length > 0 && V.on && V.held; this.stack.push({ id, n, v, x }); V.id = id; V.start(n, v, x, leg && this.p.mono === 2); return; }
    let V = this.vs.find(q => !q.on); if (!V) V = this.vs.reduce((a, b) => (a.held === b.held ? a.age < b.age : !a.held) ? a : b); V.id = id; V.start(n, v, x, false);
  }
  off(id) {
    if (this.p.mono) { this.stack = this.stack.filter(s => s.id !== id); const V = this.vs[0]; if (V.id !== id) return; const t = this.stack[this.stack.length - 1]; if (t) { V.id = t.id; V.start(t.n, t.v, t.x, true); } else V.stop(); return; }
    for (const V of this.vs) if (V.on && V.id === id && V.held) V.stop();
  }
  panic() { this.stack = []; for (const V of this.vs) { V.on = false; V.held = false; V.e1.v = 0; V.e1.st = 3; } }
  get active() { return this.vs.some(v => v.on); }
  render(L, R, o, n) { for (let i = 0; i < n; i += CTL) { const m = Math.min(CTL, n - i); for (const V of this.vs) if (V.on) V.block(L, R, o + i, m); } const g = this.p.gain; if (g !== 1) for (let i = o; i < o + n; i++) { L[i] *= g; R[i] *= g; } }
}
