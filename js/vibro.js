// Vibro: hum -> notes with feel. Pure. Runs in worker and node.
import { pyin, onsets, clamp, m2f, resample } from './dsp-core.js';
import { SCALES, SCALE_NAMES } from './plugin-defs.js';
const med = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };
const smooth = (a, r) => { const n = a.length, o = new Float32Array(n); for (let i = 0; i < n; i++) { let s = 0, w = 0; for (let j = Math.max(0, i - r); j <= Math.min(n - 1, i + r); j++) { const k = 1 - Math.abs(i - j) / (r + 1); s += a[j] * k; w += k; } o[i] = s / w; } return o; };
const KMAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], KMIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
export function findKey(notes) { const h = new Float64Array(12); for (const n of notes) h[(Math.round(n.p) % 12 + 12) % 12] += Math.min(1.2, n.d ?? n.l ?? 1) + .1; if (notes.length) h[(Math.round(notes[notes.length - 1].p) % 12 + 12) % 12] += .4; const co = (a, r) => { const ma = a.reduce((x, y) => x + y) / 12, mh = h.reduce((x, y) => x + y) / 12; let s = 0, p = 0, q = 0; for (let i = 0; i < 12; i++) { const u = a[i] - ma, v = h[(i + r) % 12] - mh; s += u * v; p += u * u; q += v * v; } return s / Math.sqrt(p * q + 1e-12); }; const tot = h.reduce((a, b) => a + b, 1e-9), fit = (set, k) => { let s = 0; for (let i = 0; i < 12; i++) if (set.includes((i - k + 12) % 12)) s += h[i]; return s / tot; }, R = [], dc = s => 1.4 * (s - 1); // clash hurts
  for (let k = 0; k < 12; k++) { R.push({ key: k, scale: 'Major', s: co(KMAJ, k) + dc(fit(SCALES.Major, k)) + .04 }, { key: k, scale: 'Minor', s: co(KMIN, k) + dc(Math.max(fit(SCALES.Minor, k), fit(SCALES['Harmonic minor'], k))) }); } return R.sort((a, b) => b.s - a.s); }

// Stage 1: listen. Returns frames + raw notes (seconds, float pitch)
export function analyse(x, sr, o = {}, onP) {
  const trk = pyin(x, sr, { fmin: 60, fmax: 1200, onProgress: p => onP && onP(p * .8) }), { midi, rms, n, hop, t0 } = trk;
  // loudness in 0..1 (dB scale), bright = high band share
  let pk = 1e-6; const pct = [...rms].sort((a, b) => a - b); pk = pct[Math.floor(pct.length * .97)] || 1e-6; const nf = Math.max(pct[Math.floor(pct.length * .08)] || 0, 1e-5);
  const loud = rms.map(v => clamp(1 + 20 * Math.log10(v / pk + 1e-9) / 36, 0, 1.1)); const on = onsets(x, sr, .55), flux = new Float32Array(n); const mf = Math.max(...on.flux, 1e-9); for (let i = 0; i < n; i++) { const k = Math.round((t0 + i * hop - .012) / on.hop); let v = 0; for (let j = k - 2; j <= k + 2; j++) v = Math.max(v, on.flux[j] || 0); flux[i] = v / mf; }
  // energy dips (da-da-da)
  const ls = smooth(loud, 2), dip = new Float32Array(n); for (let i = 6; i < n - 8; i++) { let a = 0, b = 0; for (let j = 1; j <= 8; j++) { a = Math.max(a, ls[i - Math.min(j, i)]); b = Math.max(b, ls[i + j] || 0); } dip[i] = clamp((Math.min(a, b) - ls[i]) * 5, 0, 1); }
  // steady tuning offset of the singer
  let sx = 0, sy = 0; for (let i = 3; i < n - 3; i++) if (midi[i] > 0 && midi[i - 3] > 0 && midi[i + 3] > 0) { const v = Math.abs(midi[i + 3] - midi[i - 3]); if (v < .25) { const w = loud[i] * (1 - v * 3), a = 2 * Math.PI * midi[i]; sx += Math.cos(a) * w; sy += Math.sin(a) * w; } } const tune = Math.atan2(sy, sx) / (2 * Math.PI), conf = Math.hypot(sx, sy); const off = conf > 5 ? tune : 0;
  // note HMM. states: 0 = rest, 1.. = midi
  const lo = 34, hi = 90, K = hi - lo + 1, S = K + 1; let pass = 0, notes = [], prior = new Float64Array(K).fill(0), ctx = null;
  const ms = Float32Array.from(midi, m => m > 0 ? m - off : 0);
  for (; pass < 2; pass++) {
    let V = new Float64Array(S), W = new Float64Array(S); const bk = new Int16Array(S * n);
    for (let i = 0; i < n; i++) {
      const v = ms[i] > 0, q = Math.max(flux[i] ** 1.5, dip[i]), chg = -9 + 6.2 * q, m = ms[i]; let slope = 0; if (v && i > 2 && i < n - 3 && ms[i - 2] > 0 && ms[i + 2] > 0) slope = Math.abs(ms[i + 2] - ms[i - 2]); const soft = 1 / (1 + slope * 1.6);
      let b1 = -1e300, k1 = 0; for (let s = 0; s < S; s++) if (V[s] > b1) { b1 = V[s]; k1 = s; }
      for (let s = 0; s < S; s++) { let e; if (!s) e = v ? -2.6 : -.12; else if (!v) e = loud[i] > .3 ? -1.1 : -2.1; else { const d = Math.abs(m - (lo + s - 1)); e = -(d < .5 ? d * d * 3.2 : .8 + (d - .5) * 3.4) * soft * .55 + prior[s - 1] * .06; } const a = i ? V[s] : (s ? -3 : 0), b = i ? b1 + (s === 0 || k1 === 0 ? chg * .55 : chg) : -1e9; if (a >= b) { W[s] = a + e; bk[i * S + s] = s; } else { W[s] = b + e; bk[i * S + s] = k1; } } const t = V; V = W; W = t;
    }
    let s = 0; for (let i = 1; i < S; i++) if (V[i] > V[s]) s = i; const path = new Int16Array(n); for (let i = n - 1; i >= 0; i--) { path[i] = s; s = bk[i * S + s]; }
    notes = []; let a = 0; for (let i = 1; i <= n; i++) if (i === n || path[i] !== path[a]) { if (path[a]) notes.push({ a, b: i, p: lo + path[a] - 1 }); a = i; }
    // split repeated pitch at strong hits
    const sp = []; for (const N of notes) { let s0 = N.a; for (let i = N.a + 9; i < N.b - 7; i++) { const st = Math.max(dip[i] > .5 ? dip[i] : 0, flux[i] > .5 && dip[i] > .12 ? flux[i] : 0); if (st > .42) { let mx = true; for (let j = -4; j <= 4; j++) if (dip[i + j] > dip[i]) mx = false; if (mx && i - s0 >= 9) { sp.push({ a: s0, b: i, p: N.p }); s0 = i; i += 6; } } } sp.push({ a: s0, b: N.b, p: N.p }); } notes = sp;
    // drop blips; glue to neighbour
    for (let i = 0; i < notes.length; i++) { const N = notes[i], L = N.b - N.a; if (L < 6) { const P = notes[i - 1], X = notes[i + 1]; if (X && X.a - N.b < 3) X.a = N.a; else if (P && N.a - P.b < 3) P.b = N.b; else if (L >= 4 && ls[N.a + 1] > .6) continue; notes.splice(i--, 1); } }
    // exact pitch: middle part median
    for (const N of notes) { const L = N.b - N.a, u = []; for (let i = N.a + Math.floor(L * .22); i < N.b - Math.floor(L * .12); i++) if (ms[i] > 0) u.push(ms[i]); N.f = u.length ? med(u) : N.p; N.d = L * hop; N.v = 0; for (let i = N.a; i < Math.min(N.b, N.a + 14); i++) N.v = Math.max(N.v, ls[i]); }
    notes = notes.filter(N => N.b - N.a > 4 && N.v > .22);
    const KS = findKey(notes.map(N => ({ p: N.f, d: N.d }))), K0 = KS[0]; ctx = o.key != null && o.scale ? { key: o.key, scale: o.scale, s: 1 } : K0; const top = o.key != null && o.scale ? [ctx] : KS.slice(0, 6), wt = top.map(c => Math.exp((c.s - top[0].s) * 7)), ws = wt.reduce((a, b) => a + b); prior.fill(0); // vote of best keys
    top.forEach((c, i) => { const set = SCALES[c.scale] || SCALES.Chromatic; for (let k = 0; k < K; k++) if (!set.includes(((lo + k - c.key) % 12 + 12) % 12)) prior[k] -= 6 * wt[i] / ws; });
  }
  if (onP) onP(1);
  // tempo guess from gaps between note starts
  const st = notes.map(N => t0 + N.a * hop); let bt = null; if (st.length > 4) { let bs = 1e9; for (let bpm = 64; bpm < 176; bpm += .5) { const g = 15 / bpm; let bph = 1e9; for (let k = 0; k < 8; k++) { let e = 0; for (const t of st) { const q = (t - st[0]) / g + k / 8 - .5, d = Math.abs(q - Math.round(q)); e += d * d; } bph = Math.min(bph, e / st.length); } let e8 = 0; for (const t of st) { const q = (t - st[0]) / g / 2; e8 += Math.min(.25, Math.abs(q - Math.round(q))) * .12; } const s = bph + e8 / st.length + Math.abs(Math.log2(bpm / 105)) * .018 + bpm * .00016; if (s < bs) { bs = s; bt = bpm; } } }
  return { trk: { midi, rms: loud, n, hop, t0 }, tune: off, notes: notes.map(N => ({ s: t0 + N.a * hop - .006, e: t0 + N.b * hop, a: N.a, b: N.b, p: N.p, f: N.f, v: N.v })), key: ctx.key, scale: ctx.scale, keyConf: ctx.s, bpm: bt, len: x.length / sr };
}

export const pitchSnap = (m, key, scale) => { const set = SCALES[scale] || SCALES.Chromatic; let b = Math.round(m), bd = 9; for (let i = Math.round(m) - 4; i <= Math.round(m) + 4; i++) if (set.includes(((i - key) % 12 + 12) % 12)) { const d = Math.abs(i - m); if (d < bd - 1e-6) { bd = d; b = i; } } return b; };

// How each family plays. bend: can glide. swell: loudness moves inside a note
export const STYLE = {
  Winds: { bend: 1, swell: 1, leg: 1, vib: .16, rate: 5.2, del: .28, over: .02 }, Brass: { bend: .9, swell: 1, leg: 1, vib: .1, rate: 5, del: .35, over: .015 }, Strings: { bend: 1, swell: 1, leg: 1, vib: .06, rate: 5.8, del: .3, over: .03 }, Voice: { bend: 1, swell: 1, leg: 1, vib: .14, rate: 5.3, del: .3, over: .03 },
  Guitar: { bend: .55, swell: 0, leg: 0, vib: .07, rate: 4.6, del: .4, over: .06, ring: .15 }, Bass: { bend: .6, swell: 0, leg: 0, vib: .03, rate: 4.5, del: .4, over: 0 }, Keys: { bend: 0, swell: 0, leg: 0, vib: 0, over: .05, ring: .2 }, Mallets: { bend: 0, swell: 0, leg: 0, vib: 0, over: .1, ring: .5 }, World: { bend: .5, swell: 0, leg: 0, vib: .06, rate: 5, del: .3, over: .05, ring: .1 }, Synth: { bend: 1, swell: .8, leg: 1, vib: .1, rate: 5.4, del: .25, over: .02 },
};
// Stage 2: play it like a real player. o: see UI. -> notes in beats with x:{b,e,leg}
export function perform(A, o) {
  const { trk } = A, { bpm, key, scale } = o, bps = bpm / 60, st = { ...STYLE[o.family] || STYLE.Synth, ...o.style }, hop = trk.hop, out = []; let N = A.notes.map(n => ({ ...n })); if (!N.length) return out;
  const t00 = o.zero ?? N[0].s; // time that is beat 0
  // pitch: pull to scale by "fix"
  for (const n of N) { const raw = n.f, sn = pitchSnap(raw, key, scale); n.q = Math.abs(sn - raw) < .5 || o.fix > .5 ? sn : Math.round(raw); }
  // octave: put the tune where the instrument sounds best
  const [lo, hi] = o.range || [36, 96], sweet = o.sweet || (lo + hi) / 2, m0 = med(N.map(n => n.q)); let oc = Math.round((sweet - m0) / 12) * 12; const mn = Math.min(...N.map(n => n.q)), mx = Math.max(...N.map(n => n.q)); while (mn + oc < lo && mx + oc + 12 <= hi) oc += 12; while (mx + oc > hi && mn + oc - 12 >= lo) oc -= 12; oc += (o.octave || 0) * 12;
  // timing: snap to grid by strength, keep small feel
  const g = o.grid || .25; let prev = -1; for (const n of N) { const b = (n.s - t00) * bps; let q = Math.round(b / g) * g; if (q <= prev) q = prev + g / (b - prev < g * .5 ? 2 : 1); n.bs = o.quant > .01 ? b + (q - b) * o.quant : b; if (n.bs <= prev) n.bs = prev + .03; prev = o.quant > .5 ? Math.max(prev, q) : n.bs; n.be = n.bs + (n.e - n.s) * bps; }
  const vs = N.map(n => n.v), vm = Math.max(...vs, .01), va = vs.reduce((a, b) => a + b, 0) / vs.length;
  N.forEach((n, i) => {
    const X = N[i + 1], P = N[i - 1], gap = X ? X.s - n.e : 9, legIn = st.leg && P && n.s - P.e < .07; let end = n.be; if (X) { if (gap < .12 || end > X.bs) end = X.bs + (st.leg ? st.over * bps * .5 : 0); } if (st.ring) end += st.ring * bps * o.expr; if (o.quant > .7 && gap > .12) { const e = Math.round(end / g) * g; if (e > n.bs) end += (e - end) * .6; }
    const L = Math.max(.06, (end - n.bs) / bps), F = Math.max(2, Math.ceil(L * 50) + 1), x = {}, src = i => n.a + i / Math.max(1, F - 1) * (n.b - 1 - n.a);
    // pitch curve
    if (st.bend > 0) {
      const raw = new Float32Array(F); let last = 0; const oct = v => v; for (let k = 0; k < F; k++) { const f = clamp(Math.round(n.a + k * .02 / hop), n.a, n.b - 1), m = trk.midi[f]; if (m > 0 && Math.abs(m - A.tune - n.f) < 3.5) last = oct(m - A.tune - n.f); raw[k] = last; }
      for (let k = 0; k < F && !raw[k]; k++) raw[k] = raw.find(v => v) || 0;
      const slow = smooth(smooth(raw, 6), 5), b = new Float32Array(F); let ve = 0; const vb = new Float32Array(F); for (let k = 0; k < F; k++) { vb[k] = raw[k] - slow[k]; if (k > 8 && k < F - 4) ve += vb[k] ** 2; } ve = Math.sqrt(ve / Math.max(1, F - 12)); let zc = 0; for (let k = 9; k < F - 4; k++) if (vb[k] * vb[k - 1] < 0) zc++; const hz = zc / 2 / Math.max(.1, (F - 13) * .02), real = ve > .07 && hz > 3.4 && hz < 9; n.vib = real ? hz : 0;
      const own = o.vibIn ? .35 : 1; // samples with built-in vibrato
      for (let k = 0; k < F; k++) { const t = k * .02, edge = Math.exp(-t / .07), tail = X && gap < .07 ? 0 : Math.exp(-(L - t) / .05); const scoop = slow[k] * (edge * .9 + tail * .25), drift = slow[k] * .18 * (1 - o.fix), vibr = real ? clamp(vb[k], -.9, .9) * own * Math.min(1.3, .45 / Math.max(.2, ve * 1.6)) : 0, add = !real && L > .35 && !o.vibIn ? st.vib * Math.sin(2 * Math.PI * st.rate * t * (1 + .03 * Math.sin(t * 2.3)) + i) * clamp((t - st.del) * 3, 0, 1) : 0; b[k] = (scoop + drift) * o.slide * st.bend + (vibr + add) * o.expr * 1.2 * Math.min(1, st.bend * 1.4); }
      // legato: slide from old note
      if (legIn && o.slide > .02) { const iv = P.q - n.q; if (Math.abs(iv) <= 12) { const gt = .028 + .035 * o.slide; for (let k = 0; k < Math.min(F, 12); k++) { const w = 1 / (1 + Math.exp((k * .02 - gt) / .011)); b[k] = b[k] * (1 - w) + clamp(iv, -7, 7) * w * Math.min(1, o.slide * 1.3) * (Math.abs(iv) > 7 ? .5 : 1); } } }
      x.b = [...b].map(v => Math.round(clamp(v, -12, 12) * 1000) / 1000);
    }
    const vel = clamp((.62 + (n.v - va) * 1.15 * (.4 + o.expr) + (i % 4 === 0 ? .02 : 0)) * (o.level || 1), .15, 1);
    if (st.swell > 0) { const e = new Float32Array(F); for (let k = 0; k < F; k++) e[k] = trk.rms[clamp(Math.round(src(k)), 0, trk.n - 1)]; let s = smooth(e, 4); const top = Math.max(...s, .05); for (let k = 0; k < F; k++) { const t = k * .02; let q = clamp(s[k] / top, 0, 1); q = 1 - (1 - q) * o.expr * st.swell * .85; const tl = L - t; if (tl < .06 && !(X && gap < .07)) q *= .55 + .45 * tl / .06; e[k] = clamp(q, .12, 1); } if (legIn) e[0] = Math.max(e[0], .7); x.e = [...e].map(v => Math.round(v * 1000) / 1000); }
    if (legIn) x.leg = 1; const p = n.q + oc; out.push({ p: clamp(p, 0, 127), s: Math.max(0, n.bs + (o.start || 0)), l: Math.max(.05, end - n.bs), v: Math.round(vel * 1000) / 1000, x });
  });
  return out;
}
// Chords that fit the tune. one per bar (or half)
export function harmonize(notes, key, scale, bars, per = 4) {
  const set = SCALES[scale] && SCALES[scale].length === 7 ? SCALES[scale] : (/inor|Blues|Dor|Phr|Hira/.test(scale) ? SCALES.Minor : SCALES.Major), minor = set[2] === 3, tri = d => [0, 2, 4].map(i => (set[(d + i) % 7] + 12 * Math.floor((d + i) / 7))), W = minor ? [1, .1, .7, .75, .55, .9, .85] : [1, .6, .5, .85, .95, .9, .05], TR = (a, b) => a === b ? -.35 : ([3, 4].includes((b - a + 7) % 7) ? .25 : (b - a + 7) % 7 === 5 ? .15 : 0), n = Math.max(1, Math.ceil(bars * 4 / per)); let V = null; const bk = [];
  for (let i = 0; i < n; i++) { const a = i * per, h = new Float64Array(12); for (const q of notes) { const o = Math.min(a + per, q.s + q.l) - Math.max(a, q.s); if (o > 0) h[(q.p % 12 + 12) % 12] += o * (q.s - a < .3 && q.s >= a - .1 ? 1.6 : 1); } const e = [...Array(7).keys()].map(d => { const T = tri(d).map(t => (t + key) % 12); let s = W[d] * .8; for (let c = 0; c < 12; c++) if (h[c]) s += T.includes(c) ? h[c] * (c === T[0] ? 1.05 : 1) : -h[c] * .45; if (!i || i === n - 1) s += d === 0 ? .7 : 0; return s; }); const nx = new Float64Array(7), b = []; for (let d = 0; d < 7; d++) { let m = -1e9, k = 0; for (let c = 0; c < 7; c++) { const s = (V ? V[c] + TR(c, d) : 0); if (s > m) { m = s; k = c; } } nx[d] = m + e[d]; b.push(k); } V = nx; bk.push(b); }
  let d = V.indexOf(Math.max(...V)); const seq = []; for (let i = n - 1; i >= 0; i--) { seq.unshift(d); d = bk[i][d]; } return seq.map((d, i) => ({ s: i * per, l: per, d, root: (key + set[d]) % 12, iv: tri(d).map(t => t - set[d]), n: tri(d).map(t => t + key) }));
}
// Flex pitch: user-moved notes -> target curve
export function flexTarget(trk, notes, o) { const t = new Float32Array(trk.n); for (let i = 0; i < trk.n; i++) t[i] = trk.midi[i]; for (const n of notes) { const a = clamp(n.a, 0, trk.n), b = clamp(n.b, 0, trk.n), mv = n.to - n.f, k = n.dr ?? o.drift ?? .5; for (let i = a; i < b; i++) if (trk.midi[i] > 0) { const d = trk.midi[i] - n.f, e = Math.min(1, (i - a) / 5, (b - 1 - i) / 4 + .2); let sl = 0, c = 0; for (let j = Math.max(a, i - 8); j <= Math.min(b - 1, i + 8); j++) if (trk.midi[j] > 0) { sl += trk.midi[j] - n.f; c++; } sl /= c || 1; const inner = sl * k + (d - sl) * (n.vb ?? 1); t[i] = trk.midi[i] + (n.to + inner - trk.midi[i]) * e + 0 * mv; } } return t; }
