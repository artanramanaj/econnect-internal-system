import { Component, input, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { EMPTY_PAGE, PageMeta } from '../../../core/models/pagination.model';
import { PartnerDetail, PartnerStatusFilter } from '../../../core/models/partner.model';
import { Pagination } from '../../../shared/components/pagination/pagination';

@Component({
  selector: 'app-partner-table',
  imports: [Pagination, TranslatePipe],
  templateUrl: './partner-table.html',
  styleUrls: ['../../../shared/styles/type-scale.css'],
  // `contents` keeps the host out of the layout box model, so the inner
  // <section> stays a direct child of the page's column.
  host: { class: 'contents' },
})
export class PartnerTable {
  /** One page of clients; `meta` says which and how many there are. */
  readonly partners = input<PartnerDetail[]>([]);

  readonly meta = input<PageMeta>(EMPTY_PAGE);

  /** Labels the row button Edit rather than View. */
  readonly canManage = input(false);

  readonly loading = input(false);

  readonly search = output<string>();
  readonly statusChange = output<PartnerStatusFilter>();
  readonly open = output<PartnerDetail>();
  readonly pageChange = output<number>();

  /** `active` first: it is the default, and an uncontrolled select starts on its first option. */
  readonly statuses: PartnerStatusFilter[] = ['active', 'inactive', 'all'];

  onSearch(event: Event): void {
    this.search.emit((event.target as HTMLInputElement).value.trim());
  }

  onStatus(event: Event): void {
    this.statusChange.emit((event.target as HTMLSelectElement).value as PartnerStatusFilter);
  }
}
