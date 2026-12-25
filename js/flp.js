// Reads FL Studio .flp and .fsc: tempo, patterns, notes, channels, playlist.
export function parseFL(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf), tag = o => String.fromCharCode(...u8.subarray(o, o + 4)); if (tag(0) !== 'FLhd') throw Error('Not an FL file'); const hl = v.getUint32(4, true), ppq = v.getUint16(12, true) || 96; let o = 8 + hl; if (tag(o) !== 'FLdt') throw Error('FL file is broken'); const end = Math.min(buf.byteLength, o + 8 + v.getUint32(o + 4, true)); o += 8;
  let ver = '', wide = false, ch = null, pat = null; const R = { bpm: 0, ppq, channels: {}, patterns: {}, clips: [], ver: '', title: '' }; const td8 = new TextDecoder('latin1'), td16 = new TextDecoder('utf-16le'), str = d => (wide ? td16 : td8).decode(d).replace(/\0+$/, ''), C = () => R.channels[ch] ||= { id: ch, name: '', plug: '', type: 0 }, P = () => R.patterns[pat] ||= { id: pat, name: '', notes: [] };
  while (o < end) {
    const id = u8[o++]; let val = 0, d = null; if (id < 64) val = u8[o++]; else if (id < 128) { val = v.getUint16(o, true); o += 2; } else if (id < 192) { val = v.getUint32(o, true); o += 4; } else { let n = 0, s = 0, b; do { b = u8[o++]; n |= (b & 127) << s; s += 7; } while (b & 128 && s < 35); d = u8.subarray(o, o + n); o += n; }
    switch (id) {
      case 199: ver = td8.decode(d).replace(/\0+$/, ''); R.ver = ver; wide = parseFloat(ver) >= 11.5 || parseInt(ver) >= 12; break; case 66: R.bpm ||= val; break; case 156: R.bpm = val / 1000; break; case 64: ch = val; C(); break; case 21: if (ch != null) C().type = val; break; case 65: pat = val; P(); break; case 193: if (pat != null) P().name = str(d); break; case 194: R.title = str(d); break;
      case 201: if (ch != null) C().plug ||= str(d); break; case 203: case 192: if (ch != null && !C().named) { C().name = str(d); C().named = 1; } break; case 196: if (ch != null) C().file = str(d); break;
      case 224: { if (pat == null) { pat = 1; } const w = new DataView(d.buffer, d.byteOffset, d.byteLength); for (let q = 0; q + 24 <= d.length; q += 24) P().notes.push({ s: w.getUint32(q, true) / ppq, c: w.getUint16(q + 6, true), l: w.getUint32(q + 8, true) / ppq || .25, p: w.getUint16(q + 12, true) & 127, v: Math.min(1, w.getUint8(q + 21) / 127), sl: !!(w.getUint16(q + 4, true) & 8) }); break; }
      case 233: { const sz = [80, 60, 32].find(n => d.length % n === 0 && parseInt(ver) >= (n === 80 ? 24 : n === 60 ? 21 : 0)) || 32, w = new DataView(d.buffer, d.byteOffset, d.byteLength), L = []; for (let q = 0; q + sz <= d.length; q += sz) { const base = w.getUint16(q + 4, true), it = w.getUint16(q + 6, true); L.push({ s: w.getUint32(q, true) / ppq, l: w.getUint32(q + 8, true) / ppq, pat: it > base ? it - base : null, ch: it <= base ? it : null, off: w.getInt32(q + 24, true) }); } if (L.length > R.clips.length) R.clips = L; break; }
    }
  }
  return R;
}
