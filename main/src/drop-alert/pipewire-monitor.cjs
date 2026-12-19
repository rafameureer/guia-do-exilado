'use strict';
// Linux PipeWire audio stream monitor using pw-record --raw (captures default sink monitor).
// Graceful no-op on non-Linux or when pw-record is not installed.
const { spawn, execFileSync } = require('node:child_process');
const { SAMPLE_RATE, createToneDetector } = require('./drop-sound.cjs');

let availabilityCache = null;

function isAvailable() {
  if (process.platform !== 'linux') return false;
  if (availabilityCache !== null) return availabilityCache;
  try {
    execFileSync('which', ['pw-record'], { stdio: 'ignore', timeout: 1500 });
    availabilityCache = true;
  } catch {
    availabilityCache = false;
  }
  return availabilityCache;
}

function createPipeWireMonitor({ onDetected, onStateChange = () => {}, log = () => {} } = {}) {
  let proc = null;
  let running = false;
  let lastError = '';

  const detector = createToneDetector({
    sampleRate: SAMPLE_RATE,
    onDetected: (info) => {
      log('drop-alert: detectado', { ratio: Math.round(info.ratio * 10) / 10 });
      onDetected?.(info);
    },
  });

  function stop() {
    if (!proc) {
      running = false;
      return;
    }
    const child = proc;
    proc = null;
    running = false;
    detector.reset();
    try {
      child.kill('SIGTERM');
    } catch {
      /* already exited */
    }
    onStateChange({ running: false, error: lastError });
  }

  function start() {
    if (running && proc) return true;
    if (!isAvailable()) {
      lastError = process.platform === 'linux' ? 'no-pipewire' : 'unsupported-os';
      onStateChange({ running: false, error: lastError });
      return false;
    }
    lastError = '';
    detector.reset();
    try {
      const child = spawn(
        'pw-record',
        [
          '--raw',
          '--rate',
          String(SAMPLE_RATE),
          '--channels',
          '1',
          '--format',
          's16',
          '--latency',
          '20ms',
          '-P',
          '{ stream.capture.sink=true }',
          '-',
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
      proc = child;
      running = true;
      log('drop-alert: monitor iniciado', { pid: child.pid });
      onStateChange({ running: true, error: '' });

      child.stdout.on('data', (chunk) => {
        if (proc !== child) return;
        detector.pushPcm(chunk);
      });

      child.stderr.on('data', (d) => {
        const msg = String(d || '').trim();
        if (msg) lastError = msg.slice(0, 120);
      });

      child.on('error', (err) => {
        if (proc !== child) return;
        lastError = err?.code || 'spawn-error';
        log('drop-alert: erro', { err: lastError });
        stop();
      });

      child.on('exit', (code, signal) => {
        if (proc !== child) return;
        proc = null;
        running = false;
        log('drop-alert: monitor encerrado', { code, signal });
        onStateChange({ running: false, error: lastError });
      });

      return true;
    } catch (err) {
      lastError = err?.code || 'spawn-error';
      running = false;
      onStateChange({ running: false, error: lastError });
      return false;
    }
  }

  return {
    start,
    stop,
    isRunning: () => running && !!proc,
    status: () => ({ available: isAvailable(), running: running && !!proc, error: lastError }),
  };
}

module.exports = { isAvailable, createPipeWireMonitor };
