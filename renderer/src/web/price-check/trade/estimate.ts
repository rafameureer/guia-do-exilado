import type { PricePlan } from '../filters/interfaces';

type Offer = {
  account: string;
  div: number | null;
  mine?: boolean;
  gone?: boolean;
  distance?: number | null;
};
type Evidence = {
  plan: PricePlan;
  simplified: boolean;
  likelyFixed: boolean;
};

// These are asking prices from a price-sorted prefix, not completed trades.
export function estimatePrice(listings: readonly Offer[], total: number, evidence?: Evidence) {
  const sellers = new Map<string, { price: number; distance: number | null }>();
  for (const offer of listings) {
    const { div, mine, gone } = offer;
    const account = offer.account?.trim().toLowerCase();
    if (mine || gone || !account || div == null || !Number.isFinite(div) || div <= 0) continue;
    const existing = sellers.get(account);
    if (!existing || div < existing.price)
      sellers.set(account, { price: div, distance: offer.distance ?? null });
  }
  if (!sellers.size) return null;
  const offers = [...sellers.values()].sort((a, b) => a.price - b.price);
  const floor = offers[0].price;
  const plan = evidence?.plan;
  const active = plan?.stats.filter((s) => s.enabled) ?? [];
  const compared = offers
    .filter((o) => o.distance != null && Number.isFinite(o.distance))
    .sort((a, b) => a.distance! - b.distance!);
  // Use the nearest comparable rolls when enough listings expose all relevant stats.
  // Without full mod text we can only rely on the search filters.
  const useNeighbors = compared.length >= 3;
  // Include ties at the cutoff; otherwise price-ordered offers bias the sample down.
  const cutoff = compared[9]?.distance ?? Infinity;
  const pool = useNeighbors ? compared.filter((o) => o.distance! <= cutoff) : offers;
  const prices = pool.map((x) => x.price).sort((a, b) => a - b);
  const median = (a: number[]) =>
    (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2;
  const center = median(prices);
  const deviation = median(prices.map((p) => Math.abs(Math.log(p / center))).sort((a, b) => a - b));
  const sample =
    prices.length < 5
      ? prices
      : prices.filter(
          (p) => Math.abs(Math.log(p / center)) <= Math.max(Math.log(2), 3 * deviation),
        );
  const n = sample.length,
    low = sample[0],
    high = sample[n - 1];
  const strong = active.filter((s) => s.score != null && s.score >= 3);
  const independent = new Set(strong.flatMap((s) => s.sourceIds ?? [])).size;
  const focused = strong.length >= 2 && independent >= 2 && !plan?.unmatched?.length;
  const coverage = (useNeighbors ? compared.length : sellers.size) / Math.max(total, sellers.size);
  const weakMatch = !useNeighbors || pool.at(-1)!.distance! > Math.log(1.25);
  // Very broad searches only expose the cheapest tail. More hits do not imply
  // better evidence, even if the whole first page costs exactly one orb.
  const reason = evidence?.likelyFixed
    ? 'suspect'
    : plan &&
        (!active.length ||
          (useNeighbors && compared[0].distance! > Math.log(1.25)) ||
          coverage < 0.02 ||
          (!focused && coverage < 0.1))
      ? 'broad'
      : n === 1
        ? 'single'
        : null;
  const level =
    reason ||
    !focused ||
    weakMatch ||
    evidence?.simplified ||
    n < 4 ||
    high > low * 4 ||
    coverage < 0.1
      ? 'low'
      : n >= 8 &&
          coverage >= 0.5 &&
          high <= low * 2 &&
          low <= floor * 2 &&
          sample.length === prices.length
        ? 'high'
        : 'mid';
  return { floor, low, high, mid: reason ? null : median(sample), n, level, reason };
}
