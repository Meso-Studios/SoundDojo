// Simple mode home: big cards. One tap to play.
import { el, on } from './util.js';
import { S, addTrack, mkInst, mkFx, commit, track } from './state.js';
import { E, boot, reInst } from './engine.js';
import { PRESETS } from './presets.js';
import { icon, tbtn, toast } from './ui-kit.js';
import { newLib, newDrums, newSynth, newAudio } from './make.js';
import { addPlayer } from './band-ui.js';
const C = [
  ['vibro', 'Hum it', 'Hum a tune. A real instrument plays it.', '#ff9b2e', c => c.go('vibro')],
  ['keys', 'Piano', 'Touch keys. Real grand sound.', '#5b8fd6', c => use(c, 'grand')],
  ['drum', 'Drums', 'Tap 16 pads. Pick a kit.', '#e2574c', c => { let t = S.p.tracks.find(t => t.inst?.type === 'drums' && !t.player); if (!t) t = newDrums('dojo909'); S.sel = t.id; c.go('keys'); }],
  ['band', 'Smart band', 'Drummer, bass, keys. They follow you.', '#6fae35', c => { c.go('band'); }],
  ['guitar', 'Guitar', 'Strum chords. Can not hit a wrong note.', '#c07a34', c => use(c, 'steel')],
  ['bass', 'Bass', 'Low end. Tap chords for lines.', '#7a55c7', c => use(c, 'fingerbass')],
  ['violin', 'Strings', 'Big orchestra under one finger.', '#b8485e', c => use(c, 'violins')],
  ['mic', 'Voice', 'Sing. Auto-tune is one tap.', '#d6478f', c => voiceIn(c)],
  ['synth', 'Synth', 'Fat modern sounds.', '#1fa3b8', c => { let t = S.p.tracks.find(t => t.inst?.type === 'waveforge'); if (!t) t = newSynth('waveforge', 'Super Saw Wall'); S.sel = t.id; c.go('keys'); }],
  ['browse', 'Loops', 'Ready parts. Always in your key.', '#8a7a2f', c => c.go('browse')],
  ['live', 'Loop grid', 'Tap squares. Be a DJ.', '#3f8f7f', c => c.go('live')],
];
const use = (c, id) => { let t = S.p.tracks.find(t => t.inst?.lib === id && !t.player); if (!t) t = newLib(id); S.sel = t.id; c.go('keys'); };
const STY = { Clean: [['comp', PRESETS.comp['Vocal level']]], 'Studio': [['gate', { thr: -52, ess: .45 }], ['eq', PRESETS.eq['Vocal shine']], ['comp', PRESETS.comp['Vocal level']], ['verb', PRESETS.verb['Vocal plate']]], 'Soft tune': [['tune', PRESETS.tune['Natural fix']], ['comp', PRESETS.comp['Vocal level']], ['verb', PRESETS.verb['Vocal plate']]], 'Hard tune': [['tune', PRESETS.tune['Hard tune']], ['comp', PRESETS.comp['Vocal level']], ['delay', PRESETS.delay['Vocal throw']]], Chipmunk: [['tune', PRESETS.tune.Chipmunk]], Monster: [['tune', PRESETS.tune.Demon], ['dist', { drv: .2, mix: .4 }]], Robot: [['robodojo', PRESETS.robodojo['Daft minor']]], Phone: [['eq', PRESETS.eq.Phone], ['dist', { drv: .3 }]], Choir: [['tune', PRESETS.tune['Choir me']], ['verb', PRESETS.verb.Temple]], Lofi: [['dusty', PRESETS.dusty.Cassette], ['verb', PRESETS.verb['Lofi room']]] };
async function voiceIn(ctx) { const { sheet } = await import('./ui-kit.js'); let t = S.p.tracks.find(t => t.kind === 'audio' && t.vox); if (!t) { t = newAudio({ name: 'Voice', vox: 'Studio' }); set(t, 'Studio'); } S.sel = t.id; S.p.tracks.forEach(q => q.arm = false); t.arm = true; await ctx.arm(t); const dr = () => g.replaceChildren(...Object.keys(STY).map(k => el('button.tile', { style: { '--c': t.vox === k ? 'var(--acc)' : 'var(--bg4)', boxShadow: t.vox === k ? '0 0 0 2px var(--acc)' : '' }, onclick: () => { set(t, k); dr(); } }, icon('mic'), el('b', k)))), g = el('div.gridc'); dr(); const S_ = sheet('Voice', el('div.col', el('p.dim', 'Pick a voice. Change it later too. Use headphones.'), g, tbtn('Record now', () => { S_.close(); ctx.go('song'); ctx.record(); }, 'go big', 'rec')), { icon: 'mic' }); }
function set(t, k) { t.vox = k; t.fx = STY[k].map(([ty, p]) => mkFx(ty, ty === 'tune' ? { ...p, key: S.p.key, scale: /ajor/.test(S.p.scale) ? 0 : 1 } : ty === 'robodojo' ? { ...p, root: S.p.key } : p)); E.g?.sync(); commit(); }
export function mountHome(root, ctx) { const c = el('div.car', { role: 'list' }, C.map(([i, n, d, col, f]) => el('button.big', { role: 'listitem', style: { '--c': col }, onclick: () => { boot(); f(ctx); } }, el('div', el('h2', n), el('p', d)), icon(i)))); root.append(c); c.addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) c.scrollLeft += e.deltaY; }, { passive: true }); return { unmount() { } }; }
