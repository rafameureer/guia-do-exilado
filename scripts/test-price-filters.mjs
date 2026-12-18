// Price check filters (price-check/filters/*) built from the real texts copied from the game.
// The part that matches mods needs the trade lists the app saved (open one price check before running); without them it is skipped.
// Usage: node --no-warnings scripts/test-price-filters.mjs
import assert from 'node:assert/strict';
import { EMPTY_DATA, fixtureText, loadFixtures, loadTradeData, makePriceData, ptTranslator, runner } from './item-fixtures.mjs';

const { parseItem } = await import('../renderer/src/parser/item-parser.ts');
const { buildPlan } = await import('../renderer/src/web/price-check/filters/create-plan.ts');
const { createStatFilters } = await import('../renderer/src/web/price-check/filters/create-stat-filters.ts');
const { createBasePlan } = await import('../renderer/src/web/price-check/filters/create-item-filters.ts');
const { applyRange } = await import('../renderer/src/web/price-check/filters/adjust-filters.ts');
const { withRange, propRange, value, bounds, num, avgRange, nf, typesFor } = await import('../renderer/src/web/price-check/filters/util.ts');
const { pseudoFilters } = await import('../renderer/src/web/price-check/filters/pseudo/pseudo-mods.ts');
const { emptyModifierFilter } = await import('../renderer/src/web/price-check/filters/pseudo/empty-modifiers.ts');
const { propertyFilters, applyQuality } = await import('../renderer/src/web/price-check/filters/pseudo/item-property.ts');
const { mapFilters } = await import('../renderer/src/web/price-check/filters/pseudo/map-property.ts');
const { canonicalClass } = await import('../renderer/src/web/price-check/filters/item-classes.ts');
const { buildSearchQuery } = await import('../renderer/src/web/price-check/trade/pathofexile-trade.ts');

const { test, note, done } = runner('filtros do price check');
const fixtures = loadFixtures();
const byName = (n) => fixtureText(fixtures, n);
const EXACT = 0;
const BROAD = 10;

const { suggestFilters: rank, displayScore } = await import('../renderer/src/web/price-check/filters/smart-filters.ts');
const { priceTiers } = await import('../dataParser/price-tiers.mjs');
const tiers = priceTiers();
const suggestFilters = (plan,range) => rank(plan,range,tiers);
const { estimatePrice } = await import('../renderer/src/web/price-check/trade/estimate.ts');

{
  function stat(key, value, tier) {
    return {
      key,
      value,
      tier,
      kind: 'stat',
      tag: 'explicit',
      tradeId: 'explicit.' + key,
      min: Math.floor(value * 0.9),
      max: null,
      enabled: false,
    };
  }
  function prop(propKey, value) {
    return {
      key: 'prop:' + propKey,
      kind: 'prop',
      tag: 'property',
      propKey,
      value,
      min: value * 0.9,
      max: null,
      enabled: true,
    };
  }
  function plan(stats, category = 'accessory.ring') {
    const filters = {
      rarity: {},
      ilvl: {},
      quality: {},
      sockets: {},
      reqLevel: {},
      gemLevel: {},
      gemSockets: {},
      tier: {},
      mirrored: 'any',
    };
    return {
      category,
      mode: 'search',
      preset: 'pseudo',
      rarity: 'Rare',
      filters,
      stats: [...pseudoFilters(stats, 10), ...stats],
    };
  }
  const active = (p) =>
    buildSearchQuery(p, 'securable', '').query.stats[0].filters.filter((x) => !x.disabled);
  const keys = (p) =>
    Array.from(
      p.stats.filter((x) => x.enabled),
      (x) => x.key,
    );

  const rolled = (key, value, tier, lo, hi) => ({ ...stat(key, value, tier), lo, hi });
  const score = (p, key) => Number(displayScore(p.stats.find((r) => r.key === key).score));

  test('filtros inteligentes: defesa, vida, atributos e resistências sem duplicar mods', () => {
    const ele = 'pseudo.pseudo_total_elemental_resistance';
    const helm = plan(
      [
        stat('# to maximum life', 158, 3),
        stat('# to strength', 24, 4),
        stat('# to intelligence', 26, 4),
        stat('#% to cold resistance', 35, 3),
        { ...prop('ar', 728), orig: 728, text: 'Armour: 728' },
        stat('# to armour', 173, 2),
        stat('#% increased armour', 33, 2),
      ],
      'armour.helmet',
    );
    const helmet = suggestFilters(applyQuality(helm, { quality: 0, mods: [] }, 20, 10), 10);
    assert.equal(helmet.stats.find((r) => r.propKey === 'ar').value, 873);
    assert.equal(
      applyQuality(helmet, { quality: 0, mods: [] }, null, 10).stats.find((r) => r.propKey === 'ar')
        .value,
      728,
    );
    assert.deepEqual(
      Object.fromEntries(helmet.stats.filter((r) => r.enabled).map((r) => [r.key, r.value])),
      {
        'pseudo.pseudo_total_attributes': 50,
        'pseudo.pseudo_total_life': 206,
        [ele]: 35,
        'prop:ar': 873,
      },
    );
    assert.equal(active(helmet).length, 3);
    assert.equal(active(helmet).find((r) => r.id.endsWith('total_attributes')).value.min, 45);

    assert.equal(suggestFilters({ ...helm, rarity: 'Unique' }, 10), null);
    assert.equal(suggestFilters({ ...helm, preset: 'base' }, 10), null);
    assert.equal(suggestFilters({ ...helm, statsIgnored: true }, 10), null);
  });
  test('aljava: duas somas independentes e filtros editáveis', () => {
    const attack = (name, id, lo, hi, tier) => ({
      ...stat('adds # to # ' + name + ' damage to attacks', (lo + hi) / 2, tier),
      tradeId: 'explicit.stat_' + id,
    });
    const quiver = plan(
      [
        rolled('# to dexterity', 25, 3, 25, 27),
        stat('#% increased magnitude of poison you inflict', 21),
        attack('physical', 3032590688, 10, 13, 4),
        attack('fire', 1573130764, 23, 35, 1),
        attack('cold', 4067062424, 13, 20, 3),
        rolled('#% increased critical hit chance for attacks', 29, 3, 25, 29),
        rolled('bow attacks have #% surpassing chance to fire an additional projectile', 36, 2, 25, 40),
      ],
      'armour.quiver',
    );
    quiver.filters.ilvl.min = 79;
    const q = suggestFilters(quiver, 10);
    const weighted = (p) =>
      buildSearchQuery(p, 'online', '').query.stats.filter((g) => g.type.startsWith('weight'));
    assert.equal(keys(q).length, 4);
    assert.equal(score(q, 'bow attacks have #% surpassing chance to fire an additional projectile'), 4.4);
    assert.equal(score(q, '#% increased critical hit chance for attacks'), 5.1);
    assert.equal(score(q, 'pseudo.pseudo_total_attributes'), 1.5);
    assert.equal(active(q).length, 2);
    assert(keys(q).some((k) => k.includes('critical')));
    assert(keys(q).some((k) => k.includes('projectile')));
    assert.equal(q.stats.find((r) => r.key.endsWith('total_attributes')).value, 25);
    assert.deepEqual(
      Array.from(
        q.stats.filter((r) => r.weights),
        (r) => r.value,
      ),
      [11.5, 45.5],
    );
    assert.deepEqual(
      Array.from(weighted(q), (g) => g.type),
      ['weight', 'weight2'],
    );
    assert.deepEqual(
      Array.from(weighted(q), (g) => g.value.min),
      [10.35, 40.95],
    );
    assert(weighted(q)[1].filters.some((r) => r.id === 'explicit.stat_1754445556'));
    assert(!JSON.stringify(buildSearchQuery(q, 'online', '')).includes('pseudo_adds'));
    assert.deepEqual(
      Array.from(weighted(applyRange(suggestFilters(quiver, 10), 0)), (g) => g.value.min),
      [11.5, 45.5],
    );
    q.stats.find((r) => r.weights).enabled = false;
    assert.equal(weighted(q).length, 1);
    assert.equal(weighted(q)[0].type, 'weight');
    const mixed = suggestFilters(
      plan(
        [attack('physical', 3032590688, 10, 13, 4), attack('chaos', 674553446, 4, 6, 3)],
        'armour.quiver',
      ),
      10,
    );
    assert.equal(weighted(mixed).length, 1);
    assert.equal(mixed.stats.find((r) => r.weights).value, 16.5);
    assert.equal(weighted(quiver).length, 0);
  });
  const implicit = (key, value) => ({ ...stat(key, value), tag: 'implicit' });
  const atLevel = (p, level) => {
    p.filters.ilvl.min = level;
    return p;
  };


  test('amuleto: só raridade supera o corte, sem preencher as quatro vagas', () => {
    const p = atLevel(
      plan(
        [
          implicit('#% increased mana regeneration rate', 24),
          rolled('# to maximum energy shield', 75, 2, 71, 79),
          rolled('#% increased evasion rating', 11, 7, 10, 14),
          rolled('#% increased maximum life', 6, 2, 5, 6),
          rolled('# to intelligence', 31, 1, 31, 33),
          rolled('#% to fire resistance', 26, 4, 26, 30),
          rolled('#% increased rarity of items found', 18, 1, 15, 18),
        ],
        'accessory.amulet',
      ),
      80,
    );
    const rated = suggestFilters(p, 10);
    assert.deepEqual(keys(rated), ['#% increased rarity of items found']);
    assert.equal(score(rated, '# to maximum energy shield'), 2.6);
    assert.equal(score(rated, '#% increased evasion rating'), 0.4);
    assert.equal(score(rated, '#% increased maximum life'), 1.8);
    assert.equal(score(rated, 'pseudo.pseudo_total_attributes'), 2.8);
    assert.equal(score(rated, 'pseudo.pseudo_total_elemental_resistance'), 2.9);
    assert.equal(score(rated, '#% increased rarity of items found'), 4.5);
    assert.equal(score(rated, '#% increased mana regeneration rate'), 0);
  });

  test('arco: DPS, precisão e roubo de mana, sem o projétil implícito', () => {
    // Reconstructed bounds, not an original clipboard export.
    const item = {
      quality: 0,
      mods: [],
      properties: [
        { label: 'Physical Damage', value: '64-144' },
        { label: 'Attacks per Second', value: '1.15' },
      ],
    };
    const p = atLevel(
      plan(
        [
          ...propertyFilters(item, 10),
          implicit('bow attacks have #% surpassing chance to fire an additional projectile', 50),
          rolled('# to accuracy rating', 214, 5, 168, 236),
          rolled('#% increased physical damage', 87, 5, 85, 109),
          rolled('leeches #% of physical damage as mana', 7.31, 2, 7, 7.9),
          stat('#% increased attribute requirements', -25, 3),
          rolled('# to dexterity', 31, 1, 31, 33),
        ],
        'weapon.bow',
      ),
      80,
    );
    const rated = applyQuality(suggestFilters(p, 10), item, 20, 10);
    assert.deepEqual(keys(rated), [
      'prop:pdps',
      '# to accuracy rating',
      'leeches #% of physical damage as mana',
    ]);
    assert.equal(rated.stats.find((r) => r.propKey === 'pdps').value.toFixed(1), '142.6');
    assert.equal(score(rated, 'leeches #% of physical damage as mana'), 3.9);
    assert.equal(score(rated, 'pseudo.pseudo_total_attributes'), 2);
    assert.equal(score(rated, 'prop:pdps'), 4.9);
    assert.equal(score(rated, '# to accuracy rating') >= 3, true);
  });

  test('aljava: vida por inimigo morto e velocidade T1 contam, crítico implícito não', () => {
    const p = plan(
      [
        implicit('#% increased critical hit chance', 20),
        rolled('#% increased attack speed', 14, 1, 14, 16),
        rolled('gain # life per enemy killed', 44, 1, 41, 53),
        {
          ...stat('adds # to # fire damage to attacks', 48.5, 1),
          tradeId: 'explicit.stat_1573130764',
        },
      ],
      'armour.quiver',
    );
    const rated = suggestFilters(p, 10);
    assert.deepEqual(keys(rated), [
      'pseudo.pseudo_adds_elemental_damage_to_attacks',
      '#% increased attack speed',
      'gain # life per enemy killed',
    ]);
    assert.equal(score(rated, 'gain # life per enemy killed'), 4.1);
    assert(rated.stats.every((r) => Number.isFinite(r.score)));
  });

  test('mesmo texto de raridade distingue prefixo e sufixo e explica a pontuação', () => {
    const key = '#% increased rarity of items found';
    for (const [side, name, family] of [
      ['prefix', "Hoarder's", 'ItemFoundRarityIncreasePrefix'],
      ['suffix', 'of Archaeology', 'ItemFoundRarityIncrease'],
    ]) {
      const affix = { id: 1, side, name, keys: [key], tier: 1, roll: 1 };
      const result = suggestFilters(
        plan([{ ...stat(key, 18, 1), affixes: [affix] }], 'accessory.amulet'),
        10,
      ).stats[0];
      assert.equal(result.breakdown.family, family);
      assert.equal(result.breakdown.side, side);
      const { tier, tags, roll, bonus } = result.breakdown;
      assert.equal(result.score, tier + tags + roll + bonus);
      assert.equal(result.score, 4.5);
    }
  });
  test('seleção estável em empate, no máximo duas somas e apenas explícitos', () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({
      ...stat('fixture' + i, 15, 1),
      tags: ['damage'],
      weights: i < 3 ? ['explicit.test'] : undefined,
    }));
    const result = suggestFilters(
      plan([...rows, { ...rows[0], tag: 'crafted', key: 'crafted' }], 'weapon.bow'),
      10,
    );
    assert.deepEqual(keys(result), ['fixture0', 'fixture1', 'fixture3', 'fixture4']);
    assert.equal(result.stats.at(-1).score, 0);
  });

  test('estimativa local: descarta preços extremos, agrupa vendedores e aceita uma referência', () => {
    const estimate = (...prices) =>
      estimatePrice(
        prices.map((div, i) => ({ div, account: String(i) })),
        40,
      );
    assert.equal(estimate(null, 0), null);
    assert.equal(estimate(1).level, 'low');
    assert.equal(estimate(1, 3).mid, 2);
    assert.equal(estimate(0.01, 9, 10, 10, 11, 500).n, 4);
    assert.equal(
      estimatePrice(
        [
          { account: 'a', div: 2 },
          { account: 'a', div: 4 },
        ],
        3,
      ).n,
      1,
    );
    const magic = {
      ...plan(
        [stat('# to level of all spell skills', 4), stat('#% increased light radius', 50, 1)],
        'weapon.wand',
      ),
      rarity: 'Magic',
    };
    assert.deepEqual(keys(suggestFilters(magic, 10)), ['# to level of all spell skills']);
  });
}

const { comparableStats, distanceToItem } =
  await import('../renderer/src/web/price-check/trade/comparable.ts');
const { toTip } = await import('../renderer/src/web/price-check/trade/price-tip.ts');
const entries = (type, templates) => ({
  id: type,
  entries: templates.map((text, i) => ({ text, id: type + '.stat_' + (i + 1) })),
});
const testData = await makePriceData({
  items: [],
  static: [],
  stats: [
    entries('explicit', [
      '+# to maximum Mana',
      '+# to Intelligence',
      '#% increased Movement Speed',
      '+#% to Cold Resistance',
      '+# to Evasion Rating',
      '+# to maximum Energy Shield',
      '#% increased Physical Damage',
      'Leeches #% of Physical Damage as Life',
      '#% reduced Freeze Duration on you',
    ]),
    entries('implicit', ['#% increased Bolt Speed']),
  ],
});
const prices = (...divs) => divs.map((div, i) => ({ div, account: 'seller' + i }));
const evidence = (plan) => ({ plan, simplified: false, likelyFixed: false });

test('Steelpoint Shoes: híbrido compartilha nota, mana e atributos ficam na busca', () => {
  const raw = `Item Class: Boots
Rarity: Rare
Fixture
Steelpoint Shoes
--------
Quality: +20% (augmented)
Evasion Rating: 175 (augmented)
Energy Shield: 54 (augmented)
--------
Item Level: 81
--------
{ Prefix Modifier "Mana" (Tier: 6) — Mana }
+36(35-54) to maximum Mana
{ Suffix Modifier "Intelligence" (Tier: 1) — Attribute }
+33(31-33) to Intelligence
{ Prefix Modifier "Speed" (Tier: 2) — Speed }
30% increased Movement Speed
{ Suffix Modifier "Cold" (Tier: 2) — Elemental, Cold, Resistance }
+38(36-40)% to Cold Resistance
{ Prefix Modifier "Hybrid" (Tier: 2) — Evasion, Energy Shield }
+60(42-64) to Evasion Rating
+17(16-21) to maximum Energy Shield
{ Suffix Modifier "Freeze" (Tier: 4) — Cold }
41% reduced Freeze Duration on you`;
  const item = parseItem(raw);
  const plan = suggestFilters(buildPlan(item, testData, 10), 10);
  const picked = plan.stats.filter((s) => s.enabled);
  assert.deepEqual(
    picked.map((s) => [s.key, s.value, displayScore(s.score)]),
    [
      ['pseudo.pseudo_total_attributes', 33, '3.3'],
      ['pseudo.pseudo_total_elemental_resistance', 38, '3.8'],
      ['pseudo.pseudo_total_mana', 102, '3.3'],
      ['pseudo.pseudo_increased_movement_speed', 30, '5.0'],
    ],
  );
  const defences = plan.stats.filter((s) => s.kind === 'prop');
  assert.deepEqual(
    defences.map((s) => displayScore(s.score)),
    ['2.4', '2.4'],
  );
  assert.deepEqual(defences[0].sourceIds, defences[1].sourceIds);
  assert(!buildSearchQuery(plan, 'securable').query.filters.equipment_filters);
  const tip = toTip({
    name: 'Fixture',
    typeLine: 'Steelpoint Shoes',
    explicitMods: [
      '+36 to maximum Mana',
      '+33 to Intelligence',
      '30% increased Movement Speed',
      '+38% to Cold Resistance',
    ],
  });
  const comparable = comparableStats({ tip, quality: 20 }, item, plan, testData);
  assert.equal(distanceToItem(plan.stats, comparable), 0);
  const broad = estimatePrice(prices(...Array(10).fill(1)), 10000, evidence(plan));
  assert.equal(broad.reason, 'broad');
  assert.equal(broad.floor, 1);
  assert.equal(broad.mid, null);
  assert.equal(broad.level, 'low');
});

test('Flexed Crossbow: roubo de vida e DPS corrigido, sem velocidade implícita', () => {
  const item = parseItem(`Item Class: Crossbows
Rarity: Magic
Flexed Crossbow
--------
Physical Damage: 112-224 (augmented)
Critical Hit Chance: 5.00%
Attacks per Second: 1.60
Reload Time: 0.85
--------
Item Level: 81
--------
{ Implicit Modifier }
29(20-30)% increased Bolt Speed
--------
{ Prefix Modifier "Physical" (Tier: 3) — Damage, Physical, Attack }
149(135-154)% increased Physical Damage
{ Suffix Modifier "Life" (Tier: 1) — Life, Physical, Attack }
Leeches 9.86(9-9.9)% of Physical Damage as Life`);
  const plan = applyQuality(suggestFilters(buildPlan(item, testData, 10), 10), item, 20, 10);
  assert.deepEqual(
    plan.stats.filter((s) => s.enabled).map((s) => [s.key, displayScore(s.score)]),
    [
      ['prop:pdps', '5.8'],
      ['leeches #% of physical damage as life', '5.2'],
    ],
  );
  const q = buildSearchQuery(plan, 'securable').query;
  assert.equal(q.filters.equipment_filters.filters.pdps.min, 289.4);
  assert.equal(q.stats[0].filters.find((f) => !f.disabled).value.min, 8.87);
  const tip = toTip({
    typeLine: 'Flexed Crossbow',
    properties: [
      { name: 'Physical Damage', values: [['112-224', 1]] },
      { name: 'Attacks per Second', values: [['1.60', 0]] },
    ],
    explicitMods: ['Leeches 9.86% of Physical Damage as Life'],
  });
  assert.equal(
    distanceToItem(plan.stats, comparableStats({ tip, quality: 0 }, item, plan, testData)),
    0,
  );
  const single = estimatePrice(prices(2), 1, evidence(plan));
  assert.deepEqual([single.reason, single.floor, single.level], ['single', 2, 'low']);
});

test('estimativa: escolhe comparáveis por proximidade e separa piso e confiança', () => {
  const plan = {
    stats: [
      { enabled: true, sourceIds: [0], score: 4 },
      { enabled: true, sourceIds: [1], score: 3.2 },
    ],
  };
  const offers = prices(...Array(10).fill(1), ...Array(10).fill(9)).map((r) => ({
    ...r,
    distance: r.div === 1 ? 0.5 : 0.02,
  }));
  const estimate = estimatePrice(
    [
      ...offers,
      { div: 0.01, account: 'gone', gone: true },
      { div: 0.05, account: 'mine', mine: true },
    ],
    20,
    evidence(plan),
  );
  assert.deepEqual([estimate.floor, estimate.mid, estimate.level], [1, 9, 'mid']);
  const close = offers.map(o => ({...o, div: 9, distance: 0.01}));
  assert.equal(estimatePrice(close, 20, evidence(plan)).level, 'high');
  assert.equal(estimatePrice(close, 20, evidence(plan)).n, 20);
  assert.equal(estimatePrice(offers.slice(0, 10), 10, evidence(plan)).mid, null);
  assert.equal(estimatePrice(offers, 20, { ...evidence(plan), simplified: true }).level, 'low');
  assert.equal(estimatePrice(offers, 20, { ...evidence(plan), likelyFixed: true }).mid, null);
  assert.equal(estimatePrice(offers, 20, evidence({ stats: plan.stats.slice(0, 1) })).level, 'low');
  assert.equal(
    estimatePrice(
      [
        { account: 'X', div: 4 },
        { account: 'x', div: 1 },
      ],
      2,
    ).floor,
    1,
  );
  assert.equal(estimatePrice(prices(NaN, 0, null, Infinity), 4), null);
});

// Range sanity shared by every plan.
function checkRanges(label, plan, range) {
  for (const s of plan.stats) {
    for (const k of ['value', 'min', 'max']) if (s[k] !== null && s[k] !== undefined) assert.ok(Number.isFinite(s[k]), `${label}: ${s.text}.${k} = ${s[k]}`);
    if (s.min !== null && s.max !== null) assert.ok(s.min <= s.max, `${label}: ${s.text} min ${s.min} > max ${s.max}`);
    if (s.value === null || s.option !== undefined) continue;
    if (s.propKey === 'reload_time') {
      assert.ok(s.max >= s.value, `${label}: recarga ${s.max} < ${s.value}`);
      continue;
    }
    assert.ok(s.min <= s.value + 1e-9, `${label}: ${s.text} min ${s.min} > valor ${s.value}`);
    const fixed = plan.fixedRange || range === EXACT;
    if (fixed) assert.ok(s.value - s.min < 0.011, `${label}: exato mas ${s.text} min ${s.min} != ${s.value}`);
    // Uniques widen by a share of the roll range (EE2), not of the value.
    const spread = plan.rarity === 'Unique' && s.kind === 'stat' && s.hi > s.lo ? Math.max(s.lo, s.value - (s.hi - s.lo) * 0.1) : s.value >= 0 ? s.value * 0.9 : s.value * 1.1;
    if (!fixed) assert.ok(s.min >= spread - 1.01, `${label}: amplo demais em ${s.text}: ${s.min}`);
  }
  for (const n of ['ilvl', 'quality', 'gemLevel', 'tier', 'sockets', 'gemSockets']) {
    const f = plan.filters[n];
    for (const k of ['min', 'max']) if (f[k] !== null) assert.ok(Number.isFinite(f[k]), `${label}: filtro ${n}.${k}`);
    if (f.enabled) assert.ok(f.min !== null || f.max !== null, `${label}: filtro ${n} ligado sem valor`);
  }
}

// ---------- pure helpers ----------

test('withRange: exato mantém o valor; amplo baixa 10% arredondando para baixo na precisão do valor', () => {
  assert.deepEqual(withRange(62, EXACT), { min: 62, max: null });
  assert.deepEqual(withRange(62, BROAD), { min: 55, max: null });
  assert.deepEqual(withRange(1.5, BROAD), { min: 1.3, max: null });
  assert.deepEqual(withRange(4.88, BROAD), { min: 4.39, max: null });
  assert.deepEqual(withRange(0.15, 100 - 300), { min: 0.45, max: null }); // float noise 0.15 * 3
  assert.deepEqual(withRange(-50, BROAD), { min: -55, max: null });
  assert.deepEqual(withRange(0, BROAD), { min: 0, max: null });
  assert.equal(withRange(1.23456, EXACT).min, 1.23); // the game shows at most two decimals
});

test('propRange: recarga só com máximo (menor é melhor), o resto só com mínimo', () => {
  assert.deepEqual(propRange('reload_time', 0.8, BROAD), { min: null, max: 0.88 });
  assert.deepEqual(propRange('aps', 1.1, BROAD), { min: 0.99, max: null });
  assert.deepEqual(propRange('crit', 9.88, EXACT), { min: 9.88, max: null });
});

test('value, bounds, num, avgRange e nf', () => {
  assert.equal(value([]), null);
  assert.equal(value([7]), 7);
  assert.equal(value([96, 151]), 123.5);
  assert.equal(bounds([{ text: 'x' }]), null);
  assert.deepEqual(bounds([{ value: 96, min: 88, max: 101 }, { text: ' to ' }, { value: 151, min: 133, max: 154 }]), { lo: 110.5, hi: 127.5 });
  assert.equal(num('+20%'), 20);
  assert.equal(num('1,25'), 1.25);
  assert.equal(num(undefined), null);
  assert.equal(num('abc'), null);
  assert.equal(avgRange('96-151 (fire), 10-228 (lightning)'), 242.5);
  assert.equal(avgRange(''), 0);
  assert.deepEqual(nf(0, true), { enabled: false, min: 0, max: null });
  assert.deepEqual(nf(5, true), { enabled: true, min: 5, max: null });
});

test('typesFor: origem do mod decide os tipos procurados no site', () => {
  assert.deepEqual(typesFor({ kind: 'prefix', origin: 'fractured', lines: [] }), ['fractured', 'explicit']);
  assert.deepEqual(typesFor({ kind: 'suffix', origin: 'crafted', lines: [] }), ['crafted', 'explicit']);
  assert.deepEqual(typesFor({ kind: 'suffix', origin: 'desecrated', lines: [] }), ['desecrated', 'explicit']);
  assert.deepEqual(typesFor({ kind: 'implicit', lines: [] }), ['implicit', 'explicit']);
  assert.deepEqual(typesFor({ kind: 'rune', lines: [] }), ['rune', 'implicit']);
  assert.deepEqual(typesFor({ kind: 'enchant', origin: 'corrupted', lines: [] }), ['enchant']);
});

test('canonicalClass: singular e plural do jogo', () => {
  assert.equal(canonicalClass('Tablet'), 'Tablets');
  assert.equal(canonicalClass('Rings'), 'Rings');
  assert.equal(canonicalClass(' Bows '), 'Bows');
  assert.equal(canonicalClass('Tower Augment'), 'Tablets');
  assert.equal(canonicalClass('Something New'), 'Something New');
  assert.equal(canonicalClass(''), '');
});

const stat = (key, v, extra = {}) => ({ key, kind: 'stat', tradeId: 'explicit.' + key, tag: 'explicit', text: key.replace('#', v), value: v, enabled: false, min: v, max: null, ...extra });

test('pseudoFilters: resistências somadas, vida com força x2, mods somados vão para "Ocultos"', () => {
  const fire = stat('#% to fire resistance', 30);
  const all = stat('#% to all elemental resistances', 10);
  const life = stat('# to maximum life', 50);
  const str = stat('# to strength', 20);
  const out = pseudoFilters([fire, all, life, str], EXACT);
  const by = Object.fromEntries(out.map((s) => [s.tradeId, s]));
  assert.equal(by['pseudo.pseudo_total_elemental_resistance'].value, 60);
  assert.equal(by['pseudo.pseudo_total_life'].value, 90);
  assert.equal(by['pseudo.pseudo_total_fire_resistance'].value, 40);
  assert.equal(by['pseudo.pseudo_total_fire_resistance'].hidden, true);
  assert.ok(fire.hidden && all.hidden && life.hidden && str.hidden);
  assert.ok(!out.some((s) => s.tradeId === 'pseudo.pseudo_total_strength'), 'força já usada na vida');
});

test('pseudoFilters: runas, valores nulos e lista vazia não somam', () => {
  assert.deepEqual(pseudoFilters([], BROAD), []);
  assert.deepEqual(pseudoFilters([stat('#% to fire resistance', 30, { tag: 'rune' }), stat('# to maximum life', null)], BROAD), []);
});

test('pseudoFilters: movimento só do implícito não vira pseudo; empate de elementos não gera "maior elemento"', () => {
  assert.deepEqual(pseudoFilters([stat('#% increased movement speed', 10, { tag: 'implicit' })], EXACT), []);
  const out = pseudoFilters([stat('#% to fire resistance', 20), stat('#% to cold resistance', 20)], EXACT);
  assert.deepEqual(out.map((s) => s.tradeId), ['pseudo.pseudo_total_elemental_resistance']);
});

const ring = parseItem(byName('items/breach-ring.txt'));
const bow = parseItem(byName('items/obliterator-bow.txt'));

test('emptyModifierFilter: anel raro com 2 prefixos = 1 prefixo vazio; cheio, corrompido ou normal = nada', () => {
  const e = emptyModifierFilter(ring, [], false, false);
  assert.deepEqual({ id: e.tradeId, text: e.text, v: e.value, on: e.enabled, hidden: e.hidden }, { id: 'pseudo.pseudo_number_of_empty_prefix_mods', text: '1 Empty Prefix Modifiers', v: 1, on: false, hidden: true });
  assert.equal(emptyModifierFilter(ring, [], false, true).enabled, true);
  assert.equal(emptyModifierFilter(bow, [], false, false), null);
  assert.equal(emptyModifierFilter({ ...ring, corrupted: true }, [], false, false), null);
  assert.equal(emptyModifierFilter(ring, [], true, false), null);
  assert.equal(emptyModifierFilter(parseItem(byName('gemas-emocoes-reliquias#9')), [], false, false), null);
  assert.equal(emptyModifierFilter(parseItem(byName('EXEMPLOS_ITENS#1')), [], false, false), null);
});

test('emptyModifierFilter: runa "+1 Suffix Modifier allowed" abre um sufixo a mais', () => {
  const runeStat = { ...stat('# suffix modifier allowed', 1), text: '+1 Suffix Modifier allowed' };
  const full = { ...ring, prefixes: 3, suffixes: 3 };
  assert.equal(emptyModifierFilter(full, [], false, false), null);
  const e = emptyModifierFilter(full, [runeStat], false, false);
  assert.deepEqual([e.tradeId, e.value], ['pseudo.pseudo_number_of_empty_suffix_mods', 1]);
});

test('propertyFilters (arco): DPS físico, elemental e total pelas propriedades', () => {
  const props = Object.fromEntries(propertyFilters(bow, EXACT).map((s) => [s.propKey, s]));
  assert.ok(Math.abs(props.pdps.value - 296.5 * 1.1) < 1e-9);
  assert.ok(Math.abs(props.edps.value - 242.5 * 1.1) < 1e-9);
  assert.ok(Math.abs(props.dps.value - 539 * 1.1) < 1e-9);
  assert.equal(props.dps.text, 'Total DPS: 592.9');
  assert.equal(props.dps.enabled, true);
  assert.deepEqual([props.aps.min, props.crit.min, props.aps.enabled], [1.1, 9.88, false]);
  assert.deepEqual(propertyFilters(ring, BROAD), []);
});

test('applyQuality: simular qualidade igual à atual não muda nada; 0% sobe para 20%', () => {
  const plan = { stats: propertyFilters(bow, EXACT), simQuality: null };
  const same = applyQuality(plan, bow, 20, EXACT);
  assert.equal(same.simQuality, null);
  assert.deepEqual(same.stats.map((s) => s.value), plan.stats.map((s) => s.value));
  const zero = { ...bow, quality: 0 };
  const up = applyQuality({ stats: propertyFilters(zero, EXACT), simQuality: null }, zero, 20, EXACT);
  const pd = up.stats.find((s) => s.propKey === 'pdps');
  // 179% increased Physical Damage: base / (100 + 0 + 179) * (100 + 20 + 179)
  assert.ok(Math.abs(pd.value - 326.15 * (299 / 279)) < 1e-6, String(pd.value));
  assert.equal(up.simQuality, 20);
});

test('createBasePlan: raridade, ilvl, qualidade e encaixes do anel e do arco', () => {
  const r = createBasePlan(ring);
  assert.deepEqual([r.mode, r.category, r.baseType, r.title, r.subtitle, r.filters.ilvl.min, r.filters.rarity.value], ['search', 'accessory.ring', 'Breach Ring', 'Golem Finger', 'Breach Ring', 79, 'rare']);
  const b = createBasePlan(bow);
  assert.deepEqual([b.sockets.total, b.sockets.empty, b.filters.sockets.enabled, b.filters.quality.min], [2, 0, false, 20]);
  const normal = createBasePlan(parseItem(byName('EXEMPLOS_ITENS#1')));
  assert.deepEqual([normal.rarity, normal.subtitle, normal.filters.rarity.value], ['Normal', '', 'normal']);
});

test('sem as listas do site: nenhuma linha reconhecida, todas em "não reconhecidas", sem erro', () => {
  for (const f of fixtures.filter((x) => x.lang === 'en')) {
    const it = parseItem(f.text);
    for (const preset of ['pseudo', 'base']) {
      const plan = buildPlan(it, EMPTY_DATA, BROAD, preset);
      checkRanges(f.name, plan, BROAD);
      if (plan.mode !== 'search' || plan.gem) continue;
      assert.ok(!plan.stats.some((s) => s.kind === 'stat' && s.tag !== 'pseudo'), `${f.name}: stat sem lista do site`);
    }
  }
  const p = buildPlan(ring, EMPTY_DATA, BROAD);
  assert.equal(p.unmatched.length, 6);
});

test('gemas: encaixes "G" contados; ligado de 3 para cima como no EE2', () => {
  for (const [file, n, on] of [['items/gem-ethereal-knives-dagger.txt', 4, true], ['items/gem-shroud-dagger.txt', 3, true], ['gemas-emocoes-reliquias#1', 2, false]]) {
    assert.deepEqual(buildPlan(parseItem(byName(file)), EMPTY_DATA, BROAD).filters.gemSockets, { enabled: on, min: n, max: null }, file);
  }
});

test('único não identificado (texto sintético): raridade única e "não identificado" ligados', () => {
  const p = buildPlan(parseItem('Item Class: Gloves\nRarity: Unique\nTorn Gloves\n--------\nItem Level: 40\n--------\nUnidentified'), EMPTY_DATA, BROAD);
  assert.deepEqual([p.filters.rarity, p.filters.unidentified, p.filters.byBase, p.filters.ilvl.enabled], [{ enabled: true, value: 'unique' }, true, true, false]);
});

test('gemas: nível 21 e qualidade 20 ligados; 2 encaixes não', () => {
  const plan = buildPlan(parseItem(byName('gemas-emocoes-reliquias#1')), EMPTY_DATA, BROAD);
  assert.deepEqual([plan.gem, plan.baseType, plan.subtitleLevel], ['Ball Lightning', null, 21]);
  assert.deepEqual([plan.filters.gemLevel, plan.filters.quality.enabled, plan.filters.gemSockets.enabled], [{ enabled: true, min: 21, max: null }, true, false]);
  const sup = buildPlan(parseItem(byName('gemas-emocoes-reliquias#2')), EMPTY_DATA, BROAD);
  assert.deepEqual([sup.gem, sup.filters.gemLevel.enabled, sup.filters.quality.enabled], ['Shock Conduction', false, false]);
});

test('raridade do item já vem marcada: raro, mágico e normal (anel real; mágico e normal trocando a raridade)', () => {
  const ring = byName('items/breach-ring.txt');
  for (const [rarity, want] of [['Rare', 'rare'], ['Magic', 'magic'], ['Normal', 'normal']]) {
    const plan = buildPlan(parseItem(ring.replace('Rarity: Rare', 'Rarity: ' + rarity)), EMPTY_DATA, BROAD);
    assert.deepEqual(plan.filters.rarity, { enabled: true, value: want }, rarity);
  }
});

test('gemas de adaga com níveis do equipamento: busca o nível da própria gema (23 com +5 do equipamento = 18)', () => {
  for (const [file, gem, quality] of [
    ['items/gem-shroud-dagger.txt', 'Shroud', false],
    ['items/gem-viper-strike-dagger.txt', 'Viper Strike', true],
    ['items/gem-ethereal-knives-dagger.txt', 'Ethereal Knives', true],
  ]) {
    const plan = buildPlan(parseItem(byName(file)), EMPTY_DATA, BROAD);
    assert.deepEqual([plan.mode, plan.gem, plan.subtitleLevel, plan.filters.gemLevel, plan.filters.quality.enabled], ['search', gem, 18, { enabled: false, min: 18, max: null }, quality], file);
  }
});

test('applyRange: exato e amplo refazem só os mínimos; tábua (faixa fixa) não muda', () => {
  const plan = buildPlan(bow, EMPTY_DATA, BROAD);
  const exact = applyRange(plan, EXACT);
  checkRanges('arco exato', exact, EXACT);
  checkRanges('arco amplo', applyRange(exact, BROAD), BROAD);
  assert.notEqual(exact, plan, 'applyRange devolve um plano novo');
  const fixed = { ...plan, fixedRange: true };
  assert.equal(applyRange(fixed, EXACT), fixed);
  const opt = { ...plan, stats: [{ ...stat('x #', 3), option: 7 }] };
  assert.deepEqual(applyRange(opt, EXACT).stats[0], opt.stats[0]);
});

// ---------- with the trade lists: every real item ----------

const trade = loadTradeData();
if (!trade) {
  note('Sem as listas do trade salvas pelo app (price-data): parte com o site pulada (abra uma checagem de preço e rode de novo).');
  done();
} else {
  const data = await makePriceData(trade.en);
  const translate = await ptTranslator(trade);
  const read = (n) => {
    const f = fixtures.find((x) => x.name === n);
    return parseItem(f.lang === 'pt' ? translate(f.text) : f.text);
  };
  const usable = fixtures.filter((f) => f.lang === 'en' || translate);
  if (!translate) note('Sem trade-data-pt.json: itens em português pulados.');
  const plans = new Map();
  for (const f of usable) for (const range of [EXACT, BROAD]) for (const preset of ['pseudo', 'base']) plans.set(`${f.name}|${range}|${preset}`, buildPlan(read(f.name), data, range, preset));
  const plan = (n, range = BROAD, preset = 'pseudo') => plans.get(`${n}|${range}|${preset}`);

  for (const f of usable) {
    test(`${f.name}: filtros criados nos 4 modos (exato/amplo x pseudo/base) com faixas válidas`, () => {
      for (const range of [EXACT, BROAD]) {
        for (const preset of ['pseudo', 'base']) {
          const p = plan(f.name, range, preset);
          assert.ok(['search', 'bulk', 'unsupported'].includes(p.mode));
          checkRanges(`${f.name} ${range}/${preset}`, p, range);
          for (const s of p.stats) {
            if (s.kind === 'stat') assert.match(s.tradeId, /^(pseudo|explicit|implicit|fractured|crafted|enchant|rune|desecrated|sanctum|skill)\.\S+$/, s.text);
            if (s.alt) assert.notEqual(s.alt, s.tradeId);
            if (s.enabled) assert.ok(!s.hidden, `${s.text}: ligado mas oculto`);
          }
          if (preset === 'base' && !p.canBase) assert.equal(p.preset, 'pseudo');
          const back = applyRange(p, range === EXACT ? BROAD : EXACT);
          checkRanges(`${f.name} ${preset} trocado`, back, range === EXACT ? BROAD : EXACT);
        }
      }
    });
    // Same stat from two mods is summed like EE2 (itens-pt#13: 106% + 36% increased Evasion Rating).
    test(`${f.name}: sem filtros repetidos (mesmo id do site)`, () => {
      const p = plan(f.name);
      const ids = p.stats.filter((s) => s.tradeId).map((s) => s.tradeId);
      assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
    });
  }

  test('anel raro: pseudo de mana (92 + 24 Int x2) e atributos; preset base liga implícito e afixo vazio', () => {
    const p = plan('items/breach-ring.txt');
    const ids = p.stats.filter((s) => s.tag === 'pseudo').map((s) => [s.tradeId, s.value]);
    assert.deepEqual(ids, [
      ['pseudo.pseudo_total_mana', 140],
      ['pseudo.pseudo_total_strength', 31],
      ['pseudo.pseudo_total_intelligence', 24],
      ['pseudo.pseudo_number_of_empty_prefix_mods', 1],
    ]);
    assert.deepEqual(p.unmatched, []);
    assert.equal(p.canBase, true);
    const b = plan('items/breach-ring.txt', BROAD, 'base');
    assert.deepEqual([b.preset, b.filters.byBase, b.filters.ilvl, b.filters.rarity, b.filters.noFractured], ['base', true, { enabled: true, min: 79, max: null }, { enabled: true, value: 'nonunique' }, true]);
    assert.deepEqual(b.stats.filter((s) => s.enabled).map((s) => s.tradeId), ['implicit.stat_275498888', 'pseudo.pseudo_number_of_empty_prefix_mods']);
    assert.ok(b.stats.filter((s) => s.tag === 'explicit').every((s) => s.hidden), 'raro com 5 mods: explícitos ocultos no preset base');
  });

  test('arco: fraturado/profanado/criado com o id normal como alternativa; preset base recusado (tem mod criado)', () => {
    const p = plan('items/obliterator-bow.txt');
    const by = (t) => p.stats.find((s) => s.text === t);
    assert.deepEqual([by('179% increased Physical Damage').origin, by('179% increased Physical Damage').alt, by('179% increased Physical Damage').anyOrigin], ['fractured', 'explicit.stat_1509134228', true]);
    assert.equal(by('+24% to Critical Damage Bonus').origin, 'desecrated');
    assert.equal(by('+2 to Level of all Attack Skills').origin, 'crafted');
    assert.equal(by('50% reduced Projectile Range').value, -50);
    assert.equal(by('Bow Attacks fire an additional Arrow').value, 1);
    assert.equal(by('Adds 96 to 151 Fire Damage').value, 123.5);
    assert.deepEqual(p.unmatched, []);
    assert.equal(p.canBase, false);
    assert.deepEqual(p.stats.filter((s) => s.enabled).map((s) => s.propKey), ['dps', 'edps']);
  });

  test('Headhunter: único sem pseudo; 5 mods com faixa (mais de 3) ficam todos desligados como no EE2', () => {
    const p = plan('items/headhunter.txt');
    assert.deepEqual(p.unique, { name: 'Headhunter', type: 'Heavy Belt' });
    assert.equal(p.category, null);
    assert.ok(!p.stats.some((s) => s.tag === 'pseudo'));
    assert.deepEqual(p.stats.filter((s) => s.enabled), []);
    assert.deepEqual(plan('items/headhunter.txt', BROAD, 'base').preset, 'pseudo');
  });

  test('faixa dos únicos como no EE2: % da faixa do roll, nunca abaixo do mínimo; exato = valor; cargas exatas', () => {
    const by = (p, t) => p.stats.find((s) => s.text === t).min;
    const broad = plan('items/headhunter.txt');
    // Life 55 (40-60): 55 - 10% of 20 = 53; Stun Threshold 21 (20-30): 21 - 1 = 20; charm slots exact.
    assert.deepEqual([by(broad, '+55 to maximum Life'), by(broad, '21% increased Stun Threshold'), by(broad, 'Has 2 Charm Slots')], [53, 20, 2]);
    assert.equal(by(plan('items/headhunter.txt', EXACT), '+55 to maximum Life'), 55);
    assert.equal(by(applyRange(plan('items/headhunter.txt', EXACT), BROAD), '+55 to maximum Life'), 53, 'trocar exato/amplo usa a mesma regra');
    // Variations of the real text: perfect roll searched exactly; a roll near the bottom stops at the minimum.
    const hh = byName('items/headhunter.txt');
    assert.equal(by(buildPlan(parseItem(hh.replace('+55(40-60)', '+60(40-60)')), data, BROAD), '+60 to maximum Life'), 60);
    assert.equal(by(buildPlan(parseItem(hh.replace('+55(40-60)', '+41(40-60)')), data, BROAD), '+41 to maximum Life'), 40);
  });

  test('Pilar (único com DPS): sem filtros de propriedade como no EE2; só o mod com faixa (corrupção) ligado', () => {
    const p = plan('items/pillar-of-the-caged-god.txt');
    assert.deepEqual(p.stats.filter((s) => s.kind === 'prop'), []);
    assert.deepEqual(p.stats.filter((s) => s.enabled).map((s) => s.tag), ['enchant']);
  });

  test('relíquias como no EE2: mods exatos (mesmo no amplo) e nível do item ligado até 80', () => {
    for (const n of ['gemas-emocoes-reliquias#9', 'gemas-emocoes-reliquias#10', 'gemas-emocoes-reliquias#11']) {
      const p = plan(n, BROAD);
      assert.ok(p.stats.filter((s) => s.kind === 'stat').every((s) => s.enabled && s.min === s.value), n);
      assert.equal(p.filters.ilvl.enabled, true, n);
      assert.ok(applyRange(p, BROAD).stats.every((s) => s.min === s.value), n);
    }
    const high = buildPlan(parseItem(byName('gemas-emocoes-reliquias#9').replace('Item Level: 62', 'Item Level: 84')), data, BROAD);
    assert.deepEqual(high.filters.ilvl, { enabled: true, min: 80, max: null });
  });

  test('preset base como no EE2: faixa de no máximo 2% mesmo no amplo', () => {
    const b = plan('items/breach-ring.txt', BROAD, 'base');
    assert.equal(b.maxRange, 2);
    const mana = b.stats.find((s) => s.text === '+92 to maximum Mana');
    assert.equal(mana.min, 90);
    assert.equal(applyRange(b, BROAD).stats.find((s) => s.text === '+92 to maximum Mana').min, 90);
    assert.equal(b.stats.find((s) => s.tradeId === 'pseudo.pseudo_number_of_empty_prefix_mods').min, 1, 'contagem fica exata');
  });

  // No flask, charm or anointed jewellery was copied from the game yet: the texts below are synthetic.
  const FLASK = 'Item Class: Life Flasks\nRarity: Magic\nConcentrated Ultimate Life Flask of the Surgeon\n--------\nQuality: +20% (augmented)\nRecovers 1800 Life over 3 Seconds\n--------\nRequires: Level 60\n--------\nItem Level: 81\n--------\n{ Prefix Modifier "Concentrated" (Tier: 1) }\n25(21-25)% reduced Charges per use\n{ Suffix Modifier "of the Surgeon" (Tier: 4) }\nGains 0.12(0.1-0.15) Charges per Second';
  const CHARM = 'Item Class: Charms\nRarity: Magic\nThawing Charm of the Hare\n--------\nLasts 3 Seconds\n--------\nRequires: Level 15\n--------\nItem Level: 66\n--------\n{ Implicit Modifier }\nUsed when you become Frozen\n--------\n{ Suffix Modifier "of the Hare" (Tier: 1) }\n20(16-20)% increased Charges gained';

  test('frasco (texto sintético): pela base, mods de tier 1-2 ligados, nível do item desligado, faixa até 2%', () => {
    const p = buildPlan(parseItem(FLASK), data, BROAD);
    assert.deepEqual([p.filters.byBase, p.baseType, p.filters.ilvl.enabled, p.maxRange], [true, 'Ultimate Life Flask', false, 2]);
    assert.deepEqual(p.stats.filter((s) => s.kind === 'stat').map((s) => [s.tier, s.enabled]), [[1, true], [4, false]]);
  });

  test('charm (texto sintético): pela base, mods desligados, nível do item desligado', () => {
    const p = buildPlan(parseItem(CHARM), data, BROAD);
    assert.deepEqual([p.filters.byBase, p.baseType, p.filters.ilvl.enabled], [true, 'Thawing Charm', false]);
    assert.ok(p.stats.length && p.stats.every((s) => !s.enabled));
  });

  test('anoint no anel (linha sintética no anel real): barato desligado e oculto; Isolation/Ferocity/Contempt ligado; corrompido não muda', () => {
    const anointed = (name, extra = '') => buildPlan(parseItem(byName('items/breach-ring.txt').replace('--------\n{ Implicit', `--------\nAllocates ${name} (enchant)\n--------\n{ Implicit`) + extra), data, BROAD);
    const a = (p) => p.stats.find((s) => /^Allocates/.test(s.text));
    assert.deepEqual([a(anointed('Grit')).enabled, a(anointed('Grit')).hidden], [false, true]);
    assert.deepEqual([a(anointed('Sniper')).enabled, !!a(anointed('Sniper')).hidden], [true, false]);
    assert.ok(!a(anointed('Grit', '\n--------\nCorrupted')).hidden, 'item que não muda mais: anoint fica visível');
  });

  test('item normal e não identificado: nível do item ligado com o teto da classe (EE2); tábua não', () => {
    const normal = buildPlan(parseItem(byName('items/breach-ring.txt').replace('Rarity: Rare\nGolem Finger\nBreach Ring', 'Rarity: Normal\nBreach Ring').replace(/--------\n\{ Prefix[\s\S]*$/, '')), data, BROAD);
    assert.deepEqual(normal.filters.ilvl, { enabled: true, min: 79, max: null });
    assert.deepEqual(plan('items/cryptic-helm-unidentified-tier.txt').filters.ilvl, { enabled: true, min: 71, max: null });
    assert.equal(plan('EXEMPLOS_ITENS#1').filters.ilvl.enabled, false);
  });

  test('Pillar: melhoria de corrupção ligada e marcada como corrompida', () => {
    const p = plan('items/pillar-of-the-caged-god.txt');
    const en = p.stats.find((s) => s.tag === 'enchant');
    assert.deepEqual([en.origin, en.enabled, en.value], ['corrupted', true, 24.5]);
    assert.deepEqual(p.unmatched, []);
  });

  test('emoções, Orbe do Caos e gemas brutas em português: troca em massa (bulk) com o id certo', () => {
    const want = {
      'gemas-emocoes-reliquias#5': 'liquid-despair',
      'gemas-emocoes-reliquias#6': 'potent-liquid-contempt',
      'gemas-emocoes-reliquias#7': 'diluted-liquid-greed',
      'gemas-emocoes-reliquias#8': 'ancient-potent-liquid-ferocity',
      'itens-pt#6': 'chaos',
    };
    if (translate) Object.assign(want, { 'gemas-emocoes-reliquias#14': 'uncut-support-gem-5', 'gemas-emocoes-reliquias#17': 'liquid-despair', 'gemas-emocoes-reliquias#18': 'ancient-concentrated-liquid-isolation' });
    for (const [n, id] of Object.entries(want)) {
      if (!plans.has(`${n}|${BROAD}|pseudo`)) continue;
      const p = plan(n);
      assert.deepEqual([p.mode, p.bulk?.id], ['bulk', id], n);
      assert.ok(p.bulk.stack >= 1);
    }
    assert.equal(plan('gemas-emocoes-reliquias#5').bulk.stack, 30);
  });

  // The game writes the level in the name ("Uncut Spirit Gem (Level 18)").
  test('gemas brutas em inglês: troca em massa (bulk) no nível certo', () => {
    for (const [n, id] of [
      ['gemas-emocoes-reliquias#3', 'uncut-spirit-gem-18'],
      ['gemas-emocoes-reliquias#4', 'uncut-skill-gem-17'],
      ['gemas-emocoes-reliquias#12', 'uncut-support-gem-5'],
    ]) {
      const p = plan(n);
      assert.deepEqual([p.mode, p.bulk?.id, p.gem], ['bulk', id, null], n);
    }
  });

  // The site lists relic mods under "sanctum" (same as EE2).
  test('relíquias: mods reconhecidos (grupo sanctum do site)', () => {
    const p = plan('gemas-emocoes-reliquias#9');
    assert.deepEqual(p.unmatched, []);
    assert.deepEqual(p.stats.filter((s) => s.kind === 'stat').map((s) => s.tradeId).sort(), ['sanctum.stat_2287831219', 'sanctum.stat_3226329527']);
  });

  test('relíquia mágica: sem preset base e sem afixo vazio (está cheia)', () => {
    const p = plan('gemas-emocoes-reliquias#10', BROAD, 'base');
    assert.deepEqual([p.canBase, p.preset, p.category], [false, 'pseudo', 'sanctum.relic']);
    assert.ok(!p.stats.some((s) => /Empty/.test(s.text)));
  });

  test('tábua normal (inglês): busca pela base, raridade normal, usos como pseudo ligado e o implícito desligado (EE2)', () => {
    const p = plan('EXEMPLOS_ITENS#1');
    assert.deepEqual([p.mode, p.filters.byBase, p.baseType, p.filters.rarity, p.fixedRange], ['search', true, 'Delirium Tablet', { enabled: true, value: 'normal' }, true]);
    assert.deepEqual(p.stats.map((s) => [s.tradeId, s.min, s.enabled, !!s.hidden]), [['pseudo.pseudo_number_of_uses_remaining', 10, true, false], ['implicit.stat_3879011313', 10, false, false]]);
  });

  test('tábua rara (inglês): pela base, implícito mantido e desligado, mods ligados', () => {
    const p = plan('EXEMPLOS_ITENS#2');
    assert.deepEqual([p.filters.byBase, p.baseType], [true, 'Irradiated Tablet']);
    assert.deepEqual(p.stats.filter((s) => s.tag === 'implicit').map((s) => [s.tradeId, s.enabled]), [['implicit.stat_4041853756', false]]);
    assert.ok(p.stats.filter((s) => s.tag === 'explicit').every((s) => s.enabled));
  });

  // Tablet implicits ("Adds a Mirror of Delirium to a Map") come with the base and must not go to debug.log.
  test('tábuas: o implícito do tipo da tábua não vira linha não reconhecida', () => {
    for (const n of ['EXEMPLOS_ITENS#1', ...(translate ? ['EXEMPLOS_ITENS#2', 'itens-pt#7'] : [])]) assert.deepEqual(plan(n).unmatched, [], n);
  });

  if (translate) {
    test('tábua rara (português): todos os mods ligados com a faixa fixa', () => {
      for (const range of [EXACT, BROAD]) {
        const p = plan('itens-pt#7', range);
        const mods = p.stats.filter((s) => s.tag === 'explicit');
        assert.equal(mods.length, 5);
        assert.ok(mods.every((s) => s.enabled && (s.value === null || s.min === s.value)));
        assert.ok(!p.stats.some((s) => /Empowers/.test(s.text)));
      }
    });

    test('pedra-guia: propriedades do mapa todas desligadas (EE2), mods ocultos', () => {
      const p = plan('itens-pt#2');
      assert.equal(p.isWaystone, true);
      assert.deepEqual(p.stats.filter((s) => s.kind === 'map').map((s) => [s.propKey, s.value, s.enabled]), [
        ['map_iir', 15, false],
        ['map_packsize', 16, false],
        ['map_rare_monsters', 36, false],
        ['map_magic_monsters', 13, false],
        ['map_bonus', 75, false],
      ]);
      assert.ok(p.stats.filter((s) => s.kind === 'stat').every((s) => s.hidden && !s.enabled));
      assert.deepEqual(mapFilters(read('itens-pt#2'), EXACT).map((s) => s.min), [15, 16, 36, 13, 75]);
    });

    // The game text has the tier only in the base ("Waystone (Tier 16)").
    test('pedra-guia T16: tier mínimo e máximo 16 (EE2)', () => {
      const p = plan('itens-pt#2');
      assert.deepEqual(p.filters.tier, { enabled: true, min: 16, max: 16 });
      assert.equal(p.title, 'Waystone (Tier 16)');
    });

    test('botas (português): pseudo de resistência e movimento e as duas defesas (EE2) ligados; mods somados ocultos', () => {
      const p = plan('itens-pt#1');
      assert.deepEqual(p.stats.filter((s) => s.kind === 'prop' && s.enabled).map((s) => s.propKey), ['ar', 'ev']);
      const on = p.stats.filter((s) => s.enabled && s.kind !== 'prop').map((s) => [s.tradeId, s.value]);
      assert.deepEqual(on, [
        ['pseudo.pseudo_total_elemental_resistance', 38],
        ['pseudo.pseudo_increased_movement_speed', 35],
      ]);
      assert.ok(p.stats.find((s) => s.text === '+38% to Fire Resistance').hidden);
      assert.deepEqual(p.unmatched, []);
    });

    test('peitoral corrompido: resistências 41 + 39 = 80; preset base recusado (corrompido)', () => {
      const p = plan('itens-pt#13');
      assert.equal(p.stats.find((s) => s.tradeId === 'pseudo.pseudo_total_elemental_resistance').value, 80);
      assert.equal(p.canBase, false);
      assert.equal(p.stats.find((s) => s.propKey === 'es'), undefined);
      assert.equal(p.stats.find((s) => s.propKey === 'ev').value, 3273);
    });

    test('Chama Sagrada (corrompida duas vezes): nenhum mod ligado, preço pelo tipo', () => {
      const p = plan('itens-pt#5');
      assert.equal(p.statsIgnored, true);
      assert.ok(p.stats.filter((s) => s.kind === 'stat').every((s) => !s.enabled));
    });

    test('Vocação do Caça-runas: com 2 mods visíveis sem faixa, os dois ligados; runas não', () => {
      const p = plan('itens-pt#4');
      assert.deepEqual(p.stats.filter((s) => s.enabled).map((s) => s.tradeId), ['explicit.stat_326412910', 'explicit.stat_704409219']);
      assert.ok(p.stats.filter((s) => s.tag === 'rune').every((s) => !s.enabled));
    });

    // Covers the singular rune "Ataques com arco disparam 1 flecha adicional" and the "Concede Habilidade" lines.
    test('mesmo item nos dois idiomas: os mesmos ids do site (arco e Headhunter)', () => {
      for (const [a, b] of [
        ['itens-pt#12', 'items/headhunter.txt'],
        ['itens-pt#10', 'items/obliterator-bow.txt'],
      ]) {
        const ids = (n) => plan(n).stats.map((s) => s.tradeId).filter(Boolean).sort();
        assert.deepEqual(ids(a), ids(b), a);
        assert.deepEqual(plan(a).unmatched, [], a);
      }
      assert.deepEqual([...plan('itens-pt#4').unmatched, ...plan('itens-pt#5').unmatched], []);
    });
  }

  test('variações quebradas dos itens reais: plano criado sem erro e com faixas válidas', () => {
    for (const f of usable) {
      const text = f.lang === 'pt' ? translate(f.text) : f.text;
      const lines = text.split('\n');
      const variants = [text.replace(/\n/g, '\n\n'), lines.slice(0, Math.ceil(lines.length / 2)).join('\n'), text + '\nTotally Unknown Line 99', text.replace(/\d/g, '9'), text.replace(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, '')];
      for (const [i, v] of variants.entries()) {
        const it = parseItem(v);
        if (!it) continue;
        for (const range of [EXACT, BROAD]) checkRanges(`${f.name} variação ${i}`, buildPlan(it, data, range), range);
      }
    }
  });

  // No real text with these mods yet: lines built from the exact wording of the saved trade stats.
  test('sintético: mods de várias linhas do site viram um filtro só (EE2 linesToStatStrings)', () => {
    const head = 'Item Class: Body Armours\nRarity: Unique\nTest Unique\nVaal Cuirass\n--------\nItem Level: 80\n--------\n';
    const mods = [
      ['Alternating every 5 seconds:', '30(20-40)% increased Armour', '25(20-40)% increased Evasion Rating'],
      ['Allies in your Presence gain added Attack Damage equal', "to 12(10-15)% of your main hand Weapon's damage"],
      ['40(30-50)% increased Rarity of Items found', 'Your other Modifiers to Rarity of Items found do not apply'],
      ['10(8-12)% chance to gain Onslaught for 3 seconds when you kill an', 'enemy affected by Abyssal Wasting'],
      ['+20(15-25) to Strength'],
    ];
    const adv = parseItem(head + mods.map((m) => '{ Unique Modifier }\n' + m.join('\n')).join('\n'));
    const { stats, unmatched } = createStatFilters(adv, data, BROAD, false);
    assert.deepEqual(unmatched, []);
    assert.deepEqual(stats.map((s) => [s.tradeId, s.value]), [
      ['explicit.stat_3686924792', 27.5],
      ['explicit.stat_3868419741', 12],
      ['explicit.stat_1602191394', 40],
      ['explicit.stat_3451259830', 10],
      ['explicit.stat_4080418644', 20],
    ]);
    const alt = stats[0];
    assert.deepEqual([alt.lo, alt.hi, alt.text.split('\n').length], [20, 40, 3]);
    // Plain Ctrl+C text: one mod per line, joined while the kind is the same (a section with a line without numbers is still not read there).
    const plain = parseItem(head + [...mods[0], ...mods[4]].map((l) => l.replace(/\(\d+-\d+\)/, '')).join('\n'));
    assert.deepEqual(createStatFilters(plain, data, BROAD, false).stats.map((s) => s.tradeId), ['explicit.stat_3686924792', 'explicit.stat_4080418644']);
    // Lines of different mods are never joined in the advanced text.
    const split = parseItem(head + '{ Unique Modifier }\nAlternating every 5 seconds:\n{ Unique Modifier }\n30(20-40)% increased Armour\n25(20-40)% increased Evasion Rating');
    assert.notDeepEqual(createStatFilters(split, data, BROAD, false).stats.map((s) => s.tradeId), ['explicit.stat_3686924792']);
  });


  test('Ventor\'s Gamble (Discord 16/12): as 3 resistências com faixa -40 a +40 são reconhecidas', () => {
    for (const n of ['ventors-gamble-foil-reduced.txt', 'ventors-gamble-zero-life.txt', 'ventors-gamble-foil.txt']) {
      const { stats, unmatched } = createStatFilters(read('items/' + n), data, BROAD, false);
      assert.deepEqual(unmatched, [], n);
      const res = stats.filter((s) => /Resistance/.test(s.text));
      assert.equal(res.length, 3, n);
      assert.ok(res.every((s) => s.lo === -40 && s.hi === 40), n);
    }
  });

  test('textos reais de 14/12: Barya, Ultimatum, Kulemak, Knight-errant, frasco, charm, moeda e escudo não identificado', () => {
    const q = (n) => buildSearchQuery(buildPlan(read('items/' + n), data, BROAD), 'online').query;
    assert.deepEqual(q('djinn-barya.txt').filters.misc_filters.filters.area_level, { min: 1, max: 36 });
    assert.deepEqual(q('inscribed-ultimatum.txt').filters.misc_filters.filters.area_level, { min: 60, max: 72 });
    const kul = buildPlan(read('items/grip-of-kulemak.txt'), data, BROAD);
    assert.equal(kul.stats.filter((s) => s.enabled).length, 0, 'Kulemak: 4 mods com faixa (uma ao contrário, 30-20) = todos desligados');
    assert.ok(kul.stats.find((s) => /Presence Area/.test(s.text)).ranged);
    const ke = buildPlan(read('items/knight-errant.txt'), data, BROAD);
    assert.ok(!ke.unmatched.length && ke.stats.some((s) => /^Alternating every 5 seconds/.test(s.text)), 'Alternating de várias linhas casa');
    assert.equal(q('flask-life-magic.txt').type, 'Ultimate Life Flask');
    assert.equal(q('charm-thawing-magic.txt').type, 'Thawing Charm');
    const coin = buildPlan(read('items/prosperos-coin-watch-how.txt'), data, BROAD);
    assert.ok(!coin.unmatched.length && coin.stats.filter((s) => s.enabled).length === 2);
    const shield = q('tower-shield-unique-unidentified.txt');
    assert.deepEqual([shield.type, shield.filters.misc_filters.filters.identified, shield.filters.type_filters.filters.rarity], ['Braced Tower Shield', { option: 'false' }, { option: 'unique' }]);
  });

  done();
}
