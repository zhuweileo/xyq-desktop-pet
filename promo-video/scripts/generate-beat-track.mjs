import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, unlinkSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROMO_DIR = resolve(__dirname, '..');
const REPO_ROOT = resolve(PROMO_DIR, '..');
const CUES = JSON.parse(readFileSync(join(PROMO_DIR, 'src/beatCues.json'), 'utf8'));

const SR = 48000;
const DURATION_SEC = CUES.totalFrames / CUES.fps; // 44.00s @ 60fps
const TOTAL_SAMPLES = Math.floor(SR * DURATION_SEC);
const BPM = CUES.bpm; // 120 BPM
const BEAT_SEC = 60 / BPM; // 0.500s
const BAR_SEC = BEAT_SEC * 4; // 2.000s
const FPS = CUES.fps; // 60

// Deterministic PRNG so percussion & ambient textures are 100% reproducible
function createRng(seed = 20261208) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}
const rand = createRng();

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// Decode real mechanical switch MP3 from repo into mono 48kHz Float32Array
function decodeRepoSample(sampleName) {
  const filePath = join(REPO_ROOT, 'src/assets/audio/typing', `${sampleName}.mp3`);
  const raw = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', filePath, '-f', 'f32le', '-ac', '1', '-ar', String(SR), 'pipe:1'],
    { maxBuffer: 10 * 1024 * 1024 },
  );
  const floats = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  // Trim leading near-silence (< 0.01) up to 40ms so transients hit on exact frame
  let startIdx = 0;
  const maxScan = Math.min(floats.length, Math.floor(SR * 0.04));
  while (startIdx < maxScan && Math.abs(floats[startIdx]) < 0.012) {
    startIdx++;
  }
  return floats.subarray(startIdx);
}

const sampleNames = ['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'space0', 'enter', 'mouse_down0'];
const SAMPLES = Object.fromEntries(sampleNames.map((n) => [n, decodeRepoSample(n)]));

const bufL = new Float64Array(TOTAL_SAMPLES);
const bufR = new Float64Array(TOTAL_SAMPLES);

function addSample(startSec, sampleData, gain = 1.0, pan = 0.0) {
  const startIdx = Math.round(startSec * SR);
  if (startIdx < 0 || startIdx >= TOTAL_SAMPLES) return;
  const panAngle = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4;
  const gL = gain * Math.cos(panAngle);
  const gR = gain * Math.sin(panAngle);
  const len = Math.min(sampleData.length, TOTAL_SAMPLES - startIdx);
  for (let i = 0; i < len; i++) {
    const fade = i > len - 120 ? (len - i) / 120 : 1;
    const s = sampleData[i] * fade;
    bufL[startIdx + i] += s * gL;
    bufR[startIdx + i] += s * gR;
  }
}

// Punchy 808/Tech-House Kick
function addKick(startSec, gain = 0.92, punch = 1.0) {
  const dur = 0.34;
  const n = Math.floor(dur * SR);
  const startIdx = Math.round(startSec * SR);
  let phase = 0;
  for (let i = 0; i < n && startIdx + i < TOTAL_SAMPLES; i++) {
    const t = i / SR;
    const freq = 42 + 115 * Math.exp(-t / 0.026) * punch;
    phase += (2 * Math.PI * freq) / SR;
    const bodyEnv = Math.exp(-t / 0.105) * (1 - Math.exp(-t / 0.0018));
    const click = Math.sin(2 * Math.PI * 2400 * t) * Math.exp(-t / 0.0035) * 0.28 * punch;
    const val = Math.tanh((Math.sin(phase) * 1.35 * bodyEnv + click)) * gain;
    bufL[startIdx + i] += val;
    bufR[startIdx + i] += val;
  }
}

// Crisp layered clap/snare
function addClap(startSec, gain = 0.55) {
  const dur = 0.24;
  const n = Math.floor(dur * SR);
  const startIdx = Math.round(startSec * SR);
  let lp = 0;
  let hp = 0;
  let prev = 0;
  for (let i = 0; i < n && startIdx + i < TOTAL_SAMPLES; i++) {
    const t = i / SR;
    const white = rand() * 2 - 1;
    // Bandpass-ish noise shaping
    lp += (white - lp) * 0.38;
    hp = 0.86 * (hp + lp - prev);
    prev = lp;
    const bursts =
      Math.exp(-Math.abs(t - 0.0) / 0.004) +
      Math.exp(-Math.abs(t - 0.009) / 0.004) * 0.85 +
      Math.exp(-Math.abs(t - 0.019) / 0.005) * 0.72 +
      Math.exp(-Math.max(0, t - 0.020) / 0.045) * 0.65;
    const snap = Math.sin(2 * Math.PI * 195 * t) * Math.exp(-t / 0.032) * 0.42;
    const stereoDiff = (rand() * 2 - 1) * 0.18 * bursts;
    bufL[startIdx + i] += (hp * bursts * 0.46 + snap + stereoDiff) * gain;
    bufR[startIdx + i] += (hp * bursts * 0.46 + snap - stereoDiff) * gain;
  }
}

// Crisp hi-hat (closed or open)
function addHat(startSec, gain = 0.22, open = false, pan = 0.12) {
  const dur = open ? 0.26 : 0.065;
  const n = Math.floor(dur * SR);
  const startIdx = Math.round(startSec * SR);
  let hp1 = 0;
  let hp2 = 0;
  let prev1 = 0;
  let prev2 = 0;
  const decay = open ? 0.075 : 0.014;
  const panL = 1 - Math.max(0, pan) * 0.35;
  const panR = 1 + Math.min(0, pan) * 0.35;
  for (let i = 0; i < n && startIdx + i < TOTAL_SAMPLES; i++) {
    const t = i / SR;
    const nse = rand() * 2 - 1;
    // Metallic partials + white noise
    const metal =
      Math.sin(2 * Math.PI * 6320 * t) * 0.25 +
      Math.sin(2 * Math.PI * 8490 * t) * 0.25 +
      Math.sin(2 * Math.PI * 10720 * t) * 0.25;
    const raw = nse * 0.75 + metal;
    hp1 = 0.55 * (hp1 + raw - prev1);
    prev1 = raw;
    hp2 = 0.55 * (hp2 + hp1 - prev2);
    prev2 = hp1;
    const env = Math.exp(-t / decay) * (1 - Math.exp(-t / 0.0008));
    const s = hp2 * env * gain;
    bufL[startIdx + i] += s * panL;
    bufR[startIdx + i] += s * panR;
  }
}

// Filtered sidechained bass note
function addBassNote(startSec, durSec, midi, gain = 0.42, sidechainBeats = true) {
  const n = Math.floor(durSec * SR);
  const startIdx = Math.round(startSec * SR);
  const freq = midiToHz(midi);
  let phase1 = 0;
  let phase2 = 0;
  let lp = 0;
  for (let i = 0; i < n && startIdx + i < TOTAL_SAMPLES; i++) {
    const t = i / SR;
    const absSec = startSec + t;
    phase1 = (phase1 + freq / SR) % 1;
    phase2 = (phase2 + (freq * 2) / SR) % 1;
    const sub = Math.sin(2 * Math.PI * phase1);
    const saw = phase1 * 2 - 1;
    const sawOct = phase2 * 2 - 1;
    const raw = sub * 0.62 + saw * 0.28 + sawOct * 0.14;
    // Warm envelope-modulated lowpass
    const env =
      Math.min(1, t / 0.008) *
      Math.min(1, (durSec - t) / 0.018);
    const beatPos = (absSec % BEAT_SEC) / BEAT_SEC;
    const sidechain = sidechainBeats ? 0.24 + 0.76 * (1 - Math.exp(-beatPos / 0.22)) : 1.0;
    const cutoff = 0.045 + 0.08 * Math.exp(-t / 0.25);
    lp += (raw - lp) * cutoff;
    const out = Math.tanh(lp * 1.4) * env * sidechain * gain;
    bufL[startIdx + i] += out;
    bufR[startIdx + i] += out;
  }
}

// Lush detuned stereo supersaw/triangle chord stab or pad
function addChord(startSec, durSec, midis, gain = 0.26, attackSec = 0.012, brightness = 0.25, sidechain = true) {
  const n = Math.floor(durSec * SR);
  const startIdx = Math.round(startSec * SR);
  const detunes = [-0.007, -0.0025, 0.0025, 0.007];
  const phases = midis.map(() => detunes.map(() => rand()));
  let lpL = 0;
  let lpR = 0;
  for (let i = 0; i < n && startIdx + i < TOTAL_SAMPLES; i++) {
    const t = i / SR;
    const absSec = startSec + t;
    const att = Math.min(1, t / attackSec);
    const rel = Math.min(1, (durSec - t) / 0.09);
    const decay = Math.exp(-t / Math.max(0.25, durSec * 0.68));
    const beatPos = (absSec % BEAT_SEC) / BEAT_SEC;
    const sc = sidechain ? 0.35 + 0.65 * (1 - Math.exp(-beatPos / 0.24)) : 1.0;

    let sumL = 0;
    let sumR = 0;
    for (let m = 0; m < midis.length; m++) {
      const f = midiToHz(midis[m]);
      for (let d = 0; d < detunes.length; d++) {
        const df = f * (1 + detunes[d]);
        phases[m][d] = (phases[m][d] + df / SR) % 1;
        const p = phases[m][d];
        const osc = (p * 2 - 1) * 0.55 + Math.sin(2 * Math.PI * p) * 0.45;
        if (d % 2 === 0) sumL += osc;
        else sumR += osc;
      }
    }
    const norm = 1 / (midis.length * 2);
    sumL *= norm;
    sumR *= norm;
    const coeff = 0.04 + brightness * Math.exp(-t / 0.45);
    lpL += (sumL - lpL) * coeff;
    lpR += (sumR - lpR) * coeff;
    const env = att * rel * (0.45 + 0.55 * decay) * sc * gain;
    bufL[startIdx + i] += lpL * env;
    bufR[startIdx + i] += lpR * env;
  }
}

// Glassy Apple-style FM bell / marimba pluck with stereo ping-pong echo
function addPluck(startSec, midi, gain = 0.22, pan = 0.0, withDelay = true) {
  const hits = withDelay
    ? [
        { delay: 0, amp: 1.0, p: pan },
        { delay: BEAT_SEC * 0.75, amp: 0.38, p: -Math.sign(pan || 0.4) * 0.55 },
        { delay: BEAT_SEC * 1.5, amp: 0.16, p: Math.sign(pan || 0.4) * 0.55 },
      ]
    : [{ delay: 0, amp: 1.0, p: pan }];

  const f = midiToHz(midi);
  for (const h of hits) {
    const t0 = startSec + h.delay;
    if (t0 >= DURATION_SEC) continue;
    const startIdx = Math.round(t0 * SR);
    const n = Math.min(Math.floor(0.38 * SR), TOTAL_SAMPLES - startIdx);
    const pAngle = ((h.p + 1) * Math.PI) / 4;
    const gL = gain * h.amp * Math.cos(pAngle);
    const gR = gain * h.amp * Math.sin(pAngle);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const fm = Math.sin(2 * Math.PI * f * 2 * t) * 1.8 * Math.exp(-t / 0.025);
      const tone =
        Math.sin(2 * Math.PI * f * t + fm) * 0.78 +
        Math.sin(2 * Math.PI * f * 3 * t) * 0.14 * Math.exp(-t / 0.02);
      const env = Math.exp(-t / 0.11) * (1 - Math.exp(-t / 0.0015));
      const v = tone * env;
      bufL[startIdx + i] += v * gL;
      bufR[startIdx + i] += v * gR;
    }
  }
}

// Tension noise + pitch riser leading to exact dropSec
function addRiser(startSec, dropSec, gain = 0.36) {
  const dur = dropSec - startSec;
  const n = Math.floor(dur * SR);
  const startIdx = Math.round(startSec * SR);
  let lp = 0;
  let hp = 0;
  let prev = 0;
  let phase = 0;
  for (let i = 0; i < n && startIdx + i < TOTAL_SAMPLES; i++) {
    const prog = i / n;
    const env = Math.pow(prog, 2.2) * (i > n - 240 ? (n - i) / 240 : 1);
    const white = rand() * 2 - 1;
    const cutoff = 0.03 + 0.55 * prog;
    lp += (white - lp) * cutoff;
    hp = 0.78 * (hp + lp - prev);
    prev = lp;
    const freq = 140 * Math.pow(8, prog);
    phase += (2 * Math.PI * freq) / SR;
    const sweepTone = Math.sin(phase) * 0.32;
    const widen = (rand() * 2 - 1) * 0.15 * prog;
    bufL[startIdx + i] += (hp * 0.52 + sweepTone + widen) * env * gain;
    bufR[startIdx + i] += (hp * 0.52 + sweepTone - widen) * env * gain;
  }
}

// Sub impact boom on major drops
function addImpact(startSec, gain = 0.55) {
  const dur = 1.1;
  const n = Math.floor(dur * SR);
  const startIdx = Math.round(startSec * SR);
  let phase = 0;
  let lp = 0;
  for (let i = 0; i < n && startIdx + i < TOTAL_SAMPLES; i++) {
    const t = i / SR;
    const freq = 38 + 52 * Math.exp(-t / 0.12);
    phase += (2 * Math.PI * freq) / SR;
    const sub = Math.sin(phase) * Math.exp(-t / 0.42);
    const air = (rand() * 2 - 1);
    lp += (air - lp) * 0.12;
    const burst = lp * Math.exp(-t / 0.25) * 0.35;
    const val = (sub + burst) * (1 - Math.exp(-t / 0.002)) * gain;
    bufL[startIdx + i] += val;
    bufR[startIdx + i] += val;
  }
}

// Harmony progression: Fm9 -> DbMaj7 -> AbMaj7 -> Eb6/9
const PROG = [
  { bass: 29, chord: [53, 56, 60, 63, 67], arp: [65, 68, 72, 75, 79, 75, 72, 68] }, // Fm9 (F1=43.65Hz)
  { bass: 37, chord: [49, 53, 56, 60, 65], arp: [61, 65, 68, 72, 77, 72, 68, 65] }, // DbMaj7
  { bass: 32, chord: [56, 60, 63, 67, 72], arp: [68, 72, 75, 79, 80, 79, 75, 72] }, // AbMaj7
  { bass: 39, chord: [51, 55, 58, 60, 65], arp: [63, 67, 70, 72, 77, 72, 70, 67] }, // Eb6/9
];

// --- 1. ACT 1 HOOK (Bars 1-2: 0.0s - 4.0s) ---
// Minimalist sub clock pulse + snappy hi-hat ticks + rising tension into Drop 1
for (let b = 0; b < 4; b++) {
  addKick(b * BEAT_SEC, 0.55, 0.7);
  addHat(b * BEAT_SEC + BEAT_SEC * 0.5, 0.16, false, 0.2);
}
addBassNote(0.0, 2.0, PROG[0].bass, 0.24, false);
addBassNote(2.0, 2.0, PROG[3].bass, 0.28, false);
// Snare acceleration build from 3.0s -> 4.0s
for (let s = 0; s < 8; s++) {
  const t = 3.0 + s * 0.125;
  addClap(t, 0.2 + s * 0.06);
}
addRiser(2.8, 4.0, 0.42);

// --- 2. MAIN ELECTRONIC GROOVE (Bars 3-20: 4.0s - 40.0s) ---
for (let bar = 2; bar < 20; bar++) {
  const tBar = bar * BAR_SEC;
  const chordIdx = (bar - 2) % PROG.length;
  const harm = PROG[chordIdx];
  const isAct2RealDemo = bar >= 3 && bar <= 9; // frames 360..1200 (6.0s..20.0s) real desktop demo
  const isAct3Stab = bar === 12; // frames 1440..1560 (24.0s..26.0s) -> montage staccato!
  const isAct5Breakdown = bar === 16; // frames 1920..2040 (32.0s..34.0s) -> clean breakdown
  const isAct5Build = bar === 17; // frames 2040..2160 (34.0s..36.0s) -> build into climax
  const isClimax = bar === 18 || bar === 19; // frames 2160..2400 (36.0s..40.0s) -> Act 6 Bento Climax

  // Kick drum
  for (let beat = 0; beat < 4; beat++) {
    const tBeat = tBar + beat * BEAT_SEC;
    if (isAct5Breakdown && beat % 2 === 1) continue;
    const kickGain = isClimax ? 0.98 : isAct5Breakdown ? 0.65 : isAct2RealDemo ? 0.76 : 0.88;
    addKick(tBeat, kickGain, isClimax ? 1.1 : 1.0);
  }

  // Clap on 2 & 4
  if (!isAct5Breakdown) {
    const clapGain = isClimax ? 0.64 : isAct2RealDemo ? 0.42 : 0.52;
    addClap(tBar + 1 * BEAT_SEC, clapGain);
    addClap(tBar + 3 * BEAT_SEC, clapGain);
  }

  // 16th-note Hi-hat groove
  const step16 = BEAT_SEC / 4;
  for (let s = 0; s < 16; s++) {
    if (isAct5Breakdown && s % 2 === 1) continue;
    const tStep = tBar + s * step16;
    const isOffbeat8 = s % 4 === 2;
    const isLastOpen = s === 14 && (isClimax || bar % 2 === 1);
    const hatGain = isLastOpen ? 0.24 : isOffbeat8 ? 0.21 : s % 2 === 0 ? 0.13 : 0.08;
    const hatScale = isClimax ? 1.15 : isAct2RealDemo ? 0.85 : 1.0;
    addHat(tStep, hatGain * hatScale, isLastOpen, (s % 4 - 1.5) * 0.22);
  }

  // Sidechained bassline (syncopated rhythmic bounce)
  if (!isAct5Breakdown) {
    const bassScale = isAct2RealDemo ? 0.86 : 1.0;
    addBassNote(tBar, BEAT_SEC * 1.5, harm.bass, (isClimax ? 0.48 : 0.40) * bassScale, true);
    addBassNote(tBar + BEAT_SEC * 1.5, BEAT_SEC * 1.25, harm.bass, (isClimax ? 0.45 : 0.37) * bassScale, true);
    addBassNote(tBar + BEAT_SEC * 2.75, BEAT_SEC * 0.75, harm.bass + 12, (isClimax ? 0.42 : 0.34) * bassScale, true);
    addBassNote(tBar + BEAT_SEC * 3.5, BEAT_SEC * 0.5, harm.bass + 7, (isClimax ? 0.40 : 0.32) * bassScale, true);
  } else {
    addBassNote(tBar, BAR_SEC, harm.bass, 0.32, false);
  }

  // Harmonic chords
  if (isAct3Stab) {
    // Half-beat staccato stabs in sync with the 6-expression strobe montage (starts at 24.5s = f1470)
    addChord(tBar, BEAT_SEC * 0.95, harm.chord, 0.25, 0.008, 0.35, true);
    for (let k = 0; k < 4; k++) {
      addChord(tBar + 1.0 + k * 0.25, 0.18, harm.chord, 0.30, 0.004, 0.48, false);
    }
  } else if (isClimax) {
    // Big wide rhythmic chord pulses
    addChord(tBar, BEAT_SEC * 1.5, harm.chord, 0.28, 0.01, 0.42, true);
    addChord(tBar + BEAT_SEC * 1.5, BEAT_SEC * 1.5, harm.chord, 0.26, 0.01, 0.40, true);
    addChord(tBar + BEAT_SEC * 3.0, BEAT_SEC * 1.0, harm.chord, 0.24, 0.01, 0.38, true);
  } else {
    addChord(
      tBar,
      BAR_SEC,
      harm.chord,
      isAct5Breakdown || isAct2RealDemo ? 0.20 : 0.23,
      0.02,
      isAct5Breakdown ? 0.18 : isAct2RealDemo ? 0.22 : 0.28,
      !isAct5Breakdown,
    );
  }

  // Sparkling Apple-style Pluck Arpeggio (8th notes)
  const eighth = BEAT_SEC / 2;
  for (let i = 0; i < 8; i++) {
    const note = harm.arp[i % harm.arp.length] + (isClimax ? 12 : 0);
    const pan = ((i % 4) - 1.5) * 0.35;
    const pluckGain = isClimax ? 0.22 : isAct5Breakdown ? 0.18 : isAct2RealDemo ? 0.12 : 0.15;
    addPluck(tBar + i * eighth, note, pluckGain, pan, i % 2 === 0);
  }

  // Act 5 -> Act 6 Snare Build & Riser
  if (isAct5Build) {
    for (let s = 0; s < 8; s++) {
      addClap(tBar + 1.0 + s * 0.125, 0.24 + s * 0.055);
    }
    addRiser(tBar + 0.75, tBar + 2.0, 0.48);
  }
}

// Major Drop Impacts & Transition Whooshes
addImpact(4.0, 0.62); // Act 2 drop
addPluck(12.6, 79, 0.24, -0.3, true); // Bright sparkle when 剑侠客 live-switches to 骨精灵
addPluck(12.6, 84, 0.22, 0.3, true);
addRiser(19.2, 20.0, 0.36);
addImpact(20.0, 0.52); // Act 3 hero drop
addRiser(25.2, 26.0, 0.35);
addImpact(26.0, 0.52); // Act 4 peripheral drop
addImpact(36.0, 0.70); // Act 6 Bento Climax drop!
addRiser(39.3, 40.0, 0.34);

// --- 3. ACT 7 FINALE (Bars 21-22: 40.0s - 44.0s) ---
addImpact(40.0, 0.56);
addChord(40.0, 2.5, PROG[0].chord, 0.25, 0.02, 0.24, false);
addBassNote(40.0, 2.4, PROG[0].bass, 0.32, false);
// Final shimmering resolve chime at 43.0s (exact frame 2580!) synced to final Enter keyclick
addPluck(43.0, 77, 0.24, -0.25, true); // F5
addPluck(43.0, 84, 0.20, 0.25, true);  // C6
addChord(43.0, 0.95, [65, 68, 72, 79], 0.16, 0.015, 0.26, false);

// --- 4. REAL MECHANICAL KEYBOARD / MOUSE CUES FROM beatCues.json ---
for (const cue of CUES.keystrokeCues) {
  const sec = cue.frame / FPS;
  const smp = SAMPLES[cue.sample] ?? SAMPLES.k0;
  const pan = cue.hand === 'left' ? -0.32 : 0.32;
  addSample(sec, smp, cue.gain ?? 0.9, pan);
}

// Smooth end fade out (last 180ms)
const fadeSamples = Math.floor(SR * 0.18);
for (let i = 0; i < fadeSamples; i++) {
  const mult = (fadeSamples - i) / fadeSamples;
  const idx = TOTAL_SAMPLES - fadeSamples + i;
  bufL[idx] *= mult;
  bufR[idx] *= mult;
}

// Soft peak protection before writing 24-bit stereo WAV
let maxAbs = 0;
for (let i = 0; i < TOTAL_SAMPLES; i++) {
  const aL = Math.abs(bufL[i]);
  const aR = Math.abs(bufR[i]);
  if (aL > maxAbs) maxAbs = aL;
  if (aR > maxAbs) maxAbs = aR;
}
const preNorm = maxAbs > 0.92 ? 0.92 / maxAbs : 1.0;

// Write standard 16-bit PCM WAV to temp path, then master to MP3 via ffmpeg
const outDir = join(PROMO_DIR, 'public/audio');
mkdirSync(outDir, { recursive: true });
const tmpWav = join(outDir, '.soundtrack-raw.wav');
const outMp3 = join(outDir, 'soundtrack.mp3');

const dataBytes = TOTAL_SAMPLES * 4; // 2ch * 2 bytes
const wavBuf = Buffer.allocUnsafe(44 + dataBytes);
wavBuf.write('RIFF', 0);
wavBuf.writeUInt32LE(36 + dataBytes, 4);
wavBuf.write('WAVE', 8);
wavBuf.write('fmt ', 12);
wavBuf.writeUInt32LE(16, 16);
wavBuf.writeUInt16LE(1, 20); // PCM
wavBuf.writeUInt16LE(2, 22); // stereo
wavBuf.writeUInt32LE(SR, 24);
wavBuf.writeUInt32LE(SR * 4, 28);
wavBuf.writeUInt16LE(4, 32);
wavBuf.writeUInt16LE(16, 34);
wavBuf.write('data', 36);
wavBuf.writeUInt32LE(dataBytes, 40);

let offset = 44;
for (let i = 0; i < TOTAL_SAMPLES; i++) {
  const sL = Math.max(-1, Math.min(1, Math.tanh(bufL[i] * preNorm)));
  const sR = Math.max(-1, Math.min(1, Math.tanh(bufR[i] * preNorm)));
  wavBuf.writeInt16LE(Math.round(sL * 32767), offset);
  wavBuf.writeInt16LE(Math.round(sR * 32767), offset + 2);
  offset += 4;
}
writeFileSync(tmpWav, wavBuf);

execFileSync(
  'ffmpeg',
  [
    '-y',
    '-i',
    tmpWav,
    '-af',
    'highpass=f=28,equalizer=f=58:t=q:w=1.2:g=2.5,equalizer=f=260:t=q:w=1.0:g=-1.8,equalizer=f=9500:t=q:w=0.8:g=2.2,acompressor=threshold=-14dB:ratio=2.8:attack=8:release=75,alimiter=limit=0.92,loudnorm=I=-14:TP=-1.0:LRA=7',
    '-c:a',
    'libmp3lame',
    '-b:a',
    '320k',
    '-ar',
    String(SR),
    '-ac',
    '2',
    outMp3,
  ],
  { stdio: 'inherit' },
);

unlinkSync(tmpWav);
console.log(`Generated beat-synced soundtrack: ${outMp3} (${DURATION_SEC.toFixed(2)}s @ ${BPM} BPM)`);
