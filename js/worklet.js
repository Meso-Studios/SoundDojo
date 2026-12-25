// Audio thread. Hosts synths, effects and user plug-ins.
import { Synth, setTable } from './synth-dsp.js';
import { Host } from './fx-dsp.js';
const T = { bpm: 120, beat: 0, playing: false, t0: 0, b0: 0 };
const G = globalThis; G.dojoPlugins = G.dojoPlugins || {};
// SDK entry. Plug-in file calls this.
G.registerDojoPlugin = d => { if (d && d.id && d.create) G.dojoPlugins[d.id] = d; };
G.registerPlugin = G.registerDojoPlugin;
const zero = new Float32Array(128);

class Base extends AudioWorkletProcessor {
  constructor(o) { super(); this.q = []; this.port.onmessage = e => this.msg(e.data); this.alive = true; this.tr = { ...T }; const po = o.processorOptions || {}; if (po.tr) Object.assign(this.tr, po.tr); if (po.events) this.q = po.events; }
  msg(m) {
    if (m.t === 'die') { this.alive = false; return; }
    if (m.t === 'many') { for (const e of m.v) this.push(e); return; }
    if (m.t === 'flush') { this.q = []; if (this.flush) this.flush(m); return; }
    this.push(m);
  }
  push(m) { if (!m.at || m.at <= currentTime) return void this.go(m); let i = this.q.length; while (i && this.q[i - 1].at > m.at) i--; this.q.splice(i, 0, m); }
  due(end) { while (this.q.length && this.q[0].at < end) this.go(this.q.shift()); }
  go(m) { if (m.t === 'tr') Object.assign(this.tr, m.v); else this.run(m); }
  beat() { const r = this.tr; return r.playing ? r.b0 + (currentTime - r.t0) * r.bpm / 60 : r.beat || 0; }
}
class DojoSynth extends Base {
  constructor(o) { super(o); const p = o.processorOptions; const U = G.dojoPlugins[p.type]; if (U) { const pr = {}; (U.params || []).forEach(q => pr[q.id] = q.def); this.s = userSynth(U, sampleRate, { ...pr, ...p.params }); } else this.s = new Synth(sampleRate, p.type, p.params); this.ip = 0; }
  run(m) {
    const s = this.s; switch (m.t) { case 'on': s.on(m.id, m.n, m.v, m.x); break; case 'off': s.off(m.id); break; case 'p': s.set(m.k, m.v); break; case 'bend': s.bend = m.v; break; case 'mod': s.mod = m.v; break; case 'panic': s.panic(); break; case 'table': setTable(m.id, m.v); break; }
  }
  flush() { this.s.panic(); }
  process(_, [out]) {
    const L = out[0], R = out[1] || out[0]; this.s.bpm = this.tr.bpm; let i = 0; const n = L.length;
    while (i < n) { this.due(currentTime + i / sampleRate + 1e-9); let j = n; if (this.q.length) j = Math.min(n, Math.max(i + 1, Math.ceil((this.q[0].at - currentTime) * sampleRate))); if (this.s.active) this.s.render(L, R, i, j - i); i = j; }
    for (let k = 0; k < n; k++) { if (!(L[k] > -8 && L[k] < 8)) L[k] = 0; if (!(R[k] > -8 && R[k] < 8)) R[k] = 0; } return this.alive;
  }
}
// user instrument: create(sr, params) -> {noteOn(id,note,vel), noteOff(id), process(L,R,n), set(k,v)}
function userSynth(U, sr, params) { const o = U.create(sr, params); let act = 0; return { p: params, active: true, bend: 0, on(id, n, v) { act++; o.noteOn && o.noteOn(id, n, v); }, off(id) { o.noteOff && o.noteOff(id); }, set(k, v) { params[k] = v; o.set && o.set(k, v); }, panic() { o.panic && o.panic(); }, render(L, R, a, n) { try { o.process(L.subarray(a, a + n), R.subarray(a, a + n), n); } catch (e) { } } }; }
class DojoFx extends Base {
  constructor(o) {
    super(o); const p = o.processorOptions, U = G.dojoPlugins[p.type]; let C = null, pr = p.params;
    if (U) { pr = { ...Object.fromEntries((U.params || []).map(q => [q.id, q.def])), ...p.params }; C = class { constructor(sr, q) { this.o = U.create(sr, q); } up(k) { this.o.set && this.o.set(k, this.o.p); } process(a, b, L, R, n, T) { try { this.o.process(a, b, L, R, n, T); } catch (e) { L.set(a); R.set(b); } } }; }
    this.h = new Host(sampleRate, p.type, pr, p.on !== false, C); if (p.data && this.h.fx.data) this.h.fx.data(p.data); this.mt = 0; this.quiet = 0; this.live = p.live;
  }
  run(m) { if (m.t === 'p') this.h.set(m.k, m.v); else if (m.t === 'on?') this.h.on = m.v ? 1 : 0; else if (m.t === 'data' && this.h.fx.data) this.h.fx.data(m.v); }
  process(ins, [out]) {
    this.due(currentTime + 128 / sampleRate); const a = ins[0], l = a && a[0] || zero, r = a && (a[1] || a[0]) || zero, L = out[0], R = out[1] || out[0], sc = ins[1], tr = this.tr; tr.beat = this.beat();
    // sleep when silent
    let s = 0; for (let i = 0; i < 128; i += 4) s += Math.abs(l[i]) + Math.abs(r[i]); if (s < 1e-6) this.quiet++; else this.quiet = 0;
    if (this.quiet > sampleRate / 128 * 14) { L.fill(0); R.fill(0); return this.alive; }
    this.h.process(l, r, L, R, L.length, tr, sc && sc[0] || null, sc && (sc[1] || sc[0]) || null);
    if (this.live && ++this.mt % 6 === 0 && this.h.fx.meter != null) this.port.postMessage(this.h.fx.meter); return this.alive;
  }
}
// mic / resample recorder
class DojoRec extends AudioWorkletProcessor {
  constructor() { super(); this.on = true; this.b = [new Float32Array(4096), new Float32Array(4096)]; this.i = 0; this.port.onmessage = e => { if (e.data === 'stop') { this.fl(); this.port.postMessage('done'); this.on = false; } }; }
  fl() { if (this.i) this.port.postMessage({ l: this.b[0].slice(0, this.i), r: this.b[1].slice(0, this.i), t: this.t0 }); this.i = 0; }
  process([a]) { if (!this.on) return false; const l = a && a[0] || zero, r = a && (a[1] || a[0]) || zero; if (!this.i) this.t0 = currentTime; this.b[0].set(l, this.i); this.b[1].set(r, this.i); this.i += 128; if (this.i >= 4096) this.fl(); return true; }
}
// stereo meter: peak + rms
class DojoMeter extends AudioWorkletProcessor {
  constructor() { super(); this.p = [0, 0]; this.e = [0, 0]; this.c = 0; this.ok = true; this.port.onmessage = () => this.ok = false; }
  process([a]) { if (a && a[0]) for (let c = 0; c < 2; c++) { const x = a[c] || a[0]; let p = this.p[c], e = 0; for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > p) p = v; e += v * v; } this.p[c] = p; this.e[c] += e; } if (++this.c >= 12) { this.port.postMessage([this.p[0], this.p[1], Math.sqrt(this.e[0] / this.c / 128), Math.sqrt(this.e[1] / this.c / 128)]); this.p = [0, 0]; this.e = [0, 0]; this.c = 0; } return this.ok; }
}
// asks: what did the plug-in file register?
class DojoInfo extends AudioWorkletProcessor { constructor() { super(); this.port.postMessage(Object.values(G.dojoPlugins).map(d => ({ id: String(d.id), name: String(d.name || d.id), type: d.type === 'instrument' ? 'instrument' : 'effect', author: String(d.author || ''), desc: String(d.desc || ''), color: /^#[0-9a-f]{6}$/i.test(d.color) ? d.color : '#9ad', params: (d.params || []).slice(0, 64).map(p => ({ id: String(p.id), name: String(p.name || p.id), min: +p.min || 0, max: +(p.max ?? 1), def: +(p.def ?? 0), unit: String(p.unit || '').slice(0, 6), curve: p.curve === 'log' ? 'log' : undefined, step: p.step ? +p.step : undefined, group: String(p.group || 'Controls'), opts: Array.isArray(p.opts) ? p.opts.map(String) : undefined })) }))); } process() { return false; } }
const reg = (n, c) => { try { registerProcessor(n, c); } catch (e) { } };
reg('dojo-synth', DojoSynth); reg('dojo-fx', DojoFx); reg('dojo-rec', DojoRec); reg('dojo-meter', DojoMeter); reg('dojo-info', DojoInfo);
