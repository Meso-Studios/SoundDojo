// Sample SoundDojo plug-in. Copy it. Change it. Upload it.
// Runs in the audio thread. No DOM, no network. Plain JavaScript only.

// 1) An effect.
registerDojoPlugin({
  id: 'dojo-widener',
  name: 'Dojo Widener',
  kind: 'fx',
  color: '#4de3c1',
  desc: 'Makes a sound wide with one short delay.',
  params: [
    { id: 'width', name: 'Width', min: 0, max: 1, def: 0.5, unit: '%' },
    { id: 'time', name: 'Time', min: 1, max: 30, def: 12, unit: 'ms' },
  ],
  create(sampleRate, p) {
    const size = 4096, buf = new Float32Array(size);
    let w = 0;
    return {
      p,
      // inL, inR, outL, outR: Float32Array. n: samples. t: {bpm, beat, playing}
      process(inL, inR, outL, outR, n) {
        const d = Math.min(size - 1, Math.round(this.p.time * sampleRate / 1000));
        for (let i = 0; i < n; i++) {
          const mid = (inL[i] + inR[i]) * 0.5;
          buf[w] = mid;
          const side = buf[(w - d + size) % size] * this.p.width * 0.6;
          w = (w + 1) % size;
          outL[i] = inL[i] + side; // mono safe: side cancels when summed
          outR[i] = inR[i] - side;
        }
      },
    };
  },
});

// 2) An instrument.
registerDojoPlugin({
  id: 'dojo-toybox',
  name: 'Toy Box',
  kind: 'synth',
  color: '#ffd24d',
  desc: 'Small bell. Shows how a synth plug-in works.',
  params: [
    { id: 'ring', name: 'Ring', min: 0.1, max: 4, def: 1.2, unit: 's' },
    { id: 'bright', name: 'Bright', min: 0, max: 1, def: 0.5, unit: '%' },
  ],
  create(sampleRate, p) {
    const voices = new Map();
    return {
      noteOn(id, note, vel) { voices.set(id, { f: 440 * 2 ** ((note - 69) / 12), v: vel, t: 0, off: false, k: 1 }); },
      noteOff(id) { const v = voices.get(id); if (v) v.off = true; },
      panic() { voices.clear(); },
      set(k, v) { p[k] = v; },
      process(L, R, n) { // add into L and R
        for (const [id, v] of voices) {
          for (let i = 0; i < n; i++) {
            const t = v.t++ / sampleRate, env = Math.exp(-t * 5 / p.ring) * v.k;
            if (v.off) v.k *= 0.9995;
            const a = 2 * Math.PI * v.f * t;
            const s = Math.sin(a + Math.sin(a * 3.01) * p.bright * 3 * env) * env * v.v * 0.3;
            L[i] += s; R[i] += s;
          }
          if (Math.exp(-v.t / sampleRate * 5 / p.ring) * v.k < 0.0005) voices.delete(id);
        }
      },
    };
  },
});
