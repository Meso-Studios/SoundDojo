// Audio engine: graph, instruments, transport, bounce.
import { emit, on, clamp, uid, idb } from './util.js';
import { S, strip, track, fader2gain, rlen, endBeat, def } from './state.js';
import { LIB, loadInst, instNow, loadKit, kitNow, getAudio, chans } from './library.js';
import { INSTRUMENTS, DRUM_SLOTS, DRUM_BASE } from './plugin-defs.js';
import { buildTable, rawFrames } from './synth-dsp.js';
import { run } from './jobs.js';
const WURL = new URL('./worklet.js', import.meta.url).href;
export const E = { ctx: null, g: null, playing: false, rec: false, ready: null, live: {}, anchors: [], pos: 0, midiOut: null, latency: 0 };
const pluginUrls = () => Object.values(S.userPlugins).filter(p => p.url && p.on !== false).map(p => p.url);
async function modules(ctx) { await ctx.audioWorklet.addModule(WURL); for (const u of pluginUrls()) await ctx.audioWorklet.addModule(u).catch(e => emit('toast', 'Plug-in broke: ' + e.message, 'bad')); }
export async function boot() {
  if (E.ready) { if (E.ctx?.state !== 'running') E.ctx?.resume().catch(() => { }); return E.ready; }
  return E.ready = (async () => {
    const AC = window.AudioContext || window.webkitAudioContext; try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { }
    const c = E.ctx = new AC({ latencyHint: window.UI?.latency || 'interactive' }); c.resume().catch(() => { }); await modules(c); E.g = new Graph(c); E.click = c.createGain(); E.click.gain.value = .5; E.click.connect(c.destination); if (S.p) await E.g.build();
    const s = `let i;onmessage=e=>{clearInterval(i);if(e.data)i=setInterval(()=>postMessage(0),e.data)}`; E.timer = new Worker(URL.createObjectURL(new Blob([s], { type: 'text/javascript' }))); E.timer.onmessage = tick;
    c.onstatechange = () => { if (c.state === 'interrupted' || c.state === 'suspended') { if (E.playing) stop(); } emit('ctx'); }; emit('booted'); return E;
  })();
}
const ramp = (p, v, ctx, t = .012) => { try { p.setTargetAtTime(v, ctx.currentTime, t); } catch { p.value = v; } };
const tables = {}; const tableFor = id => tables[id] ||= buildTable(rawFrames(id));

// ================= instruments =================
class SynthInst {
  constructor(g, t, ev) { this.g = g; this.t = t; this.node = new AudioWorkletNode(g.ctx, 'dojo-synth', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { type: t.inst.type, params: t.inst.params, events: ev || [], tr: g.tr } }); this.node.connect(g.strips.get(t.id).in); this.seen = new Set; if (!ev) for (const k in t.inst.params) this.table(k, t.inst.params[k]); this.sendTables(); }
  sendTables() { const c = this.t.inst.tables; if (c) c.forEach((f, i) => { if (f) this.node.port.postMessage({ t: 'table', id: 12 + i, v: buildTable(f.map(a => Float32Array.from({ length: 2048 }, (_, i) => { const p = i * a.length / 2048, j = Math.floor(p); return a[j] + (a[(j + 1) % a.length] - a[j]) * (p - j); }))) }); }); }
  table(k, v) { if (this.t.inst.type === 'waveforge' && (k === 'atab' || k === 'btab') && v < 12 && !this.seen.has(v)) { this.seen.add(v); this.node.port.postMessage({ t: 'table', id: v, v: tableFor(v) }); } }
  post(m) { this.node.port.postMessage(m); }
  on(id, n, v, at, x) { this.post({ t: 'on', id, n, v, at, x }); } off(id, at) { this.post({ t: 'off', id, at }); }
  play(n, v, at, d, x) { const id = uid(); this.on(id, n, v, at, x); this.off(id, at + d); }
  set(k, v, at) { this.table(k, v); this.post({ t: 'p', k, v, at }); } bend(v) { this.post({ t: 'bend', v }); } mod(v) { this.post({ t: 'mod', v }); }
  panic() { this.post({ t: 'flush' }); } kill() { this.post({ t: 'die' }); this.node.disconnect(); }
}
const curveAt = (a, s) => a[clamp(Math.floor(s * 50), 0, a.length - 1)];
class Voices { // buffer-source base
  constructor(g, t) { this.g = g; this.t = t; this.live = new Map; this.all = new Set; this.out = g.ctx.createGain(); this.out.gain.value = 1; this.out.connect(g.strips.get(t.id).in); this.bd = 0; }
  get p() { return this.t.inst.params; }
  add(v) { this.all.add(v); v.src.onended = () => { this.all.delete(v); try { v.g.disconnect(); v.f?.disconnect(); } catch { } }; return v; }
  on(id, n, v, at, x) { this.off(id); const V = this.start(n, v, Math.max(at || 0, this.g.ctx.currentTime), null, x); if (V) this.live.set(id, V); }
  off(id, at) { const V = this.live.get(id); if (V) { this.live.delete(id); V.forEach(q => this.rel(q, at || this.g.ctx.currentTime)); } }
  play(n, v, at, d, x) { this.start(n, v, at, d, x); }
  rel(v, t, r) { const R = r ?? v.rel; if (v.once) return; try { v.g.gain.cancelScheduledValues(t); if (!v.curve) v.g.gain.setTargetAtTime(0, t, R / 4); else { v.og.gain.setTargetAtTime(0, t, R / 4); } v.src.stop(t + R * 1.6 + .02); } catch { } }
  panic() { const t = this.g.ctx.currentTime; for (const v of this.all) { try { (v.og || v.g).gain.cancelScheduledValues(t); (v.og || v.g).gain.setTargetAtTime(0, t, .012); v.src.stop(t + .08); } catch { } } this.live.clear(); }
  set() { } bend(b) { this.bd = b; for (const V of this.live.values()) for (const v of V) try { v.src.playbackRate.setTargetAtTime(v.rate * 2 ** (b / 12), this.g.ctx.currentTime, .01); } catch { } } mod() { }
  kill() { this.panic(); setTimeout(() => this.out.disconnect(), 200); }
  // generic one voice. returns [voice]
  voice(buf, { at, dur, rate, gain, att = 0, rel = .1, loop, off = 0, end, cut, x, once, leg, vib, vibr, pan }) {
    const c = this.g.ctx, src = c.createBufferSource(), g = c.createGain(); src.buffer = buf; const r0 = rate * (this.bd && !dur ? 2 ** (this.bd / 12) : 1); src.playbackRate.value = r0; if (loop) { src.loop = true; src.loopStart = loop[0]; src.loopEnd = loop[1]; }
    let tail = g, f = null, og = null; const V = { src, g, rate, rel, once }; const at0 = Math.max(at, c.currentTime);
    if (cut && cut < 17000) { f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = .4; f.frequency.value = cut; src.connect(f); f.connect(g); V.f = f; } else src.connect(g);
    const hasE = x && x.e && x.e.length > 1 && dur; if (hasE || (x && x.e)) { og = V.og = c.createGain(); g.connect(og); tail = og; V.curve = true; }
    const A = leg ? .045 : Math.max(.002, att);
    if (hasE) { const L = Math.min(x.e.length, Math.max(2, Math.ceil(dur * 50) + 1)), e = new Float32Array(L); for (let i = 0; i < L; i++) e[i] = x.e[i] ** 1.35; g.gain.setValueAtTime(e[0] * gain, at0); try { g.gain.setValueCurveAtTime(e.map(v => v * gain), at0, Math.max(.03, (L - 1) / 50)); } catch { g.gain.setValueAtTime(gain, at0); } if (f) { try { f.frequency.setValueCurveAtTime(e.map(v => clamp(cut * (.28 + .72 * v), 200, 19000)), at0, Math.max(.03, (L - 1) / 50)); } catch { } } og.gain.setValueAtTime(0, at0); og.gain.linearRampToValueAtTime(1, at0 + A); }
    else { g.gain.setValueAtTime(att > .003 || leg || off ? 0 : gain, at0); if (att > .003 || leg || off) g.gain.linearRampToValueAtTime(gain, at0 + A); }
    if (x && x.b && x.b.length > 1) { const L = dur ? Math.min(x.b.length, Math.max(2, Math.ceil(dur * 50) + 1)) : x.b.length, b = new Float32Array(L); for (let i = 0; i < L; i++) b[i] = rate * 2 ** (x.b[i] / 12); try { src.playbackRate.setValueCurveAtTime(b, at0, Math.max(.03, (L - 1) / 50)); } catch { } }
    else if (vib > .01) { const o = c.createOscillator(), og2 = c.createGain(); o.frequency.value = vibr || 5.4; og2.gain.setValueAtTime(0, at0); og2.gain.setTargetAtTime(rate * vib * .022, at0 + .25, .2); o.connect(og2); og2.connect(src.playbackRate); o.start(at0); src.addEventListener('ended', () => { o.stop(); og2.disconnect(); }); }
    if (pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; tail.connect(p); tail = p; } tail.connect(this.out);
    const o = Math.min(off, buf.duration * .9); if (end && !loop) src.start(at0, o, Math.max(.005, end - o)); else src.start(at0, o); this.add(V); if (dur) this.rel(V, at0 + dur); return V;
  }
}
class LibInst extends Voices {
  async load() { this.d = await loadInst(this.g.ctx, this.t.inst.lib || 'grand'); }
  start(n, v, at, dur, x) {
    const d = this.d || instNow(this.t.inst.lib); if (!d) return null; const p = this.p, sus = d.sus; n += p.tune; let z = null, bd = 1e9; for (const q of d.zones) { const e = q.lo != null ? (n >= q.lo && n <= q.hi ? 0 : 50 + Math.min(Math.abs(n - q.lo), Math.abs(n - q.hi))) : Math.abs(q.k - n) + (q.k < n ? 0 : .3); if (e < bd) { bd = e; z = q; } }
    const hum = p.hum * (dur ? 1 : .5), vv = clamp(v * (1 + (Math.random() - .5) * .12 * hum), .02, 1), dy = p.dyn, gv = (1 - dy) * .8 + dy * (vv ** 1.5 * .95 + .05), det = (Math.random() - .5) * .07 * hum; at += dur ? Math.random() * .006 * hum : 0;
    const ls = z.z, two = ls.length > 1, mix = clamp((vv - .35) / .45, 0, 1), use = !two ? [[ls[0], 1]] : sus ? [[ls[0], Math.cos(mix * Math.PI / 2)], [ls[1], Math.sin(mix * Math.PI / 2)]] : [[ls[vv > .62 ? 1 : 0], 1]];
    const nl = !!(x && x.leg) || (p.leg > 0 && this.lastEnd && at - this.lastEnd < .05 && sus); if (dur) this.lastEnd = at + dur; const cut = p.bri >= .99 && !(x && x.e) ? 0 : clamp((1200 + 17000 * p.bri ** 2) * (.45 + .55 * vv), 300, 19000), rel = Math.max(p.rel, sus ? .09 : .05);
    return use.filter(u => u[1] > .03).map(([l, w]) => this.voice(l.buf, { at, dur, rate: 2 ** ((n + det - l.k) / 12), gain: gv * w * l.g * p.gain * (sus ? .62 : 1), att: p.att, rel, loop: l.l, cut, x: sus || !x ? x : { b: x.b }, off: nl && sus ? .11 : 0, leg: nl && sus, vib: sus || p.vib > .3 ? p.vib : 0, vibr: p.vibr }));
  }
}
class SamplerInst extends Voices {
  async load() { this.buf = this.t.inst.buf ? await getAudio(this.g.ctx, this.t.inst.buf) : null; this.mk(); }
  mk() { if (this.buf && this.p.rv) { const c = chans(this.buf).map(x => x.reverse()), b = this.g.ctx.createBuffer(c.length, c[0].length, this.buf.sampleRate); c.forEach((x, i) => b.copyToChannel(x, i)); this.rb = b; } else this.rb = this.buf; }
  set(k) { if (k === 'rv') this.mk(); }
  start(n, v, at, dur, x) { const b = this.rb, p = this.p; if (!b) return null; const D = b.duration, st = p.st * D, en = Math.max(p.st + .01, p.en) * D; return [this.voice(b, { at, dur: p.os ? null : dur, once: p.os && !p.lp, rate: 2 ** ((n + p.tune - p.root) / 12), gain: (.2 + .8 * v ** 1.4) * p.gain, att: p.att, rel: p.rel, off: st, end: en, loop: p.lp ? [Math.max(st, p.ls * D), en] : null, cut: p.bri >= .99 ? 0 : 300 + 17000 * p.bri ** 2, x })]; }
}
class DrumInst extends Voices {
  async load() { this.kit = await loadKit(this.g.ctx, this.t.inst.kit || 'dojo808'); const pd = this.t.inst.pads || {}; this.cu = {}; for (const s in pd) if (pd[s].buf) this.cu[s] = await getAudio(this.g.ctx, pd[s].buf); }
  start(n, v, at, dur) {
    const s = DRUM_SLOTS[n - DRUM_BASE]; if (!s || !this.kit) return null; const b = this.cu?.[s] || this.kit[s]; if (!b) return null; const p = this.p, q = this.t.inst.pads?.[s] || {}, h = p.hum; if (q.mute) return null;
    if (s === 'hat' || s === 'phat' || s === 'ohat') { if (this.oh) { try { this.oh.g.gain.cancelScheduledValues(at); this.oh.g.gain.setTargetAtTime(0, at, .008); } catch { } this.oh = null; } }
    const V = this.voice(b, { at, once: true, rate: 2 ** ((p.tune + (q.tune || 0) + (Math.random() - .5) * .25 * h) / 12), gain: v ** 1.5 * p.gain * (q.vol ?? 1) * (1 - Math.random() * .12 * h), rel: .05, pan: q.pan ?? ({ hat: .18, ohat: .22, phat: .18, tomL: -.25, tomH: .2, ride: -.3, crash: .3, perc: -.35, shaker: .35, tamb: -.2 }[s] || 0) }); const L = (p.dec ?? 1) * (q.dec ?? 1); if (L < .99) { const e = Math.max(.02, b.duration * L ** 2); V.g.gain.setTargetAtTime(0, Math.max(at, this.g.ctx.currentTime) + e, .02 + e * .1); } if (s === 'ohat') this.oh = V; return [V];
  }
}
class ChopInst extends Voices {
  async load() { this.buf = this.t.inst.buf ? await getAudio(this.g.ctx, this.t.inst.buf) : null; await this.slice(); }
  async slice() { const b = this.buf, p = this.p; if (!b) return; if (p.mode === 0) { const k = p.sens.toFixed(2); this.on_ ||= {}; const t = this.on_[k] ||= await run('onsets', { ch: chans(b), sr: b.sampleRate, sens: p.sens }); this.sl = [0, ...t.filter(x => x > .03)]; } else { const n = [0, 8, 16, 32][p.mode]; this.sl = Array.from({ length: n }, (_, i) => i * b.duration / n); } emit('slices', this.t.id); }
  set(k) { if (k === 'sens' || k === 'mode') { clearTimeout(this.to); this.to = setTimeout(() => this.slice(), 120); } }
  start(n, v, at, dur) { const i = n - 36, s = this.sl; if (!s || i < 0 || i >= s.length) return null; if (this.lv && !this.p.thru) try { this.lv.g.gain.setTargetAtTime(0, at, .004); } catch { } const p = this.p, e = p.thru ? this.buf.duration : (s[i + 1] ?? this.buf.duration), V = this.voice(this.buf, { at, once: true, rate: 2 ** (p.tune / 12), gain: v * p.gain, att: p.fade, off: s[i], end: e }); this.lv = V; return [V]; }
}
class SpInst extends Voices { // SP pads. note = bank*16 + pad
  async load() { for (const b in S.p.sp.banks) for (const q of S.p.sp.banks[b]) if (q && q.buf) await getAudio(this.g.ctx, q.buf); }
  start(n, v, at, dur) { const q = S.p.sp.banks['ABCDEFGHIJ'[n >> 4]]?.[n & 15]; if (!q || !q.buf) return null; let b = LIB.bufs.get(q.buf); if (!b) { getAudio(this.g.ctx, q.buf); return null; } if (q.rev) { q.buf in (this.rv ||= {}) || (this.rv[q.buf] = (() => { const c = chans(b).map(x => x.reverse()), r = this.g.ctx.createBuffer(c.length, c[0].length, b.sampleRate); c.forEach((x, i) => r.copyToChannel(x, i)); return r; })()); b = this.rv[q.buf]; } if (q.choke) { const o = (this.ck ||= {})[q.choke]; if (o) try { o.g.gain.cancelScheduledValues(at); o.g.gain.setTargetAtTime(0, at, .006); } catch { } } const D = b.duration, st = (q.st || 0) * D, en = (q.en ?? 1) * D, V = this.voice(b, { at, dur: q.gate ? dur : null, once: !q.gate && !q.loop, rate: 2 ** ((q.tune || 0) / 12), gain: (q.vel === false ? 1 : v) * (q.vol ?? .9), rel: .03, att: st ? .003 : 0, off: st, end: en, loop: q.loop ? [st, en] : null, pan: q.pan || 0 }); if (q.choke) this.ck[q.choke] = V; this.last ||= {}; if (q.loop && !q.gate) { const o = this.last[n]; if (o) { try { o.src.stop(at + .01); V.src.stop(at); } catch { } this.last[n] = null; return [V]; } this.last[n] = V; } return [V]; }
}
const KIND = { library: LibInst, sampler: SamplerInst, drums: DrumInst, chop: ChopInst, sp: SpInst };

// ================= graph =================
export class Graph {
  constructor(ctx, off) { this.ctx = ctx; this.off = !!off; this.strips = new Map; this.inst = new Map; this.pre = off?.pre; this.only = off?.only; this.tr = off?.tr || { bpm: 120, playing: false, t0: 0, b0: 0, beat: 0 }; }
  async build() { const P = S.p; for (const k of [...this.strips.keys()]) this.drop(k); this.mk(P.master, null); this.strips.get('master').out.connect(this.ctx.destination); for (const b of P.buses) this.mk(b, 'bus'); for (const t of P.tracks) this.mk(t, 'track'); this.wire(); this.mix(); await Promise.all(P.tracks.map(t => this.setInst(t))); }
  mk(s) { const c = this.ctx, N = { in: c.createGain(), post: c.createGain(), pan: c.createStereoPanner(), fade: c.createGain(), out: c.createGain(), fx: [], sends: {} }; N.in.channelCount = 2; N.in.channelCountMode = 'explicit'; N.pan.pan.value = s.pan; this.strips.set(s.id, N); N.post.connect(N.pan); N.pan.connect(N.fade); N.fade.connect(N.out); if (!this.off) { N.an = c.createAnalyser(); N.an.fftSize = 1024; N.an.smoothingTimeConstant = .6; N.out.connect(N.an); if (s.id === 'master') { N.mt = new AudioWorkletNode(c, 'dojo-meter', { numberOfInputs: 1, numberOfOutputs: 1 }); N.out.connect(N.mt); const z = c.createGain(); z.gain.value = 0; N.mt.connect(z); z.connect(c.destination); N.mt.port.onmessage = e => emit('meter', e.data); } } this.chain(s); return N; }
  chain(s) { // (re)make fx chain
    const N = this.strips.get(s.id), c = this.ctx; if (!N) return; try { N.in.disconnect(); } catch { } const keep = new Map(N.fx.map(f => [f.id, f])); N.fx.forEach(f => f.node.disconnect()); let p = N.in; const nx = [];
    for (const f of s.fx) { if (!def(f.type)) continue; let q = keep.get(f.id); if (q && q.type !== f.type) { q.node.port.postMessage({ t: 'die' }); q = null; } if (!q) { const node = new AudioWorkletNode(c, 'dojo-fx', { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: { type: f.type, params: f.params, on: f.on, data: f.data, live: !this.off, tr: this.tr, events: this.pre?.get(s.id)?.fx?.[f.id] || [] } }); q = { id: f.id, type: f.type, node }; node.port.onmessage = e => { q.meter = e.data; q.mt = performance.now(); }; } keep.delete(f.id); p.connect(q.node, 0, 0); p = q.node; nx.push(q); } for (const q of keep.values()) q.node.port.postMessage({ t: 'die' }); p.connect(N.post); N.fx = nx;
  }
  wire() { // outputs, sends, side-chains
    const P = S.p, M = this.strips.get('master'); for (const s of [...P.buses, ...P.tracks]) { const N = this.strips.get(s.id); if (!N) continue; N.out.disconnect(); if (N.an) N.out.connect(N.an); if (N.tap) N.out.connect(N.tap); const o = s.out && s.out !== 'master' && this.strips.get(s.out) ? this.strips.get(s.out).in : M.in; N.out.connect(o); for (const b of P.buses) { if (s.id === b.id || !this.strips.get(b.id) || P.buses.includes(s)) continue; let g = N.sends[b.id]; const v = s.sends?.[b.id] || 0; if (!g && v > 0) g = N.sends[b.id] = this.ctx.createGain(); if (g) { g.gain.value = v ** 1.6; g.disconnect(); N.out.connect(g); g.connect(this.strips.get(b.id).in); } } }
    for (const s of [P.master, ...P.buses, ...P.tracks]) for (const f of s.fx) if (f.sc) { const a = this.strips.get(f.sc), q = this.strips.get(s.id)?.fx.find(x => x.id === f.id); if (a && q) { (this.scs ||= new Map); const o = this.scs.get(f.id); if (o && o !== a.post) try { o.disconnect(q.node, 0, 1); } catch { } a.post.connect(q.node, 0, 1); this.scs.set(f.id, a.post); } } else if (this.scs?.has(f.id)) { const q = this.strips.get(s.id)?.fx.find(x => x.id === f.id); try { q && this.scs.get(f.id).disconnect(q.node, 0, 1); } catch { } this.scs.delete(f.id); }
  }
  mix() { const P = S.p, solo = P.tracks.some(t => t.solo); for (const s of [P.master, ...P.buses, ...P.tracks]) { const N = this.strips.get(s.id); if (!N) continue; const tk = P.tracks.includes(s); let g = fader2gain(s.vol); if (s.mute || (tk && solo && !s.solo) || (this.only && tk && s.id !== this.only)) g = 0; if (this.off) { N.fade.gain.value = g; N.pan.pan.value = s.pan; } else { ramp(N.fade.gain, g, this.ctx); ramp(N.pan.pan, s.pan, this.ctx); } for (const b in N.sends) ramp(N.sends[b].gain, (s.sends?.[b] || 0) ** 1.6, this.ctx); } }
  async setInst(t) { const o = this.inst.get(t.id); if (o) { o.kill(); this.inst.delete(t.id); } if (!t.inst || !this.strips.has(t.id)) return; const K = KIND[t.inst.type]; const i = K ? new K(this, t) : def(t.inst.type) ? new SynthInst(this, t, this.pre?.get(t.id)?.inst) : null; if (!i) return; this.inst.set(t.id, i); if (i.load) try { await i.load(); } catch (e) { emit('toast', e.message, 'bad'); } }
  drop(id) { const i = this.inst.get(id); if (i) i.kill(); this.inst.delete(id); const N = this.strips.get(id); if (N) { for (const f of N.fx) f.node.port.postMessage({ t: 'die' }), f.node.disconnect(); if (N.mt) N.mt.port.postMessage(0); N.in.disconnect(); N.post.disconnect(); N.out.disconnect(); this.strips.delete(id); } }
  sync() { // match project
    const P = S.p, ids = new Set(['master', ...P.buses.map(b => b.id), ...P.tracks.map(t => t.id)]); for (const k of [...this.strips.keys()]) if (!ids.has(k)) this.drop(k); for (const s of [...P.buses, ...P.tracks]) if (!this.strips.has(s.id)) this.mk(s); for (const s of [P.master, ...P.buses, ...P.tracks]) this.chain(s); this.wire(); this.mix(); for (const t of P.tracks) { const i = this.inst.get(t.id); if (i) i.t = t; if (t.inst && !i) this.setInst(t); }
  }
  tell(m) { for (const N of this.strips.values()) for (const f of N.fx) f.node.port.postMessage(m); for (const i of this.inst.values()) if (i.node) i.node.port.postMessage(m); }
  fxNode(id) { for (const N of this.strips.values()) { const f = N.fx.find(f => f.id === id); if (f) return f; } }
}
// live edits
export const setFx = (f, k, v) => { f.params[k] = v; E.g?.fxNode(f.id)?.node.port.postMessage({ t: 'p', k, v }); };
export const setFxOn = (f, v) => { f.on = v; E.g?.fxNode(f.id)?.node.port.postMessage({ t: 'on?', v }); };
export const setFxData = (f, d) => { f.data = { ...f.data, ...d }; E.g?.fxNode(f.id)?.node.port.postMessage({ t: 'data', v: d }); };
export const setInst = (t, k, v) => { t.inst.params[k] = v; E.g?.inst.get(t.id)?.set(k, v); };
export const reInst = t => E.g?.setInst(t);
export const syncGraph = () => E.g?.sync(); export const mixNow = () => E.g?.mix(); export const wireNow = () => E.g?.wire();
on('graph', syncGraph); on('project', async () => { if (!E.g) return; stop(); await E.g.build(); setTr(); });
// play from fingers
export function noteOn(t, id, n, v = .8) { const i = E.g?.inst.get(t.id); if (i) i.on(id, n, v); midiSend(t, n, v, true); emit('live', t.id, n, v, true, id); recNote(t, id, n, v); }
export function noteOff(t, id, n) { const i = E.g?.inst.get(t.id); if (i) i.off(id); if (n != null) midiSend(t, n, 0, false); emit('live', t.id, n, 0, false, id); recOff(t, id); }
export async function audition(t, notes, dur = .5) { await boot(); const i = E.g.inst.get(t.id); if (!i) return; const c = E.ctx.currentTime + .02; for (const n of notes) i.play(n, .75, c, dur); }
let pv; export async function previewBuf(b, o = {}) { await boot(); if (pv) try { pv.stop(); } catch { } if (!b) return; const s = E.ctx.createBufferSource(), g = E.ctx.createGain(); s.buffer = b; g.gain.value = o.gain ?? .8; s.playbackRate.value = o.rate || 1; s.connect(g); g.connect(E.ctx.destination); s.start(0, o.off || 0, o.dur || undefined); pv = s; return s; }

// ================= derived audio =================
const der = new Map; const dkey = (a, P) => [a.buf, a.rev ? 1 : 0, a.st || 0, ratioOf(a, P).toFixed(4), a.form || 0, a.flex ? a.flex.v : 0].join('|');
export const ratioOf = (a, P = S.p) => (a.ratio || 1) * (a.follow && a.bpm ? a.bpm / P.bpm : 1);
export const derived = a => { const k = dkey(a); if (/\|0\|0\|1\.0000\|0\|0$/.test(k)) return LIB.bufs.get(a.buf); const d = der.get(k); return d?.r; };
export async function derive(a) { const k = dkey(a), b = await getAudio(E.ctx, a.buf); if (!b) return null; if (/\|0\|0\|1\.0000\|0\|0$/.test(k)) return b; if (!der.has(k)) { emit('busy', 1); const q = run('derive', { ch: chans(b), sr: b.sampleRate, rev: a.rev, st: a.st, ratio: ratioOf(a), form: a.form, flex: a.flex && { trk: a.flex.trk, notes: a.flex.notes, o: a.flex.o } }).then(c => { const r = E.ctx.createBuffer(c.length, c[0].length, b.sampleRate); c.forEach((x, i) => r.copyToChannel(x, i)); q.r = r; emit('derived'); return r; }).finally(() => emit('busy', -1)); der.set(k, q); q.catch(() => der.delete(k)); if (der.size > 60) der.delete(der.keys().next().value); } return der.get(k); }
export async function prepare() { const js = []; for (const t of S.p.tracks) { for (const r of [...t.regions, ...Object.values(t.cells)]) if (r.type === 'audio') js.push(derive(r.a).catch(() => null)); const i = E.g.inst.get(t.id); if (i?.load && !i.ok) js.push(i.load().then(() => i.ok = 1).catch(() => { })); } await Promise.all(js); }

// ================= sequencing =================
const sw = (b) => { const s = S.p.swing; if (!s) return b; const q = Math.round(b * 4); return Math.abs(b * 4 - q) < .12 && q % 2 ? b + s * .125 : b; };
export function eachNote(t, a, b, cb) { for (const r of t.regions) { if (r.type !== 'midi' || r.mute) continue; const e = r.start + rlen(r); if (e <= a || r.start >= b) continue; const L = r.len, k0 = Math.max(0, Math.floor((a - r.start) / L) - 1); for (let k = k0; r.start + k * L < Math.min(e, b); k++) { if (k && !r.loop) break; for (const n of r.notes) { if (n.s >= L || n.m) continue; const at = sw(r.start + k * L + n.s); if (at >= a - 1e-6 && at < b - 1e-6 && at < e) cb(n, at, Math.min(n.l, e - at)); } } } }
export function eachAudio(t, a, b, inside, cb) { for (const r of t.regions) { if (r.type !== 'audio' || r.mute) continue; const e = r.start + rlen(r), L = r.len; if (e <= a || r.start >= b) continue; for (let k = Math.max(0, Math.floor((a - r.start) / L)); r.start + k * L < Math.min(e, b); k++) { if (k && !r.loop) break; const s = r.start + k * L, z = Math.min(s + L, e); if (s >= a - 1e-6 && s < b - 1e-6) cb(r, s, z, 0); else if (inside && s < a && z > a) cb(r, a, z, a - s); } } }
export const autoVal = (pts, b) => { if (!pts || !pts.length) return null; if (b <= pts[0].b) return pts[0].v; for (let i = 1; i < pts.length; i++) if (b < pts[i].b) { const p = pts[i - 1], q = pts[i]; return p.v + (q.v - p.v) * (b - p.b) / (q.b - p.b || 1); } return pts[pts.length - 1].v; };
const audioSrc = new Set;
function playAudio(g, N, r, at, dur, skipSec, bps) { const a = r.a, b = derived(a) || LIB.bufs.get(a.buf); if (!b || dur <= 0) return; const c = g.ctx, s = c.createBufferSource(), q = c.createGain(), R = ratioOf(a), off = (a.off || 0) * R + skipSec, v = a.gain ?? 1; if (off >= b.duration) return; s.buffer = b; const late = Math.max(0, c.currentTime - at), t0 = Math.max(at, c.currentTime), fi = (a.fi || 0) / bps, fo = (a.fo || 0) / bps, end = at + Math.min(dur, b.duration - off); q.gain.setValueAtTime(fi > skipSec ? v * skipSec / fi : v, t0); if (fi > skipSec) q.gain.linearRampToValueAtTime(v, at + fi - skipSec); if (fo > .003) { q.gain.setValueAtTime(v, Math.max(t0, end - fo)); q.gain.linearRampToValueAtTime(0, end); } else { q.gain.setValueAtTime(v, Math.max(t0, end - .004)); q.gain.linearRampToValueAtTime(0, end); } s.connect(q); q.connect(N.in); s.start(t0, off + late, Math.max(.001, end - at - late)); if (!g.off) { const o = { s, q }; audioSrc.add(o); s.onended = () => { audioSrc.delete(o); q.disconnect(); }; } }

export const beatNow = () => { if (!E.playing) return E.pos; const t = E.ctx.currentTime - (E.ctx.outputLatency || 0); let A = E.anchors[0]; for (const a of E.anchors) if (a.t <= t) A = a; return Math.max(0, A ? A.b + (t - A.t) * S.p.bpm / 60 : E.pos); };
export function setTr(v = {}) { if (!E.g) return; E.g.tr = { ...E.g.tr, bpm: S.p.bpm, ...v }; E.g.tell({ t: 'tr', v: E.g.tr }); }
export async function play(from) {
  await boot(); if (E.playing) return; if (E.ctx.state !== 'running') await E.ctx.resume(); emit('loading', 1); await prepare(); emit('loading', 0); if (E.playing) return; const c = E.ctx, P = S.p; if (from != null) E.pos = from; let pre = 0;
  E.next = c.currentTime + .08; E.anchors = [{ t: E.next, b: E.pos }]; if (E.rec && P.countIn) { pre = P.sig * 60 / P.bpm; for (let i = 0; i < P.sig; i++) clickAt(E.next + i * 60 / P.bpm, i === 0); E.anchors = [{ t: E.next, b: E.pos }, { t: E.next + pre, b: E.pos }]; E.next += pre; emit('countin', E.next, P.sig); }
  E.posB = E.pos; E.first = true; E.playing = true; E.recT0 = E.next; setTr({ playing: true, t0: E.next, b0: E.pos }); if (E.midiOut?.clock) E.midiOut.clock('start', E.next); E.timer.postMessage(25); tick(); emit('play');
}
export function stop() {
  if (!E.playing) { return; } E.pos = beatNow(); if (S.p.loop.on && E.pos > S.p.loop.e && E.anchors.length > 1) E.pos = S.p.loop.s; E.playing = false; E.timer.postMessage(0); for (const i of E.g.inst.values()) i.panic(); const t = E.ctx.currentTime; for (const a of audioSrc) try { a.q.gain.cancelScheduledValues(t); a.q.gain.setTargetAtTime(0, t, .008); a.s.stop(t + .06); } catch { } audioSrc.clear(); E.live = {}; setTr({ playing: false, beat: E.pos }); E.midiOut?.clock?.('stop'); const was = E.rec; E.rec = false; emit('stop', was); emit('livegrid'); mixNow();
}
export const seek = b => { const p = E.playing; if (p) { const r = E.rec; stop(); E.pos = Math.max(0, b); E.rec = false; play(); } else { E.pos = Math.max(0, b); setTr({ beat: E.pos }); emit('seek'); } };
function clickAt(t, hi) { const o = E.ctx.createOscillator(), g = E.ctx.createGain(); o.frequency.value = hi ? 1760 : 1175; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.5, t + .001); g.gain.exponentialRampToValueAtTime(.001, t + .05); o.connect(g); g.connect(E.click); o.start(t); o.stop(t + .06); }
function tick() {
  if (!E.playing) return; const c = E.ctx, P = S.p, look = document.hidden ? 1.4 : .16, hor = c.currentTime + look; if (E.next < c.currentTime - .3) { E.next = c.currentTime + .05; E.anchors.push({ t: E.next, b: E.posB }); } let guard = 0;
  while (E.next < hor && guard++ < 64) { const bps = P.bpm / 60, a = E.posB; let b = a + (hor - E.next) * bps, wrap = false; const lp = P.loop; if (lp.on && lp.e > lp.s + .1 && a < lp.e - 1e-6 && b >= lp.e) { b = lp.e; wrap = true; } const end = Math.max(endBeat(), 4); if (!lp.on && !E.rec && !E.liveMode && a >= end + P.sig && !Object.keys(E.live).length) { setTimeout(() => { stop(); E.pos = 0; emit('seek'); }, 0); return; } sched(a, b, E.next, bps); E.next += (b - a) / bps; E.posB = b; E.first = false; if (wrap) { E.posB = lp.s; E.first = true; E.anchors.push({ t: E.next, b: lp.s }); setTrAt(E.next, lp.s); if (E.rec) emit('recwrap', E.next); } }
  while (E.anchors.length > 2 && E.anchors[1].t < c.currentTime - 1) E.anchors.shift();
}
const setTrAt = (t, b) => { E.g.tr = { ...E.g.tr, t0: t, b0: b }; E.g.tell({ t: 'tr', at: t, v: E.g.tr }); };
E.retempo = () => { if (E.playing) { const t = E.ctx.currentTime, b = beatNow(); E.anchors = [{ t: t - (E.ctx.outputLatency || 0), b }, { t: E.next, b: E.posB }]; E.anchors.length = 1; E.anchors[0] = { t: E.next - (E.posB - b) * 60 / S.p.bpm, b }; setTr({ t0: E.next, b0: E.posB }); } else setTr(); };
function sched(a, b, t0, bps) {
  const P = S.p, at = q => t0 + (q - a) / bps, g = E.g;
  if (P.metro || (E.rec && window.UI?.recClick !== false)) for (let q = Math.ceil(a - 1e-6); q < b - 1e-6; q++) clickAt(at(q), q % P.sig === 0);
  if (E.midiOut?.clock && P.sp.midi.clock) E.midiOut.ticks(a, b, at);
  for (const t of P.tracks) {
    const i = g.inst.get(t.id), N = g.strips.get(t.id); let L = E.live[t.id]; if (L && L.next !== undefined) { if (L.next.at < b) { const x = L.next; E.live[t.id] = L = x.cell ? { id: x.cell, at: x.at } : null; if (!L) delete E.live[t.id]; if (i) i.lastEnd = 0; emit('livegrid'); } }
    if (L && L.id) { const r = Object.values(t.cells).find(q => q.id === L.id); if (r) { const len = r.len; for (let k = Math.max(0, Math.floor((a - L.at) / len)); L.at + k * len < b; k++) { const s = L.at + k * len; if (r.type === 'audio') { if (s >= a - 1e-6) playAudio(g, N, r, at(s), len / bps, 0, bps); } else for (const n of r.notes) { const q = sw(s + n.s); if (n.s < len && q >= a - 1e-6 && q < b - 1e-6) send(t, i, n, at(q), n.l / bps); } } } continue; }
    if (E.liveMode) continue; if (t.kind === 'drummer' || t.inst) if (i || t.midiOut) eachNote(t, a, b, (n, q, l) => send(t, i, n, at(q), l / bps)); eachAudio(t, a, b, E.first, (r, s, e, sk) => playAudio(g, N, r, at(s), (e - s) / bps, sk / bps, bps));
  }
  autos(a, b, at);
}
const send = (t, i, n, at, d) => { if (i && !(t.midiOut && t.midiOnly)) i.play(n.p, n.v ?? .8, at, Math.max(.02, d), n.x); if (t.midiOut) midiNote(t, n.p, n.v ?? .8, at, d); };
// automation keys: vol, pan, fx:<id>:<param>, inst:<param>
function autos(a, b, at) { for (const s of [S.p.master, ...S.p.buses, ...S.p.tracks]) for (const k in s.auto || {}) { const pts = s.auto[k]; if (!pts.length || (E.touch && E.touch === s.id + k)) continue; for (let q = Math.ceil(a * 16) / 16; q < b; q += 1 / 16) applyAuto(E.g, s, k, autoVal(pts, q), at(q)); } }
export const autoRange = (s, k) => { if (k === 'vol') return [0, 1]; if (k === 'pan') return [-1, 1]; const [a, id, p] = k.split(':'); const q = a === 'fx' ? def(s.fx.find(f => f.id === id)?.type)?.params.find(x => x.id === p) : def(s.inst?.type)?.params.find(x => x.id === id); return q ? [q.min, q.max, q] : [0, 1]; };
function applyAuto(g, s, k, v, t) { const N = g.strips.get(s.id); if (!N) return; if (k === 'vol') { const solo = S.p.tracks.some(q => q.solo), off = s.mute || (S.p.tracks.includes(s) && solo && !s.solo) || (g.only && s.id !== g.only && S.p.tracks.includes(s)); N.fade.gain.setTargetAtTime(off ? 0 : fader2gain(v), t, .01); } else if (k === 'pan') N.pan.pan.setTargetAtTime(v, t, .01); else { const [a, id, p] = k.split(':'); if (a === 'fx') N.fx.find(f => f.id === id)?.node.port.postMessage({ t: 'p', k: p, v, at: t }); else g.inst.get(s.id)?.set(id, v, t); } }
// live loops
export async function launch(t, cell) { await boot(); if (cell?.type === 'audio') await derive(cell.a); const q = window.UI?.launchQ || 4; if (!E.playing) { const any = S.p.tracks.some(t => t.regions.length); E.liveMode = true; E.live = { [t.id]: { id: cell?.id, at: 0 } }; if (!cell) { E.live = {}; return; } E.pos = 0; await play(0); emit('livegrid'); return; } const b = E.posB, at = Math.ceil((b - .001) / q) * q, L = E.live[t.id] || {}; E.live[t.id] = { ...L, next: { cell: cell?.id || null, at } }; emit('livegrid'); }
export async function launchScene(i) { await boot(); await prepare(); const q = window.UI?.launchQ || 4; if (!E.playing) { E.liveMode = true; E.live = {}; for (const t of S.p.tracks) if (t.cells[i]) E.live[t.id] = { id: t.cells[i].id, at: 0 }; await play(0); } else { const at = Math.ceil((E.posB - .001) / q) * q; for (const t of S.p.tracks) { const L = E.live[t.id]; if (t.cells[i] || L) E.live[t.id] = { ...L, next: { cell: t.cells[i]?.id || null, at } }; } } emit('livegrid'); }
on('stop', () => E.liveMode = false);

// ================= recording =================
const held = new Map; export const recBuf = []; // notes caught
function recNote(t, id, n, v) { if (!E.playing || !E.rec || E.ctx.currentTime < E.recT0 - .1) return; held.set(id, { t: t.id, p: n, v: Math.round(v * 100) / 100, s: Math.max(E.recFrom ?? 0, beatNow()) }); }
function recOff(t, id) { const h = held.get(id); if (!h) return; held.delete(id); let e = beatNow(); if (e < h.s) e = h.s + .25; recBuf.push({ ...h, l: Math.max(.06, e - h.s) }); emit('recnote'); }
export const flushHeld = () => { for (const [id, h] of held) recOff({ id: h.t }, id); };
let mic; export async function openMic(devId) { await boot(); if (mic && mic.dev === devId && mic.stream.active) return mic; closeMic(); try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch { } let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: devId ? { exact: devId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } } }); } catch (e) { throw Error(e.name === 'NotAllowedError' ? 'Mic is blocked. Allow mic in browser.' : 'No mic: ' + e.message); } const src = E.ctx.createMediaStreamSource(stream), gain = E.ctx.createGain(), an = E.ctx.createAnalyser(); an.fftSize = 1024; src.connect(gain); gain.connect(an); mic = { stream, src, gain, an, dev: devId, mon: null }; emit('mic', true); return mic; }
export function closeMic() { if (!mic) return; mic.stream.getTracks().forEach(t => t.stop()); try { mic.gain.disconnect(); mic.src.disconnect(); } catch { } mic = null; try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { } emit('mic', false); }
export const getMic = () => mic;
export function monitor(t) { if (!mic) return; if (mic.mon) { try { mic.gain.disconnect(mic.mon); } catch { } mic.mon = null; } if (t) { const N = E.g.strips.get(t.id); if (N) { mic.gain.connect(N.in); mic.mon = N.in; } } }
export function tap(node) { const n = new AudioWorkletNode(E.ctx, 'dojo-rec', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit' }), L = [], R = []; let t0 = null, len = 0; const z = E.ctx.createGain(); z.gain.value = 0; node.connect(n); n.connect(z); z.connect(E.ctx.destination); const o = { get len() { return len; }, get t0() { return t0; }, L, onchunk: null }; n.port.onmessage = ({ data: d }) => { if (d === 'done') { try { node.disconnect(n); } catch { } n.disconnect(); z.disconnect(); const j = a => { const y = new Float32Array(len); let p = 0; for (const c of a) { y.set(c, p); p += c.length; } return y; }; o.res({ l: j(L), r: j(R), t0, sr: E.ctx.sampleRate }); return; } if (t0 == null) t0 = d.t; L.push(d.l); R.push(d.r); len += d.l.length; o.onchunk?.(d.l); }; o.stop = () => new Promise(r => { o.res = r; n.port.postMessage('stop'); }); return o; }
export const recLatency = () => (window.UI?.recOffset ?? 0) / 1000 + (E.ctx.outputLatency || 0) + (E.ctx.baseLatency || .006) + (mic?.stream.getAudioTracks()[0]?.getSettings?.().latency || .01);

// ================= MIDI out =================
function midiSend(t, n, v, down) { if (t.midiOut) E.midiOut?.note?.(t, n, v, down, 0); }
function midiNote(t, n, v, at, d) { const o = E.midiOut; if (!o?.note) return; const w = performance.now() + (at - E.ctx.currentTime) * 1000; o.note(t, n, v, true, w); o.note(t, n, 0, false, w + d * 1000); }

// ================= bounce =================
export async function bounce({ from = 0, to, sr = 44100, only = null, tail = 2.5, onP, raw } = {}) {
  await boot(); await prepare(); const P = S.p, bps = P.bpm / 60; to ??= Math.max(endBeat(), 1); const sec = (to - from) / bps + tail, C = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, Math.ceil(sec * sr), sr), at = b => (b - from) / bps + .02; await modules(C);
  const pre = new Map; for (const s of [P.master, ...P.buses, ...P.tracks]) { const o = { inst: [], fx: {} }; if (s.inst && !KIND[s.inst.type] && !(only && only !== s.id)) eachNote(s, from, to, (n, q, l) => { const id = uid(), t = at(q); o.inst.push({ t: 'on', id, n: n.p, v: n.v ?? .8, at: t, x: n.x }, { t: 'off', id, at: t + Math.max(.02, l / bps) }); }); for (const k in s.auto || {}) { const pts = s.auto[k], [a, id, p] = k.split(':'); if (!pts.length || (a !== 'fx' && a !== 'inst')) continue; for (let q = from; q < to; q += 1 / 16) { const e = { t: 'p', k: a === 'fx' ? p : id, v: autoVal(pts, q), at: at(q) }; a === 'fx' ? (o.fx[id] ||= []).push(e) : o.inst.push(e); } } o.inst.sort((a, b) => a.at - b.at); pre.set(s.id, o); }
  const g = new Graph(C, { pre, only, tr: { bpm: P.bpm, playing: true, t0: .02, b0: from, beat: from } }); if (raw) { const m = P.master.fx; P.master.fx = []; await g.build(); P.master.fx = m; } else await g.build(); await Promise.all([...g.inst.values()].map(i => i.load && i.load()));
  for (const t of P.tracks) { if (only && only !== t.id) continue; const i = g.inst.get(t.id), N = g.strips.get(t.id); if (i && KIND[t.inst.type]) eachNote(t, from, to, (n, q, l) => i.play(n.p, n.v ?? .8, at(q), Math.max(.02, l / bps), n.x)); eachAudio(t, from, to, true, (r, s, e, sk) => playAudio(g, N, r, at(s), (e - s) / bps, sk / bps, bps)); } for (const s of [P.master, ...P.buses, ...P.tracks]) for (const k of ['vol', 'pan']) if (s.auto?.[k]?.length) for (let q = from; q < to; q += 1 / 8) applyAuto(g, s, k, autoVal(s.auto[k], q), at(q));
  let iv; if (onP) iv = setInterval(() => onP(C.currentTime / sec), 150); const r = await C.startRendering(); clearInterval(iv); onP?.(1); return r;
}
E.bounce = bounce;
