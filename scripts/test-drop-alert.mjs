// Usage: npm run test:drop-alert
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  SAMPLE_RATE,
  MARKER_FREQS,
  generateSignatureWav,
  createToneDetector,
} = require('../main/src/drop-alert/drop-sound.cjs');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok - ' + name);
}

const wav = generateSignatureWav();
const wavPcm = wav.subarray(44);

test('generated WAV has valid 48kHz 16-bit mono PCM header and deterministic bytes', () => {
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), SAMPLE_RATE);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(40), wavPcm.length);
  assert.deepEqual(wav, generateSignatureWav());
});

test('detects signature WAV within 100 ms and fires once', () => {
  const hits = [];
  const det = createToneDetector({ onDetected: (info) => hits.push(info) });
  det.pushPcm(wavPcm);
  assert.equal(hits.length, 1);
  assert.ok(hits[0].latencyMs <= 100, `expected <= 100ms, got ${hits[0].latencyMs}ms`);
});

test('detects signature WAV mixed with loud broadband game noise', () => {
  const mixed = Buffer.alloc(wavPcm.length);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  for (let i = 0; i < wavPcm.length; i += 2) {
    const s = wavPcm.readInt16LE(i) / 32768 + rand() * 0.25;
    mixed.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), i);
  }
  const hits = [];
  const det = createToneDetector({ onDetected: (info) => hits.push(info) });
  det.pushPcm(mixed);
  assert.equal(hits.length, 1);
});

test('zero false positives on silence, white noise, low SFX, and single-tone sweeps', () => {
  const hits = [];
  const det = createToneDetector({ onDetected: (info) => hits.push(info) });

  // 1 second silence
  det.pushPcm(Buffer.alloc(SAMPLE_RATE * 2));

  // 1 second white noise
  const noise = Buffer.alloc(SAMPLE_RATE * 2);
  let seed = 42;
  for (let i = 0; i < noise.length; i += 2) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    noise.writeInt16LE(Math.round(((seed / 0xffffffff) * 2 - 1) * 16000), i);
  }
  det.pushPcm(noise);

  // Single tones: 440Hz, 4000Hz, and ONLY one of the two marker frequencies
  for (const freq of [440, 4000, MARKER_FREQS[0], MARKER_FREQS[1]]) {
    const tone = Buffer.alloc(Math.round(SAMPLE_RATE * 0.3) * 2);
    for (let i = 0; i < tone.length / 2; i++) {
      tone.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / SAMPLE_RATE) * 16000), i * 2);
    }
    det.pushPcm(tone);
  }

  assert.equal(hits.length, 0);
});

test('cooldown suppresses duplicate hits and allows trigger after cooldown expires', () => {
  let clock = 1000;
  const hits = [];
  const det = createToneDetector({ cooldownMs: 2500, now: () => clock, onDetected: (info) => hits.push(info) });
  det.pushPcm(wavPcm);
  clock += 500;
  det.pushPcm(wavPcm);
  assert.equal(hits.length, 1);
  clock += 2600;
  det.pushPcm(wavPcm);
  assert.equal(hits.length, 2);
});

test('handles fragmented odd-byte streaming PCM chunks', () => {
  const hits = [];
  const det = createToneDetector({ onDetected: (info) => hits.push(info) });
  for (let off = 0; off < wavPcm.length; off += 333) {
    det.pushPcm(wavPcm.subarray(off, Math.min(wavPcm.length, off + 333)));
  }
  assert.equal(hits.length, 1);
});

test('detects native PoE 2 Divine bell (164 Hz onset + 526 Hz sustain) without filter changes', () => {
  const hits = [];
  const onsetSamples = Math.round(SAMPLE_RATE * 0.25);
  const bellSamples = Math.round(SAMPLE_RATE * 0.35);
  const buf = Buffer.alloc((onsetSamples + bellSamples) * 2);
  for (let i = 0; i < onsetSamples; i++) {
    const s = 0.05 * Math.sin((2 * Math.PI * 164 * i) / SAMPLE_RATE);
    buf.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  for (let i = 0; i < bellSamples; i++) {
    const s = 0.04 * Math.sin((2 * Math.PI * 526 * i) / SAMPLE_RATE);
    buf.writeInt16LE(Math.round(s * 32767), (onsetSamples + i) * 2);
  }
  const det = createToneDetector({ onDetected: (info) => hits.push(info) });
  det.pushPcm(buf);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].kind, 'divine-bell');
});

console.log(`\ndrop-alert: ${passed} testes OK`);
