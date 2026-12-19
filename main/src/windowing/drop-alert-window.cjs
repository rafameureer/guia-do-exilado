'use strict';
// Click-through, non-focusing visual drop alert banner over Path of Exile 2.
// Shown on PipeWire signature detection (or immediately on Settings "Test visual alert").
const { BrowserWindow, screen } = require('electron');
const { foregroundInfo, disableWindowTransitions } = require('../app/win32.cjs');
const shared = require('../app/shared.cjs');
const { gameBounds } = require('./game-place.cjs');

const WIDTH = 520;
const HEIGHT = 112;
const DEFAULT_DURATION_MS = 5000;

let win = null;
let hideTimer = null;

function buildHtml(title, subtitle) {
  const esc = (s) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  return (
    'data:text/html;charset=utf-8,' +
    encodeURIComponent(`<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: transparent; overflow: hidden;
    display: flex; align-items: center; justify-content: center;
    font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
    user-select: none;
  }
  .banner {
    width: 484px;
    padding: 16px 24px;
    border-radius: 12px;
    background: linear-gradient(135deg, rgba(28, 12, 8, 0.95), rgba(66, 20, 10, 0.95));
    border: 2px solid #f59e0b;
    box-shadow: 0 0 28px rgba(245, 158, 11, 0.65), inset 0 0 18px rgba(251, 191, 36, 0.22);
    text-align: center;
    animation: pop 0.22s ease-out, pulse 0.9s ease-in-out infinite alternate;
  }
  .title {
    font-size: 24px;
    font-weight: 800;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: #fef3c7;
    text-shadow: 0 0 14px rgba(245, 158, 11, 0.95), 0 2px 4px rgba(0,0,0,0.85);
  }
  .sub {
    margin-top: 4px;
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.04em;
    color: #fcd34d;
  }
  @keyframes pop {
    from { transform: translateY(-14px) scale(0.92); opacity: 0; }
    to   { transform: translateY(0) scale(1); opacity: 1; }
  }
  @keyframes pulse {
    from { border-color: #f59e0b; box-shadow: 0 0 22px rgba(245, 158, 11, 0.55), inset 0 0 14px rgba(251, 191, 36, 0.18); }
    to   { border-color: #fde68a; box-shadow: 0 0 36px rgba(239, 68, 68, 0.85), inset 0 0 24px rgba(251, 191, 36, 0.35); }
  }
</style>
</head>
<body>
  <div class="banner">
    <div class="title">✦ ${esc(title)} ✦</div>
    <div class="sub">${esc(subtitle)}</div>
  </div>
</body>
</html>`)
  );
}

function ensureWindow() {
  if (win && !win.isDestroyed()) return win;
  win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true);
  disableWindowTransitions(win.getNativeWindowHandle());
  win.on('closed', () => (win = null));
  return win;
}

function hideDropAlert() {
  if (hideTimer) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
  if (win && !win.isDestroyed() && win.isVisible()) win.hide();
}

function showDropAlert({ force = false, title, subtitle, durationMs } = {}) {
  if (!force && !foregroundInfo().poeFocused) return false;
  const cfg = shared.config?.dropAlert || {};
  const ms = Math.max(1500, Math.min(15000, Number(durationMs) || (Number(cfg.durationSec) || 5) * 1000 || DEFAULT_DURATION_MS));
  const isEn = shared.config?.language === 'en';
  const heading = title || (isEn ? 'DIVINE / T0 DROP!' : 'DROP DIVINE / T0!');
  const sub = subtitle || (isEn ? 'Check the ground and minimap' : 'Confira o chão e o minimapa');

  const w = ensureWindow();
  const area = gameBounds() || screen.getPrimaryDisplay().workArea;
  const x = Math.round(area.x + (area.width - WIDTH) / 2);
  const y = Math.round(area.y + Math.max(24, area.height * 0.06));
  w.setBounds({ x, y, width: WIDTH, height: HEIGHT });
  w.loadURL(buildHtml(heading, sub));
  w.showInactive();

  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    hideTimer = null;
    if (win && !win.isDestroyed() && win.isVisible()) win.hide();
  }, ms);
  return true;
}

module.exports = { showDropAlert, hideDropAlert };
