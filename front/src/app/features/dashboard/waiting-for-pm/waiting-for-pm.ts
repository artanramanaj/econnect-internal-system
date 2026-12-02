import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { DashboardQuote } from '../../../core/models/dashboard.model';
import { MoneyPipe } from '../../../shared/pipes/money.pipe';

/**
 * Accepted quotes that still have no project, so nobody runs them. Accepting
 * a quote normally creates its project with its manager in one step, which
 * leaves this empty; a quote accepted before projects existed lands here.
 * "Assign PM" opens the quote, whose page asks for the manager and deadline.
 *
 * Shown only to people who may assign one (quote.accept): the page decides
 * that from whether the server sent the list at all.
 */
@Component({
  selector: 'app-waiting-for-pm',
  imports: [RouterLink, TranslatePipe, MoneyPipe],
  templateUrl: './waiting-for-pm.html',
  styleUrls: ['../../../shared/styles/type-scale.css'],
  host: { class: 'block' },
})
export class WaitingForPm {
  /** Longest-waiting first. */
  readonly quotes = input.required<DashboardQuote[]>();
}
