import { Component, inject, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { DashboardProduct } from '../../../core/models/dashboard.model';
import { LanguageService } from '../../../core/services/language.service';
import { CodeLabelPipe } from '../../../shared/pipes/code-label.pipe';
import { formatNumber } from '../dashboard-format';

/**
 * The catalogue products that sold best this quarter. Ranked by net value —
 * the server's order — and shown with the quantity sold, since 18,400 m of
 * cable and 212 cameras cannot be ranked against each other by count.
 */
@Component({
  selector: 'app-top-products',
  imports: [TranslatePipe, CodeLabelPipe],
  templateUrl: './top-products.html',
  styleUrls: ['../../../shared/styles/type-scale.css'],
  host: { class: 'block' },
})
export class TopProducts {
  /** Best seller first. */
  readonly products = input.required<DashboardProduct[]>();

  /** 1 to 4, for the heading. */
  readonly quarter = input.required<number>();

  private language = inject(LanguageService);

  /** "Hikvision · CCTV"; whichever of the two the item has, else its code. */
  origin(product: DashboardProduct): string {
    return [product.brand, product.category].filter(Boolean).join(' · ') || product.sku;
  }

  /** Called from the template, so it re-renders in the new language on a switch. */
  quantity(product: DashboardProduct): string {
    return formatNumber(product.quantity, this.language.locale(), 4);
  }
}
