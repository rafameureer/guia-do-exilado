import type { StatFilter } from '../interfaces';
import { withRange } from '../util';

const PSEUDO = {
  ele: 'pseudo.pseudo_total_elemental_resistance',
  chaos: 'pseudo.pseudo_total_chaos_resistance',
  life: 'pseudo.pseudo_total_life',
  mana: 'pseudo.pseudo_total_mana',
  es: 'pseudo.pseudo_total_energy_shield',
  esInc: 'pseudo.pseudo_increased_energy_shield',
  move: 'pseudo.pseudo_increased_movement_speed',
  str: 'pseudo.pseudo_total_strength',
  dex: 'pseudo.pseudo_total_dexterity',
  int: 'pseudo.pseudo_total_intelligence',
};

const RES: Record<string, { ele: number; chaos: number }> = {
  '#% to fire resistance': { ele: 1, chaos: 0 },
  '#% to cold resistance': { ele: 1, chaos: 0 },
  '#% to lightning resistance': { ele: 1, chaos: 0 },
  '#% to all elemental resistances': { ele: 3, chaos: 0 },
  '#% to all resistances': { ele: 3, chaos: 1 },
  '#% to fire and lightning resistances': { ele: 2, chaos: 0 },
  '#% to fire and cold resistances': { ele: 2, chaos: 0 },
  '#% to cold and lightning resistances': { ele: 2, chaos: 0 },
  '#% to chaos resistance': { ele: 0, chaos: 1 },
  '#% to fire and chaos resistances': { ele: 1, chaos: 1 },
  '#% to cold and chaos resistances': { ele: 1, chaos: 1 },
  '#% to lightning and chaos resistances': { ele: 1, chaos: 1 },
};

const ATTR: Record<string, { str: number; dex: number; int: number }> = {
  '# to strength': { str: 1, dex: 0, int: 0 },
  '# to dexterity': { str: 0, dex: 1, int: 0 },
  '# to intelligence': { str: 0, dex: 0, int: 1 },
  '# to all attributes': { str: 1, dex: 1, int: 1 },
  '# to strength and dexterity': { str: 1, dex: 1, int: 0 },
  '# to strength and intelligence': { str: 1, dex: 0, int: 1 },
  '# to dexterity and intelligence': { str: 0, dex: 1, int: 1 },
};

// Checked by default: total elemental res, chaos res, total life and movement speed (unless only from the base implicit).
// Each strength adds 2 life and each intelligence 2 mana (PoE2 rule); summed mods move under "Hidden".
export function pseudoFilters(stats: StatFilter[], range: number): StatFilter[] {
  const sum = { ele: 0, chaos: 0, life: 0, mana: 0, es: 0, esInc: 0, str: 0, dex: 0, int: 0, move: 0 };
  const src: Record<keyof typeof sum, StatFilter[]> = { ele: [], chaos: [], life: [], mana: [], es: [], esInc: [], str: [], dex: [], int: [], move: [] };
  let moveOnlyImplicit = true;
  const add = (k: keyof typeof sum, n: number, s: StatFilter) => {
    sum[k] += n;
    if (!src[k].includes(s)) src[k].push(s);
  };
  for (const s of stats) {
    if (s.kind !== 'stat' || s.value === null || s.tag === 'rune') continue;
    const r = RES[s.key];
    const a = ATTR[s.key];
    if (r) {
      if (r.ele) add('ele', s.value * r.ele, s);
      if (r.chaos) add('chaos', s.value * r.chaos, s);
    } else if (a) {
      if (a.str) add('str', s.value, s);
      if (a.dex) add('dex', s.value, s);
      if (a.int) add('int', s.value, s);
    } else if (s.key === '# to maximum life') add('life', s.value, s);
    else if (s.key === '# to maximum mana') add('mana', s.value, s);
    else if (s.key === '# to maximum energy shield') add('es', s.value, s);
    else if (s.key === '#% increased maximum energy shield') add('esInc', s.value, s);
    else if (s.key === '#% increased movement speed') {
      add('move', s.value, s);
      if (s.tag !== 'implicit') moveOnlyImplicit = false;
    }
  }
  // Strength → life and intelligence → mana only if the item has the life/mana mod.
  const lifeTotal = sum.life > 0 ? sum.life + sum.str * 2 : 0;
  const manaTotal = sum.mana > 0 ? sum.mana + sum.int * 2 : 0;
  const out: StatFilter[] = [];
  const push = (id: string, text: string, v: number, enabled: boolean, from: StatFilter[]) => {
    const r = withRange(v, range);
    out.push({ key: id, kind: 'stat', tradeId: id, tag: 'pseudo', text, value: v, enabled, sourceKeys: enabled || id === PSEUDO.mana ? from.map(s => s.key) : undefined, min: r.min, max: r.max });
    if (enabled) for (const x of from) x.hidden = true; // an unchecked pseudo does not hide the original mods
  };
  if (sum.ele > 0) push(PSEUDO.ele, `+${sum.ele}% total Elemental Resistance`, sum.ele, true, src.ele);
  if (sum.chaos > 0) push(PSEUDO.chaos, `+${sum.chaos}% total to Chaos Resistance`, sum.chaos, true, src.chaos);
  if (lifeTotal > 0) push(PSEUDO.life, `+${lifeTotal} total maximum Life`, lifeTotal, true, [...src.life, ...src.str]);
  if (manaTotal > 0) push(PSEUDO.mana, `+${manaTotal} total maximum Mana`, manaTotal, false, [...src.mana, ...src.int]);
  if (sum.es > 0) push(PSEUDO.es, `+${sum.es} total maximum Energy Shield`, sum.es, false, src.es);
  if (sum.esInc > 0) push(PSEUDO.esInc, `${sum.esInc}% total increased maximum Energy Shield`, sum.esInc, false, src.esInc);
  if (sum.move > 0 && !moveOnlyImplicit) push(PSEUDO.move, `${sum.move}% increased Movement Speed`, sum.move, true, src.move);
  // Per element total: only the strongest element, if unique; hidden and unchecked.
  const el = { fire: 0, cold: 0, lightning: 0 };
  for (const s of stats) {
    if (s.kind !== 'stat' || s.value === null || s.tag === 'rune' || !RES[s.key]) continue;
    const all = /all (elemental )?resistances/.test(s.key);
    for (const k of Object.keys(el) as (keyof typeof el)[]) if (all || s.key.includes(k)) el[k] += s.value;
  }
  const sorted = (Object.entries(el) as [keyof typeof el, number][]).sort((a, b) => b[1] - a[1]);
  if (sorted[0][1] > 0 && sorted[0][1] !== sorted[1][1]) {
    const [k, v] = sorted[0];
    const r = withRange(v, range);
    out.push({ key: `pseudo.pseudo_total_${k}_resistance`, kind: 'stat', tradeId: `pseudo.pseudo_total_${k}_resistance`, tag: 'pseudo', text: `+${v}% total to ${k[0].toUpperCase() + k.slice(1)} Resistance`, value: v, enabled: false, hidden: true, min: r.min, max: r.max });
  }
  // All attributes equal (and the item has "to all Attributes"): a single pseudo.
  if (sum.str > 0 && sum.str === sum.dex && sum.dex === sum.int && stats.some((s) => s.key === '# to all attributes')) {
    const r = withRange(sum.str, range);
    out.push({ key: 'pseudo.pseudo_total_all_attributes', kind: 'stat', tradeId: 'pseudo.pseudo_total_all_attributes', tag: 'pseudo', text: `+${sum.str} total to all Attributes`, value: sum.str, enabled: false, min: r.min, max: r.max });
    return out;
  }
  // Attributes: only the ones the item has and not small next to the highest; unchecked.
  const attrs: [keyof typeof sum, string, string][] = [['str', PSEUDO.str, 'Strength'], ['dex', PSEUDO.dex, 'Dexterity'], ['int', PSEUDO.int, 'Intelligence']];
  const biggest = Math.max(sum.str, sum.dex, sum.int);
  for (const [k, id, label] of attrs) {
    if (sum[k] <= 0) continue;
    if (src[k].every((x) => x.hidden)) continue; // already used in life/mana: no repeat
    if (sum[k] / biggest < 0.3) continue; // small next to the highest: only the original mod stays
    push(id, `+${sum[k]} total to ${label}`, sum[k], false, src[k]);
  }
  return out;
}
