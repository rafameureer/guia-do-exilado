// Usage: npm run test:linux-platform
// linux.cjs against a fake X11 layer: same exports as win32.cjs, game recognition, VK translation and the keys the game receives.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
delete process.env.HYPRLAND_INSTANCE_SIGNATURE; // activation must never reach the real compositor
const x11Path = require.resolve('../main/src/app/linux-x11.cjs');

const KS = { ctrl: 0xffe3, ctrlR: 0xffe4, alt: 0xffe9, shift: 0xffe1, esc: 0xff1b, enter: 0xff0d, f5: 0xffc2, kp3: 0xffb3, c: 0x63, d: 0x64, f: 0x66, v: 0x76 };
const NAME = new Map(Object.entries(KS).map(([k, v]) => [v, k]));
const x = { up: true, active: 0, windows: new Map(), stacking: [], buttons: 0, down: new Set(), sent: [], activated: [], clip: 0 };
const codes = new Map();
const codeOf = (ks) => {
  if (!codes.has(ks)) codes.set(ks, 8 + codes.size);
  return codes.get(ks);
};
const symOf = (kc) => [...codes].find(([, c]) => c === kc)?.[0];
const fake = {
  activeWindow: () => x.active,
  clientList: () => x.stacking,
  windowClass: (w) => x.windows.get(w)?.cls ?? '',
  windowTitle: (w) => x.windows.get(w)?.title ?? '',
  windowPid: (w) => x.windows.get(w)?.pid ?? 0,
  windowStates: (w) => x.windows.get(w)?.states ?? [],
  clientRect: (w) => x.windows.get(w)?.rect ?? null,
  keymap: () => {
    const keys = new Uint8Array(32);
    for (const ks of x.down) keys[codeOf(ks) >> 3] |= 1 << (codeOf(ks) & 7);
    return keys;
  },
  pointerButtons: () => x.buttons,
  keycode: codeOf,
  sendKey: (kc, down) => {
    const ks = symOf(kc);
    x.sent.push(`${down ? '+' : '-'}${NAME.get(ks) ?? ks}`);
    if (down) x.down.add(ks);
    else x.down.delete(ks);
    return true;
  },
  activate: (w) => (x.activated.push(w), true),
  repeatDelayMs: () => 600,
  clipboardCount: () => x.clip,
};
require.cache[x11Path] = {
  id: x11Path,
  filename: x11Path,
  loaded: true,
  exports: { available: () => x.up, call: (name, ...args) => (x.up ? fake[name](...args) : null) },
};
const linux = require('../main/src/app/linux.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const copies = () => x.sent.filter((e) => e === '+c').length;
let passed = 0;
async function test(name, fn) {
  await sleep(300); // lets the previous copy's busy flag clear
  Object.assign(x, { up: true, active: 0, stacking: [], buttons: 0, activated: [] });
  x.windows.clear();
  x.down.clear();
  x.sent.length = 0;
  linux.setExtraTitle('');
  await fn();
  passed++;
  console.log('ok -', name);
}
function window(id, cls, title, extra = {}) {
  x.windows.set(id, { cls, title, pid: 100 + id, ...extra });
  x.stacking.push(id);
  return id;
}

await test('exports exactly what win32.cjs exports', () => {
  const src = fs.readFileSync(new URL('../main/src/app/win32.cjs', import.meta.url), 'utf8');
  const names = /module\.exports = \{([^}]+)\}/.exec(src)[1].split(',').map((s) => s.trim());
  assert.deepEqual(Object.keys(linux).sort(), names.sort());
  if (process.platform === 'linux') assert.equal(require('../main/src/app/win32.cjs'), linux);
});

await test('game recognized by Proton class, Wine executable class or title; never PoE1 or a browser', () => {
  const cases = [
    ['steam_app_2694490', 'Path of Exile 2', 'classe+título'],
    ['steam_app_2694490', 'Caminho do Exílio 2', 'só classe'],
    ['pathofexile_x64.exe', 'Path of Exile 2', 'classe+título'],
    ['pathofexilesteam.exe', 'Path of Exile', ''],
    ['steam_app_238960', 'Path of Exile', ''],
    ['brave-browser', 'Path of Exile 2 - Brave', ''],
    ['firefox', 'Path of Exile 2 build guide - Mozilla Firefox', ''],
    ['Kitty', 'Path of Exile 2', 'só título'],
  ];
  for (const [cls, title, via] of cases) {
    x.windows.clear();
    x.active = window(1, cls, title);
    const fg = linux.foregroundInfo();
    assert.equal(fg.via, via, `${cls} / ${title}`);
    assert.equal(fg.poeFocused, !!via);
  }
  x.active = window(2, 'wine', 'PoE2 custom');
  linux.setExtraTitle('PoE2 Custom');
  assert.equal(linux.foregroundInfo().via, 'título do jogador');
});

await test('a native Wayland window in front (no active X window) is not the game', () => {
  window(1, 'steam_app_2694490', 'Path of Exile 2');
  x.active = 0;
  assert.deepEqual(linux.foregroundInfo(), { available: true, poeFocused: false, title: '', className: '' });
  assert.equal(linux.foregroundHandle(), null);
  assert.equal(linux.gameWindowExists(), true);
});

await test('fails closed without X: nothing is the game and no key goes out', () => {
  x.up = false;
  assert.equal(linux.foregroundInfo().available, false);
  assert.equal(linux.foregroundInfo().poeFocused, false);
  assert.equal(linux.gameWindowExists(), null);
  assert.equal(linux.sendItemCopy(), false);
  assert.equal(linux.sendKeyTap(0x1b), false);
  assert.equal(linux.clipboardSequence(), null);
  assert.equal(linux.isKeyDown(0x11), false);
  assert.deepEqual(x.sent, []);
});

await test('VK codes read the right keys and mouse buttons', () => {
  assert.equal(linux.vkOf('C'), 0x43);
  assert.equal(linux.vkOf('F5'), 0x74);
  assert.equal(linux.vkOf('Num3'), 0x63);
  x.down.add(KS.ctrlR);
  assert.equal(linux.isKeyDown(0x11), true, 'right Ctrl counts as Ctrl');
  assert.equal(linux.isKeyDown(0x12), false);
  x.down.add(KS.f5).add(KS.kp3).add(KS.d);
  assert.ok(linux.isKeyDown(0x74) && linux.isKeyDown(0x63) && linux.isKeyDown(0x44));
  assert.equal(linux.isKeyDown(0x01), false);
  x.buttons = 1 << 8;
  assert.equal(linux.isKeyDown(0x01), true);
  assert.equal(linux.isKeyDown(0x02), false);
  x.buttons = 1 << 10;
  assert.equal(linux.isKeyDown(0x02), true);
});

await test('Esc tap and Ctrl taps send the matching keys', () => {
  linux.sendKeyTap(0x1b);
  linux.sendCtrlTap(0x46);
  assert.deepEqual(x.sent, ['+esc', '-esc', '+ctrl', '+f', '-f', '-ctrl']);
});

await test('chat macro: hotkey modifiers lifted, then Enter, Ctrl+V, Enter', () => {
  x.down.add(KS.alt);
  linux.sendChatPaste('Alt+F5');
  assert.deepEqual(x.sent, ['-alt', '+enter', '-enter', '+ctrl', '+v', '-v', '-ctrl', '+enter', '-enter']);
});

await test('omnikey: one Ctrl+Alt+C, nothing left down, a second press while busy is dropped', async () => {
  assert.equal(linux.sendItemCopy(), true);
  assert.equal(linux.sendItemCopy(), false);
  await sleep(150);
  assert.equal(copies(), 1);
  assert.equal(x.down.size, 0);
});

await test('compare: no copy while the letter is held, one clean Ctrl+Alt+C after release', async () => {
  for (const k of [KS.ctrl, KS.shift, KS.c]) x.down.add(k);
  let sent = 0;
  linux.copyItemAfterRelease('Ctrl+Shift+C', () => sent++, () => true);
  await sleep(60);
  assert.equal(copies(), 0);
  x.down.delete(KS.c);
  await sleep(60);
  assert.equal(copies(), 1);
  assert.equal(sent, 1);
  assert.ok(x.sent.indexOf('-shift') < x.sent.indexOf('+c'), 'Shift lifted before the copy');
  await sleep(200);
  assert.ok(!x.down.has(KS.alt), 'Alt not left down');
});

await test('compare: game lost focus before the release, nothing is sent', async () => {
  for (const k of [KS.ctrl, KS.shift, KS.c]) x.down.add(k);
  let focused = true;
  linux.copyItemAfterRelease('Ctrl+Shift+C', () => {}, () => focused);
  await sleep(30);
  focused = false;
  x.down.delete(KS.c);
  await sleep(60);
  assert.deepEqual(x.sent, []);
});

await test('price with Ctrl+Alt held: only C is tapped', async () => {
  x.down.add(KS.ctrl).add(KS.alt);
  linux.copyItemForPrice('Ctrl+Alt+D');
  assert.deepEqual(x.sent, ['-d', '+c', '-c']);
  await sleep(80);
  assert.ok(x.down.has(KS.ctrl) && x.down.has(KS.alt), 'player keys untouched');
});

await test('price with Alt let go right away: Alt pressed again until the copy ends, Ctrl untouched', async () => {
  x.down.add(KS.ctrl).add(KS.alt);
  let rep = null;
  linux.copyItemForPrice('Ctrl+Alt+D', (r) => (rep = r));
  x.down.delete(KS.alt);
  await sleep(20);
  assert.ok(x.down.has(KS.alt), 'Alt held again for the game');
  await sleep(70);
  assert.ok(!x.down.has(KS.alt), 'Alt let go at the end');
  assert.ok(x.down.has(KS.ctrl), 'Ctrl still held by the player is untouched');
  assert.equal(copies(), 1);
  assert.deepEqual(rep, { held: ['ctrl', 'alt'], early: ['alt'] });
});

await test('price with a held Shift: Shift is lifted and never pressed back', async () => {
  x.down.add(KS.ctrl).add(KS.shift);
  linux.copyItemForPrice('Ctrl+Shift+D');
  await sleep(80);
  assert.ok(x.sent.indexOf('-shift') < x.sent.indexOf('+c'));
  assert.ok(!x.sent.includes('+shift'));
  assert.ok(!x.down.has(KS.alt), 'Alt pressed for the copy is let go');
});

await test('windows: handles compare by id, game rect and z-order from the X stacking list', () => {
  const game = window(5, 'steam_app_2694490', 'Path of Exile 2', { rect: { x: 0, y: 0, width: 1920, height: 1080 } });
  const hud = window(9, 'guia-do-exilado', 'HUD');
  assert.equal(linux.sameWindow(game, 5), true);
  assert.equal(linux.sameWindow(null, null), false);
  assert.deepEqual(linux.gameClientRect(), { x: 0, y: 0, width: 1920, height: 1080 });
  x.windows.get(game).states = ['_NET_WM_STATE_HIDDEN'];
  assert.equal(linux.gameClientRect(), null);
  const handle = (id) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(id));
    return b;
  };
  assert.deepEqual(linux.windowZOrder([handle(game), handle(hud), handle(77)]), [1, 0, -1]);
  assert.equal(linux.focusGameWindow(), true);
  assert.deepEqual(x.activated, [game]);
});

await test('degraded calls answer what callers already handle', () => {
  assert.equal(linux.watchForeground(() => {}), false);
  assert.equal(linux.foregroundGameElevated(), false);
  assert.equal(linux.gameWindowBelow(Buffer.alloc(8)), null);
  assert.equal(linux.keyRepeatDelayMs(), 600);
  x.clip = 3;
  assert.equal(linux.clipboardSequence(), 3);
});

await test('Xwayland behind the input portal is read from its command line', () => {
  const { xtestBehindPortal } = require('../main/src/app/xtest-portal.cjs');
  const proc = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-proc-'));
  const add = (pid, args) => {
    fs.mkdirSync(path.join(proc, pid));
    fs.writeFileSync(path.join(proc, pid, 'cmdline'), args.join('\0') + '\0');
  };
  add('10', ['/usr/bin/Xwayland', ':0', '-rootless']);
  add('11', ['bash', '-c', 'echo Xwayland -enable-ei-portal']);
  fs.mkdirSync(path.join(proc, 'self'));
  assert.equal(xtestBehindPortal(proc), false);
  add('12', ['/usr/bin/Xwayland', ':1', '-rootless', '-enable-ei-portal']);
  assert.equal(xtestBehindPortal(proc), true);
  assert.equal(xtestBehindPortal(path.join(proc, 'missing')), false);
  fs.rmSync(proc, { recursive: true });
});

console.log(`\n${passed} testes ok`);
