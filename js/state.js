// Project data, undo, save.
import { uid, idb, emit, clamp } from './util.js';
import { INSTRUMENTS, EFFECTS, defaults } from './plugin-defs.js';
export const COLORS = ['#ff9b2e', '#39c5ff', '#a8e34b', '#ff5fa2', '#b06bff', '#ffd24d', '#4de3c1', '#ff5d5d', '#78a7ff', '#d9a066'];
export const S = { p: null, sel: null, reg: null, tool: 'draw', userPlugins: {} }; // current state
let undoSt = [], redoSt = [], last = '';
export const def = (t) => INSTRUMENTS[t] || EFFECTS[t] || S.userPlugins[t];
export const mkFx = (type, params = {}, extra = {}) => { const d = def(type); return { id: uid(), type, on: true, params: { ...(d ? defaults(d) : {}), ...params }, ...extra }; };
export const mkInst = (type, params = {}, extra = {}) => ({ type, params: { ...(def(type) ? defaults(def(type)) : {}), ...params }, ...extra });
export function mkTrack(o = {}) { const n = S.p ? S.p.tracks.length : 0; return { id: uid(), kind: 'inst', name: 'Track', color: COLORS[n % COLORS.length], vol: .8, pan: 0, mute: false, solo: false, arm: false, fx: [], sends: {}, out: 'master', regions: [], auto: {}, cells: {}, h: 1, ...o }; }
export const mkRegion = (o = {}) => ({ id: uid(), start: 0, len: 4, name: '', type: 'midi', notes: [], loop: 0, ...o });
export function newProject(name = 'New beat') {
  return { v: 1, id: uid(), name, bpm: 120, sig: 4, key: 0, scale: 'Minor', swing: 0, len: 64, loop: { on: false, s: 0, e: 16 }, metro: false, countIn: true, tracks: [], chords: [], markers: [], scenes: 6,
    buses: [{ id: 'busA', name: 'Verb bus', color: '#78a7ff', vol: .8, pan: 0, mute: false, fx: [mkFx('verb', { mix: 1, dec: 2.6 })] }, { id: 'busB', name: 'Echo bus', color: '#ffd24d', vol: .8, pan: 0, mute: false, fx: [mkFx('delay', { mix: 1 })] }],
    master: { id: 'master', name: 'Master', color: '#ff9b2e', vol: .8, pan: 0, mute: false, fx: [mkFx('maxforge', { in: 1.5, t0: -10, t1: -10, t2: -10 })] },
    sp: { banks: {}, midi: { mode: 'A', ch: 0, out: false, clock: false, base: 36 }, bpm: 0 }, created: Date.now(), saved: 0 };
}
export const track = id => S.p.tracks.find(t => t.id === id);
export const strip = id => id === 'master' ? S.p.master : S.p.buses.find(b => b.id === id) || track(id);
export const region = id => { for (const t of S.p.tracks) { const r = t.regions.find(r => r.id === id); if (r) return [t, r]; for (const k in t.cells) if (t.cells[k].id === id) return [t, t.cells[k]]; } return [null, null]; };
export const endBeat = () => { let e = 0; for (const t of S.p.tracks) for (const r of t.regions) e = Math.max(e, r.start + rlen(r)); return e; };
export const rlen = r => r.loop ? Math.max(r.len, r.loop) : r.len; // looped span
let dirty = 0;
export function commit(why = '') { const j = JSON.stringify(S.p); if (j !== last) { undoSt.push(last); if (undoSt.length > 80) undoSt.shift(); redoSt = []; last = j; clearTimeout(dirty); dirty = setTimeout(saveNow, 900); } emit('change', why); }
function restore(j) { S.p = JSON.parse(j); last = j; const [t] = region(S.reg); if (!t) S.reg = null; if (!track(S.sel)) S.sel = S.p.tracks[0]?.id || null; clearTimeout(dirty); dirty = setTimeout(saveNow, 900); emit('project'); emit('change', 'undo'); }
export const undo = () => { if (!undoSt.length) return false; redoSt.push(last); restore(undoSt.pop()); return true; };
export const redo = () => { if (!redoSt.length) return false; undoSt.push(last); restore(redoSt.pop()); return true; };
export const canUndo = () => [undoSt.length > 0, redoSt.length > 0];
export async function saveNow() { if (!S.p) return; S.p.saved = Date.now(); try { await idb.set('projects', S.p.id, JSON.parse(JSON.stringify(S.p))); await idb.set('kv', 'last', S.p.id); emit('saved'); } catch (e) { emit('toast', 'Save fail: ' + e.message, 'bad'); } }
export function open(p) { const b = newProject(); for (const k in b) if (!(k in p)) p[k] = b[k]; for (const t of p.tracks) { t.cells ||= {}; t.auto ||= {}; t.sends ||= {}; t.fx ||= []; if (t.inst && def(t.inst.type)) t.inst.params = { ...defaults(def(t.inst.type)), ...t.inst.params }; } S.p = p; S.sel = p.tracks[0]?.id || null; S.reg = null; undoSt = []; redoSt = []; last = JSON.stringify(p); emit('project'); emit('change', 'open'); }
export function addTrack(o, quiet) { const t = mkTrack(o); let base = t.name, i = 2; while (S.p.tracks.some(q => q.name === t.name)) t.name = base + ' ' + i++; S.p.tracks.push(t); S.sel = t.id; if (!quiet) { emit('graph', t.id); commit('track'); } return t; }
export const snapTo = (b, g) => g ? Math.round(b / g) * g : b;
export const fader2gain = v => v <= 0 ? 0 : v <= .8 ? (v / .8) ** 2.6 : 1 + (v - .8) * 5; // .8 = 0 dB, 1 = +6
export const gain2db = g => g <= 1e-5 ? '-∞' : (20 * Math.log10(g)).toFixed(1);
