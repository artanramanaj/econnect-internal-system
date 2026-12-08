import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  EMPTY,
  Subject,
  catchError,
  debounceTime,
  distinctUntilChanged,
  finalize,
  map,
  merge,
  switchMap,
} from 'rxjs';
import { EMPTY_PAGE, PageMeta } from '../../core/models/pagination.model';
import {
  CreatePartnerRequest,
  PartnerDetail,
  PartnerQuery,
  PartnerStatusFilter,
  UpdatePartnerRequest,
} from '../../core/models/partner.model';
import { ApiError, FieldIssue } from '../../core/models/user.model';
import { AuthService } from '../../core/services/auth.service';
import { PartnerService } from '../../core/services/partner.service';
import { ToastService } from '../../core/services/toast.service';
import { DeleteModal } from '../../shared/components/delete-modal/delete-modal';
import { ErrorMessage } from '../../shared/components/error-message/error-message';
import { PartnerDrawer, PartnerFormValue } from './partner-drawer/partner-drawer';
import { PartnerTable } from './partner-table/partner-table';

/** What the drawer is open on: a new client, an existing one, or nothing. */
type DrawerState = { mode: 'new' } | { mode: 'edit'; partner: PartnerDetail } | null;

/**
 * The Clients screen: every customer in the partners table, active or not.
 * Super admins, admins and project managers (partner.manage) add, edit,
 * deactivate and delete; sales (partner.view) look. A client on any quote or
 * project can only be deactivated: the server refuses the delete.
 */
@Component({
  selector: 'app-partners',
  imports: [PartnerTable, PartnerDrawer, ErrorMessage, DeleteModal, TranslatePipe],
  templateUrl: './partners.html',
  styleUrls: ['../../shared/styles/type-scale.css'],
  host: { class: 'block' },
})
export class Partners {
  private partnerService = inject(PartnerService);
  private auth = inject(AuthService);
  private translate = inject(TranslateService);
  private toasts = inject(ToastService);

  /** Hides the write controls from people who would only get a 403. The server still decides. */
  readonly canManage = computed(() => this.auth.hasPermission('partner.manage'));

  readonly partners = signal<PartnerDetail[]>([]);
  readonly meta = signal<PageMeta>(EMPTY_PAGE);
  readonly loading = signal(false);
  readonly saving = signal(false);

  /** Page-level failures: list loads and deletes. */
  readonly error = signal<string | null>(null);
  readonly fieldIssues = signal<FieldIssue[]>([]);
  protected readonly issueMessages = computed(() => this.fieldIssues().map((i) => i.message));

  /** Failures of a write made in the drawer, shown inside it. */
  readonly drawerError = signal<string | null>(null);
  readonly drawerIssues = signal<FieldIssue[]>([]);
  protected readonly drawerIssueMessages = computed(() =>
    this.drawerIssues().map((i) => i.message),
  );

  readonly searchTerm = signal('');
  readonly status = signal<PartnerStatusFilter>('active');

  readonly drawer = signal<DrawerState>(null);
  /** The drawer's client, or null for a new one. */
  readonly drawerPartner = computed(() => {
    const state = this.drawer();
    return state?.mode === 'edit' ? state.partner : null;
  });

  /** The client the delete modal is asking about; null while it is closed. */
  readonly toDelete = signal<PartnerDetail | null>(null);

  private readonly searchInput = new Subject<string>();
  private readonly listLoads = new Subject<PartnerQuery>();

  constructor() {
    // One stream for every list load, so switchMap drops the response of an
    // earlier request when a later one starts. A new search term goes back
    // to page 1.
    merge(
      this.searchInput.pipe(
        debounceTime(300),
        distinctUntilChanged(),
        map(() => this.query({ page: 1 })),
      ),
      this.listLoads,
    )
      .pipe(
        switchMap((query) => {
          // Set here, not before switchMap: cancelling the previous request
          // runs its finalize first, which would otherwise clear this again.
          this.loading.set(true);
          return this.partnerService.list(query).pipe(
            finalize(() => this.loading.set(false)),
            // Caught inside, so one failed request does not end the stream.
            catchError((err: HttpErrorResponse) => {
              this.showError(err);
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((res) => {
        this.partners.set(res.partners);
        this.meta.set(res.meta);
      });

    this.listLoads.next(this.query({ page: 1 }));
  }

  // ---------- list ----------

  onSearch(term: string): void {
    this.searchTerm.set(term);
    this.searchInput.next(term);
  }

  onStatus(status: PartnerStatusFilter): void {
    this.status.set(status);
    this.listLoads.next(this.query({ page: 1 }));
  }

  onPage(page: number): void {
    this.listLoads.next(this.query({ page }));
  }

  private query(override: Partial<PartnerQuery> = {}): PartnerQuery {
    return {
      q: this.searchTerm() || undefined,
      status: this.status(),
      page: this.meta().page,
      ...override,
    };
  }

  private reloadList(page = this.meta().page): void {
    this.listLoads.next(this.query({ page }));
  }

  // ---------- drawer ----------

  openNew(): void {
    this.clearDrawerError();
    this.drawer.set({ mode: 'new' });
  }

  openPartner(partner: PartnerDetail): void {
    this.clearDrawerError();
    this.drawer.set({ mode: 'edit', partner });
  }

  closeDrawer(): void {
    this.drawer.set(null);
  }

  save(value: PartnerFormValue): void {
    const current = this.drawerPartner();
    this.beginWrite();

    if (!current) {
      // A new client: empty fields are left out, as the quick-create does.
      const body = Object.fromEntries(
        Object.entries(value).filter(([, text]) => text !== ''),
      ) as unknown as CreatePartnerRequest;
      this.partnerService
        .add(body)
        .pipe(finalize(() => this.saving.set(false)))
        .subscribe({
          next: (res) => {
            this.toasts.success(res.message);
            this.closeDrawer();
            this.reloadList();
          },
          error: (err) => this.showDrawerError(err),
        });
      return;
    }

    // An edit: an emptied field is sent as null, which clears it.
    const changes: UpdatePartnerRequest = {
      ...(Object.fromEntries(
        Object.entries(value).map(([key, text]) => [key, text === '' ? null : text]),
      ) as Omit<UpdatePartnerRequest, 'version'>),
      legalName: value.legalName,
      version: current.version,
    };
    this.writeUpdate(current.id, changes, { close: false });
  }

  setActive(isActive: boolean): void {
    const current = this.drawerPartner();
    if (!current) return;
    this.beginWrite();
    this.writeUpdate(current.id, { isActive, version: current.version }, { close: true });
  }

  private writeUpdate(id: number, changes: UpdatePartnerRequest, opts: { close: boolean }): void {
    this.partnerService
      .update(id, changes)
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: (res) => {
          this.toasts.success(res.message);
          if (opts.close) this.closeDrawer();
          // Stays open on the saved copy, with its new version.
          else this.drawer.set({ mode: 'edit', partner: res.partner });
          this.reloadList();
        },
        error: (err) => this.showDrawerError(err),
      });
  }

  // ---------- delete ----------

  /** From the drawer's Delete: nothing is sent until the modal says yes. */
  askDelete(): void {
    this.toDelete.set(this.drawerPartner());
  }

  cancelDelete(): void {
    this.toDelete.set(null);
  }

  confirmDelete(): void {
    const target = this.toDelete();
    if (!target) return;
    this.toDelete.set(null);

    this.beginWrite();
    this.partnerService
      .remove(target.id)
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: (res) => {
          this.toasts.success(res.message);
          this.closeDrawer();
          // Step back a page if the last row of a later page just went.
          const meta = this.meta();
          const page =
            meta.page > 1 && meta.total - 1 <= (meta.page - 1) * meta.pageSize
              ? meta.page - 1
              : meta.page;
          this.reloadList(page);
        },
        // Refused (still on a quote) or failed: said in the drawer, still open.
        error: (err) => this.showDrawerError(err),
      });
  }

  // ---------- plumbing ----------

  private beginWrite(): void {
    this.saving.set(true);
    this.clearDrawerError();
  }

  private clearDrawerError(): void {
    this.drawerError.set(null);
    this.drawerIssues.set([]);
  }

  private showError(err: HttpErrorResponse): void {
    const body = err.error as ApiError | undefined;
    this.error.set(body?.message ?? this.translate.instant('common.somethingWentWrong'));
    this.fieldIssues.set(body?.issues ?? []);
  }

  private showDrawerError(err: HttpErrorResponse): void {
    const body = err.error as ApiError | undefined;
    this.drawerError.set(body?.message ?? this.translate.instant('common.somethingWentWrong'));
    this.drawerIssues.set(body?.issues ?? []);
  }
}
