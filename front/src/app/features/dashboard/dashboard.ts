import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { finalize } from 'rxjs';
import { DashboardResponse } from '../../core/models/dashboard.model';
import { ApiError } from '../../core/models/user.model';
import { AuthService } from '../../core/services/auth.service';
import { DashboardService } from '../../core/services/dashboard.service';
import { LanguageService } from '../../core/services/language.service';
import { ErrorMessage } from '../../shared/components/error-message/error-message';
import { shortPercent } from '../../shared/quote-status';
import { formatMonth, wholeEuros } from './dashboard-format';
import { KpiCard, KpiTone } from './kpi-card/kpi-card';
import { QuotedVsAccepted } from './quoted-vs-accepted/quoted-vs-accepted';
import { QuotesByStatus } from './quotes-by-status/quotes-by-status';
import { RecentQuotes } from './recent-quotes/recent-quotes';
import { TopProducts } from './top-products/top-products';
import { WaitingForPm } from './waiting-for-pm/waiting-for-pm';

/**
 * The sales dashboard, and the page everyone lands on after signing in — so
 * the route has no guard. The figures are for people who hold report.sales:
 * the server counts every quote for a grant at ALL and only the viewer's own
 * for one at OWN. Anyone else gets the page without them, and no request.
 *
 * One request fills every widget; each widget is a child that only renders
 * what it is handed.
 */
@Component({
  selector: 'app-dashboard',
  imports: [
    RouterLink,
    TranslatePipe,
    ErrorMessage,
    KpiCard,
    QuotedVsAccepted,
    QuotesByStatus,
    RecentQuotes,
    WaitingForPm,
    TopProducts,
  ],
  styleUrls: ['./dashboard.css', '../../shared/styles/type-scale.css'],
  templateUrl: './dashboard.html',
})
export class Dashboard {
  private dashboardService = inject(DashboardService);
  private auth = inject(AuthService);
  private language = inject(LanguageService);
  private translate = inject(TranslateService);

  readonly data = signal<DashboardResponse | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  readonly canViewSales = computed(() => this.auth.hasPermission('report.sales'));

  /** The Quotes screen's own rule: without it a quote number is not a link. */
  readonly canOpenQuotes = computed(
    () =>
      this.auth.hasPermission('quote.manage') ||
      this.auth.hasPermission('quote.accept') ||
      this.auth.hasPermission('quote.approve'),
  );

  /** Shows "New quote" only to people the server would let create one. */
  readonly canCreateQuote = computed(
    () => this.auth.hasPermission('quote.manage') && this.auth.hasPermission('quote.view_cost'),
  );

  /** This month's quotes against last month's: positive is more. */
  readonly createdDelta = computed(() => {
    const created = this.data()?.kpis.created;
    return created ? created.count - created.previousCount : 0;
  });

  readonly createdTone = computed<KpiTone>(() => {
    const delta = this.createdDelta();
    return delta > 0 ? 'up' : delta < 0 ? 'down' : 'neutral';
  });

  constructor() {
    // Permissions are in before any route under the layout renders (authGuard).
    if (!this.canViewSales()) return;

    this.loading.set(true);
    this.dashboardService
      .getDashboard()
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(),
      )
      .subscribe({
        next: (res) => this.data.set(res),
        error: (err: HttpErrorResponse) => {
          const body = err.error as ApiError | undefined;
          this.error.set(body?.message ?? this.translate.instant('common.somethingWentWrong'));
        },
      });
  }

  /** "December 2026". Called from the template, so a language switch re-renders it. */
  month(key: string): string {
    return formatMonth(key, this.language.locale(), true);
  }

  /** A headline amount, in whole euros. */
  euros(value: string): string {
    return wholeEuros(value, this.language.locale());
  }

  /** "38.8889" as "39". */
  wholePercent(value: string): string {
    return Number(value).toFixed(0);
  }

  /** "21.4%", or a dash when the month's accepted quotes carry no cost. */
  markup(value: string | null): string {
    const pct = shortPercent(value);
    return pct === '' ? this.translate.instant('common.none') : `${pct}%`;
  }
}
