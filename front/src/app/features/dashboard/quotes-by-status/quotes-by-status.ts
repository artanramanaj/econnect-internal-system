import { Component, computed, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { QUOTE_STATUSES, QuoteStatus } from '../../../core/models/quote.model';
import { STATUS_CLASSES } from '../../../shared/quote-status';

interface StatusRow {
  status: QuoteStatus;
  count: number;
  /** The bar, as a share of the most common status. */
  pct: number;
}

/**
 * Where this month's quotes stand: one row per status that has any, in
 * lifecycle order, with a bar scaled to the most common one.
 */
@Component({
  selector: 'app-quotes-by-status',
  imports: [TranslatePipe],
  templateUrl: './quotes-by-status.html',
  styleUrls: ['../../../shared/styles/type-scale.css'],
  host: { class: 'block' },
})
export class QuotesByStatus {
  /** Per status code; a status with no quotes may be 0 or missing. */
  readonly counts = input.required<Record<string, number>>();

  readonly statusClasses = STATUS_CLASSES;

  readonly rows = computed<StatusRow[]>(() => {
    const counts = this.counts();
    const present = QUOTE_STATUSES.map((status) => ({ status, count: counts[status] ?? 0 })).filter(
      (row) => row.count > 0,
    );
    const most = Math.max(0, ...present.map((row) => row.count));
    return present.map((row) => ({ ...row, pct: Math.round((row.count / most) * 100) }));
  });

  readonly total = computed(() => this.rows().reduce((sum, row) => sum + row.count, 0));
}
