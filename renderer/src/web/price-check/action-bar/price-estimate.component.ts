import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TPipe } from '../../i18n/i18n';
import { PriceCheckState } from '../price-check.state';
import { PriceService } from '../trade/price.service';

import { comparableStats, distanceToItem } from '../trade/comparable';
import { PriceDataService } from '../trade/price-data.service';
import { estimatePrice } from '../trade/estimate';

@Component({
  selector: 'app-price-estimate',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './price-estimate.component.html',
  styleUrl: './price-estimate.component.scss',
})
export class PriceEstimateComponent {
  private data = inject(PriceDataService);
  private state = inject(PriceCheckState);
  protected svc = inject(PriceService);

  // Computed only from listings the site already returned; no item data goes to third parties.
  protected readonly eligible = computed(() => {
    const p = this.state.plan();
    return !!p && p.mode === 'search' && (p.rarity === 'Rare' || p.rarity === 'Magic') && !p.unique;
  });
  // The box shows "loading" while the first search runs, so the window does not grow when the price arrives.
  protected readonly loading = computed(() => this.eligible() && this.svc.busy());
  protected readonly stale = computed(() => this.eligible() && this.state.dirty());

  protected readonly estimate = computed(() => {
    const plan = this.state.plan();
    const item = this.state.item();
    if (!plan || !this.eligible() || this.stale() || this.loading() || this.svc.error())
      return null;
    const listings = this.svc.listings().map((row) => {
      const distance =
        item && plan.smartComparison
          ? distanceToItem(plan.stats, comparableStats(row, item, plan, this.data))
          : null;
      return { account: row.account, div: row.div, mine: row.mine, gone: row.gone, distance };
    });
    return estimatePrice(listings, this.svc.total(), {
      plan,
      simplified: this.svc.simplified(),
      likelyFixed: this.svc.likelyFixed(),
    });
  });
}
