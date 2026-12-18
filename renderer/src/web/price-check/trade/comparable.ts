import type { ParsedItem, ItemMod } from '../../../parser/item-parser';
import type { PricePlan, StatFilter } from '../filters/interfaces';
import { createStatFilters } from '../filters/create-stat-filters';
import { applyQuality, propertyFilters } from '../filters/pseudo/item-property';
import { pseudoFilters } from '../filters/pseudo/pseudo-mods';
import { groupStats } from '../filters/smart-filters';
import type { PriceDataService } from './price-data.service';
import type { ListingRow } from './price.models';

// The trade API applies lower bounds, so a much stronger item can still match.
// Compare the actual rolls using the same sums and quality as the search.
export function comparableStats(
  row: ListingRow,
  item: ParsedItem,
  plan: PricePlan,
  data: PriceDataService,
): StatFilter[] {
  if (!row.tip) return [];
  const mods: ItemMod[] = [];
  const properties: ParsedItem['properties'] = [];
  for (const line of row.tip.sections.flat()) {
    if (line.kind === 'prop' && line.label)
      properties.push({ label: line.label.replace(/:\s*$/, '').trim(), value: line.text });
    if (
      !['implicit', 'explicit', 'crafted', 'fractured', 'desecrated', 'enchant', 'rune'].includes(
        line.kind,
      )
    )
      continue;
    const origin =
      line.kind === 'crafted' || line.kind === 'fractured' || line.kind === 'desecrated'
        ? line.kind
        : undefined;
    const kind =
      line.kind === 'implicit' || line.kind === 'rune' || line.kind === 'enchant'
        ? line.kind
        : 'explicit';
    mods.push({ kind, origin, lines: line.text.split('\n').map((text) => [{ text }]) });
  }
  const other: ParsedItem = {
    ...item,
    advanced: false,
    unidentified: false,
    mods,
    properties,
    quality: row.quality ?? 0,
    base: row.tip.title.at(-1) ?? '',
    name: row.tip.title[0] ?? '',
    itemLevel: row.ilvl ?? undefined,
  };
  const { stats } = createStatFilters(other, data, 0, false);
  const props = propertyFilters(other, 0);
  // A listed item already above the simulated quality must not be scaled down.
  const quality = plan.simQuality ?? Math.min(20, plan.itemQuality);
  const normalized =
    quality > (other.quality ?? 0) && !row.corrupted
      ? applyQuality({ ...plan, stats: props }, other, quality, 0).stats
      : props;
  return groupStats([...pseudoFilters(stats, 0), ...normalized, ...stats], 0);
}

export function distanceToItem(target: StatFilter[], candidate: StatFilter[]): number | null {
  let distance = 0,
    weight = 0;
  for (const stat of target) {
    if (!stat.enabled || stat.value == null || stat.value <= 0 || stat.option != null) continue;
    const match = candidate.find(
      (s) => s.key === stat.key && s.kind === stat.kind && (s.tag === stat.tag || stat.anyOrigin),
    );
    if (!match?.value || match.value <= 0) return null;
    const importance = Math.max(1, stat.score ?? 1);
    distance += importance * Math.abs(Math.log(match.value / stat.value));
    weight += importance;
  }
  return weight ? distance / weight : null;
}
