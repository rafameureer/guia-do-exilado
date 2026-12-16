// Usage: npm run test:linux
// Linux lookup of the game, its log and the loot filter folder, on a fake Steam tree in a temp folder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { requireMain } from './fixtures/test-harness.mjs';

const require = createRequire(import.meta.url);
const { linuxSteamRoots, linuxSteamLibraries, linuxGameFolders, findClientLogs, gameFolders, knownLinuxLibraries } = require('../main/src/host-files/poe-paths.cjs');
const { linuxCandidates, findGameDir, gameDirCandidates } = require('../main/src/lootfilter/filter-paths.cjs');

let checked = 0;
let errors = 0;
const test = async (name, fn) => {
  checked++;
  try {
    await fn();
  } catch (err) {
    errors++;
    console.error(`FALHOU: ${name}\n  ${err.message}`);
  }
};

const GAME = path.join('steamapps', 'common', 'Path of Exile 2');
const mkdir = (...parts) => fs.mkdirSync(path.join(...parts), { recursive: true });

// home/.local/share/Steam is the real client; ~/.steam/steam and ~/.steam/root point to it, and its
// libraryfolders.vdf lists itself plus two more libraries (one on another disk, one that is gone).
function fakeSteam() {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gde-linux-')));
  const home = path.join(tmp, 'home');
  const steam = path.join(home, '.local', 'share', 'Steam');
  const libA = path.join(tmp, 'disk-a', 'SteamLibrary');
  const libB = path.join(tmp, 'disk-b', 'SteamLibrary');
  const gone = path.join(tmp, 'unplugged', 'SteamLibrary');
  mkdir(steam, 'steamapps');
  mkdir(libA, GAME, 'logs');
  mkdir(libB, 'steamapps');
  mkdir(home, '.steam');
  fs.symlinkSync(steam, path.join(home, '.steam', 'steam'));
  fs.symlinkSync(steam, path.join(home, '.steam', 'root'));
  const vdf = ['"libraryfolders"', '{', ...[steam, libA, libB, gone].map((p, i) => `\t"${i}"\n\t{\n\t\t"path"\t\t"${p}"\n\t}`), '}'].join('\n');
  fs.writeFileSync(path.join(steam, 'steamapps', 'libraryfolders.vdf'), vdf);
  return { tmp, home, steam, libA, libB, gone };
}

await test('Steam roots cover native, Flatpak and Snap installs under the given home', () => {
  const roots = linuxSteamRoots('/home/u');
  assert.ok(roots.includes('/home/u/.local/share/Steam'));
  assert.ok(roots.includes('/home/u/.steam/steam'));
  assert.ok(roots.includes('/home/u/.var/app/com.valvesoftware.Steam/.local/share/Steam'));
  assert.ok(roots.includes('/home/u/snap/steam/common/.local/share/Steam'));
  assert.ok(roots.every((r) => r.startsWith('/home/u/')));
});

await test('libraries: the client, every vdf path, once each even through symlinks', async () => {
  const t = fakeSteam();
  try {
    const libs = await linuxSteamLibraries(t.home);
    assert.deepEqual([...libs].sort(), [t.steam, t.libA, t.libB, t.gone].sort());
  } finally {
    fs.rmSync(t.tmp, { recursive: true, force: true });
  }
});

await test('a home without Steam has no libraries and no game folders', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-linux-'));
  try {
    assert.deepEqual(await linuxSteamLibraries(tmp), []);
    assert.deepEqual(await linuxGameFolders(tmp), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await test('game folders: Path of Exile 2 inside each library, and the log is found in the one that has it', async () => {
  const t = fakeSteam();
  try {
    const folders = await linuxGameFolders(t.home);
    assert.equal(folders.length, 4);
    assert.equal(new Set(folders).size, 4);
    assert.ok(folders.includes(path.join(t.libA, GAME)));
    const log = path.join(t.libA, GAME, 'logs', 'Client.txt');
    fs.writeFileSync(log, 'x');
    const found = await findClientLogs(folders);
    assert.deepEqual(found.map((f) => f.file), [log]);
  } finally {
    fs.rmSync(t.tmp, { recursive: true, force: true });
  }
});

const PFX_USER = path.join('steamapps', 'compatdata', '2694490', 'pfx', 'drive_c', 'users', 'steamuser');
const MY_GAMES = path.join('My Games', 'Path of Exile 2');

await test('filter folder candidates: Documents and My Documents of the PoE2 prefix in each library', () => {
  const out = linuxCandidates(['/a', '/b']);
  assert.deepEqual(out, [
    path.join('/a', PFX_USER, 'Documents', MY_GAMES),
    path.join('/a', PFX_USER, 'My Documents', MY_GAMES),
    path.join('/b', PFX_USER, 'Documents', MY_GAMES),
    path.join('/b', PFX_USER, 'My Documents', MY_GAMES),
  ]);
  assert.deepEqual(linuxCandidates([]), []);
});

await test('filter folder: the Proton prefix that has OnlineFilters wins over an empty one and the native Documents', async () => {
  const t = fakeSteam();
  try {
    const empty = path.join(t.steam, PFX_USER, 'Documents', MY_GAMES);
    const real = path.join(t.libA, PFX_USER, 'My Documents', MY_GAMES);
    mkdir(empty);
    mkdir(real, 'OnlineFilters');
    const docs = path.join(t.home, 'Documents');
    const candidates = [...gameDirCandidates(docs, {}), ...linuxCandidates(await linuxSteamLibraries(t.home))];
    assert.equal(findGameDir(candidates), real);
  } finally {
    fs.rmSync(t.tmp, { recursive: true, force: true });
  }
});

await test('the libraries of the last scan are there for the synchronous filter lookup', async () => {
  const t = fakeSteam();
  const home = process.env.HOME;
  try {
    process.env.HOME = t.home;
    if (process.platform === 'linux') {
      await gameFolders();
      assert.deepEqual([...knownLinuxLibraries()].sort(), [t.steam, t.libA, t.libB, t.gone].sort());
    }
  } finally {
    process.env.HOME = home;
    fs.rmSync(t.tmp, { recursive: true, force: true });
  }
});

await test('update on Linux: check still works, install downloads nothing and points to the Releases page', async () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const fetchBefore = globalThis.fetch;
  const fetched = [];
  try {
    Object.defineProperty(process, 'platform', { value: 'linux' });
    const electron = { app: { getVersion: () => '0.8.3', isPackaged: true, getPath: () => os.tmpdir(), quit: () => undefined } };
    const { Updater } = requireMain('app/updater.cjs', { electron, real: ['app/lang.cjs'] });
    const assets = [{ name: 'Guia-0.9.0-instalador.exe', browser_download_url: 'https://github.com/x/a.exe', size: 1 }];
    globalThis.fetch = async (url) => {
      fetched.push(String(url));
      return { status: 200, ok: true, json: async () => ({ tag_name: '0.9.0', html_url: 'https://github.com/x', body: '', assets }) };
    };
    delete process.env.GDE_FAKE_VERSION;
    const up = new Updater(() => undefined);
    assert.equal((await up.check()).state, 'available');
    await up.install();
    assert.equal(up.status.state, 'error');
    assert.match(up.status.error, /github\.com\/zahduk\/guia-do-exilado\/releases/);
    assert.equal(fetched.length, 1);
  } finally {
    Object.defineProperty(process, 'platform', platform);
    globalThis.fetch = fetchBefore;
  }
});

console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `linux: ${checked} testes OK`);
process.exit(errors ? 1 : 0);
