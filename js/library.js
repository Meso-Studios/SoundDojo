// Sounds: real instruments, kits, packs, user audio.
import { idb, emit, uid, unzip } from './util.js';
import { SYNTH_KITS, makeKit } from './drumsynth.js';
import { DRUM_SLOTS } from './plugin-defs.js';
const base = new URL('../', import.meta.url).href;
export const LIB = { inst: {}, kits: {}, packs: [], bufs: new Map, user: {} };
const CACHE = 'dojo-sounds-v1';
const grab = async u => { let c; try { c = await caches.open(CACHE); const h = await c.match(u); if (h) return h.arrayBuffer(); } catch { } let r; try { r = await fetch(u); } catch { throw Error('No internet. This sound is not on your phone yet.'); } if (!r.ok) throw Error('Can not load ' + u.split('/').pop() + ' (' + r.status + ')'); c?.put(u, r.clone()).catch(() => { }); return r.arrayBuffer(); }; // used once = kept for offline
export async function initLib() {
  LIB.inst = await fetch(base + 'sounds/index.json').then(r => r.json()); const kits = await fetch(base + 'packs/kits.json').then(r => r.json()), packs = await fetch(base + 'packs/packs.json').then(r => r.json());
  for (const k of SYNTH_KITS) LIB.kits[k.id] = k; for (const k of kits) LIB.kits[k.id] = k;
  LIB.packs = [...packs.map(p => ({ ...p, size: p.items.reduce((a, i) => a + (LIB.inst[i]?.size || 0), 0) })), ...kits]; for (const p of await idb.all('packs').catch(() => [])) addUserPack(p); await scanCached();
}
export function addUserPack(p) { LIB.user[p.id] = p; if (p.kind === 'inst') LIB.inst['u:' + p.id] = { name: p.name, group: 'My sounds', sus: p.sus, user: p, zones: p.zones }; if (p.kind === 'kit') LIB.kits['u:' + p.id] = { id: 'u:' + p.id, name: p.name, user: p }; }
export const have = new Set;
export async function scanCached() { have.clear(); try { const c = await caches.open(CACHE), ks = new Set((await c.keys()).map(k => k.url)); for (const p of LIB.packs) if (packUrls(p).every(u => ks.has(u))) have.add(p.id); } catch { } }
const packUrls = p => p.kind === 'kit' ? [base + `packs/${p.id}.bin`] : p.items.map(i => base + `sounds/${i}.bin`);
export async function downloadPack(p, onP) { const c = await caches.open(CACHE), us = packUrls(p); let n = 0; for (const u of us) { if (!await c.match(u)) { const r = await fetch(u); if (!r.ok) throw Error('Download fail'); await c.put(u, r); } onP(++n / us.length); } have.add(p.id); emit('packs'); }
export async function dropPack(p) { const c = await caches.open(CACHE); for (const u of packUrls(p)) await c.delete(u); have.delete(p.id); emit('packs'); }
// ---- decode ----
const instC = new Map, kitC = new Map;
export function loadInst(ctx, id) { const k = id; if (!instC.has(k)) { const q = (async () => { const d = LIB.inst[id]; if (!d) throw Error('No instrument ' + id); emit('busy', 1); try { if (d.user) { const zones = d.zones.map(z => ({ k: z.k, lo: z.lo, hi: z.hi, z: z.z.map(l => ({ k: l.k, g: l.g ?? 1, l: l.l, buf: pcm(ctx, l.pcm, l.sr) })) })); return { sus: d.sus, zones, keys: true }; } const ab = await grab(base + `sounds/${id}.bin`), zones = await Promise.all(d.zones.map(async z => ({ k: z.k, z: await Promise.all(z.z.map(async l => ({ k: l.k, g: l.g, l: l.l, buf: await ctx.decodeAudioData(ab.slice(l.o, l.o + l.n)) }))) }))); return { sus: d.sus, zones, group: d.group }; } finally { emit('busy', -1); } })(); instC.set(k, q); q.then(r => { q.r = r; }, () => instC.delete(k)); } return instC.get(k); }
export const instNow = id => instC.get(id)?.r;
const pcm = (ctx, a, sr) => { const ch = Array.isArray(a) ? a : [a], b = ctx.createBuffer(ch.length, Math.max(1, ch[0].length), sr); ch.forEach((c, i) => { const f = b.getChannelData(i); if (c instanceof Int16Array) for (let j = 0; j < c.length; j++) f[j] = c[j] / 32768; else f.set(c); }); return b; };
const LV = { kick: .95, kick2: .9, snare: .8, snare2: .75, rim: .5, clap: .7, hat: .42, ohat: .42, phat: .38, tomL: .8, tomH: .75, crash: .55, ride: .45, perc: .5, tamb: .36, shaker: .34 };
export function loadKit(ctx, id) { if (!kitC.has(id)) { const q = (async () => { const d = LIB.kits[id]; if (!d) return loadKit(ctx, 'dojo808'); const o = {}; const lev = (b, s) => { let pk = 0; for (let c = 0; c < b.numberOfChannels; c++) for (const v of b.getChannelData(c)) pk = Math.max(pk, Math.abs(v)); const g = (LV[s] || .7) / (pk || 1); for (let c = 0; c < b.numberOfChannels; c++) { const x = b.getChannelData(c); for (let i = 0; i < x.length; i++) x[i] *= g; } return b; }; if (d.builtin) { const k = makeKit(id, ctx.sampleRate); for (const s in k) o[s] = lev(pcm(ctx, k[s], ctx.sampleRate), s); } else if (d.user) for (const s in d.user.pads) o[s] = pcm(ctx, d.user.pads[s].pcm, d.user.pads[s].sr); else { const ab = await grab(base + `packs/${id}.bin`); await Promise.all(Object.entries(d.files).map(async ([s, [a, n]]) => { o[s] = lev(await ctx.decodeAudioData(ab.slice(a, a + n)), s); })); } return o; })(); kitC.set(id, q); q.then(r => q.r = r, () => kitC.delete(id)); } return kitC.get(id); }
export const kitNow = id => kitC.get(id)?.r;
// ---- project audio ----
export async function addAudio(ctx, chans, sr, name) { const id = uid() + uid(), ch = chans.map(c => c instanceof Float32Array ? c : Float32Array.from(c)); await idb.set('audio', id, { name, sr, ch }).catch(e => emit('toast', 'Storage full? ' + e.message, 'bad')); LIB.bufs.set(id, Object.assign(pcm(ctx, ch, sr), { nm: name })); return id; }
export async function getAudio(ctx, id) { if (LIB.bufs.has(id)) return LIB.bufs.get(id); const r = await idb.get('audio', id); if (!r) return null; const b = Object.assign(pcm(ctx, r.ch, r.sr), { nm: r.name }); LIB.bufs.set(id, b); return b; }
export const chans = b => Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i).slice());
export async function decodeFile(ctx, f) { const ab = f instanceof ArrayBuffer ? f : f.arrayBuffer ? await f.arrayBuffer() : f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.byteLength); try { return await ctx.decodeAudioData(ab); } catch { throw Error('Can not read audio: ' + (f.name || 'file')); } }
export const AUDIO_EXT = /\.(wav|mp3|m4a|aac|ogg|oga|flac|aif|aiff|opus|webm)$/i;
// guess drum slot from a file name
export const guessSlot = n => { n = n.toLowerCase(); const T = [['ohat', /open|ohh|\boh\b|hat.*op/], ['phat', /pedal/], ['hat', /hat|hh|\bch\b/], ['kick', /kick|\bbd\b|\bkk\b/], ['clap', /clap|\bcp\b/], ['rim', /rim|stick/], ['snare', /snare|\bsd\b|\bsn\b/], ['tomL', /low.*tom|floor|tom.*(lo|3)/], ['tomH', /tom/], ['crash', /crash|cym/], ['ride', /ride/], ['tamb', /tamb/], ['shaker', /shak|shk/], ['perc', /perc|cow|conga|bongo|fx/], ['kick2', /808|sub/]]; for (const [s, r] of T) if (r.test(n)) return s; return null; };
// ---- user pack from files / zip ----
export async function importPack(ctx, files, name) {
  let list = []; for (const f of files) { if (/\.zip$/i.test(f.name)) { name ||= f.name.replace(/\.zip$/i, ''); for (const z of await unzip(await f.arrayBuffer())) if (AUDIO_EXT.test(z.name)) list.push(z); } else if (AUDIO_EXT.test(f.name)) list.push(f); } if (!list.length) throw Error('No audio in there'); list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const items = []; let n = 0; for (const f of list.slice(0, 400)) { try { const b = await decodeFile(ctx, f); items.push({ name: f.name.split('/').pop().replace(/\.[^.]+$/, ''), folder: f.name.includes('/') ? f.name.split('/').slice(-2, -1)[0] : '', sr: b.sampleRate, dur: b.duration, pcm: chans(b) }); } catch { } emit('progress', ++n / list.length, 'Reading ' + n + '/' + list.length); } emit('progress', null); if (!items.length) throw Error('No sound I can read');
  const p = { id: uid(), kind: 'samples', name: name || 'My pack', items, made: Date.now() }; await idb.set('packs', p.id, p); addUserPack(p);
  // short one-shots with drum names -> kit too
  const pads = {}, left = []; for (const it of items) { if (it.dur > 4) continue; const s = guessSlot(it.name + ' ' + it.folder); if (s && !pads[s]) pads[s] = it; else if (s && pads[s] && !pads[s + '2'] && DRUM_SLOTS.includes(s + '2')) pads[s + '2'] = it; else left.push(it); } let kit = null; if (Object.keys(pads).length >= 3) { for (const s of DRUM_SLOTS) if (!pads[s] && left.length) pads[s] = left.shift(); kit = { id: uid(), kind: 'kit', name: p.name + ' kit', from: p.id, pads: Object.fromEntries(Object.entries(pads).map(([k, v]) => [k, { pcm: v.pcm, sr: v.sr, name: v.name }])), made: Date.now() }; await idb.set('packs', kit.id, kit); addUserPack(kit); } emit('packs'); return { pack: p, kit };
}
export async function dropUserPack(id) { await idb.del('packs', id); delete LIB.user[id]; delete LIB.inst['u:' + id]; delete LIB.kits['u:' + id]; emit('packs'); }
