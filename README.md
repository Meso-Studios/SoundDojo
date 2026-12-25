# SoundDojo

Music studio for your phone. It runs in the browser. No install, no account, no server.
Songs and recordings stay on your device.

**Open the app:** see the GitHub Pages link of this repository. On a phone, use "Add to Home Screen".

![Song view, Vibro, mixer and WaveForge](docs/screens.png)

## What is inside

| Area | What you get |
|---|---|
| **Vibro** | Pick an instrument, hum, get a real performance. Also beatbox to drums. |
| **Song** | Tracks, clips, loops, markers, chord track, automation, takes, cycle, tempo and key |
| **Rack** | FL style step rack, plus mini piano rolls |
| **Notes** | Piano roll: velocity, scale lock, arp, chords, ghosts, tools |
| **Play** | Keyboard, 16 pads, chord strips, fretboard, arpeggiator, note repeat |
| **Mixer** | Inserts, sends, buses, side-chain, meters, LUFS, auto mix, mastering helper |
| **Loop grid** | Scenes and cells, master FX pad, jam recording |
| **Band** | Drummer, bass, keys, guitar and strings that follow the chords |
| **SP-404** | 160 pads, two FX buses, resampling, MIDI link and SD card export |
| **Sounds** | 57 sampled instruments, 7 drum kits, loops, packs to download, packs to upload |
| **Simple mode** | Big cards and few buttons, for beginners |

### Vibro, step by step

1. Pitch track with pYIN and a Viterbi search, so octave jumps do not happen.
2. A note model (HMM) finds note starts and ends, also when notes slide together.
3. The key is found from the notes. Your own tuning is found too, so humming a bit flat is fine.
4. Your slides, vibrato and loudness move onto the instrument. How much depends on the instrument: a violin slides, a piano does not.
5. Timing moves to the grid only as much as you ask.

Repeated notes with no gap merge into one long note. Hum "da da da" to split them.

### Plug-ins

| SoundDojo | Same kind of tool as |
|---|---|
| WaveForge | Serum |
| U-GFX Grid | step grid multi effect (Effectrix style) |
| TimeBend | Gross Beat |
| SixOp | Sytrus |
| Harmonia | Harmor |
| MaxForge | Maximus |
| VocalDojo | Auto-Tune, NewTone |
| DojoEQ | Parametric EQ 2 |
| Chop Shop | Slicex |
| Dojo Library | FLEX |

And more: StringLab, SubZero 808, TriOsc, Drum Rack, Sampler, Temple Verb, Echo Dojo, Dusty, RoboDojo and others.

## Files you can load

- Audio: WAV, MP3, FLAC, OGG, M4A
- Sound packs: ZIP or many files. File names like `kick` and `snare` make a drum kit
- SoundFont: `.sf2`
- Vital presets: `.vital`
- Wavetables: `.wav`, also Serum format
- MIDI: `.mid`
- FL Studio: `.flp` and `.fsc`. Tempo, notes and pattern places only. Plug-in sounds, samples, automation and mixer do not come over
- Dojo plug-ins: `.js`

**Windows and Mac plug-ins (`.dll`, `.vst3`, `.component`) can not run in a browser.** SoundDojo shows the closest built-in one.

## Make a plug-in

See [`plugins/dojo-widener.js`](plugins/dojo-widener.js). It has one effect and one instrument.

```js
registerDojoPlugin({
  id: 'my-gain', name: 'My Gain', kind: 'fx', // or 'synth'
  params: [{ id: 'g', name: 'Gain', min: 0, max: 2, def: 1 }],
  create(sampleRate, p) {
    return {
      p,
      process(inL, inR, outL, outR, n, t) { // t: { bpm, beat, playing }
        for (let i = 0; i < n; i++) { outL[i] = inL[i] * this.p.g; outR[i] = inR[i] * this.p.g; }
      },
    };
  },
});
```

An instrument has `noteOn(id, note, vel)`, `noteOff(id)`, `set(k, v)`, `panic()` and `process(L, R, n)`.
Plug-ins run in the audio thread. They can not touch the page. Load only plug-ins you trust.

## SP-404MK2

- **USB MIDI:** pads play both ways, MIDI Mode A and B, Ctrl knobs (CC 16, 17, 18), effect on/off (CC 19), clock, start and stop. Needs a browser with Web MIDI: Chrome, Edge or Firefox. Safari on iPhone and iPad has none.
- **SD card:** pads or stems as 48 kHz, 16-bit WAV in a ZIP. Copy to the card's `IMPORT` folder.

This was built from the public MIDI documents. It was not tested on a real SP-404MK2.

## Run it yourself

No build step. Serve the folder:

```bash
python3 -m http.server 8000
```

The mic and offline mode need `https` or `localhost`.

## Credits

- [VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE) by Versilian Studios, CC0
- [VCSL](https://github.com/sgossner/VCSL) by Versilian Studios, CC0
- [FluidR3 GM](https://github.com/gleitz/midi-js-soundfonts) by Frank Wen, MP3 version by Benjamin Gleitzman, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Changed: trimmed, tuned, looped, leveled
- Saira by Omnibus-Type, SIL Open Font License, see `fonts/LICENSE-Saira.txt`

Synthetic drum kits were made for this app. `tools/` has the scripts that built the sounds.

SoundDojo is not made by, or linked to, Apple, Image-Line, Xfer Records, Antares or Roland. Their names only say what kind of tool something is.
