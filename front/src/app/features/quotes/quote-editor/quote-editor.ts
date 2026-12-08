import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Decimal } from 'decimal.js';
import {
  EMPTY,
  Observable,
  Subject,
  catchError,
  debounceTime,
  distinctUntilChanged,
  finalize,
  of,
  switchMap,
} from 'rxjs';
import { CreatePartnerRequest, Partner, Site } from '../../../core/models/partner.model';
import {
  CatalogueHit,
  PdfLanguage,
  QuoteDetail,
  QuoteSaveResponse,
  QuoteStatus,
  RevisionHead,
  UpdateQuoteRequest,
} from '../../../core/models/quote.model';
import { ApiError, FieldIssue } from '../../../core/models/user.model';
import { AuthService } from '../../../core/services/auth.service';
import { LanguageService } from '../../../core/services/language.service';
import { PartnerService } from '../../../core/services/partner.service';
import { QuoteService } from '../../../core/services/quote.service';
import { ToastService } from '../../../core/services/toast.service';
import { ErrorMessage } from '../../../shared/components/error-message/error-message';
import { notBlank } from '../../../shared/forms/decimal';
import { MoneyPipe } from '../../../shared/pipes/money.pipe';
import { LinePick, LineSearch } from '../line-search/line-search';
import { PartnerPicker } from '../partner-picker/partner-picker';
import {
  LineGroup,
  freeLine,
  lineFromHit,
  lineFromSaved,
  previewTotals,
  toLineInput,
} from '../quote-form';
import { QuoteLines } from '../quote-lines/quote-lines';
import { needsApproval } from '../quote-pricing';
import { STATUS_CLASSES, shortPercent } from '../../../shared/quote-status';
import { QuoteTotals } from '../quote-totals/quote-totals';

/** "2026-12-03" plus 30 days is "2027-01-02": calendar days, as the date input holds them. */
function addDays(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const result = new Date(year!, month! - 1, date! + days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${result.getFullYear()}-${pad(result.getMonth() + 1)}-${pad(result.getDate())}`;
}

/**
 * One page for a new quote (/quotes/new) and a saved one (/quotes/:id).
 *
 * Saving a new quote creates it with revision 1.0; saving an existing one
 * creates the next revision — earlier ones are never changed. The totals on
 * screen are a live preview; the server recalculates on every save and its
 * figures replace them.
 */
@Component({
  selector: 'app-quote-editor',
  imports: [
    NgTemplateOutlet,
    ReactiveFormsModule,
    RouterLink,
    TranslatePipe,
    ErrorMessage,
    MoneyPipe,
    PartnerPicker,
    QuoteLines,
    LineSearch,
    QuoteTotals,
  ],
  templateUrl: './quote-editor.html',
  styleUrls: ['./quote-editor.css', '../../../shared/styles/type-scale.css'],
})
export class QuoteEditor {
  private quoteService = inject(QuoteService);
  private partnerService = inject(PartnerService);
  private auth = inject(AuthService);
  private language = inject(LanguageService);
  private translate = inject(TranslateService);
  private toasts = inject(ToastService);
  private router = inject(Router);
  private fb = inject(FormBuilder);

  readonly options = this.quoteService.options;
  readonly statusClasses = STATUS_CLASSES;

  /** The saved quote being edited; null while creating a new one. */
  readonly quote = signal<QuoteDetail | null>(null);
  readonly revisions = signal<RevisionHead[]>([]);

  readonly partners = signal<Partner[]>([]);
  readonly sites = signal<Site[]>([]);
  readonly hits = signal<CatalogueHit[]>([]);

  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly searching = signal(false);
  readonly creatingPartner = signal(false);

  readonly error = signal<string | null>(null);
  readonly fieldIssues = signal<FieldIssue[]>([]);
  protected readonly issueMessages = computed(() =>
    this.fieldIssues().map((issue) => `${issue.field}: ${issue.message}`),
  );
  readonly partnerError = signal<string | null>(null);

  /** The reject form: closed, or open with its note. */
  readonly rejecting = signal(false);
  readonly rejectNote = this.fb.nonNullable.control('', [
    notBlank,
    Validators.minLength(2),
    Validators.maxLength(1000),
  ]);

  readonly form = this.fb.nonNullable.group({
    // Ids as the selects hold them: strings, '' for none.
    partnerId: ['', Validators.required],
    siteId: [''],
    title: ['', [notBlank, Validators.minLength(2), Validators.maxLength(160)]],
    // Any day, today by default: a quote may be dated earlier or later than
    // the day it is written (someone writing it before a holiday).
    quoteDate: [this.today(), Validators.required],
    validUntil: ['', (control: AbstractControl<string>) => this.validUntilError(control.value)],
    paymentTerms: ['', Validators.maxLength(160)],
    notes: ['', Validators.maxLength(4000)],
    lines: this.fb.nonNullable.array<LineGroup>([]),
  });

  readonly lines = this.form.controls.lines;

  /** The form as a signal, so the totals follow every keystroke. */
  private readonly formValue = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });

  /** Live totals over the lines that currently parse. */
  readonly preview = computed(() => {
    this.formValue();
    return previewTotals(this.lines.getRawValue());
  });

  /**
   * Whether saving now would send the quote for approval. Never for an
   * approver: their own save below the minimum is only warned about.
   */
  readonly willNeedApproval = computed(
    () =>
      !this.options().canApprove &&
      needsApproval(this.preview().overallMarkupPct, new Decimal(this.options().minMarkupPct || '0')),
  );

  /** Section names in use, as suggestions for the next line. */
  readonly sectionNames = computed(() => {
    this.formValue();
    return [...new Set(this.lines.controls.map((line) => line.controls.section.value).filter(Boolean))];
  });

  /** Writing needs both: a price is defined on its cost. The server decides anyway. */
  private readonly mayWrite = computed(
    () => this.auth.hasPermission('quote.manage') && this.auth.hasPermission('quote.view_cost'),
  );

  /**
   * Editing the next version of a sent (declined, expired) quote: the form is
   * open, and saving creates the new version instead of changing this one.
   */
  readonly drafting = signal(false);

  /**
   * Whether the form is open: a new quote, a quote the server says may be
   * changed in place (until it is sent), or a new version being drafted.
   */
  readonly editable = computed(() => {
    const quote = this.quote();
    if (quote === null) return this.mayWrite();
    return quote.actions.edit || this.drafting();
  });

  /** Why a saved quote is shown read-only, as a translation key; null when it is not. */
  readonly readOnlyReason = computed(() => {
    const quote = this.quote();
    if (quote === null || this.editable()) return null;
    if (quote.actions.newVersion) return 'quotes.editor.lockedSent';
    if (quote.status === 'ACCEPTED' || quote.status === 'CANCELLED') return 'quotes.editor.closed';
    return 'quotes.editor.readOnly';
  });

  /**
   * The form as it was when the quote was loaded, to tell unsaved changes.
   * Compared by value: lines added from code do not mark a form dirty.
   */
  private readonly loaded = signal<string | null>(null);

  /** Something was changed and not saved yet. */
  readonly hasChanges = computed(() => {
    this.formValue();
    const loaded = this.loaded();
    return loaded !== null && JSON.stringify(this.form.getRawValue()) !== loaded;
  });

  /**
   * The language of a preview PDF (a sent quote's PDF keeps the language it
   * was sent in): the default from System Settings until someone picks one.
   */
  readonly pdfLanguage = signal<PdfLanguage>(this.options().defaultPdfLanguage);
  private pdfLanguagePicked = false;
  readonly openingPdf = signal(false);

  /** The PDF frozen when the current version was sent; null before. */
  readonly frozenPdf = computed(() => this.quote()?.revision.pdf ?? null);

  /** The status picked in the menu, waiting for its confirmation; null when none. */
  readonly statusTarget = signal<QuoteStatus | null>(null);
  /** For Sent: the language of the PDF the client gets. */
  readonly sentLanguage = this.fb.nonNullable.control<PdfLanguage>(this.options().defaultPdfLanguage);
  readonly statusNote = this.fb.nonNullable.control('', Validators.maxLength(1000));
  /** Required when the target is Accepted. */
  readonly orderRef = this.fb.nonNullable.control('', Validators.maxLength(80));
  readonly orderRefMissing = signal(false);

  /**
   * For Accepted, which creates the project (and for a project created
   * afterwards): who runs it — a user id as the select holds it — and the
   * contract deadline.
   */
  readonly projectManager = this.fb.nonNullable.control('');
  readonly contractDeadline = this.fb.nonNullable.control('');
  readonly managerMissing = signal(false);
  readonly deadlineProblem = signal<'required' | 'past' | null>(null);

  /**
   * Approve / reject: waiting for approval, the user may approve, and they
   * did not save these figures last (the last editor, else the creator). The
   * server enforces all three; this only hides buttons that would be refused.
   */
  readonly canDecide = computed(() => {
    const quote = this.quote();
    if (quote === null) return false;
    const lastSaver = quote.revision.updatedBy ?? quote.revision.createdBy;
    return (
      quote.status === 'PENDING_APPROVAL' &&
      this.options().canApprove &&
      lastSaver.id !== this.auth.currentUser()?.id
    );
  });

  private readonly partnerPicker = viewChild(PartnerPicker);

  private readonly partnerSearch = new Subject<string>();
  private readonly itemSearch = new Subject<string>();

  constructor() {
    this.quoteService.loadOptions().subscribe({
      next: (options) => {
        if (!this.pdfLanguagePicked) this.pdfLanguage.set(options.defaultPdfLanguage);
        // A new quote: the defaults landed after the form was built.
        if (this.quote() === null && !this.loading()) this.prefillValidUntil();
      },
      error: () => undefined,
    });

    // "Valid until" is checked against the quote date, so it is checked again
    // whenever that date moves; one this editor filled in moves with it.
    this.form.controls.quoteDate.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      if (this.autoValidUntil !== null && this.form.controls.validUntil.value === this.autoValidUntil) {
        this.prefillValidUntil(true);
      }
      this.form.controls.validUntil.updateValueAndValidity();
    });

    // The options (which statuses are editable) and the session can land
    // after the quote, so access is re-applied whenever the answer changes.
    effect(() => this.applyAccess(this.editable()));

    // The managers can land after the quote: offer its author once both are in.
    effect(() => {
      this.options();
      this.quote();
      untracked(() => this.preselectManager());
    });

    this.partnerSearch
      .pipe(
        debounceTime(300),
        distinctUntilChanged(),
        switchMap((term) => this.partnerService.search(term).pipe(catchError(() => EMPTY))),
        takeUntilDestroyed(),
      )
      .subscribe((partners) => this.partners.set(partners));

    this.itemSearch
      .pipe(
        debounceTime(250),
        distinctUntilChanged(),
        switchMap((term) => {
          if (term.length < 2) {
            this.searching.set(false);
            return of([] as CatalogueHit[]);
          }
          this.searching.set(true);
          return this.quoteService.searchItems(term).pipe(
            finalize(() => this.searching.set(false)),
            catchError(() => of([] as CatalogueHit[])),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((hits) => this.hits.set(hits));

    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed())
      .subscribe((params) => {
        const id = Number(params.get('id'));
        if (Number.isInteger(id) && id > 0) this.load(id);
        else this.startNew();
      });
  }

  // ---------- loading ----------

  private startNew(): void {
    this.quote.set(null);
    this.revisions.set([]);
    // The options may be in hand from an earlier visit; if not, they fill it on arrival.
    this.prefillValidUntil();
    this.partnerService.search().subscribe({
      next: (partners) => this.partners.set(partners),
      error: () => undefined,
    });
  }

  private load(id: number): void {
    this.loading.set(true);
    this.error.set(null);
    this.quoteService
      .getQuote(id)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => this.show(res.quote),
        error: (err) => this.showError(err),
      });
  }

  /** Puts a saved quote on screen: the server's figures replace the preview. */
  private show(quote: QuoteDetail): void {
    this.autoValidUntil = null;
    this.quote.set(quote);
    this.rejecting.set(false);
    this.drafting.set(false);
    this.statusTarget.set(null);
    this.resetProjectFields();

    this.lines.clear({ emitEvent: false });
    for (const line of quote.revision.lines) {
      this.lines.push(lineFromSaved(this.fb, line), { emitEvent: false });
    }
    this.form.reset({
      partnerId: String(quote.partner.id),
      siteId: quote.site ? String(quote.site.id) : '',
      title: quote.title,
      quoteDate: quote.quoteDate,
      validUntil: quote.validUntil ?? '',
      paymentTerms: quote.paymentTerms ?? '',
      notes: quote.notes ?? '',
    });

    // The lines were just rebuilt, so they need the access applied again.
    this.applyAccess(this.editable());
    this.loaded.set(JSON.stringify(this.form.getRawValue()));

    this.loadSites(quote.partner.id);
    this.quoteService.getRevisions(quote.id).subscribe({
      next: (revisions) => this.revisions.set(revisions),
      error: () => undefined,
    });
  }

  /** A quote that can no longer be edited is shown with every field disabled. */
  private applyAccess(editable: boolean): void {
    if (editable) this.form.enable({ emitEvent: false });
    else this.form.disable({ emitEvent: false });
  }

  private loadSites(partnerId: number): void {
    this.partnerService.sites(partnerId).subscribe({
      next: (sites) => this.sites.set(sites),
      error: () => this.sites.set([]),
    });
  }

  // ---------- client ----------

  onPartnerSearch(term: string): void {
    this.partnerSearch.next(term);
  }

  /** A new client: its sites, and its usual payment terms if none were typed. */
  onPartnerPicked(id: string): void {
    this.form.controls.siteId.setValue('');
    this.sites.set([]);
    if (!id) return;

    this.loadSites(Number(id));
    const partner = this.partners().find((p) => String(p.id) === id);
    if (partner?.paymentTerms && !this.form.controls.paymentTerms.value.trim()) {
      this.form.controls.paymentTerms.setValue(partner.paymentTerms);
    }
  }

  createPartner(payload: CreatePartnerRequest): void {
    this.creatingPartner.set(true);
    this.partnerError.set(null);
    this.partnerService
      .create(payload)
      .pipe(finalize(() => this.creatingPartner.set(false)))
      .subscribe({
        next: (res) => {
          this.toasts.success(res.message);
          // The new client goes on top of the dropdown and is picked.
          this.partners.update((list) => [res.partner, ...list]);
          this.form.controls.partnerId.setValue(String(res.partner.id));
          this.onPartnerPicked(String(res.partner.id));
          this.partnerPicker()?.closeForm();
        },
        error: (err: HttpErrorResponse) => {
          const body = err.error as ApiError | undefined;
          const details = (body?.issues ?? []).map((issue) => issue.message).join(' ');
          this.partnerError.set(
            [body?.message ?? this.translate.instant('common.somethingWentWrong'), details]
              .filter(Boolean)
              .join(' '),
          );
        },
      });
  }

  // ---------- lines ----------

  onItemSearch(term: string): void {
    this.itemSearch.next(term);
  }

  private defaultVat(): { code: string; rate: string } | null {
    const first = this.options().vatRates[0];
    return first ? { code: first.code, rate: first.rate } : null;
  }

  addFromCatalogue(pick: LinePick): void {
    const markup = this.options().defaultMarkupPct;
    this.insert(lineFromHit(this.fb, pick.hit, pick.section, this.defaultVat(), markup), pick.section);
    this.hits.set([]);
  }

  addFreeLine(section: string): void {
    const unitCode = this.options().units.find((u) => u.code === 'pcs')?.code ?? this.options().units[0]?.code ?? '';
    this.insert(freeLine(this.fb, section, { unitCode, vat: this.defaultVat() }), section);
  }

  /** After the last line of its section, so a section stays together; else at the end. */
  private insert(line: LineGroup, section: string): void {
    const controls = this.lines.controls;
    let at = -1;
    for (let i = controls.length - 1; i >= 0; i--) {
      if (controls[i]!.controls.section.value === section) {
        at = i + 1;
        break;
      }
    }
    if (at === -1) this.lines.push(line);
    else this.lines.insert(at, line);
  }

  // ---------- saving ----------

  save(): void {
    if (!this.editable()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.error.set(this.translate.instant('quotes.editor.fixFields'));
      this.fieldIssues.set([]);
      return;
    }

    const v = this.form.getRawValue();
    const header = {
      siteId: v.siteId ? Number(v.siteId) : null,
      title: v.title.trim(),
      label: this.quote()?.label ?? null,
      quoteDate: v.quoteDate,
      validUntil: v.validUntil || null,
      paymentTerms: v.paymentTerms.trim() || null,
      notes: v.notes.trim() || null,
      lines: v.lines.map(toLineInput),
    };

    const existing = this.quote();
    this.saving.set(true);
    this.error.set(null);
    this.fieldIssues.set([]);

    if (existing === null) {
      this.quoteService
        .createQuote({ partnerId: Number(v.partnerId), ...header })
        .pipe(finalize(() => this.saving.set(false)))
        .subscribe({
          next: (res) => {
            this.toastSaved(res);
            // The quote now has a number and an address of its own.
            void this.router.navigate(['/quotes', res.quote.id], { replaceUrl: true });
          },
          error: (err) => this.showError(err),
        });
      return;
    }

    // In place until the quote is sent; the next version while one is drafted.
    const body: UpdateQuoteRequest = { version: existing.version, ...header };
    const request = this.drafting()
      ? this.quoteService.saveNewVersion(existing.id, body)
      : this.quoteService.editQuote(existing.id, body);
    request
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: (res) => {
          this.toastSaved(res);
          this.show(res.quote);
        },
        error: (err) => this.showError(err),
      });
  }

  // ---------- new version ----------

  /** Opens the form of a sent quote to draft its next version. */
  startNewVersion(): void {
    if (!this.quote()?.actions.newVersion) return;
    this.statusTarget.set(null);
    // A new version is a new offer: dated today unless another day is picked,
    // and valid for the default number of days from then, when there is one.
    this.form.controls.quoteDate.setValue(this.today());
    this.prefillValidUntil(true);
    this.drafting.set(true);
  }

  /** Drops the draft: the saved figures come back and the form locks again. */
  discardNewVersion(): void {
    const quote = this.quote();
    this.error.set(null);
    this.fieldIssues.set([]);
    if (quote) this.show(quote);
  }

  /** "1.3" → "1.4": the version a draft will be saved as. */
  nextVersion(): string {
    const [major, minor] = (this.quote()?.revision.version ?? '1.0').split('.');
    return `${major}.${Number(minor) + 1}`;
  }

  // ---------- status ----------

  /** A status picked in the menu: opens its confirmation. */
  pickStatus(event: Event): void {
    const select = event.target as HTMLSelectElement;
    const target = select.value as QuoteStatus | '';
    // The menu is an action, not a value: it always reads "Change status…".
    select.value = '';
    if (!target) return;
    this.statusNote.reset('');
    this.orderRef.reset('');
    this.sentLanguage.reset(this.options().defaultPdfLanguage);
    this.orderRefMissing.set(false);
    if (target === 'ACCEPTED') this.resetProjectFields();
    this.statusTarget.set(target);
  }

  cancelStatus(): void {
    this.statusTarget.set(null);
  }

  confirmStatus(): void {
    const quote = this.quote();
    const target = this.statusTarget();
    if (!quote || !target) return;

    // Accepting creates the project: the order reference, the manager and the
    // deadline are all needed, and every missing one is shown at once.
    const accepting = target === 'ACCEPTED';
    const orderRef = this.orderRef.value.trim();
    const project = accepting ? this.projectFields() : null;
    if (accepting && !orderRef) this.orderRefMissing.set(true);
    if (accepting && (!orderRef || !project)) return;
    if (this.statusNote.invalid || this.orderRef.invalid) return;

    const note = this.statusNote.value.trim();
    const sending = target === 'SENT';
    const language = this.sentLanguage.value;
    // Sent freezes the PDF the client gets, and it opens by itself. The tab is
    // opened now, inside the click: one opened after the response is blocked.
    const tab = sending ? this.quoteService.reserveTab() : null;

    this.saving.set(true);
    this.error.set(null);
    this.fieldIssues.set([]);
    this.quoteService
      .changeStatus(quote.id, {
        status: target,
        version: quote.version,
        ...(note ? { note } : {}),
        ...(project ? { clientOrderRef: orderRef, ...project } : {}),
        ...(sending ? { language } : {}),
      })
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: (res) => {
          this.toasts.success(res.message);
          this.show(res.quote);
          if (sending) this.showPdf(this.quoteService.openPdf(quote.id, language, tab));
        },
        error: (err) => {
          tab?.close();
          this.showError(err);
        },
      });
  }

  // ---------- project ----------

  /** Empties the project fields, then offers the quote's author as manager. */
  private resetProjectFields(): void {
    this.projectManager.reset('');
    this.contractDeadline.reset('');
    this.managerMissing.set(false);
    this.deadlineProblem.set(null);
    this.preselectManager();
  }

  /** The quote's author, when they may run projects and nobody is picked yet. */
  private preselectManager(): void {
    const author = this.quote()?.createdBy.id;
    if (author === undefined || this.projectManager.value !== '') return;
    if (this.options().projectManagers.some((manager) => manager.id === author)) {
      this.projectManager.setValue(String(author));
    }
  }

  /** The manager and deadline as the server takes them, or null with the problems flagged. */
  private projectFields(): { pmUserId: number; contractDeadline: string } | null {
    const manager = this.projectManager.value;
    const deadline = this.contractDeadline.value;
    this.managerMissing.set(manager === '');
    this.deadlineProblem.set(deadline === '' ? 'required' : deadline < this.today() ? 'past' : null);
    if (this.managerMissing() || this.deadlineProblem() !== null) return null;
    return { pmUserId: Number(manager), contractDeadline: deadline };
  }

  /** The project of a quote that was accepted without one. */
  createProject(): void {
    const quote = this.quote();
    if (!quote?.actions.createProject) return;
    const project = this.projectFields();
    if (!project) return;

    this.saving.set(true);
    this.error.set(null);
    this.fieldIssues.set([]);
    this.quoteService
      .createProject(quote.id, project)
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: (res) => {
          this.toasts.success(res.message);
          this.show(res.quote);
        },
        error: (err) => this.showError(err),
      });
  }

  // ---------- PDF ----------

  setPdfLanguage(event: Event): void {
    this.pdfLanguagePicked = true;
    this.pdfLanguage.set((event.target as HTMLSelectElement).value === 'en' ? 'en' : 'sq');
  }

  /** The current version's PDF: as sent once it was sent, else a preview. */
  openPdf(): void {
    const quote = this.quote();
    if (!quote) return;
    const lang = this.frozenPdf()?.language ?? this.pdfLanguage();
    this.showPdf(this.quoteService.openPdf(quote.id, lang));
  }

  /** An earlier version's PDF, exactly as it was sent. */
  openRevisionPdf(revision: RevisionHead): void {
    const quote = this.quote();
    if (!quote || !revision.pdf) return;
    this.showPdf(this.quoteService.openRevisionPdf(quote.id, revision.id));
  }

  private showPdf(request: Observable<void>): void {
    this.openingPdf.set(true);
    request.pipe(finalize(() => this.openingPdf.set(false))).subscribe({
      error: () => this.toasts.error(this.translate.instant('quotes.pdf.failed')),
    });
  }

  /** "3f9a…c21e": enough of a SHA-256 to compare by eye. */
  shortHash(hash: string): string {
    return `${hash.slice(0, 8)}…${hash.slice(-8)}`;
  }

  /** A save below the minimum markup is a warning, held for approval or not. */
  private toastSaved(res: QuoteSaveResponse): void {
    if (res.lowMarkup) this.toasts.warning(res.message);
    else this.toasts.success(res.message);
  }

  // ---------- approval ----------

  approve(): void {
    const quote = this.quote();
    if (!quote) return;
    this.decide(this.quoteService.approve(quote.id));
  }

  openReject(): void {
    this.rejectNote.reset('');
    this.rejecting.set(true);
  }

  reject(): void {
    const quote = this.quote();
    if (!quote) return;
    if (this.rejectNote.invalid) {
      this.rejectNote.markAsTouched();
      return;
    }
    this.decide(this.quoteService.reject(quote.id, this.rejectNote.value.trim()));
  }

  private decide(request: ReturnType<QuoteService['approve']>): void {
    this.saving.set(true);
    this.error.set(null);
    this.fieldIssues.set([]);
    request.pipe(finalize(() => this.saving.set(false))).subscribe({
      next: (res) => {
        this.toasts.success(res.message);
        this.show(res.quote);
      },
      error: (err) => this.showError(err),
    });
  }

  // ---------- valid until ----------

  /** Today as the date input holds it, "2026-11-26", in the user's own time zone. */
  today(): string {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  /**
   * The "valid until" this editor filled in itself from the default validity
   * (System Settings); it follows the quote date until someone changes it.
   */
  private autoValidUntil: string | null = null;

  /**
   * Fills "valid until" with the quote date plus the default validity, when
   * one is set: on a new quote while the field is empty, and — `restart` —
   * for a new version, or when the quote date moves under a date filled in
   * here. A day someone typed is never replaced.
   */
  private prefillValidUntil(restart = false): void {
    const days = this.options().defaultValidityDays;
    const quoteDate = this.form.controls.quoteDate.value;
    const control = this.form.controls.validUntil;
    if (!days || !quoteDate || (!restart && control.value !== '')) return;
    this.autoValidUntil = addDays(quoteDate, days);
    control.setValue(this.autoValidUntil);
  }

  /** The earliest day "valid until" may take: today, or the quote date if that is later. */
  validUntilMin(): string {
    const quoteDate = this.form.controls.quoteDate.value;
    const today = this.today();
    return quoteDate > today ? quoteDate : today;
  }

  /**
   * Not before the quote date, and no day already gone. A saved quote whose
   * date has since passed may keep it — only a new or changed date is checked
   * against today — so it can still be edited. The server applies the same rules.
   */
  private validUntilError(value: string): ValidationErrors | null {
    if (!value) return null;
    // Undefined while the form itself is being built.
    const quoteDate = (this.form as typeof this.form | undefined)?.controls.quoteDate.value;
    if (quoteDate && value < quoteDate) return { beforeQuoteDate: true };
    if (value === this.quote()?.validUntil) return null;
    return value < this.today() ? { pastDate: true } : null;
  }

  // ---------- display ----------

  /** Called from the template, so it re-renders in the new language on a switch. */
  when(iso: string): string {
    return new Date(iso).toLocaleString(this.language.locale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }

  percent(value: string | null | undefined): string {
    return shortPercent(value);
  }

  private showError(err: HttpErrorResponse): void {
    const body = err.error as ApiError | undefined;
    this.error.set(body?.message ?? this.translate.instant('common.somethingWentWrong'));
    this.fieldIssues.set(body?.issues ?? []);
  }
}
