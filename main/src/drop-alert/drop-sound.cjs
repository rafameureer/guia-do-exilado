'use strict';
// Deterministic signature WAV generator + Goertzel dual-tone detector for Visual Drop Alerts.
// Zero game memory reads, zero screen capture — pure PCM frequency detection.

const SOUND_FILENAME = 'GuiaDoExiladoDivine.wav';
const SAMPLE_RATE = 48000;
const DURATION_MS = 280;
const MARKER_MS = 220;
const MARKER_FREQS = [18450, 19650];
const GUARD_FREQS = [17200, 19050, 20800];
const TINK_FREQS = [1318.51, 2637.02, 3951.07]; // E6, E7, B7 chime

// Native PoE 2 PlayAlertSound 6 (NeverSink Divine / Mirror / T0) acoustic fingerprint
// calibrated from live Proton + FMOD + PipeWire capture:
// deep 164 Hz resonant thump followed by a sustained (~600 ms) ultra-narrow 526 Hz (C5) bell.
const BELL_FREQ = 526;
const BELL_GUARDS = [460, 592];
const BELL_ONSET_FREQ = 164;

function buildWavHeader(dataBytes, sampleRate = SAMPLE_RATE) {
  const buf = Buffer.alloc(44);
  buf.write('RIFF', 0, 4, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 4, 'ascii');
  buf.write('fmt ', 12, 4, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate (16-bit mono)
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36, 4, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

/** Generate a deterministic 48kHz 16-bit mono WAV combining a pleasant tink + ultrasonic dual-tone marker. */
function generateSignatureWav() {
  const totalSamples = Math.round((SAMPLE_RATE * DURATION_MS) / 1000);
  const markerSamples = Math.round((SAMPLE_RATE * MARKER_MS) / 1000);
  const pcm = Buffer.alloc(totalSamples * 2);

  for (let i = 0; i < totalSamples; i++) {
    const t = i / SAMPLE_RATE;

    // Pleasant audible "tink" chime with fast attack and exponential decay.
    const attack = Math.min(1, i / 140);
    const decay = Math.exp(-t * 14);
    const tink =
      attack *
      decay *
      (0.28 * Math.sin(2 * Math.PI * TINK_FREQS[0] * t) +
        0.18 * Math.sin(2 * Math.PI * TINK_FREQS[1] * t) +
        0.10 * Math.sin(2 * Math.PI * TINK_FREQS[2] * t));

    // Dual-tone high-frequency signature (18.45 kHz + 19.65 kHz) with smooth 5 ms ramp.
    let marker = 0;
    if (i < markerSamples) {
      const rampIn = Math.min(1, i / 240);
      const rampOut = Math.min(1, (markerSamples - i) / 240);
      const env = rampIn * rampOut;
      marker =
        env *
        0.22 *
        (Math.sin(2 * Math.PI * MARKER_FREQS[0] * t) + Math.sin(2 * Math.PI * MARKER_FREQS[1] * t));
    }

    const sample = Math.max(-1, Math.min(1, tink + marker));
    pcm.writeInt16LE(Math.round(sample * 32767), i * 2);
  }

  return Buffer.concat([buildWavHeader(pcm.length, SAMPLE_RATE), pcm]);
}

function goertzelPower(samples, offset, count, freq, sampleRate, hann = false) {
  const omega = (2 * Math.PI * freq) / sampleRate;
  const coeff = 2 * Math.cos(omega);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < count; i++) {
    let x = samples[offset + i];
    if (hann) x *= 0.5 * (1 - Math.cos((2 * Math.PI * i) / (count - 1)));
    s0 = x + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return power / (count * count);
}

/**
 * Real-time Goertzel detector over streaming 16-bit LE mono PCM chunks.
 * Detects BOTH:
 *  1) Native PoE 2 PlayAlertSound 6 (NeverSink Divine/T0) — sustained narrowband 526 Hz bell
 *     (requires 4+ consecutive 42ms frames with high peak-to-neighbor ratio, boosted by 164 Hz onset).
 *  2) Optional ultrasonic dual-tone CustomAlertSound marker (18.45 kHz + 19.65 kHz).
 */
function createToneDetector({
  sampleRate = SAMPLE_RATE,
  frameSize = 1024,
  cooldownMs = 2500,
  confirmFrames = 2,
  minPower = 1e-5,
  minRatio = 6,
  bellMinPower = 3e-7,
  bellMinRatio = 25,
  bellConfirmFrames = 4,
  now = () => Date.now(),
  onDetected = () => {},
} = {}) {
  const ring = new Float32Array(frameSize);
  const bellRing = new Float32Array(frameSize * 2);
  let ringPos = 0;
  let bellPos = 0;
  let leftoverByte = null;
  let streak = 0;
  let bellStreak = 0;
  let onsetFramesAgo = 999;
  let lastTriggerAt = -Infinity;
  let totalSamples = 0;

  function fire(kind, ratio) {
    const ts = now();
    if (ts - lastTriggerAt < cooldownMs) return;
    lastTriggerAt = ts;
    streak = 0;
    bellStreak = 0;
    onDetected({
      kind,
      at: ts,
      sampleOffset: totalSamples,
      latencyMs: Math.round((totalSamples / sampleRate) * 1000),
      ratio,
    });
  }

  function analyzeFrame() {
    const m0 = goertzelPower(ring, 0, frameSize, MARKER_FREQS[0], sampleRate);
    const m1 = goertzelPower(ring, 0, frameSize, MARKER_FREQS[1], sampleRate);
    const guardAvg =
      (goertzelPower(ring, 0, frameSize, GUARD_FREQS[0], sampleRate) +
        goertzelPower(ring, 0, frameSize, GUARD_FREQS[1], sampleRate) +
        goertzelPower(ring, 0, frameSize, GUARD_FREQS[2], sampleRate)) /
      GUARD_FREQS.length;

    const minMarker = Math.min(m0, m1);
    const maxMarker = Math.max(m0, m1);
    const balanced = maxMarker <= minMarker * 4;
    const floor = Math.max(guardAvg, 1e-9);
    const hit = minMarker >= minPower && balanced && minMarker / floor >= minRatio;

    if (hit) {
      streak++;
      if (streak >= confirmFrames) fire('ultrasonic', minMarker / floor);
    } else {
      streak = 0;
    }
  }

  function analyzeBellFrame() {
    const N = bellRing.length; // 2048 samples (~42.7 ms at 48 kHz)
    const pBell = goertzelPower(bellRing, 0, N, BELL_FREQ, sampleRate, true);
    const gLow = goertzelPower(bellRing, 0, N, BELL_GUARDS[0], sampleRate, true);
    const gHi = goertzelPower(bellRing, 0, N, BELL_GUARDS[1], sampleRate, true);
    const pOnset = goertzelPower(bellRing, 0, N, BELL_ONSET_FREQ, sampleRate, true);

    if (pOnset >= 2e-7 && pOnset > pBell) {
      onsetFramesAgo = 0;
    } else if (onsetFramesAgo < 999) {
      onsetFramesAgo++;
    }

    const guardAvg = Math.max((gLow + gHi) / 2, 1e-10);
    const ratio = pBell / guardAvg;
    // Slightly stricter ratio when no 164 Hz onset was seen right before (e.g. loud combat).
    const needRatio = onsetFramesAgo <= 18 ? bellMinRatio : bellMinRatio * 2;
    const needFrames = onsetFramesAgo <= 18 ? bellConfirmFrames : bellConfirmFrames + 1;

    if (pBell >= bellMinPower && ratio >= needRatio) {
      bellStreak++;
      if (bellStreak >= needFrames) fire('divine-bell', ratio);
    } else {
      bellStreak = 0;
    }
  }

  function pushPcm(chunk) {
    if (!chunk || !chunk.length) return;
    let buf = chunk;
    if (leftoverByte !== null) {
      buf = Buffer.concat([Buffer.from([leftoverByte]), chunk]);
      leftoverByte = null;
    }
    if (buf.length % 2 === 1) {
      leftoverByte = buf[buf.length - 1];
      buf = buf.subarray(0, buf.length - 1);
    }
    for (let off = 0; off < buf.length; off += 2) {
      const s = buf.readInt16LE(off) / 32768;
      ring[ringPos++] = s;
      bellRing[bellPos++] = s;
      totalSamples++;
      if (ringPos >= frameSize) {
        analyzeFrame();
        ringPos = 0;
      }
      if (bellPos >= bellRing.length) {
        analyzeBellFrame();
        bellPos = 0;
      }
    }
  }

  function reset() {
    ringPos = 0;
    bellPos = 0;
    leftoverByte = null;
    streak = 0;
    bellStreak = 0;
    onsetFramesAgo = 999;
    totalSamples = 0;
  }

  return { pushPcm, reset };
}

const FILTER_SNIPPET = `CustomAlertSound "${SOUND_FILENAME}" 300`;

module.exports = {
  SOUND_FILENAME,
  SAMPLE_RATE,
  DURATION_MS,
  MARKER_FREQS,
  GUARD_FREQS,
  FILTER_SNIPPET,
  generateSignatureWav,
  createToneDetector,
};
