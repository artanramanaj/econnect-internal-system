import { Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { DashboardQuote } from '../../../core/models/dashboard.model';
import { LanguageService } from '../../../core/services/language.service';
import { MoneyPipe } from '../../../shared/pipes/money.pipe';
import { STATUS_CLASSES } from '../../../shared/quote-status';

/** The newest quotes, as a short version of the Quotes list. */
@Component({
  selector: 'app-recent-quotes',
  imports: [RouterLink, TranslatePipe, MoneyPipe],
  templateUrl: './recent-quotes.html',
  styleUrls: ['../../../shared/styles/type-scale.css'],
  host: { class: 'block' },
})
export class RecentQuotes {
  /** Newest first. */
  readonly quotes = input.required<DashboardQuote[]>();

  /**
   * Whether this person may open a quote. Seeing the sales figures and
   * opening Quotes are separate permissions; without the second the numbers
   * are plain text and there is no "View all".
   */
  readonly canOpen = input(false);

  private language = inject(LanguageService);

  readonly statusClasses = STATUS_CLASSES;

  /** Called from the template, so it re-renders in the new language on a switch. */
  day(iso: string): string {
    return new Date(iso).toLocaleDateString(this.language.locale(), {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  }
}
