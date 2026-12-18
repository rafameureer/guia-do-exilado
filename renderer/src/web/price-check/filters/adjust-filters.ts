import type { PricePlan, StatFilter } from './interfaces';
import { DECIMAL_PROPS } from './item-classes';
import { propRange, uniqueRange, withRange } from './util';

import { smartMinimum } from './smart-filters';

// Counts (uses remaining, empty affixes, charm slots) are always searched at the exact value.
const isCount = (s: StatFilter): boolean => s.tradeId.startsWith('pseudo.pseudo_number_of_') || /charm slot/i.test(s.key);

// 0 = exact match, 10 = broad (-10%).
export function applyRange(plan: PricePlan, percent: number): PricePlan {
  if (plan.fixedRange) return plan;
  const pct = Math.min(percent, plan.maxRange ?? percent);
  const unique = plan.rarity === 'Unique';
  const stats = plan.stats.map((s) => {
    if (s.value === null || s.option !== undefined || isCount(s)) return s;
    if (plan.smartComparison && s.kind === 'stat' && s.value > 0) return { ...s, min: smartMinimum(s.value, pct), max: null };
    if (s.kind === 'prop' && s.propKey && DECIMAL_PROPS.has(s.propKey))
      return { ...s, ...propRange(s.propKey, s.value, pct) };
    const b = s.lo !== undefined && s.hi !== undefined ? { lo: s.lo, hi: s.hi } : null;
    const r = unique && s.kind === 'stat' && b && b.hi > b.lo ? uniqueRange(s.value, pct, b) : withRange(s.value, pct, b);
    return { ...s, min: r.min, max: r.max };
  });
  return { ...plan, stats };
}
