import type { AffixSource, PricePlan, StatFilter } from './interfaces';

// Trade supports a single total for attributes. Flat attack damage needs a weighted group.
export function groupStats(stats: StatFilter[], range: number): StatFilter[] {
  const physical = ['explicit.stat_3032590688', 'implicit.stat_3032590688'];
  const elemental = [
    'explicit.stat_1573130764',
    'implicit.stat_1573130764',
    'explicit.stat_4067062424',
    'explicit.stat_1754445556',
    'implicit.stat_1754445556',
  ];
  const chaos = ['explicit.stat_674553446'];
  const damage: Record<'physical' | 'elemental' | 'chaos', StatFilter[]> = {
    physical: [],
    elemental: [],
    chaos: [],
  };
  const attrs: StatFilter[] = [];
  let total = 0;
  for (const r of stats) {
    if (
      r.kind !== 'stat' ||
      ['pseudo', 'rune'].includes(r.tag) ||
      r.value == null ||
      !Number.isFinite(r.value)
    )
      continue;
    const key = (r.key || '').toLowerCase();
    const attributes =
      /^# to (strength|dexterity|intelligence)( and (strength|dexterity|intelligence))?$/.exec(key);
    if (attributes || key === '# to all attributes') {
      total += r.value * (!attributes ? 3 : attributes[2] ? 2 : 1);
      attrs.push(r);
    }
    const id = r.alt || r.tradeId;
    if (physical.includes(id)) damage.physical.push(r);
    if (elemental.includes(id)) damage.elemental.push(r);
    if (chaos.includes(id)) damage.chaos.push(r);
  }
  const extra: StatFilter[] = [];
  const consumed = new Set<StatFilter>();
  function add(
    name: string,
    label: string,
    value: number,
    sources: StatFilter[],
    weights?: string[],
  ) {
    if (!(value > 0)) return;
    const key = 'pseudo.pseudo_' + name;
    sources.forEach((r) => consumed.add(r));
    extra.push({
      key,
      kind: 'stat',
      tradeId: key,
      tag: 'pseudo',
      text: '+' + value + ' ' + label,
      value,
      enabled: false,
      min: smartMinimum(value, range),
      max: null,
      weights,
      sourceKeys: sources.map((r) => r.key),
    });
  }
  if (attrs.length) add('total_attributes', 'total to Attributes', total, attrs);
  function attack(type: string, sources: StatFilter[], ids: string[]) {
    const value = sources.reduce((sum, r) => sum + (r.value ?? 0), 0);
    add(
      'adds_' + type + 'damage_to_attacks',
      type.replace('_', ' ') + 'damage to Attacks (avg)',
      value,
      sources,
      ids,
    );
  }
  if (damage.chaos.length) {
    attack(
      '',
      [...damage.physical, ...damage.elemental, ...damage.chaos],
      [...physical, ...elemental, ...chaos],
    );
  } else {
    attack('physical_', damage.physical, physical);
    attack('elemental_', damage.elemental, elemental);
  }
  return [
    ...extra,
    ...stats.map((r) =>
      consumed.has(r) ||
      (total > 0 &&
        /^pseudo\.pseudo_total_(strength|dexterity|intelligence|all_attributes)$/.test(r.tradeId))
        ? { ...r, hidden: true, enabled: false }
        : r,
    ),
  ];
}

export function displayScore(score: number): string {
  return (Math.round(score * 10) / 10).toFixed(1);
}

export function smartMinimum(value: number, range: number) {
  const factor = Number.isInteger(value) ? 1 : 100;
  return Math.round((value * (100 - range) * factor) / 100) / factor;
}

type Weights = Record<string, number>;
interface Family {
  levels: number[];
  tags: string[];
  family: string;
  gen: number;
  names: string[][];
}
export type Tiers = Record<string, Record<string, Family[]>>;

function resolveFamily(entries: Family[], source: AffixSource) {
  const name = source.name?.trim().toLowerCase();
  const gen = source.side === 'prefix' ? 1 : source.side === 'suffix' ? 2 : 0;
  const sameSide = entries.filter((e) => !gen || e.gen === gen);
  const candidates = sameSide.length ? sameSide : entries;
  const tier = source.tier;
  const rank = (e: Family) =>
    name && tier && e.names[tier - 1]?.includes(name)
      ? 3
      : name && e.names.some((names) => names.includes(name))
        ? 2
        : tier && tier <= e.levels.length
          ? 1
          : 0;
  return [...candidates].sort((a, b) => rank(b) - rank(a) || b.levels.length - a.levels.length)[0];
}
const attack = {
  damage: 3,
  critical: 3,
  attack: 2,
  elemental: 2,
  physical: 2,
  caster: 2,
  speed: 2,
  life: 1,
  mana: -1,
  defences: -1,
  minion: -2,
};
const defence = {
  defences: 3,
  resistance: 3,
  life: 2,
  attribute: 2,
  mana: 1,
  critical: -1,
  attack: -1,
  minion: -2,
};
const armour = {
  resistance: 3,
  attribute: 2,
  life: 2,
  defences: 2,
  mana: -1,
  critical: -1,
  minion: -2,
};
const caster = {
  caster: 3,
  critical: 3,
  elemental: 2,
  life: 1,
  defences: 1,
  mana: -1,
  attack: -2,
  minion: -2,
};
const profiles: Record<string, Weights> = {
  amulet: { gem: 3, damage: 3, critical: 2, resistance: 2, defences: 2, attribute: 1, mana: -1 },
  ring: {
    resistance: 3,
    life: 3,
    attribute: 2,
    critical: 2,
    damage: 2,
    speed: 1,
    mana: -1,
    minion: -2,
  },
  belt: armour,
  helmet: armour,
  chest: armour,
  shield: defence,
  buckler: defence,
  focus: defence,
  boots: {
    speed: 3,
    resistance: 2,
    life: 2,
    defences: 2,
    attribute: 1,
    mana: -1,
    minion: -2,
    caster: -2,
  },
  gloves: {
    damage: 3,
    attack: 3,
    elemental: 2,
    critical: 2,
    speed: 2,
    life: 1,
    resistance: 1,
    defences: 1,
    mana: -1,
    minion: -2,
  },
  quiver: {
    damage: 3,
    critical: 3,
    attack: 2,
    elemental: 2,
    speed: 2,
    life: 2,
    resistance: 1,
    mana: -1,
    minion: -2,
  },
  jewel: {
    damage: 3,
    critical: 3,
    resistance: 2,
    life: 2,
    attribute: 2,
    attack: 1,
    speed: 1,
    mana: -1,
    minion: -1,
  },
  staff: caster,
  wand: caster,
  dagger: caster,
  sceptre: { minion: 3, aura: 3, damage: 2, resistance: 2, attribute: 1, mana: -1, attack: -2 },
};

function scoreMod(row: StatFilter, kind: string, level: number, tiers: Tiers, source: AffixSource) {
  if (row.tag !== 'explicit') return { score: 0, breakdown: undefined };
  const key = row.key.toLowerCase();
  const hybrid = key.includes('\n');
  const lookup =
    !tiers[kind]?.[key]?.length && /surpassing chance to fire an additional/.test(key)
      ? '#% surpassing chance to fire an additional arrow'
      : key;
  const family = resolveFamily(tiers[kind]?.[lookup] ?? [], source);
  const levels = family?.levels ?? [],
    fallback = family?.tags ?? [];
  const weights: Weights = profiles[kind] ?? attack;
  // Only local armour bases convert defence tags into a displayed defence.
  const tags = (row.tags?.length ? row.tags : fallback).map((t) =>
    !hybrid &&
    ['helmet', 'chest', 'boots', 'gloves', 'shield', 'buckler', 'focus'].includes(kind) &&
    ['armour', 'evasion', 'energy shield', 'energy_shield'].includes(t)
      ? 'defences'
      : t,
  );
  const ranked = [...new Set(tags)].map((t) => weights[t] ?? 0).sort((a, b) => b - a);
  // Only the three strongest tags contribute. A single strong tag gets a specificity bonus.
  const relevance =
    [0.75, 0.5, 0.25].reduce((n, f, i) => n + f * (ranked[i] ?? 0), 0) +
    (ranked.length === 1 && ranked[0] >= 2 ? 0.5 : 0);
  const tier = row.tier;
  let strength = tier === 1 ? 2 : 1;
  if (tier && levels.length >= tier) {
    // A lower item level can put the top tiers out of reach.
    const skipped = Math.min(tier - 1, levels.filter((l) => l > level).length);
    strength = (2 * (levels.length - tier + 1)) / (levels.length - skipped);
  }
  let bonus = 0;
  if (family?.family === 'LifeRegeneration') bonus = -2;
  else if (
    family?.family === 'ItemFoundRarityIncrease' ||
    family?.family === 'ItemFoundRarityIncreasePrefix' ||
    family?.family === 'LocalIncreasedSpiritPercent'
  )
    bonus = 2;
  else if (/level.*(melee|projectile|trap).*skill|^# to spirit/.test(key)) bonus = 3;
  else if (/rarity of items|increased spirit|jewel.*radius/.test(key)) bonus = 2;
  else if (/maximum energy shield$/m.test(key)) bonus = 0.5;
  else if (/life regeneration|life regenerated per second/.test(key)) bonus = -2;
  const roll =
    row.roll ??
    (row.lo != null && row.hi != null && row.hi > row.lo && row.value != null
      ? (row.value - row.lo) / (row.hi - row.lo)
      : 0.5);
  const rollPoints = Math.max(0, Math.min(1, roll)) * 0.5;
  return {
    score: Math.max(0, strength + relevance + rollPoints + bonus),
    breakdown: {
      tier: strength,
      tags: relevance,
      roll: rollPoints,
      bonus,
      family: family?.family,
      name: source.name,
      side: source.side,
    },
  };
}

// Transfer the best local affix to its displayed property instead of filtering twice.
function localProperty(key: string, props: Set<string>): string | undefined {
  if (/to attacks|to spells|global/.test(key)) return;
  const rules: [string, RegExp][] = [
    ['pdps', /increased physical damage$|^adds # to # physical damage$/],
    ['edps', /^adds # to # (cold|fire|lightning) damage$/],
    ['aps', /increased attack speed$/],
    ['crit', /to critical hit chance$/],
    ['ar', /to armour$|increased armour/],
    ['ev', /evasion rating$/],
    ['es', /energy shield$/],
    ['spirit', /to spirit$/],
    ['block', /block chance$/],
  ];
  return rules.find(([prop, re]) => props.has(prop) && re.test(key))?.[0];
}

export function suggestFilters(plan: PricePlan, range: number, tiers: Tiers): PricePlan | null {
  if (
    !plan.category ||
    plan.mode !== 'search' ||
    plan.statsIgnored ||
    plan.preset !== 'pseudo' ||
    !['Rare', 'Magic'].includes(plan.rarity) ||
    plan.filters?.unidentified ||
    plan.reason === 'price.r.unidentified' ||
    !/^(armour\.|accessory\.|weapon\.|jewel$)/.test(plan.category)
  )
    return null;
  const kind = plan.category.split('.').pop()!;
  const level = plan.filters.ilvl?.min ?? Infinity;
  const props = new Set(plan.stats.flatMap((s) => (s.propKey ? [s.propKey] : [])));
  const propertySources = new Map<string, StatFilter[]>();
  const originals = plan.stats.map((row, index) => {
    const sources = row.affixes ?? [
      { id: -1 - index, keys: [row.key], tier: row.tier, tags: row.tags, roll: row.roll },
    ];
    const scores = sources.map((source) =>
      scoreMod(
        {
          ...row,
          key: source.keys.join('\n'),
          tier: source.tier,
          tags: source.tags,
          roll: source.roll,
        },
        kind,
        level,
        tiers,
        source,
      ),
    );
    const result: StatFilter = {
      ...row,
      ...scores.sort((a, b) => b.score - a.score)[0],
      sourceIds: sources.map((s) => s.id),
    };
    const prop = row.kind === 'stat' ? localProperty(row.key, props) : undefined;
    if (prop) {
      propertySources.set(prop, [...(propertySources.get(prop) ?? []), result]);
      result.hidden = true;
    }
    return result;
  });
  const rows = groupStats(originals, range);
  const hasMana = rows.some((r) => r.key === 'pseudo.pseudo_total_mana');
  for (const row of rows) {
    const keys = row.sourceKeys;
    const sources = row.propKey
      ? propertySources.get(row.propKey)
      : keys
        ? originals.filter((s) => s.tag !== 'pseudo' && s.tag !== 'rune' && keys.includes(s.key))
        : undefined;
    if (sources?.length) {
      const best = sources.reduce((a, b) => ((a.score ?? 0) >= (b.score ?? 0) ? a : b));
      row.score = best.score;
      row.breakdown = best.breakdown;
      row.sourceIds = [...new Set(sources.flatMap((s) => s.sourceIds ?? []))];
    }
    if (row.key === '# to maximum mana' && hasMana) row.hidden = true;
    if (
      row.tag === 'pseudo' &&
      !keys &&
      !row.enabled &&
      /^pseudo\.pseudo_(total_energy_shield|increased_energy_shield)$/.test(row.key)
    )
      row.hidden = true;
  }
  // A hybrid can contribute to multiple displayed properties, but should not
  // consume two slots unless the second filter includes another affix.
  const selected = new Set<StatFilter>();
  // Match each filter to one independent source. For example, the mana total
  // can use flat mana while total attributes uses the same item's intelligence.
  const owners = new Map<number, StatFilter>();
  function reserve(row: StatFilter, visited: Set<number>): boolean {
    for (const id of row.sourceIds ?? []) {
      if (visited.has(id)) continue;
      visited.add(id);
      const owner = owners.get(id);
      if (!owner || reserve(owner, visited)) {
        owners.set(id, row);
        return true;
      }
    }
    return false;
  }
  let weighted = 0;
  // Stable ties: properties first, then the original affix order.
  const order = (s: StatFilter) =>
    s.kind === 'prop' ? -1 : Math.min(...(s.sourceIds ?? []).map((i) => (i < 0 ? -1 - i : i)));
  for (const row of rows
    .filter((r) => !r.hidden && (r.score ?? 0) >= 3 && (r.kind === 'prop' || r.tradeId))
    .sort((a, b) => b.score! - a.score! || order(a) - order(b))) {
    if (row.weights && weighted >= 2) continue;
    const ids = row.sourceIds ?? [];
    if (ids.length && !reserve(row, new Set())) continue;
    if (row.weights) weighted++;
    selected.add(row);
    if (selected.size === 4) break;
  }
  return {
    ...plan,
    stats: rows.map((row) => {
      const min =
        row.kind === 'stat' &&
        row.value != null &&
        row.value > 0 &&
        row.min != null &&
        row.option == null &&
        !/charm slot|pseudo_number_of_/i.test(row.key)
          ? smartMinimum(row.value, range)
          : row.min;
      return { ...row, min, enabled: selected.has(row) };
    }),
    smartComparison: true,
  };
}
