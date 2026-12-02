import { Component, computed, inject, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { Decimal } from 'decimal.js';
import { DashboardMonth } from '../../../core/models/dashboard.model';
import { LanguageService } from '../../../core/services/language.service';
import { MoneyPipe } from '../../../shared/pipes/money.pipe';
import { formatMonth, formatNumber } from '../dashboard-format';

/** One month's pair of bars, each as a share of the tallest bar on the chart. */
interface MonthBars extends DashboardMonth {
  quotedPct: number;
  acceptedPct: number;
}

/**
 * What was quoted and what was accepted, month by month, as two bars side by
 * side. Every figure is also printed under its month (in thousand €), so
 * nothing depends on telling the two colours apart or on hovering; the exact
 * amounts are in the hover / focus tooltip and in each month's label for a
 * screen reader.
 */
@Component({
  selector: 'app-quoted-vs-accepted',
  imports: [TranslatePipe, MoneyPipe],
  templateUrl: './quoted-vs-accepted.html',
  styleUrls: ['../../../shared/styles/type-scale.css'],
  host: { class: 'block' },
})
export class QuotedVsAccepted {
  /** Oldest first. */
  readonly months = input.required<DashboardMonth[]>();

  private language = inject(LanguageService);

  readonly bars = computed<MonthBars[]>(() => {
    const months = this.months();
    const tallest = Decimal.max(0, ...months.flatMap((m) => [m.quoted, m.accepted]));
    const share = (value: string) =>
      tallest.isZero() ? 0 : new Decimal(value).div(tallest).times(100).toDecimalPlaces(2).toNumber();
    return months.map((m) => ({ ...m, quotedPct: share(m.quoted), acceptedPct: share(m.accepted) }));
  });

  /** Nothing to draw: no month has either figure. */
  readonly empty = computed(() => this.bars().every((m) => m.quotedPct === 0 && m.acceptedPct === 0));

  /** Called from the template, so it re-renders in the new language on a switch. */
  monthShort(key: string): string {
    return formatMonth(key, this.language.locale());
  }

  monthLong(key: string): string {
    return formatMonth(key, this.language.locale(), true);
  }

  /** "274300.00" as "274", "8940.00" as "8.9": thousand €, one decimal below a hundred. */
  thousands(value: string): string {
    const amount = new Decimal(value).div(1000);
    const rounded = amount.toDecimalPlaces(amount.gte(100) ? 0 : 1);
    return formatNumber(rounded.toString(), this.language.locale(), 1);
  }
}
