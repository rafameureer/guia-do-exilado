'use strict';
const { BrowserWindow, screen, ipcMain } = require('electron');
const shared = require('../app/shared.cjs');
const { PRELOAD } = require('../app/constants.cjs');
const { priceZoom, applyZoom } = require('./zoom.cjs');
const overlays = require('./overlays.cjs');
const priceWindow = require('./price-window.cjs');

const priceTip = { rowTop: 0, height: 200, hideTimer: null, shown: false };

function priceTipWidth() {
  return Math.round(380 * priceZoom());
}

function createPriceTipWindow() {
  shared.priceTipWin = new BrowserWindow({
    width: priceTipWidth(),
    height: priceTip.height,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    focusable: process.platform === 'linux',
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  shared.priceTipWin.setAlwaysOnTop(true, 'screen-saver');
  shared.priceTipWin.setIgnoreMouseEvents(true);
  shared.priceTipWin.loadURL(overlays.overlayUrl('price-tip', 'price'));
  shared.priceTipWin.webContents.on('did-finish-load', () => applyZoom(shared.priceTipWin));
  shared.priceTipWin.on('closed', () => (shared.priceTipWin = null));
}

function placePriceTip() {
  if (!shared.priceTipWin || shared.priceTipWin.isDestroyed() || !shared.priceWin || shared.priceWin.isDestroyed()) return;
  const b = shared.priceWin.getBounds();
  const { bounds } = screen.getDisplayNearestPoint({ x: b.x + Math.round(b.width / 2), y: b.y + 10 });
  const w = priceTipWidth();
  const h = Math.min(Math.round(priceTip.height * priceZoom()), bounds.height - 12);
  const left = b.x - bounds.x >= w + 8;
  const x = left ? b.x - w - 4 : b.x + b.width + 4;
  let y = b.y + Math.round(priceTip.rowTop) - 8;
  y = Math.max(bounds.y + 6, Math.min(y, bounds.y + bounds.height - h - 6));
  shared.priceTipWin.setBounds({ x: Math.round(Math.min(Math.max(bounds.x, x), bounds.x + bounds.width - w)), y: Math.round(y), width: w, height: h });
}

function hidePriceTip() {
  if (priceTip.hideTimer) clearTimeout(priceTip.hideTimer);
  priceTip.hideTimer = null;
  priceTip.shown = false;
  if (shared.priceTipWin && !shared.priceTipWin.isDestroyed() && shared.priceTipWin.isVisible()) shared.priceTipWin.hide();
}

function registerPriceTipIpc() {
  // null = mouse left the row.
  ipcMain.on('price:tip', (_e, item, rowTop) => {
    if (!shared.priceTipWin || shared.priceTipWin.isDestroyed() || !priceWindow.isPriceVisible()) return;
    if (!item || typeof item !== 'object') {
      if (priceTip.hideTimer) clearTimeout(priceTip.hideTimer);
      priceTip.hideTimer = setTimeout(hidePriceTip, 80);
      return;
    }
    if (priceTip.hideTimer) clearTimeout(priceTip.hideTimer);
    priceTip.hideTimer = null;
    priceTip.rowTop = Math.max(0, Number(rowTop) || 0) * priceZoom();
    overlays.send(shared.priceTipWin, 'price:tip', item);
    placePriceTip();
    if (!priceTip.shown) {
      priceTip.shown = true;
      shared.priceTipWin.showInactive();
    }
  });
  ipcMain.on('price:tip-size', (_e, height) => {
    priceTip.height = Math.max(60, Math.min(1400, Math.round(Number(height) || 200)));
    if (priceTip.shown) placePriceTip();
  });
}

Object.assign(exports, { createPriceTipWindow, hidePriceTip, registerPriceTipIpc });
