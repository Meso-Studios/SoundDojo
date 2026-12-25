import * as D from './dsp-core.js';
import { analyse, flexTarget } from './vibro.js';
const mono = ch => ch.length < 2 ? ch[0] : ch[0].map((v, i) => (v + ch[1][i]) / 2);
const OPS = {
  // pitch + time + flex for one region
  derive({ ch, sr, rev, st, ratio, flex, form }) {
    let c = ch; if (flex) { const x = mono(c), trk = flex.trk; const t = flexTarget(trk, flex.notes, flex.o || {}); c = [D.psolaRender(x, sr, trk, t, { formant: form || 0 })]; }
    const r = ratio || 1, k = 2 ** ((st || 0) / 12); if (Math.abs(k - 1) > 1e-4) { c = D.stretch(c, sr, r * k).map(y => { const n = Math.floor(y.length / k), o = new Float32Array(n); for (let i = 0; i < n; i++) { const p = i * k, j = Math.floor(p), f = p - j; o[i] = y[j] + ((y[j + 1] || 0) - y[j]) * f; } return o; }); } else if (Math.abs(r - 1) > 1e-4) c = D.stretch(c, sr, r); if (rev) c = c.map(y => y.slice().reverse()); return c;
  },
  split({ ch, sr }, P) { const R = ch.map((c, i) => D.splitHP(c, sr, p => P((i + p) / ch.length))); return { beat: R.map(r => r.beat), melody: R.map(r => r.melody) }; },
  analyse({ ch, sr, o }, P) { return analyse(mono(ch), sr, o, P); },
  onsets({ ch, sr, sens }) { return D.onsets(mono(ch), sr, sens).t; },
  // mouth drums -> kick, snare, hat
  beatbox({ ch, sr }) {
    const x = mono(ch), T = D.onsets(x, sr, .5).t, N = 2048, w = D.hann(N), raw = []; for (const t of T) { const re = new Float64Array(N), im = new Float64Array(N), p = Math.max(0, Math.round((t - .004) * sr)); let pk = 0; for (let i = 0; i < N; i++) { const v = x[p + i] || 0; re[i] = v * w[i]; pk = Math.max(pk, Math.abs(v)); } if (pk < .05) continue; D.fft(re, im); let lo = 0, mi = 0, hi = 0, c = 0, a = 0; for (let k = 1; k < N / 2; k++) { const f = k * sr / N, e = Math.hypot(re[k], im[k]); a += e; c += e * f; if (f < 220) lo += e * e; else if (f < 3000) mi += e * e; else hi += e * e; } const s = lo + mi + hi || 1; raw.push({ t, v: pk, lo: lo / s, hi: hi / s, c: c / (a || 1) }); }
    const m = Math.max(...raw.map(r => r.v), .01), hits = raw.map(r => ({ t: r.t, v: r.v / m, k: r.lo > .45 && r.c < 2600 ? 'kick' : r.hi > .5 || r.c > 6000 ? 'hat' : r.lo > .3 && r.c < 1500 ? 'kick' : 'snare' })); let bpm = 100, bs = -1; for (let b = 70; b <= 160; b += .5) { let s = 0; for (let i = 0; i < hits.length; i++) for (let j = i + 1; j < Math.min(hits.length, i + 5); j++) { const q = (hits[j].t - hits[i].t) * b / 60 * 4, e = q - Math.round(q); s += Math.exp(-e * e * 40) * (Math.round(q) % 4 === 0 ? 1.25 : 1); } s *= 1 - Math.abs(Math.log2(b / 100)) * .12; if (s > bs) { bs = s; bpm = b; } } return { hits, bpm };
  },
  lufs({ ch, sr }) { let pk = 0; for (const c of ch) for (const v of c) pk = Math.max(pk, Math.abs(v)); return { lufs: D.lufs(ch, sr), peak: 20 * Math.log10(pk + 1e-9), bands: bands(mono(ch), sr) }; },
};
function bands(x, sr) { const N = 4096, re = new Float64Array(N), im = new Float64Array(N), w = D.hann(N), e = [60, 200, 600, 2000, 6000, 16000], o = new Float64Array(e.length); let c = 0; const st = Math.max(N, Math.floor((x.length - N) / 200)); for (let p = 0; p + N < x.length; p += st) { for (let i = 0; i < N; i++) { re[i] = x[p + i] * w[i]; im[i] = 0; } D.fft(re, im); for (let k = 2; k < N / 2; k++) { const f = k * sr / N, b = e.findIndex(q => f < q); if (b >= 0) o[b] += re[k] ** 2 + im[k] ** 2; } c++; } return [...o].map(v => 10 * Math.log10(v / (c || 1) + 1e-9)); }
onmessage = ({ data: { id, op, d } }) => { try { const r = OPS[op](d, p => postMessage({ id, p })); postMessage({ id, r }); } catch (e) { postMessage({ id, err: e.message }); } };
