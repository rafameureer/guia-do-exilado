'use strict';
// PipeWire visual drop alert controller + IPC handlers + 1-click Item Filter integration.
const { app, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { gameWindowExists } = require('../app/win32.cjs');
const { knownLinuxLibraries } = require('../host-files/poe-paths.cjs');
const lfPaths = require('../lootfilter/filter-paths.cjs');
const lfStore = require('../lootfilter/filter-store.cjs');
const { SOUND_FILENAME, FILTER_SNIPPET, generateSignatureWav } = require('./drop-sound.cjs');
const { createPipeWireMonitor } = require('./pipewire-monitor.cjs');
const { showDropAlert, hideDropAlert } = require('../windowing/drop-alert-window.cjs');

const FILTER_MARKER_START = '# --- GuiaDoExilado Visual Drop Alert START ---';
const FILTER_MARKER_END = '# --- GuiaDoExilado Visual Drop Alert END ---';

const VISUAL_DROP_BLOCK = [
  FILTER_MARKER_START,
  'Show',
  '  Class == "Stackable Currency"',
  '  BaseType == "Divine Orb" "Mirror of Kalandra" "Hinekora\'s Lock" "Perfect Jeweller\'s Orb"',
  '  SetFontSize 45',
  '  SetTextColor 255 0 0 255',
  '  SetBorderColor 255 0 0 255',
  '  SetBackgroundColor 255 255 255 255',
  '  PlayEffect Red',
  '  MinimapIcon 0 Red Star',
  '  ' + FILTER_SNIPPET,
  FILTER_MARKER_END,
  '',
].join('\n');

let monitor = null;

function resolveGameDir() {
  const saved = lfStore.getData().gameDir;
  if (saved && fs.existsSync(saved)) return saved;
  const candidates = lfPaths.gameDirCandidates(app.getPath('documents'));
  if (process.platform === 'linux') candidates.push(...lfPaths.linuxCandidates(knownLinuxLibraries()));
  return lfPaths.findGameDir(candidates);
}

function soundPathOf(dir) {
  return dir ? path.join(dir, SOUND_FILENAME) : '';
}

function isSoundInstalled(dir) {
  const p = soundPathOf(dir);
  try {
    return !!p && fs.statSync(p).isFile() && fs.statSync(p).size > 44;
  } catch {
    return false;
  }
}

function isFilterInjected(dir) {
  if (!dir) return false;
  try {
    const text = fs.readFileSync(lfPaths.localFilterPath(dir), 'utf8');
    return text.includes(FILTER_MARKER_START);
  } catch {
    return false;
  }
}

function applyVisualDropBlock(text, enable) {
  const clean = String(text || '').replace(
    new RegExp(`${FILTER_MARKER_START}[\\s\\S]*?${FILTER_MARKER_END}\\r?\\n?`, 'g'),
    '',
  );
  return enable ? VISUAL_DROP_BLOCK + '\n' + clean.replace(/^\r?\n+/, '') : clean;
}

function installSoundFile() {
  const dir = resolveGameDir();
  if (!dir) return { ok: false, error: 'no-game-folder' };
  const dest = soundPathOf(dir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(dest, generateSignatureWav());
  dlog('drop-alert: som instalado', { file: SOUND_FILENAME });
  return { ok: true, dir, path: dest };
}

function getStatus() {
  const dir = resolveGameDir();
  const m = monitor ? monitor.status() : { available: false, running: false, error: '' };
  return {
    available: m.available,
    running: m.running,
    error: m.error,
    soundInstalled: isSoundInstalled(dir),
    filterActive: isFilterInjected(dir),
    filterRuleEnabled: !!shared.config?.dropAlert?.filterRule,
    snippet: FILTER_SNIPPET,
    filename: SOUND_FILENAME,
    gameDir: dir || '',
  };
}

function syncMonitor() {
  if (!monitor) return;
  const enabled = !!shared.config?.dropAlert?.enabled;
  if (enabled && gameWindowExists()) {
    monitor.start();
  } else {
    monitor.stop();
  }
}

function registerDropAlertIpc() {
  monitor = createPipeWireMonitor({
    onDetected: () => {
      if (!shared.config?.dropAlert?.enabled) return;
      showDropAlert({ force: false });
    },
    log: dlog,
  });

  shared.onGameFocused.push(() => syncMonitor());
  shared.onGameGone.push(() => {
    monitor?.stop();
    hideDropAlert();
  });
  app.on('before-quit', () => {
    monitor?.stop();
    hideDropAlert();
  });

  ipcMain.handle('drop-alert:status', () => getStatus());

  ipcMain.handle('drop-alert:test', () => {
    showDropAlert({ force: true });
    return { ok: true };
  });

  ipcMain.handle('drop-alert:install-sound', () => {
    try {
      const res = installSoundFile();
      return { ...getStatus(), ok: res.ok, error: res.error || '' };
    } catch (err) {
      return { ...getStatus(), ok: false, error: err?.code || 'write-failed' };
    }
  });

  ipcMain.handle('drop-alert:apply-filter', (_e, enable) => {
    const on = enable !== false;
    const dir = resolveGameDir();
    if (!dir) return { ...getStatus(), ok: false, error: 'no-game-folder' };
    try {
      if (on) installSoundFile();
      const target = lfPaths.localFilterPath(dir);
      if (fs.existsSync(target)) {
        const cur = fs.readFileSync(target, 'utf8');
        lfStore.writeAtomic(target, applyVisualDropBlock(cur, on));
      } else if (on) {
        lfStore.writeAtomic(target, VISUAL_DROP_BLOCK);
      }
      shared.config.dropAlert = { ...(shared.config.dropAlert || {}), filterRule: on };
      shared.configStore.write(shared.config);
      dlog('drop-alert: regra no filtro', { ativo: on });
      return { ...getStatus(), ok: true };
    } catch (err) {
      return { ...getStatus(), ok: false, error: err?.code || 'write-failed' };
    }
  });

  syncMonitor();
}

module.exports = { registerDropAlertIpc, syncMonitor, applyVisualDropBlock };
