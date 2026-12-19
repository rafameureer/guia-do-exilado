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

function goertzelPower(samples, offset, count, freq, sampleRate) {
  const k = Math.round((count * freq) / sampleRate);
  const omega = (2 * Math.PI * k) / count;
  const coeff = 2 * Math.cos(omega);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < count; i++) {
    s0 = samples[offset + i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return power / (count * count);
}

/**
 * Real-time Goertzel dual-tone detector over streaming 16-bit LE mono PCM chunks.
 * Rejects silence, broadband noise, music, and single-tone sweeps by comparing both
 * marker bins against 3 adjacent guard bins and requiring consecutive frame confirmation.
 */
function createToneDetector({
  sampleRate = SAMPLE_RATE,
  frameSize = 1024,
  cooldownMs = 2500,
  confirmFrames = 2,
  minPower = 1e-5,
  minRatio = 6,
  now = () => Date.now(),
  onDetected = () => {},
} = {}) {
  const ring = new Float32Array(frameSize);
  let ringPos = 0;
  let leftoverByte = null;
  let streak = 0;
  let lastTriggerAt = -Infinity;
  let totalSamples = 0;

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
      if (streak >= confirmFrames) {
        const ts = now();
        if (ts - lastTriggerAt >= cooldownMs) {
          lastTriggerAt = ts;
          streak = 0;
          onDetected({
            at: ts,
            sampleOffset: totalSamples,
            latencyMs: Math.round((totalSamples / sampleRate) * 1000),
            ratio: minMarker / floor,
          });
        }
      }
    } else {
      streak = 0;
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
      ring[ringPos++] = buf.readInt16LE(off) / 32768;
      totalSamples++;
      if (ringPos >= frameSize) {
        analyzeFrame();
        ringPos = 0;
      }
    }
  }

  function reset() {
    ringPos = 0;
    leftoverByte = null;
    streak = 0;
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
