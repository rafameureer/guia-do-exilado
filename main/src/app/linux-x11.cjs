'use strict';
// Thin Xlib/XTest/XFixes layer for linux.cjs. The game runs in XWayland, and so does the app (ozone x11).
// Reads only window properties, key and pointer state; keys go out through XTest.

let x = null;

const PROP_MAX = 1024;
const EVENT_SIZE = 192; // sizeof(XEvent) on 64-bit
const ACTIVATE_MASK = 0x180000; // SubstructureRedirectMask | SubstructureNotifyMask

function load() {
  if (x !== null) return x;
  x = false;
  if (process.platform !== 'linux' || !process.env.DISPLAY) return x;
  try {
    const koffi = require('koffi');
    const lib = koffi.load('libX11.so.6');
    const f = {
      XOpenDisplay: lib.func('void* XOpenDisplay(const char*)'),
      XDefaultRootWindow: lib.func('unsigned long XDefaultRootWindow(void*)'),
      XInternAtom: lib.func('unsigned long XInternAtom(void*, const char*, int)'),
      XGetWindowProperty: lib.func('int XGetWindowProperty(void*, unsigned long, unsigned long, long, long, int, unsigned long, _Out_ unsigned long*, _Out_ int*, _Out_ unsigned long*, _Out_ unsigned long*, _Out_ void**)'),
      XFree: lib.func('int XFree(void*)'),
      XQueryKeymap: lib.func('int XQueryKeymap(void*, _Out_ uint8_t*)'),
      XQueryPointer: lib.func('int XQueryPointer(void*, unsigned long, _Out_ unsigned long*, _Out_ unsigned long*, _Out_ int*, _Out_ int*, _Out_ int*, _Out_ int*, _Out_ unsigned int*)'),
      XKeysymToKeycode: lib.func('uint8_t XKeysymToKeycode(void*, unsigned long)'),
      XGetGeometry: lib.func('int XGetGeometry(void*, unsigned long, _Out_ unsigned long*, _Out_ int*, _Out_ int*, _Out_ unsigned int*, _Out_ unsigned int*, _Out_ unsigned int*, _Out_ unsigned int*)'),
      XTranslateCoordinates: lib.func('int XTranslateCoordinates(void*, unsigned long, unsigned long, int, int, _Out_ int*, _Out_ int*, _Out_ unsigned long*)'),
      XGetInputFocus: lib.func('int XGetInputFocus(void*, _Out_ unsigned long*, _Out_ int*)'),
      XSetInputFocus: lib.func('int XSetInputFocus(void*, unsigned long, int, unsigned long)'),
      XSendEvent: lib.func('int XSendEvent(void*, unsigned long, int, long, void*)'),
      XFlush: lib.func('int XFlush(void*)'),
      XSync: lib.func('int XSync(void*, int)'),
      XPending: lib.func('int XPending(void*)'),
      XNextEvent: lib.func('int XNextEvent(void*, void*)'),
      XkbGetAutoRepeatRate: lib.func('int XkbGetAutoRepeatRate(void*, unsigned int, _Out_ unsigned int*, _Out_ unsigned int*)'),
    };
    // The default Xlib error handler exits the process (BadWindow on a window that just closed).
    const ErrorHandler = koffi.proto('int GdeXErrorHandler(void* display, void* event)');
    const onError = koffi.register(() => 0, koffi.pointer(ErrorHandler));
    lib.func('void* XSetErrorHandler(GdeXErrorHandler*)')(onError);
    const d = f.XOpenDisplay(null);
    if (!d) return x;
    const root = f.XDefaultRootWindow(d);
    const atoms = new Map();
    const atom = (name) => {
      if (!atoms.has(name)) atoms.set(name, f.XInternAtom(d, name, 0));
      return atoms.get(name);
    };
    let fakeKey = null;
    try {
      fakeKey = koffi.load('libXtst.so.6').func('int XTestFakeKeyEvent(void*, unsigned int, int, unsigned long)');
    } catch (err) {
      console.warn('[linux] XTest indisponível, nenhuma tecla será enviada:', err.message);
    }
    x = { koffi, f, d, root, atom, fakeKey, onError, clip: openClipboardWatch(koffi, f) };
  } catch (err) {
    console.warn('[linux] Xlib indisponível, detecção de foco desativada:', err.message);
    x = false;
  }
  return x;
}

// Own connection: selection-owner events are drained here without touching the main one.
function openClipboardWatch(koffi, f) {
  try {
    const fixes = koffi.load('libXfixes.so.3');
    const QueryExtension = fixes.func('int XFixesQueryExtension(void*, _Out_ int*, _Out_ int*)');
    const SelectSelectionInput = fixes.func('void XFixesSelectSelectionInput(void*, unsigned long, unsigned long, unsigned long)');
    const d = f.XOpenDisplay(null);
    if (!d) return null;
    const evBase = [0];
    const errBase = [0];
    if (!QueryExtension(d, evBase, errBase)) return null;
    const root = f.XDefaultRootWindow(d);
    SelectSelectionInput(d, root, f.XInternAtom(d, 'CLIPBOARD', 0), 1); // XFixesSetSelectionOwnerNotifyMask
    f.XSync(d, 0);
    return { d, notifyType: evBase[0], count: 0, event: Buffer.alloc(EVENT_SIZE) };
  } catch (err) {
    console.warn('[linux] aviso de cópia indisponível:', err.message);
    return null;
  }
}

function prop(a, win, name) {
  if (!win) return null;
  const type = [0];
  const format = [0];
  const items = [0];
  const after = [0];
  const data = [null];
  const rc = a.f.XGetWindowProperty(a.d, win, a.atom(name), 0, PROP_MAX, 0, 0, type, format, items, after, data);
  try {
    const n = Number(items[0]);
    if (rc !== 0 || !data[0] || !n) return null;
    if (format[0] === 8) return Buffer.from(a.koffi.decode(data[0], a.koffi.array('uint8_t', n)));
    if (format[0] === 32) return Array.from(a.koffi.decode(data[0], a.koffi.array('unsigned long', n)), Number);
    return null;
  } finally {
    if (data[0]) a.f.XFree(data[0]);
  }
}

function text(a, win, name) {
  const buf = prop(a, win, name);
  return Buffer.isBuffer(buf) ? buf.toString('utf8') : '';
}

function numbers(a, win, name) {
  const v = prop(a, win, name);
  return Array.isArray(v) ? v : [];
}

const api = {
  activeWindow(a) {
    return numbers(a, a.root, '_NET_ACTIVE_WINDOW')[0] || 0;
  },
  // Bottom to top.
  clientList(a) {
    const stacking = numbers(a, a.root, '_NET_CLIENT_LIST_STACKING');
    return stacking.length ? stacking : numbers(a, a.root, '_NET_CLIENT_LIST');
  },
  windowClass(a, win) {
    const parts = text(a, win, 'WM_CLASS').split('\0').filter(Boolean);
    return parts[1] || parts[0] || '';
  },
  windowTitle(a, win) {
    return text(a, win, '_NET_WM_NAME') || text(a, win, 'WM_NAME');
  },
  windowPid(a, win) {
    return numbers(a, win, '_NET_WM_PID')[0] || 0;
  },
  windowStates(a, win) {
    const want = new Map(['_NET_WM_STATE_HIDDEN', '_NET_WM_STATE_ABOVE'].map((n) => [a.atom(n), n]));
    return numbers(a, win, '_NET_WM_STATE').map((v) => want.get(v)).filter(Boolean);
  },
  clientRect(a, win) {
    if (!win) return null;
    const root = [0];
    const gx = [0];
    const gy = [0];
    const w = [0];
    const h = [0];
    const border = [0];
    const depth = [0];
    if (!a.f.XGetGeometry(a.d, win, root, gx, gy, w, h, border, depth)) return null;
    const ox = [0];
    const oy = [0];
    const child = [0];
    if (!a.f.XTranslateCoordinates(a.d, win, a.root, 0, 0, ox, oy, child)) return null;
    return { x: ox[0], y: oy[0], width: w[0], height: h[0] };
  },
  keymap(a) {
    const keys = new Uint8Array(32);
    a.f.XQueryKeymap(a.d, keys);
    return keys;
  },
  pointerButtons(a) {
    const mask = [0];
    a.f.XQueryPointer(a.d, a.root, [0], [0], [0], [0], [0], [0], mask);
    return mask[0];
  },
  keycode(a, keysym) {
    return a.f.XKeysymToKeycode(a.d, keysym);
  },
  sendKey(a, keycode, down) {
    if (!a.fakeKey || !keycode) return false;
    a.fakeKey(a.d, keycode, down ? 1 : 0, 0);
    a.f.XFlush(a.d);
    return true;
  },
  // EWMH activation request, source 2 (pager): the window manager decides.
  activate(a, win) {
    if (!win) return false;
    const ev = Buffer.alloc(EVENT_SIZE);
    ev.writeInt32LE(33, 0); // ClientMessage
    ev.writeInt32LE(1, 16); // send_event
    ev.writeBigUInt64LE(BigInt(win), 32);
    ev.writeBigUInt64LE(BigInt(a.atom('_NET_ACTIVE_WINDOW')), 40);
    ev.writeInt32LE(32, 48); // format
    ev.writeBigInt64LE(2n, 56);
    const ok = a.f.XSendEvent(a.d, a.root, 0, ACTIVATE_MASK, ev) !== 0;
    a.f.XFlush(a.d);
    return ok;
  },
  inputFocus(a) {
    const win = [0];
    const revert = [0];
    a.f.XGetInputFocus(a.d, win, revert);
    return Number(win[0]) || 0;
  },
  // Straight to the X server: the compositor is not asked, so it neither refuses nor moves the cursor.
  setInputFocus(a, win) {
    if (!win) return false;
    a.f.XSetInputFocus(a.d, win, 2, 0); // RevertToParent, CurrentTime
    a.f.XFlush(a.d);
    return true;
  },
  repeatDelayMs(a) {
    const delay = [0];
    const interval = [0];
    return a.f.XkbGetAutoRepeatRate(a.d, 0x100, delay, interval) ? delay[0] : 0; // XkbUseCoreKbd
  },
  // Counts every new clipboard owner, a repeated copy of the same text included; null without XFixes.
  clipboardCount(a) {
    const c = a.clip;
    if (!c) return null;
    a.f.XSync(c.d, 0);
    while (a.f.XPending(c.d) > 0) {
      a.f.XNextEvent(c.d, c.event);
      if (c.event.readInt32LE(0) === c.notifyType) c.count++;
    }
    return c.count;
  },
};

// Every call answers null/0/false when X is missing or a call throws, never an exception.
function call(name, ...args) {
  const a = load();
  if (!a) return null;
  try {
    return api[name](a, ...args);
  } catch {
    return null;
  }
}

Object.assign(exports, { available: () => !!load(), call });
