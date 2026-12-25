// Pitch and time tools. No DOM. Runs in page, worker, worklet and node.
export const TAU = Math.PI * 2;
export const m2f = m => 440 * 2 ** ((m - 69) / 12);
export const f2m = f => 69 + 12 * Math.log2(f / 440);
export const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

const twCache = {};
export function fft(re, im, inv) {
  const n = re.length;
  let tw = twCache[n];
  if (!tw) { tw = twCache[n] = { c: new Float64Array(n / 2), s: new Float64Array(n / 2), r: new Uint32Array(n) }; const b = Math.log2(n); for (let i = 0; i < n / 2; i++) { tw.c[i] = Math.cos(TAU * i / n); tw.s[i] = Math.sin(TAU * i / n); } for (let i = 0; i < n; i++) { let r = 0; for (let j = 0; j < b; j++) if (i >> j & 1) r |= 1 << (b - 1 - j); tw.r[i] = r; } }
  for (let i = 0; i < n; i++) { const j = tw.r[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1, st = n / len;
    for (let i = 0; i < n; i += len) for (let j = 0, k = 0; j < h; j++, k += st) {
      const c = tw.c[k], s = inv ? tw.s[k] : -tw.s[k], a = i + j, b = a + h;
      const xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
  if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}
export const hann = n => Float32Array.from({ length: n }, (_, i) => .5 - .5 * Math.cos(TAU * i / n));

export function resample(x, from, to) {
  if (from === to) return x;
  const r = from / to, n = Math.floor(x.length / r), y = new Float32Array(n), cut = Math.min(1, 1 / r), W = 12;
  for (let i = 0; i < n; i++) {
    const c = i * r, a = Math.max(0, Math.ceil(c - W / cut)), b = Math.min(x.length - 1, Math.floor(c + W / cut)); let s = 0, k = 0;
    for (let j = a; j <= b; j++) { const d = (j - c) * cut, w = .5 + .5 * Math.cos(Math.PI * d / W), v = (Math.abs(d) < 1e-6 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d)) * w; s += x[j] * v; k += v; }
    y[i] = k ? s / k : 0;
  }
  return y;
}

// YIN difference (normalised), via FFT. buf length W*2, out length W
export class Yin {
  constructor(W) { this.W = W; this.N = W * 4; this.ar = new Float64Array(this.N); this.ai = new Float64Array(this.N); this.br = new Float64Array(this.N); this.bi = new Float64Array(this.N); this.d = new Float32Array(W); }
  run(x, off) {
    const { W, N, ar, ai, br, bi, d } = this; ar.fill(0); ai.fill(0); br.fill(0); bi.fill(0);
    for (let i = 0; i < W; i++) ar[i] = x[off + i]; for (let i = 0; i < 2 * W; i++) br[i] = x[off + i];
    fft(ar, ai); fft(br, bi);
    for (let i = 0; i < N; i++) { const r = ar[i] * br[i] + ai[i] * bi[i], m = ar[i] * bi[i] - ai[i] * br[i]; ar[i] = r; ai[i] = m; }
    fft(ar, ai, true);
    let e0 = 0, et = 0; for (let i = 0; i < W; i++) { const v = x[off + i]; e0 += v * v; } et = e0;
    let run = 0; d[0] = 1;
    for (let t = 1; t < W; t++) { const a = x[off + t - 1], b = x[off + t + W - 1]; et += b * b - a * a; const df = Math.max(0, e0 + et - 2 * ar[t]); run += df; d[t] = run > 1e-12 ? df * t / run : 1; }
    this.rms = Math.sqrt(e0 / W); return d;
  }
}
export function parab(d, t) { if (t < 1 || t >= d.length - 1) return t; const a = d[t - 1], b = d[t], c = d[t + 1], q = a - 2 * b + c; return Math.abs(q) < 1e-12 ? t : t + clamp((a - c) / (2 * q), -1, 1); }

// ---------- pYIN: many YIN guesses per frame, Viterbi picks the true path ----------
export function pyin(x0, sr0, { fmin = 65, fmax = 1100, hop = .01, onProgress } = {}) {
  const sr = 16000, x = resample(x0, sr0, sr), W = 512 * (fmin < 60 ? 2 : 1), H = Math.round(sr * hop), n = Math.max(0, Math.floor((x.length - 2 * W) / H) + 1);
  const yin = new Yin(W), lo = Math.floor(sr / fmax), hi = Math.min(W - 2, Math.ceil(sr / fmin));
  // Beta(2,18)-like threshold prior
  const T = 50, pr = new Float64Array(T); let ps = 0; for (let i = 0; i < T; i++) { const t = (i + 1) / T * .8; pr[i] = t * (1 - t) ** 17; ps += pr[i]; } for (let i = 0; i < T; i++) pr[i] /= ps;
  const BPS = 5, m0 = f2m(fmin), B = Math.ceil((f2m(fmax) - m0) * BPS) + 1;
  const cands = [], rms = new Float32Array(n), ap = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    const d = yin.run(x, f * H); rms[f] = yin.rms; const c = []; let gmin = 1, gt = 0;
    for (let t = lo; t <= hi; t++) { if (d[t] < gmin) { gmin = d[t]; gt = t; } }
    ap[f] = gmin;
    const mins = []; for (let t = Math.max(2, lo); t <= hi; t++) if (d[t] < d[t - 1] && d[t] <= d[t + 1] && d[t] < .8) mins.push(t);
    const w = new Float64Array(mins.length);
    for (let i = 0; i < T; i++) { const th = (i + 1) / T * .8; let k = -1; for (let j = 0; j < mins.length; j++) if (d[mins[j]] < th) { k = j; break; } if (k >= 0) w[k] += pr[i]; else { let bj = -1; for (let j = 0; j < mins.length; j++) if (mins[j] === gt) bj = j; if (bj >= 0) w[bj] += pr[i] * .01; } }
    for (let j = 0; j < mins.length; j++) if (w[j] > 1e-4) { const m = f2m(sr / parab(d, mins[j])); c.push([m, w[j]]); }
    cands.push(c); if (onProgress && f % 200 === 0) onProgress(f / n * .6);
  }
  const pk = rms.reduce((a, b) => Math.max(a, b), 1e-9), S = B * 2;
  let V = new Float64Array(S), V2 = new Float64Array(S); const back = new Int32Array(S * n), R = Math.ceil(BPS * 3), tr = new Float64Array(R + 1);
  for (let k = 0; k <= R; k++) tr[k] = Math.log(Math.exp(-(k * k) / 14) + 2e-4) - 1.2;
  const stay = Math.log(.985), sw = Math.log(.015), ob = new Float64Array(B);
  for (let f = 0; f < n; f++) {
    ob.fill(1e-5); let pv = 0; const quiet = rms[f] < pk * .015;
    for (const [m, w] of cands[f]) { const b = Math.round((m - m0) * BPS); if (b >= 0 && b < B && !quiet) { ob[b] += w; if (b) ob[b - 1] += w * .4; if (b < B - 1) ob[b + 1] += w * .4; pv += w; } }
    const un = Math.log(clamp(1 - pv, .02, 1) / 14);
    let bestU = -1e300, bu = 0; if (f) for (let i = B; i < S; i++) if (V[i] > bestU) { bestU = V[i]; bu = i; }
    for (let b = 0; b < B; b++) {
      let v = f ? -1e300 : 0, k = b;
      if (f) { const a = Math.max(0, b - R), z = Math.min(B - 1, b + R); for (let i = a; i <= z; i++) { const q = V[i] + tr[Math.abs(i - b)]; if (q > v) { v = q; k = i; } } v += stay; const u = V[B + b] + sw - 1.2; if (u > v) { v = u; k = B + b; } const uu = bestU + sw - 5; if (uu > v) { v = uu; k = bu; } }
      V2[b] = v + Math.log(ob[b]); back[f * S + b] = k;
      let v3 = f ? V[B + b] + stay - 1.2 : 0, k3 = B + b; if (f && V[b] + sw - 1.2 > v3) { v3 = V[b] + sw - 1.2; k3 = b; }
      V2[B + b] = v3 + un; back[f * S + B + b] = k3;
    }
    const t = V; V = V2; V2 = t; if (onProgress && f % 200 === 0) onProgress(.6 + f / n * .4);
  }
  const midi = new Float32Array(n); let s = 0; for (let i = 1; i < S; i++) if (V[i] > V[s]) s = i;
  for (let f = n - 1; f >= 0; f--) {
    if (s < B) { const g = m0 + s / BPS; let bm = g, bd = .5; for (const [m] of cands[f]) if (Math.abs(m - g) < bd) { bd = Math.abs(m - g); bm = m; } midi[f] = bm; }
    s = back[f * S + s];
  }
  return { midi, rms, ap, hop: H / sr, t0: W / sr, n };
}

// ---------- TD-PSOLA: change pitch, keep the mouth shape ----------
export class Psola {
  constructor(sr, fmin = 65) {
    this.sr = sr; this.maxP = Math.ceil(sr / fmin); this.lat = Math.ceil(this.maxP * 2.2); this.N = 1 << Math.ceil(Math.log2(this.maxP * 8 + 4096)); this.M = this.N - 1;
    this.x = new Float32Array(this.N); this.y = new Float32Array(this.N); this.w = 0; this.r = 0; this.marks = new Float64Array(256); this.mp = new Float32Array(256); this.mv = new Uint8Array(256); this.mn = 0; this.next = this.maxP; this.syn = this.maxP; this.lp = 0; this.ub = sr * .006;
  }
  // per: samples per cycle, 0 = unvoiced. ratio: pitch factor. form: formant factor
  process(inp, out, n, per, ratio, form = 1, add = false) {
    const { x, y, M } = this; for (let i = 0; i < n; i++) x[this.w + i & M] = inp[i]; this.w += n;
    const P = per || this.ub, v = per > 0;
    while (this.next + P * 1.25 < this.w) {
      let m = this.next;
      if (v) { const s = Math.floor(P * (this.lastV ? .18 : .5)); let bv = -1e9, c = Math.round(m); for (let i = c - s; i <= c + s; i++) { const q = x[i & M] + .5 * (x[i - 1 & M] + x[i + 1 & M]) - Math.abs(i - c) / (s + 1) * .05 * Math.abs(x[i & M]); if (q > bv) { bv = q; m = i; } } }
      const k = this.mn & 255; this.marks[k] = m; this.mp[k] = P; this.mv[k] = v ? 1 : 0; this.mn++; this.next = m + P; this.lastV = v;
    }
    const end = this.r + n + this.maxP * 1.0 , lim = this.mn ? this.marks[this.mn - 1 & 255] : 0;
    while (this.syn < Math.min(end, lim + 1)) {
      const s = this.syn; let k = this.mn - 1, bd = 1e9, b = k; for (let j = 0; j < 200 && k - j >= 0; j++) { const d = Math.abs(this.marks[k - j & 255] - s); if (d < bd) { bd = d; b = k - j; } else if (d > bd + 1) break; }
      b &= 255; const mp = this.mp[b], mv = this.mv[b], a = this.marks[b], ra = mv ? ratio : 1, fo = mv ? form : 1, step = mp / ra;
      // grain: 2 periods, read at formant speed
      const h = Math.min(mp, this.maxP) * (ra < .7 ? Math.min(1.35, .7 / ra) : 1) / Math.max(1, fo > 1 ? 1 : 1), g = ra > 1 ? 1 / Math.sqrt(1 + (ra - 1) * .8) : 1, i0 = Math.ceil(s - h), i1 = Math.floor(s + h);
      for (let i = i0; i <= i1; i++) { const u = i - s, p = a + u * fo, f = Math.floor(p), q = p - f, w = .5 + .5 * Math.cos(Math.PI * u / h); y[i & M] += (x[f & M] * (1 - q) + x[f + 1 & M] * q) * w * g; }
      this.syn += step;
    }
    const o = this.r - this.lat + this.maxP; // read head
    for (let i = 0; i < n; i++) { const j = o + i; const q = j < 0 ? 0 : y[j & M]; if (add) out[i] += q; else out[i] = q; if (j >= 0) y[j & M] = 0; }
    this.r += n; if (this.syn < o + n) this.syn = o + n;
  }
  get delay() { return this.lat - this.maxP; }
}
// offline: midi target per frame -> new audio
export function psolaRender(x, sr, trk, target, { formant = 0, fmin = 65 } = {}) {
  const ps = new Psola(sr, fmin), B = 64, D = ps.delay, out = new Float32Array(x.length), i1 = new Float32Array(B), o1 = new Float32Array(B), form = 2 ** (formant / 12);
  for (let p = 0; p < x.length + D; p += B) {
    for (let i = 0; i < B; i++) i1[i] = p + i < x.length ? x[p + i] : 0;
    const f = clamp(Math.round((p / sr - trk.t0) / trk.hop), 0, trk.n - 1), m = trk.midi[f]; let r = 1;
    // target is read where the grain lands
    if (m > 0 && target[f] > 0) r = 2 ** ((target[f] - m) / 12);
    ps.process(i1, o1, B, m > 0 ? sr / m2f(m) : 0, r, form);
    for (let i = 0; i < B; i++) { const q = p + i - D; if (q >= 0 && q < out.length) out[q] = o1[i]; }
  }
  return out;
}

// ---------- WSOLA time stretch. ratio 2 = twice as long ----------
export function stretch(ch, sr, ratio) {
  if (Math.abs(ratio - 1) < 1e-4) return ch.map(c => c.slice());
  const N = Math.round(sr * .06) & ~1, H = N / 2, S = Math.round(sr * .012), len = Math.round(ch[0].length * ratio), w = hann(N), mono = ch[0].length ? Float32Array.from(ch[0], (v, i) => ch.length > 1 ? (v + ch[1][i]) / 2 : v) : ch[0];
  const out = ch.map(() => new Float32Array(len + N)); let last = 0;
  for (let o = 0; o < len; o += H) {
    const c = Math.round(o / ratio); let best = c;
    if (o) { const ref = last + H; let bs = -1e9; for (let d = -S; d <= S; d += 4) { const a = c + d; if (a < 0) continue; let s = 0, e = 1e-9; for (let i = 0; i < H; i += 4) { const u = mono[a + i] || 0; s += u * (mono[ref + i] || 0); e += u * u; } s /= Math.sqrt(e); if (s > bs) { bs = s; best = a; } } const b0 = best; for (let d = -3; d <= 3; d++) { const a = b0 + d; if (a < 0) continue; let s = 0, e = 1e-9; for (let i = 0; i < H; i += 2) { const u = mono[a + i] || 0; s += u * (mono[ref + i] || 0); e += u * u; } s /= Math.sqrt(e); if (s > bs) { bs = s; best = a; } } }
    for (let k = 0; k < ch.length; k++) { const x = ch[k], y = out[k]; for (let i = 0; i < N; i++) y[o + i] += (x[best + i] || 0) * w[i]; } last = best;
  }
  for (const [k, y] of out.entries()) for (let i = 0; i < H && i < len; i++) y[i] += (ch[k][i] || 0) * (1 - w[i]) * (i < H ? 1 : 0);
  return out.map(y => y.subarray(0, len).slice());
}

// ---------- Beat / melody split (median filter on STFT) ----------
export function splitHP(x, sr, onProgress) {
  const N = 2048, H = 512, w = hann(N), F = Math.ceil(x.length / H) + 4, K = N / 2 + 1, mag = new Float32Array(F * K), Re = new Float32Array(F * K), Im = new Float32Array(F * K), re = new Float64Array(N), im = new Float64Array(N);
  for (let f = 0; f < F; f++) { const o = (f - 2) * H; for (let i = 0; i < N; i++) { re[i] = (x[o + i] || 0) * w[i]; im[i] = 0; } fft(re, im); for (let k = 0; k < K; k++) { const q = f * K + k; Re[q] = re[k]; Im[q] = im[k]; mag[q] = Math.hypot(re[k], im[k]); } }
  const L = 8, med = new Float32Array(17), hm = new Float32Array(F * K), pm = new Float32Array(F * K);
  for (let f = 0; f < F; f++) { for (let k = 0; k < K; k++) { for (let j = -L; j <= L; j++) med[j + L] = mag[clamp(f + j, 0, F - 1) * K + k]; med.sort(); hm[f * K + k] = med[L]; for (let j = -L; j <= L; j++) med[j + L] = mag[f * K + clamp(k + j, 0, K - 1)]; med.sort(); pm[f * K + k] = med[L]; } if (onProgress && f % 50 === 0) onProgress(f / F); }
  const mk = p => { const y = new Float32Array(x.length); for (let f = 0; f < F; f++) { for (let k = 0; k < K; k++) { const q = f * K + k, a = hm[q] ** 2, b = pm[q] ** 2, g = (p ? b : a) / (a + b + 1e-12); re[k] = Re[q] * g; im[k] = Im[q] * g; if (k && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; } } fft(re, im, true); const o = (f - 2) * H; for (let i = 0; i < N; i++) { const t = o + i; if (t >= 0 && t < y.length) y[t] += re[i] * w[i] / 1.5; } } return y; };
  return { beat: mk(true), melody: mk(false) };
}

// ---------- Loudness (BS.1770) ----------
export function lufs(ch, sr) {
  const bq = (x, b, a) => { const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < x.length; i++) { const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; } return y; };
  const shelf = () => { const f = 1681.974, G = 3.99984, Q = .70717, K = Math.tan(Math.PI * f / sr), Vh = 10 ** (G / 20), Vb = Vh ** .4996667, a0 = 1 + K / Q + K * K; return [[(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0], [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]]; };
  const hp = () => { const f = 38.1355, Q = .500327, K = Math.tan(Math.PI * f / sr), a0 = 1 + K / Q + K * K; return [[1, -2, 1], [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]]; };
  const s = shelf(), h = hp(), y = ch.map(c => bq(bq(c, ...s), ...h)), B = Math.round(sr * .4), H = Math.round(sr * .1), bl = [];
  for (let o = 0; o + B <= y[0].length; o += H) { let e = 0; for (const c of y) { let q = 0; for (let i = o; i < o + B; i++) q += c[i] * c[i]; e += q / B; } bl.push(e); }
  const L = e => -.691 + 10 * Math.log10(e + 1e-12), avg = a => a.reduce((p, q) => p + q, 0) / (a.length || 1); let g = bl.filter(e => L(e) > -70); if (!g.length) return -70; const r = L(avg(g)) - 10; g = g.filter(e => L(e) > r); return L(avg(g));
}
export function onsets(x, sr, sens = .5) {
  const N = 1024, H = 256, w = hann(N), re = new Float64Array(N), im = new Float64Array(N); let prev = new Float32Array(N / 2); const fl = [];
  for (let o = 0; o + N < x.length; o += H) { for (let i = 0; i < N; i++) { re[i] = x[o + i] * w[i]; im[i] = 0; } fft(re, im); let s = 0; const cur = new Float32Array(N / 2); for (let k = 1; k < N / 2; k++) { cur[k] = Math.log1p(40 * Math.hypot(re[k], im[k])); s += Math.max(0, cur[k] - prev[k]); } prev = cur; fl.push(s / N); }
  const out = [], mx = Math.max(...fl, 1e-9), R = 12; for (let i = 0; i < fl.length; i++) { let a = 0, c = 0, pk = true; for (let j = Math.max(0, i - R); j <= Math.min(fl.length - 1, i + R); j++) { a += fl[j]; c++; if (Math.abs(j - i) <= 6 && fl[j] > fl[i]) pk = false; } if (pk && fl[i] > a / c * (1.25 + (1 - sens)) && fl[i] > mx * (.32 - sens * .28)) { const t = Math.max(0, i * H + N * .35); if (!out.length || t - out[out.length - 1] > sr * .05) out.push(t); } }
  return { t: out.map(v => v / sr), flux: fl, hop: H / sr };
}
