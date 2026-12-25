export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const uid = () => Math.random().toString(36).slice(2, 9);
export const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
export const lerp = (a, b, t) => a + (b - a) * t;
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const NN = ['C', 'C#', 'D', 'E♭', 'E', 'F', 'F#', 'G', 'A♭', 'A', 'B♭', 'B'];
export const noteName = n => NN[(n % 12 + 12) % 12] + (Math.floor(n / 12) - 1);
export const isBlack = n => [1, 3, 6, 8, 10].includes((n % 12 + 12) % 12);
export const fmtSize = b => b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.round(b / 1e3) + ' KB';
// el('div.cls', {attrs, on...}, ...kids)
export function el(tag, at, ...kids) {
  const [h, ...cl] = tag.split('.'), [t, id] = h.split('#'), e = document.createElement(t || 'div'); if (id) e.id = id; if (cl.length) e.className = cl.join(' ');
  if (at && (typeof at !== 'object' || at.nodeType || Array.isArray(at))) { kids.unshift(at); at = null; }
  for (const k in at || {}) { const v = at[k]; if (v == null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'style' && typeof v === 'object') for (const s in v) s.startsWith('--') ? e.style.setProperty(s, v[s]) : e.style[s] = v[s]; else if (k === 'html') e.innerHTML = v; else if (k === 'text') e.textContent = v; else if (k === 'data') Object.assign(e.dataset, v); else if (k in e && k !== 'list' && typeof v !== 'string') e[k] = v; else e.setAttribute(k, v === true ? '' : v); }
  for (const c of kids.flat(3)) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c)); return e;
}
export function wav(ch, sr, bits = 16) {
  const n = ch[0].length, C = ch.length, by = bits / 8, b = new ArrayBuffer(44 + n * C * by), v = new DataView(b), s = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + n * C * by, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, bits === 32 ? 3 : 1, true); v.setUint16(22, C, true); v.setUint32(24, sr, true); v.setUint32(28, sr * C * by, true); v.setUint16(32, C * by, true); v.setUint16(34, bits, true); s(36, 'data'); v.setUint32(40, n * C * by, true);
  let o = 44; for (let i = 0; i < n; i++) for (let c = 0; c < C; c++) { const x = ch[c][i]; if (bits === 16) { v.setInt16(o, clamp(Math.round(x * 32767 + (Math.random() - Math.random()) * .5), -32768, 32767), true); } else if (bits === 24) { const q = clamp(Math.round(x * 8388607), -8388608, 8388607); v.setUint8(o, q & 255); v.setUint8(o + 1, q >> 8 & 255); v.setUint8(o + 2, q >> 16 & 255); } else v.setFloat32(o, x, true); o += by; } return b;
}
export function save(data, name, type = 'application/octet-stream') { const b = data instanceof Blob ? data : new Blob([data], { type }), a = el('a', { href: URL.createObjectURL(b), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3e4); }
export const pick = (accept, multiple = false) => new Promise(r => { const i = el('input', { type: 'file', accept, multiple, style: { display: 'none' } }); let done = false; i.addEventListener('change', () => { done = true; r([...i.files]); i.remove(); }); i.addEventListener('cancel', () => { if (!done) r([]); i.remove(); }); document.body.append(i); i.click(); });
// ---- zip ----
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1; return n >>> 0; });
const crc = b => { let c = ~0; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ c >>> 8; return ~c >>> 0; };
export function zip(files) { // [{name, data:Uint8Array}] store only
  const te = new TextEncoder, parts = [], cd = []; let off = 0; for (const f of files) { const n = te.encode(f.name), d = f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data), c = crc(d), h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(12, 0x5a21, true); h.setUint32(14, c, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, n.length, true); parts.push(new Uint8Array(h.buffer), n, d); const e = new DataView(new ArrayBuffer(46)); e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(8, 0x800, true); e.setUint16(14, 0x5a21, true); e.setUint32(16, c, true); e.setUint32(20, d.length, true); e.setUint32(24, d.length, true); e.setUint16(28, n.length, true); e.setUint32(42, off, true); cd.push(new Uint8Array(e.buffer), n); off += 30 + n.length + d.length; }
  const cs = cd.reduce((a, b) => a + b.length, 0), z = new DataView(new ArrayBuffer(22)); z.setUint32(0, 0x06054b50, true); z.setUint16(8, files.length, true); z.setUint16(10, files.length, true); z.setUint32(12, cs, true); z.setUint32(16, off, true); return new Blob([...parts, ...cd, new Uint8Array(z.buffer)], { type: 'application/zip' });
}
export async function unzip(buf, max = 600e6) {
  const b = new Uint8Array(buf), v = new DataView(b.buffer, b.byteOffset, b.byteLength), td = new TextDecoder; let e = b.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw Error('Not a zip file'); let n = v.getUint16(e + 10, true), o = v.getUint32(e + 16, true), tot = 0; const out = [];
  while (n-- > 0) { if (v.getUint32(o, true) !== 0x02014b50) throw Error('Zip is broken'); const m = v.getUint16(o + 10, true), cs = v.getUint32(o + 20, true), us = v.getUint32(o + 24, true), nl = v.getUint16(o + 28, true), name = td.decode(b.subarray(o + 46, o + 46 + nl)), lo = v.getUint32(o + 42, true), ds = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true); o += 46 + nl + v.getUint16(o + 30, true) + v.getUint16(o + 32, true); if (name.endsWith('/') || name.includes('__MACOSX') || /(^|\/)\./.test(name)) continue; tot += us; if (tot > max) throw Error('Zip is too big'); const raw = b.subarray(ds, ds + cs); let data; if (m === 0) data = raw.slice(); else if (m === 8) data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()); else continue; out.push({ name, data }); } return out;
}
// ---- tiny event bus ----
const L = {}; export const on = (e, f) => { (L[e] ||= new Set).add(f); return () => L[e].delete(f); }; export const emit = (e, ...a) => { for (const f of L[e] || []) try { f(...a); } catch (x) { console.error(e, x); } };
// ---- IndexedDB ----
let dbp; const db = () => dbp ||= new Promise((r, j) => { const q = indexedDB.open('sounddojo', 2); q.onupgradeneeded = () => { for (const s of ['projects', 'audio', 'packs', 'plugins', 'kv']) if (!q.result.objectStoreNames.contains(s)) q.result.createObjectStore(s); }; q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
const tx = async (s, m, f) => { const d = await db(); return new Promise((r, j) => { const t = d.transaction(s, m), q = f(t.objectStore(s)); t.oncomplete = () => r(q && q.result); t.onerror = t.onabort = () => j(t.error); }); };
export const idb = { get: (s, k) => tx(s, 'readonly', o => o.get(k)), set: (s, k, v) => tx(s, 'readwrite', o => o.put(v, k)), del: (s, k) => tx(s, 'readwrite', o => o.delete(k)), keys: s => tx(s, 'readonly', o => o.getAllKeys()), all: s => tx(s, 'readonly', o => o.getAll()) };
export const buzz = ms => { try { if (window.UI?.haptic !== false) navigator.vibrate?.(ms); } catch { } };
