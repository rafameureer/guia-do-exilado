import fs from 'node:fs';
import path from 'node:path';

// Keep affix identity alongside tier levels. Group each base separately
// so the same family on several armour bases doesn't inflate the tier count.
export function priceTiers() {
  const dir = path.resolve(import.meta.dirname, '../renderer/public/data/craft');
  const index = {};
  const names = {
    body: 'chest',
    quarterstaff: 'warstaff',
    axe1: 'oneaxe',
    axe2: 'twoaxe',
    mace1: 'onemace',
    mace2: 'twomace',
    sword1: 'onesword',
    sword2: 'twosword',
  };
  for (const file of fs.readdirSync(dir).sort()) {
    if (!file.endsWith('.json') || file === 'index.json') continue;
    const { kind, mods } = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const byText = (index[names[kind] ?? kind] ??= {});
    for (const family of Object.values(Object.groupBy(mods, (m) => m.fam))) {
      family.sort((a, b) => b.lvl - a.lvl);
      const levels = family.map((m) => m.lvl);
      const names = family.map((m) =>
        [m.name?.en, m.name?.pt].filter(Boolean).map((s) => s.toLowerCase()),
      );
      for (const m of family) {
        // Keep a hybrid affix under its full multi-line key, not as two independent rolls.
        if (!m.en) continue;
        const key = m.en
          .toLowerCase()
          .replace(/\(\d+(?:\.\d+)?[—–-]\d+(?:\.\d+)?\)|\d+(?:\.\d+)?/g, '#')
          .replace(/\+#/g, '#')
          .replace(/^\+/gm, '');
        const entries = (byText[key] ??= []);
        if (
          !entries.some(
            (e) => e.family === m.fam && e.gen === m.gen && e.levels.join() === levels.join(),
          )
        )
          entries.push({ levels, tags: m.tags ?? [], family: m.fam, gen: m.gen, names });
      }
    }
  }
  return index;
}
