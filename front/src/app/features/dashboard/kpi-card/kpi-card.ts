import { Component, input } from '@angular/core';

/** How the line under the figure reads: a rise, a fall, or plain context. */
export type KpiTone = 'neutral' | 'up' | 'down';

/**
 * One headline figure: what it is, the number, and a line of context — the
 * card's projected content, so the page words it and this stays unaware of
 * what it shows.
 *
 *   <app-kpi-card [label]="…" [value]="…" tone="up">+6 compared with last month</app-kpi-card>
 */
@Component({
  selector: 'app-kpi-card',
  templateUrl: './kpi-card.html',
  styleUrls: ['../../../shared/styles/type-scale.css'],
  // `contents` keeps the host out of the layout box model, so the card itself
  // is the page grid's item and can share that grid's rows.
  host: { class: 'contents' },
})
export class KpiCard {
  readonly label = input.required<string>();

  /** Already formatted: "44", "€186,420", "21.4%". */
  readonly value = input.required<string>();

  readonly tone = input<KpiTone>('neutral');
}
