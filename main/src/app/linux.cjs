'use strict';
// Same interface as win32.cjs for Linux (X11 through XWayland). Reads only class/title/pid of windows, key and
// pointer state; keys are sent only from ONE player action and only with PoE2 focused.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const x11 = require('./linux-x11.cjs');

let extraTitle = '';
function setExtraTitle(text) {
  extraTitle = String(text || '').trim().toLowerCase();
}

// Browser and chat windows whose title may name the game.
const BROWSER_TITLE = /(google chrome|microsoft.{0,2}edge|mozilla firefox|brave|opera|vivaldi|chromium|\barc\b|youtube|twitch|discord|reddit|\bpáginas?\b|\bpages?\b)/i;
// Steam runs the game through Proton under its appid; plain Wine names the class after the executable.
const STEAM_CLASS = 'steam_app_2694490';
const POE_EXE = /^pathofexile(_x64)?(steam|egs)?(_kg)?\.exe$/i;

function isPoeClass(className) {
  const c = String(className || '');
  return c === STEAM_CLASS || POE_EXE.test(c);
}

function matchGame(className, title) {
  const t = String(title || '');
  const poeClass = isPoeClass(className);
  if (poeClass && /path of exile 2/i.test(t)) return 'classe+título';
  if (extraTitle && t.toLowerCase().includes(extraTitle) && !BROWSER_TITLE.test(t)) return 'título do jogador';
  if (/^path of exile 2\b/i.test(t.trim()) && t.length <= 60 && !BROWSER_TITLE.test(t)) return 'só título';
  // PoE1 is called just "Path of Exile".
  if (poeClass && !/^path of exile\s*$/i.test(t.trim())) return 'só classe';
  return '';
}

function describe(win) {
  return { className: x11.call('windowClass', win) || '', title: x11.call('windowTitle', win) || '' };
}

function isGameWindow(win) {
  const { className, title } = describe(win);
  return !!matchGame(className, title);
}

function findGameWindow() {
  const list = x11.call('clientList') || [];
  for (let i = list.length - 1; i >= 0; i--) if (isGameWindow(list[i])) return list[i];
  return 0;
}

function gameWindowExists() {
  if (!x11.available()) return null;
  return !!findGameWindow();
}

// From /proc: argv[0] names the executable (a Windows path under Wine), cwd is the Linux folder it runs in.
function runningGameFolder() {
  const win = findGameWindow();
  const pid = win ? x11.call('windowPid', win) : 0;
  if (!pid) return '';
  try {
    const argv0 = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')[0] || '';
    const name = argv0.split(/[\\/]/).pop() || '';
    if (!POE_EXE.test(name)) return '';
    const dir = fs.readlinkSync(`/proc/${pid}/cwd`);
    return fs.existsSync(path.join(dir, name)) ? dir : '';
  } catch {
    return '';
  }
}

function electronApi() {
  try {
    const e = require('electron');
    return e && typeof e === 'object' ? e : null;
  } catch {
    return null;
  }
}

// The compositor gives the keyboard to an overlay as it appears or as the mouse moves over it (Windows never
// does, the overlays are not focusable there). An overlay of ours in front still counts as the game in front.
function ownOverlay(xid) {
  const e = electronApi();
  if (!xid || !e?.BrowserWindow) return null;
  const shared = require('./shared.cjs');
  for (const w of e.BrowserWindow.getAllWindows()) {
    // Every overlay is created with resizable: false; the app's normal windows are not.
    if (w.isDestroyed() || w === shared.mainWin || w.isResizable()) continue;
    if (xidOf(w.getNativeWindowHandle()) === xid) return w;
  }
  return null;
}

function activeOrGame() {
  const win = x11.call('activeWindow') || 0;
  return win && ownOverlay(win) ? findGameWindow() || win : win;
}

function foregroundInfo() {
  // Fails closed: without focus detection nothing counts as the game (no keys sent, no clipboard read outside PoE2).
  if (!x11.available()) return { available: false, poeFocused: false, title: '', className: '' };
  const win = activeOrGame();
  // 0 = a native Wayland window (or none) is in front.
  if (!win) return { available: true, poeFocused: false, title: '', className: '' };
  const { className, title } = describe(win);
  const via = matchGame(className, title);
  return { available: true, poeFocused: !!via, via, title, className };
}

function foregroundHandle() {
  return activeOrGame() || null;
}

function sameWindow(h1, h2) {
  return !!h1 && h1 === h2;
}

// Hyprland ignores activation requests unless misc:focus_on_activate is on: then hyprctl does it.
// Hyprland 0.57 with a Lua config only takes Lua dispatchers; older ones only the classic syntax.
const ACTIVATE_CHECK_MS = 120;
function hyprFocus(pid) {
  const opts = { timeout: 2000 };
  execFile('hyprctl', ['dispatch', 'focuswindow', `pid:${pid}`], opts, (err) => {
    if (err) execFile('hyprctl', ['dispatch', `hl.dsp.focus({ window = "pid:${pid}" })`], opts, () => {});
  });
}
function activate(win) {
  if (!win || !x11.call('activate', win)) return false;
  const pid = x11.call('windowPid', win);
  if (process.env.HYPRLAND_INSTANCE_SIGNATURE && pid) {
    setTimeout(() => {
      if (x11.call('activeWindow') !== win) hyprFocus(pid);
    }, ACTIVATE_CHECK_MS);
  }
  return true;
}

function restoreForeground(win) {
  return activate(win);
}

// In fullscreen the game confines the cursor with an X11 pointer grab, and holds it for as long as it has the X
// input focus: no other X11 window gets a mouse event, and the compositor stops moving the focus with the mouse.
// An overlay showed over the game and could not be clicked. So while the mouse is over an overlay, the overlay
// takes the X input focus from the game, which lets go of the cursor. That only works on a window that was
// focusable as it appeared, hence focusable: true on Linux in every overlay.
const SHOW_SETTLE_MS = [40, 160];
const HOVER_MS = 120;
function keepGameFocused() {
  const e = electronApi();
  if (!e?.app) return;
  e.app.on('browser-window-created', (_ev, win) => {
    let clickThrough = false;
    let hover = null;
    const stop = () => {
      clearInterval(hover);
      hover = null;
    };
    const setIgnore = win.setIgnoreMouseEvents.bind(win);
    win.setIgnoreMouseEvents = (ignore, opts) => {
      clickThrough = !!ignore;
      setIgnore(ignore, opts);
    };
    // Once the window's own setup has run: taking focusable back would only apply the next time it appears.
    setImmediate(() => {
      if (win.isDestroyed() || win.isResizable()) return;
      const setFocusable = win.setFocusable.bind(win);
      win.setFocusable = (on) => on && setFocusable(true);
    });
    win.on('show', () => {
      if (win.isResizable()) return;
      const xid = xidOf(win.getNativeWindowHandle());
      // Read before the compositor reacts to the new window: with the player elsewhere, the game stays where it is.
      const before = x11.call('activeWindow') || 0;
      if (before === findGameWindow() || ownOverlay(before)) {
        // The compositor gives the keyboard to every window that appears: the overlay hands it back.
        for (const ms of SHOW_SETTLE_MS) {
          setTimeout(() => {
            if (!win.isDestroyed() && x11.call('activeWindow') === xid) activate(findGameWindow());
          }, ms);
        }
      }
      stop();
      hover = setInterval(() => {
        if (win.isDestroyed() || !win.isVisible()) return stop();
        const game = findGameWindow();
        const focus = x11.call('inputFocus') || 0;
        if (!game || (focus !== game && focus !== xid)) return;
        const p = e.screen.getCursorScreenPoint();
        const b = win.getBounds();
        const over = !clickThrough && p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height;
        if (over && focus === game) x11.call('setInputFocus', xid);
        // Where the compositor does not follow the mouse, it still has the game in front: the keyboard goes back.
        else if (!over && focus === xid && x11.call('activeWindow') === game) x11.call('setInputFocus', game);
      }, HOVER_MS);
    });
    win.on('hide', stop);
    win.on('closed', stop);
  });
}
keepGameFocused();

function focusGameWindow() {
  return activate(findGameWindow());
}

// Client area in physical screen pixels, or null.
function gameClientRect() {
  const fg = x11.call('activeWindow');
  const win = fg && isGameWindow(fg) ? fg : findGameWindow();
  if (!win || (x11.call('windowStates', win) || []).includes('_NET_WM_STATE_HIDDEN')) return null;
  const r = x11.call('clientRect', win);
  return r && r.width > 0 && r.height > 0 ? r : null;
}

// Native Wayland windows are not in the X11 stacking list: "the game right under ours" cannot be proven.
function gameWindowBelow() {
  return null;
}

function xidOf(handle) {
  return Number(handle.length >= 8 ? handle.readBigUInt64LE(0) : handle.readUInt32LE(0));
}

// Rank from the top (0 = front), -1 when not found, null without X. Our windows are all X11 clients.
function windowZOrder(handles) {
  if (!handles.length || !x11.available()) return null;
  const list = x11.call('clientList');
  if (!list) return null;
  const top = [...list].reverse();
  const want = handles.map(xidOf);
  const found = top.filter((w) => want.includes(w));
  return want.map((w) => found.indexOf(w));
}

// Polled by main.cjs every 250 ms instead.
function watchForeground() {
  return false;
}

// No elevation split between the game and the Guide on Linux.
function foregroundGameElevated() {
  return false;
}

function clipboardSequence() {
  return x11.call('clipboardCount');
}

function keyRepeatDelayMs() {
  return x11.call('repeatDelayMs') || 1000;
}

// --- keys: callers speak Windows virtual-key codes ---

const XK = {
  BackSpace: 0xff08, Tab: 0xff09, Return: 0xff0d, Escape: 0xff1b, Delete: 0xffff, Insert: 0xff63,
  Home: 0xff50, Left: 0xff51, Up: 0xff52, Right: 0xff53, Down: 0xff54, Prior: 0xff55, Next: 0xff56, End: 0xff57,
  Caps_Lock: 0xffe5, Shift_L: 0xffe1, Shift_R: 0xffe2, Control_L: 0xffe3, Control_R: 0xffe4, Alt_L: 0xffe9, Alt_R: 0xffea,
  KP_0: 0xffb0, KP_Add: 0xffab, KP_Subtract: 0xffad, F1: 0xffbe,
};

// VK -> keysyms (the first one is the key sent; any of them counts as held).
const VK_KEYSYMS = new Map([
  [0x08, [XK.BackSpace]], [0x09, [XK.Tab]], [0x0d, [XK.Return]], [0x10, [XK.Shift_L, XK.Shift_R]],
  [0x11, [XK.Control_L, XK.Control_R]], [0x12, [XK.Alt_L, XK.Alt_R]], [0x14, [XK.Caps_Lock]], [0x1b, [XK.Escape]],
  [0x20, [0x20]], [0x21, [XK.Prior]], [0x22, [XK.Next]], [0x23, [XK.End]], [0x24, [XK.Home]],
  [0x25, [XK.Left]], [0x26, [XK.Up]], [0x27, [XK.Right]], [0x28, [XK.Down]], [0x2d, [XK.Insert]], [0x2e, [XK.Delete]],
  [0x6b, [XK.KP_Add]], [0x6d, [XK.KP_Subtract]], [0xbb, [0x3d]], [0xbd, [0x2d]],
  ...Array.from({ length: 10 }, (_, i) => [0x30 + i, [0x30 + i]]),
  ...Array.from({ length: 26 }, (_, i) => [0x41 + i, [0x61 + i]]),
  ...Array.from({ length: 10 }, (_, i) => [0x60 + i, [XK.KP_0 + i]]),
  ...Array.from({ length: 24 }, (_, i) => [0x70 + i, [XK.F1 + i]]),
]);

// VK_LBUTTON, VK_RBUTTON, VK_MBUTTON -> X pointer button masks.
const VK_BUTTON_MASK = new Map([[0x01, 1 << 8], [0x02, 1 << 10], [0x04, 1 << 9]]);

const keycodes = new Map();
function keycodesOf(vk) {
  if (keycodes.has(vk)) return keycodes.get(vk);
  const codes = (VK_KEYSYMS.get(vk) || []).map((ks) => x11.call('keycode', ks) || 0).filter(Boolean);
  if (codes.length) keycodes.set(vk, codes);
  return codes;
}

// Only reads the key state; the game still receives the key.
function isKeyDown(vk) {
  if (VK_BUTTON_MASK.has(vk)) return ((x11.call('pointerButtons') || 0) & VK_BUTTON_MASK.get(vk)) !== 0;
  const codes = keycodesOf(vk);
  if (!codes.length) return false;
  const keys = x11.call('keymap');
  return !!keys && codes.some((kc) => (keys[kc >> 3] & (1 << (kc & 7))) !== 0);
}

const KEYUP = 0x0002;
function kb(vk, flags) {
  x11.call('sendKey', keycodesOf(vk)[0] || 0, (flags & KEYUP) === 0);
}

function canSendKeys() {
  return x11.available();
}

// An X11 hotkey grabs the keyboard while its key is held: keys sent meanwhile reach the Guide, not the game.
// Windows has no such grab, so the callers send right away; here each sequence waits for that key to go up.
const GRAB_POLL_MS = 5;
const GRAB_WAIT_MAX_MS = 3000;
let grabbedVk = 0;

function mainVkOf(accelerator) {
  const keys = String(accelerator || '').split('+').map((t) => t.trim()).filter((t) => t && !MOD_VK[t.toLowerCase()]);
  return keys.length ? vkOf(keys[keys.length - 1]) : 0;
}

// The callers do not say which hotkey fired, so every registration notes its own key when it fires.
function trackHotkeys() {
  let globalShortcut;
  try {
    ({ globalShortcut } = require('electron'));
  } catch {
    return;
  }
  if (!globalShortcut?.register) return;
  const register = globalShortcut.register.bind(globalShortcut);
  globalShortcut.register = (accelerator, callback) =>
    register(accelerator, () => {
      grabbedVk = mainVkOf(accelerator);
      callback();
    });
}
trackHotkeys();

// A key that never goes up drops the sequence: nothing is typed seconds later.
// Keys go to the window in front: with an overlay of ours there (a click on one of its buttons), the game
// comes to the front first; if it does not, nothing is sent.
const GAME_FOCUS_WAIT_MS = 500;
function whenGameInFront(run) {
  const active = x11.call('activeWindow') || 0;
  if (!active || !ownOverlay(active)) return void run();
  const game = findGameWindow();
  if (!game) return;
  activate(game);
  const started = Date.now();
  const timer = setInterval(() => {
    if (x11.call('activeWindow') === game) {
      clearInterval(timer);
      run();
    } else if (Date.now() - started > GAME_FOCUS_WAIT_MS) clearInterval(timer);
  }, GRAB_POLL_MS);
}

function whenHotkeyReleased(send) {
  const run = () => whenGameInFront(send);
  const vk = grabbedVk;
  if (!vk || !isKeyDown(vk)) return void run();
  const started = Date.now();
  const timer = setInterval(() => {
    if (isKeyDown(vk)) {
      if (Date.now() - started > GRAB_WAIT_MAX_MS) clearInterval(timer);
      return;
    }
    clearInterval(timer);
    run();
  }, GRAB_POLL_MS);
}

// OMNIKEY: ONE Ctrl+Alt+C per key press, only with PoE2 in front.
let copyBusy = false;
function sendItemCopy() {
  if (!canSendKeys()) return false;
  // A held key repeats the hotkey: ignored while the previous copy is still finishing (overlapping sequences leave Alt stuck).
  if (copyBusy) return false;
  copyBusy = true;
  // Scheduled first: a key call that throws must not leave the omnikey locked until restart.
  setTimeout(() => {
    copyBusy = false;
  }, 260 + GRAB_WAIT_MAX_MS);
  const VK_CONTROL = 0x11;
  const VK_MENU = 0x12;
  const VK_C = 0x43;
  whenHotkeyReleased(() => {
    setTimeout(() => {
      copyBusy = false;
    }, 260);
    kb(VK_CONTROL, 0);
    setTimeout(() => kb(VK_MENU, 0), 8);
    setTimeout(() => kb(VK_C, 0), 16);
    setTimeout(() => kb(VK_C, KEYUP), 28);
    setTimeout(() => kb(VK_MENU, KEYUP), 48);
    setTimeout(() => kb(VK_CONTROL, KEYUP), 58);
    // Safety: if the player is not holding Ctrl/Alt, release again (does nothing if they were already up).
    setTimeout(() => {
      if (!isKeyDown(VK_MENU)) kb(VK_MENU, KEYUP);
      if (!isKeyDown(VK_CONTROL)) kb(VK_CONTROL, KEYUP);
    }, 110);
  });
  return true;
}

const MOD_VK = { ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10 };
const VK_SHIFT = 0x10;
const VK_CTRL = 0x11;

function vkOf(token) {
  const t = String(token).trim();
  const low = t.toLowerCase();
  if (MOD_VK[low]) return MOD_VK[low];
  if (/^[a-z]$/i.test(t)) return t.toUpperCase().charCodeAt(0);
  if (/^[0-9]$/.test(t)) return t.charCodeAt(0);
  const f = /^f(\d{1,2})$/i.exec(t);
  if (f && Number(f[1]) >= 1 && Number(f[1]) <= 24) return 0x70 + Number(f[1]) - 1;
  const num = /^num([0-9])$/.exec(low);
  if (num) return 0x60 + Number(num[1]);
  const map = { escape: 0x1b, esc: 0x1b, space: 0x20, tab: 0x09, enter: 0x0d, return: 0x0d, backspace: 0x08, delete: 0x2e, insert: 0x2d, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, up: 0x26, down: 0x28, left: 0x25, right: 0x27, capslock: 0x14 };
  const extra = { '=': 0xbb, plus: 0xbb, '-': 0xbd, minus: 0xbd, numadd: 0x6b, numsub: 0x6d };
  return map[low] || extra[low] || 0;
}

function modifiersOf(accelerator) {
  return String(accelerator || '')
    .split('+')
    .map((x) => x.trim().toLowerCase())
    .filter((x) => x === 'ctrl' || x === 'control' || x === 'alt' || x === 'shift')
    .map((x) => (x === 'control' ? 'ctrl' : x));
}

// The game reads Ctrl/Alt when its frame runs, not when C arrives: pressed ones stay down as long as the omnikey's.
const COPY_MODS_HOLD_MS = 50;
const COPY_MODS_POLL_MS = 5;
const MOD_NAME = { 0x11: 'ctrl', 0x12: 'alt' };

// Presses only the Ctrl/Alt not already held and releases only those; a held Shift is lifted and never pressed back.
// A held Ctrl/Alt let go before the game's frame read it is pressed again until the same 50 ms end, as in win32.cjs.
function copyItemForPrice(accelerator, report) {
  if (!canSendKeys()) return false;
  const tokens = String(accelerator || '').split('+').map((x) => x.trim()).filter(Boolean);
  whenHotkeyReleased(() => {
    for (const t of tokens) {
      if (MOD_VK[t.toLowerCase()]) continue;
      const vk = vkOf(t);
      if (vk) kb(vk, KEYUP);
    }
    if (isKeyDown(VK_SHIFT)) kb(VK_SHIFT, KEYUP);
    const held = [VK_CTRL, 0x12].filter((vk) => isKeyDown(vk));
    const need = [VK_CTRL, 0x12].filter((vk) => !held.includes(vk));
    for (const vk of need) kb(vk, 0);
    kb(0x43, 0);
    kb(0x43, KEYUP);
    const again = [];
    const start = Date.now();
    const timer = setInterval(() => {
      for (const vk of held) {
        if (again.includes(vk) || isKeyDown(vk)) continue;
        kb(vk, 0);
        again.push(vk);
      }
      if (Date.now() - start < COPY_MODS_HOLD_MS) return;
      clearInterval(timer);
      for (const vk of [...need, ...again].reverse()) kb(vk, KEYUP);
      report?.({ held: held.map((vk) => MOD_NAME[vk]), early: again.map((vk) => MOD_NAME[vk]) });
    }, COPY_MODS_POLL_MS);
  });
  return true;
}

// Hotkeys with Shift: the copy waits until the player lets go of the letter, then sends one clean Ctrl+Alt+C.
const RELEASE_POLL_MS = 10;
const BUSY_RETRY_MS = 400;
let releaseWait = null;
let releaseId = 0;

function cancelCopyAfterRelease(id) {
  if (id !== undefined && id !== releaseId) return;
  if (releaseWait) clearInterval(releaseWait);
  releaseWait = null;
}

function copyItemAfterRelease(accelerator, onSent, canSend = () => true) {
  if (!canSendKeys()) return 0;
  const tokens = String(accelerator || '').split('+').map((x) => x.trim()).filter(Boolean);
  const letter = vkOf(tokens.filter((t) => !MOD_VK[t.toLowerCase()]).pop() || '');
  const mods = modifiersOf(accelerator).map((m) => MOD_VK[m]);
  cancelCopyAfterRelease();
  const id = ++releaseId;
  const started = Date.now();
  let releasedAt = 0;
  releaseWait = setInterval(() => {
    const now = Date.now();
    if (!releasedAt) {
      if (letter && isKeyDown(letter) && now - started < COPY_HOLD_MAX_MS) return;
      releasedAt = now;
    }
    if (!canSend()) return cancelCopyAfterRelease();
    for (const vk of [...mods].reverse()) if (isKeyDown(vk)) kb(vk, KEYUP);
    if (sendItemCopy()) {
      cancelCopyAfterRelease();
      if (onSent) onSent();
    } else if (now - releasedAt > BUSY_RETRY_MS) cancelCopyAfterRelease();
  }, RELEASE_POLL_MS);
  return id;
}

// CHAT MACRO: Enter, Ctrl+V, Enter. One player key = one message, only with PoE2 in front.
function sendChatPaste(heldAccelerator = '') {
  if (!canSendKeys()) return false;
  const VK_RETURN = 0x0d;
  const VK_CONTROL = 0x11;
  const VK_V = 0x56;
  // The hotkey's own modifiers may still be held: release them first, or the game gets Alt+Enter / Ctrl+Alt+V.
  whenHotkeyReleased(() => {
    for (const m of modifiersOf(heldAccelerator)) kb(MOD_VK[m], KEYUP);
    kb(VK_RETURN, 0);
    kb(VK_RETURN, KEYUP);
    kb(VK_CONTROL, 0);
    kb(VK_V, 0);
    kb(VK_V, KEYUP);
    kb(VK_CONTROL, KEYUP);
    kb(VK_RETURN, 0);
    kb(VK_RETURN, KEYUP);
  });
  return true;
}

const COPY_WAIT_MS = 1500;
const COPY_HOLD_MAX_MS = 10000;

function copyDeadline(pending, accelerator, now = Date.now()) {
  const keys = String(accelerator || '').split('+').map((t) => vkOf(t)).filter(Boolean);
  const held = keys.some((vk) => isKeyDown(vk));
  if (held && now - pending.since < COPY_HOLD_MAX_MS) return Math.max(pending.until, now + COPY_WAIT_MS);
  return pending.until;
}

// Forwards ONE key the player pressed (ESC tap); creates no new game action.
// Esc is passed on by dropping its own shortcut and tapping the key again. Electron drops the grab on its X
// connection and the tap goes out on ours: sent at once, it gets there first and the shortcut catches its own key.
const UNGRAB_SETTLE_MS = 20;
function sendKeyTap(vk) {
  if (!canSendKeys()) return false;
  const own = vk === grabbedVk;
  whenHotkeyReleased(() => {
    const tap = () => {
      kb(vk, 0);
      kb(vk, KEYUP);
    };
    if (own) setTimeout(tap, UNGRAB_SETTLE_MS);
    else tap();
  });
  return true;
}

// Only after the player picks a search in the quick menu: one choice = one key pair.
function sendCtrlTap(vk) {
  if (!canSendKeys()) return false;
  whenHotkeyReleased(() => {
    kb(0x11, 0);
    kb(vk, 0);
    kb(vk, KEYUP);
    kb(0x11, KEYUP);
  });
  return true;
}

function clipboardHasFiles() {
  return false;
}

function disableWindowTransitions() {
  return false;
}

module.exports = { runningGameFolder, copyItemAfterRelease, cancelCopyAfterRelease, sameWindow, gameWindowBelow, gameClientRect, windowZOrder, watchForeground, setExtraTitle, foregroundHandle, restoreForeground, focusGameWindow, copyItemForPrice, copyDeadline, COPY_WAIT_MS, modifiersOf, foregroundInfo, foregroundGameElevated, gameWindowExists, sendItemCopy, clipboardSequence, clipboardHasFiles, disableWindowTransitions, sendChatPaste, isKeyDown, keyRepeatDelayMs, vkOf, sendKeyTap, sendCtrlTap };
