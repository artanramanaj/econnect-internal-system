import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateTesting } from '../../../core/i18n/translate.testing';
import { CatalogueHit, QuoteDetail, QuoteOptions, RevisionHead } from '../../../core/models/quote.model';
import { AuthService } from '../../../core/services/auth.service';
import { ToastService } from '../../../core/services/toast.service';
import { QuoteEditor } from './quote-editor';

const OPTIONS: QuoteOptions = {
  authors: [],
  units: [
    { code: 'hr', name: 'Hours' },
    { code: 'm', name: 'Metres' },
    { code: 'pcs', name: 'Pieces' },
  ],
  vatRates: [
    { code: 'STANDARD', name: 'Standard rate', rate: '18.00' },
    { code: 'REDUCED', name: 'Reduced rate', rate: '8.00' },
  ],
  minMarkupPct: '10.00',
  // System Settings as shipped: 20% on a catalogue line, no validity, Albanian.
  defaultMarkupPct: '20',
  defaultValidityDays: 0,
  defaultPdfLanguage: 'sq',
  canViewCost: true,
  canApprove: true,
  // Who can be given a project; user 5 wrote the quote below.
  projectManagers: [
    { id: 1, name: "artan" },
    { id: 5, name: "Driton Morina" },
  ],
};

const PARTNER = {
  id: 1,
  partnerNumber: 'P-0001',
  legalName: 'Northgate Logistics Sh.p.k.',
  tradeName: 'Northgate Logistics',
  fiscalNumber: '600112233',
  city: 'Prishtinë',
  email: null,
  phone: null,
  paymentTerms: '50% advance, 50% on completion',
  isCustomer: true,
  isSupplier: false,
};

const CAMERA: CatalogueHit = {
  id: 11,
  sku: 'CAM-IPD4-28',
  description: 'IP dome camera 4 MP',
  type: 'PRODUCT',
  baseUnitCode: 'pcs',
  vatCode: 'STANDARD',
  vatRate: '18.00',
  category: 'IP Camera System',
  hasBrochure: false,
  costPrice: '72.0000',
};

/** Me: user 1. The quote below was saved by user 5 unless a test says otherwise. */
const USER = {
  id: 1,
  username: 'artan',
  email: 'artan@econnect-ks.com',
  status: 'ACTIVE',
  // The same as nothing-stored's default, so signing in never PATCHes a locale.
  locale: 'sq',
  createdAt: '',
  lastLoginAt: null,
  roles: ['super_admin'],
  employee: null,
};

function revisionHead(overrides: Partial<RevisionHead> = {}): RevisionHead {
  return {
    id: 70,
    version: '1.0',
    kind: 'NORMAL',
    isCurrent: true,
    isLocked: false,
    subtotal: '1080.00',
    vatTotal: '194.40',
    grandTotal: '1274.40',
    approvalStatus: 'NOT_REQUIRED',
    approvedBy: null,
    approvedAt: null,
    rejectionNote: null,
    sentAt: null,
    acceptedBy: null,
    acceptedAt: null,
    clientOrderRef: null,
    pdf: null,
    createdBy: { id: 5, name: 'Driton Morina' },
    createdAt: '2026-11-25T09:00:00.000Z',
    updatedBy: null,
    updatedAt: null,
    totalCost: '864.00',
    overallMarkupPct: '25.0000',
    ...overrides,
  };
}

function quote(overrides: Partial<QuoteDetail> = {}, revision: Partial<RevisionHead> = {}): QuoteDetail {
  return {
    id: 7,
    quoteNumber: 'EC-2026-0007',
    title: 'Warehouse CCTV',
    label: null,
    status: 'DRAFT',
    quoteDate: '2026-11-25',
    validUntil: '2026-12-31',
    paymentTerms: '30 days after invoice',
    notes: 'Delivery in 14 days.',
    version: 3,
    createdAt: '2026-11-25T09:00:00.000Z',
    updatedAt: '2026-11-25T09:00:00.000Z',
    partner: { id: 1, partnerNumber: 'P-0001', legalName: PARTNER.legalName, tradeName: PARTNER.tradeName, city: PARTNER.city },
    site: { id: 9, name: 'Main warehouse' },
    createdBy: { id: 5, name: 'Driton Morina' },
    revisionCount: 1,
    project: null,
    // A draft: editable in place, with the draft's status-menu targets.
    actions: { createProject: false, edit: true, newVersion: false, statuses: ['READY_TO_SEND', 'SENT', 'CANCELLED'] },
    history: [
      {
        id: 900,
        version: '1.0',
        fromStatus: null,
        toStatus: 'DRAFT',
        note: null,
        changedBy: { id: 5, name: 'Driton Morina' },
        changedAt: '2026-11-25T09:00:00.000Z',
      },
    ],
    revision: {
      ...revisionHead(revision),
      vatBreakdown: [{ rate: '18.00', base: '1080.00', vat: '194.40' }],
      lines: [
        {
          id: 501,
          sortOrder: 1,
          section: 'CCTV',
          kind: 'PRODUCT',
          itemId: 11,
          sku: 'CAM-IPD4-28',
          description: 'IP dome camera 4 MP',
          unitCode: 'pcs',
          quantity: '12.0000',
          unitCost: '72.0000',
          markupPct: '25.0000',
          unitPrice: '90.0000',
          lineCost: '864.00',
          lineTotal: '1080.00',
          vatCode: 'STANDARD',
          vatRate: '18.00',
        },
      ],
    },
    ...overrides,
  };
}

/** A day `offset` days from today, as the date input holds it. */
function dayFromNow(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

describe('QuoteEditor', () => {
  let harness: RouterTestingHarness;
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'quotes', children: [] },
          { path: 'quotes/new', component: QuoteEditor },
          { path: 'quotes/:id', component: QuoteEditor },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTranslateTesting(),
      ],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);

    // A session that may write quotes and see cost.
    TestBed.inject(AuthService).me().subscribe();
    httpMock.expectOne('/api/auth/me').flush({
      user: USER,
      permissions: ['quote.manage', 'quote.view_cost', 'quote.approve'].map((code) => ({ code, scope: 'ALL' })),
    });

    harness = await RouterTestingHarness.create();
  });

  afterEach(() => httpMock.verify());

  const el = () => harness.routeNativeElement as HTMLElement;
  const text = () => (el().textContent ?? '').replace(/\s+/g, ' ');
  const toast = () => TestBed.inject(ToastService).current();
  const button = (label: string) =>
    Array.from(el().querySelectorAll('button')).find((b) => b.textContent?.trim() === label);
  const stable = () => harness.fixture.whenStable();

  /** Opens /quotes/new and answers what a blank editor loads. */
  const openNew = async (options: QuoteOptions = OPTIONS) => {
    const component = await harness.navigateByUrl('/quotes/new', QuoteEditor);
    httpMock.expectOne('/api/quotes/options').flush(options);
    httpMock.expectOne((r) => r.url === '/api/partners').flush({ partners: [PARTNER], meta: {} });
    await stable();
    return component;
  };

  /** Answers what showing a saved quote loads after the quote itself. */
  const flushAround = (id: number, revisions: RevisionHead[] = [revisionHead()]) => {
    httpMock.expectOne('/api/partners/1/sites').flush({ sites: [{ id: 9, name: 'Main warehouse', address: null, city: 'Prishtinë' }] });
    httpMock.expectOne(`/api/quotes/${id}/revisions`).flush({ revisions });
  };

  /** Opens /quotes/7 on the given quote. */
  const openSaved = async (detail: QuoteDetail = quote(), options: QuoteOptions = OPTIONS) => {
    const component = await harness.navigateByUrl(`/quotes/${detail.id}`, QuoteEditor);
    httpMock.expectOne('/api/quotes/options').flush(options);
    httpMock.expectOne(`/api/quotes/${detail.id}`).flush({ quote: detail, canViewCost: true });
    flushAround(detail.id);
    await stable();
    return component;
  };

  describe('a new quote', () => {
    it('should start blank, with the number promised for the save', async () => {
      const component = await openNew();

      expect(text()).toContain('New quote');
      expect(text()).toContain('The quote number is assigned when you save.');
      expect(component.editable()).toBe(true);
      expect(button('Save quote')).toBeTruthy();
      expect(component.lines.length).toBe(0);
    });

    it('should not save without a client and a project name, and say so', async () => {
      const component = await openNew();

      component.save();
      await stable();

      httpMock.expectNone('/api/quotes');
      expect(text()).toContain('Please correct the highlighted fields.');
      expect(text()).toContain('Choose a client');
      expect(text()).toContain('Project name must be at least 2 characters');
    });

    it('should refuse a valid-until date before today, and offer none in the picker', async () => {
      const component = await openNew();
      // Backdated: valid-until may still not be a day already gone.
      component.form.controls.quoteDate.setValue(dayFromNow(-10));
      await stable();

      expect(el().querySelector<HTMLInputElement>('#quote-valid')?.min).toBe(dayFromNow(0));

      component.form.controls.partnerId.setValue('1');
      component.form.controls.title.setValue('Warehouse CCTV');
      component.form.controls.validUntil.setValue(dayFromNow(-1));
      component.save();
      await stable();

      httpMock.expectNone('/api/quotes');
      expect(text()).toContain('Valid until cannot be before today');

      // Today itself is fine.
      component.form.controls.validUntil.setValue(dayFromNow(0));
      expect(component.form.controls.validUntil.valid).toBe(true);
    });

    it('should leave valid-until empty when no default validity is set', async () => {
      const component = await openNew();
      expect(component.form.controls.validUntil.value).toBe('');
    });

    it('should fill in valid-until from the default validity, following the quote date until it is changed', async () => {
      const component = await openNew({ ...OPTIONS, defaultValidityDays: 30 });
      expect(component.form.controls.validUntil.value).toBe(dayFromNow(30));

      // Dated later: the filled-in day moves with it.
      component.form.controls.quoteDate.setValue(dayFromNow(5));
      expect(component.form.controls.validUntil.value).toBe(dayFromNow(35));

      // A day someone picked stays put.
      component.form.controls.validUntil.setValue(dayFromNow(60));
      component.form.controls.quoteDate.setValue(dayFromNow(2));
      expect(component.form.controls.validUntil.value).toBe(dayFromNow(60));
    });

    it('should mark up a catalogue line by the default markup from System Settings', async () => {
      const component = await openNew({ ...OPTIONS, defaultMarkupPct: '35' });

      component.addFromCatalogue({ hit: CAMERA, section: 'CCTV' });

      expect(component.lines.at(0).controls.markupPct.value).toBe('35');
    });

    it('should date it today, and take an earlier or a later day as well', async () => {
      const component = await openNew();
      const picker = el().querySelector<HTMLInputElement>('#quote-date')!;

      expect(component.form.controls.quoteDate.value).toBe(dayFromNow(0));
      expect(picker.value).toBe(dayFromNow(0));
      // Nothing is ruled out in the picker.
      expect(picker.min).toBe('');
      expect(picker.max).toBe('');

      component.form.controls.quoteDate.setValue(dayFromNow(14));
      expect(component.form.controls.quoteDate.valid).toBe(true);

      component.form.controls.partnerId.setValue('1');
      component.form.controls.title.setValue('Warehouse CCTV');
      component.form.controls.quoteDate.setValue(dayFromNow(-20));
      component.addFromCatalogue({ hit: CAMERA, section: 'CCTV' });
      component.save();

      const post = httpMock.expectOne('/api/quotes');
      expect(post.request.body.quoteDate).toBe(dayFromNow(-20));
      expect(post.request.body.validUntil).toBeNull();
    });

    it('should refuse a quote without a date', async () => {
      const component = await openNew();
      component.form.controls.partnerId.setValue('1');
      component.form.controls.title.setValue('Warehouse CCTV');
      component.form.controls.quoteDate.setValue('');
      component.save();
      await stable();

      httpMock.expectNone('/api/quotes');
      expect(text()).toContain('Choose the quote date');
    });

    it('should keep valid-until on or after a later quote date, following the date as it moves', async () => {
      const component = await openNew();
      component.form.controls.quoteDate.setValue(dayFromNow(30));
      await stable();

      // The picker starts at the quote date once that is later than today.
      expect(el().querySelector<HTMLInputElement>('#quote-valid')?.min).toBe(dayFromNow(30));

      component.form.controls.validUntil.setValue(dayFromNow(10));
      await stable();
      expect(component.form.controls.validUntil.hasError('beforeQuoteDate')).toBe(true);
      expect(text()).toContain('Valid until cannot be before the quote date');

      // Moving the quote date back checks valid-until again.
      component.form.controls.quoteDate.setValue(dayFromNow(5));
      await stable();
      expect(component.form.controls.validUntil.valid).toBe(true);
      expect(text()).not.toContain('Valid until cannot be before the quote date');
    });

    it('should load the picked client’s sites and adopt its payment terms', async () => {
      const component = await openNew();

      component.form.controls.partnerId.setValue('1');
      component.onPartnerPicked('1');
      httpMock.expectOne('/api/partners/1/sites').flush({ sites: [{ id: 9, name: 'Main warehouse', address: null, city: null }] });

      expect(component.sites()).toHaveLength(1);
      expect(component.form.controls.paymentTerms.value).toBe('50% advance, 50% on completion');
    });

    it('should add a new client from the inline form and pick it', async () => {
      const component = await openNew();

      component.createPartner({ legalName: 'Arena Business Center Sh.p.k.' });
      const post = httpMock.expectOne('/api/partners');
      expect(post.request.method).toBe('POST');
      post.flush({ message: '"Arena Business Center Sh.p.k." added.', partner: { ...PARTNER, id: 6, partnerNumber: 'P-0006', legalName: 'Arena Business Center Sh.p.k.', tradeName: null, paymentTerms: null } });
      httpMock.expectOne('/api/partners/6/sites').flush({ sites: [] });

      expect(component.form.controls.partnerId.value).toBe('6');
      expect(component.partners()[0].partnerNumber).toBe('P-0006');
      expect(toast()).toEqual({ text: '"Arena Business Center Sh.p.k." added.', type: 'success' });
    });

    it('should keep lines of a section together and total them live', async () => {
      const component = await openNew();

      component.addFromCatalogue({ hit: CAMERA, section: 'CCTV' });
      component.addFreeLine('Labour');
      component.addFromCatalogue({ hit: { ...CAMERA, id: 12, sku: 'NVR-32P16', costPrice: '480.0000' }, section: 'CCTV' });
      await stable();

      // The second CCTV line went after the first, before Labour.
      expect(component.lines.controls.map((l) => l.controls.section.value)).toEqual(['CCTV', 'CCTV', 'Labour']);
      expect(component.sectionNames()).toEqual(['CCTV', 'Labour']);

      // 86.40 + 576.00; the unfinished free line is not counted yet.
      expect(component.preview().subtotal.toFixed(2)).toBe('662.40');
      expect(component.willNeedApproval()).toBe(false);

      component.lines.at(0).controls.quantity.setValue('10');
      await stable();
      expect(component.preview().subtotal.toFixed(2)).toBe('1440.00');
    });

    /** One camera at 75 against a cost of 72: (75 − 72) / 72 = 4.2%. */
    const addThinLine = async (component: QuoteEditor) => {
      component.addFromCatalogue({ hit: CAMERA, section: '' });
      const line = component.lines.at(0);
      line.controls.unitPrice.setValue('75');
      line.controls.basis.setValue('PRICE');
      await stable();
    };

    it('should warn someone who may not approve that a thin quote will need approval', async () => {
      const component = await openNew({ ...OPTIONS, canApprove: false });
      await addThinLine(component);

      expect(component.willNeedApproval()).toBe(true);
      expect(text()).toContain('saving will send this quote for approval');
    });

    it('should only warn an approver that a thin quote is below the minimum', async () => {
      const component = await openNew();
      await addThinLine(component);

      // Their own save is not held for a second approver.
      expect(component.willNeedApproval()).toBe(false);
      expect(text()).toContain('Overall markup is below the 10.00% minimum.');
      expect(text()).not.toContain('saving will send this quote for approval');
    });

    it('should show a save below the minimum as a warning', async () => {
      const component = await openNew();
      component.form.controls.partnerId.setValue('1');
      component.form.controls.title.setValue('Warehouse CCTV');
      await addThinLine(component);

      component.save();
      const message = 'Quote EC-2026-0008 saved as version 1.0. Note: its overall markup of 4.17% is below the 10% minimum.';
      httpMock.expectOne('/api/quotes').flush({
        message,
        lowMarkup: true,
        quote: quote({ id: 8, quoteNumber: 'EC-2026-0008' }, { approvalStatus: 'APPROVED', approvedBy: { id: 1, name: 'artan' } }),
      });
      await stable();

      expect(toast()).toEqual({ text: message, type: 'warning' });

      httpMock.expectOne('/api/quotes/options').flush(OPTIONS);
      httpMock.expectOne('/api/quotes/8').flush({ quote: quote({ id: 8, quoteNumber: 'EC-2026-0008' }), canViewCost: true });
      flushAround(8);
    });

    it('should create the quote, then move to its own address', async () => {
      const component = await openNew();
      component.form.controls.partnerId.setValue('1');
      component.form.controls.title.setValue('  Warehouse CCTV ');
      component.form.controls.validUntil.setValue('2026-12-31');
      component.addFromCatalogue({ hit: CAMERA, section: 'CCTV' });

      component.save();

      const post = httpMock.expectOne('/api/quotes');
      expect(post.request.method).toBe('POST');
      expect(post.request.body).toEqual({
        partnerId: 1,
        siteId: null,
        title: 'Warehouse CCTV',
        label: null,
        // Dated today unless another day is picked.
        quoteDate: dayFromNow(0),
        validUntil: '2026-12-31',
        paymentTerms: null,
        notes: null,
        lines: [
          {
            section: 'CCTV',
            kind: 'PRODUCT',
            itemId: 11,
            sku: 'CAM-IPD4-28',
            description: 'IP dome camera 4 MP',
            unitCode: 'pcs',
            // Amounts travel as text, never as numbers.
            quantity: '1',
            unitCost: '72.00',
            basis: 'MARKUP',
            markupPct: '20',
            unitPrice: '86.40',
            vatCode: 'STANDARD',
            vatRate: '18.00',
          },
        ],
      });

      post.flush({ message: 'Quote EC-2026-0008 created.', quote: quote({ id: 8, quoteNumber: 'EC-2026-0008' }) });
      await stable();

      expect(toast()).toEqual({ text: 'Quote EC-2026-0008 created.', type: 'success' });
      expect(TestBed.inject(Router).url).toBe('/quotes/8');

      // The editor at the new address loads the quote afresh.
      httpMock.expectOne('/api/quotes/options').flush(OPTIONS);
      httpMock.expectOne('/api/quotes/8').flush({ quote: quote({ id: 8, quoteNumber: 'EC-2026-0008' }), canViewCost: true });
      flushAround(8);
    });
  });

  /** What the line table actually renders, not what the form holds. */
  const renderedSkus = () =>
    Array.from(el().querySelectorAll('app-quote-lines tbody tr')).map(
      (row) => (row.textContent ?? '').replace(/\s+/g, ' '),
    );

  describe('rendering the lines (the table re-renders when the editor changes them)', () => {
    it('should show a saved quote’s lines when the options were already loaded', async () => {
      // The order of arrival when coming from the list: the options are in
      // first, then the quote fills the lines in place. Nothing the table
      // takes as input changes after that.
      await openSaved();

      // The code shows as fixed text only while the line is still linked to
      // its catalogue item.
      expect(renderedSkus().some((row) => row.includes('CAM-IPD4-28'))).toBe(true);
      expect(text()).not.toContain('No lines yet');
    });

    it('should show a line added from the catalogue search', async () => {
      const component = await openNew();
      expect(text()).toContain('No lines yet');

      component.addFromCatalogue({ hit: CAMERA, section: 'CCTV' });
      await stable();

      expect(renderedSkus().some((row) => row.includes('CAM-IPD4-28'))).toBe(true);
      expect(text()).not.toContain('No lines yet');
    });

    it('should show the client message when saving without one', async () => {
      const component = await openNew();

      component.save();
      await stable();

      // The picker's own message, not the "Choose a client…" placeholder option.
      expect(el().querySelector('app-partner-picker app-error-message')?.textContent).toContain(
        'Choose a client',
      );
    });
  });

  describe('a saved quote', () => {
    it('should keep a valid-until date that has since passed, but refuse moving it to another past day', async () => {
      const component = await openSaved(quote({ quoteDate: '2025-01-06', validUntil: '2025-01-31' }));

      // Expired, but unchanged: still savable.
      expect(component.form.controls.validUntil.valid).toBe(true);

      component.form.controls.validUntil.setValue('2025-02-15');
      expect(component.form.controls.validUntil.hasError('pastDate')).toBe(true);
    });

    it('should show the day the quote is dated, not the day it was typed in', async () => {
      const component = await openSaved(quote({ quoteDate: '2026-11-20', createdAt: '2026-11-25T09:00:00.000Z' }));
      expect(component.form.controls.quoteDate.value).toBe('2026-11-20');
      expect(el().querySelector<HTMLInputElement>('#quote-date')?.value).toBe('2026-11-20');
    });

    it('should show the quote, its version and its lines, with the client fixed', async () => {
      const component = await openSaved();

      expect(text()).toContain('EC-2026-0007');
      expect(text()).toContain('Version 1.0');
      expect(text()).toContain('Draft');
      expect(component.form.controls.title.value).toBe('Warehouse CCTV');
      expect(component.lines.length).toBe(1);
      expect(component.lines.at(0).controls.unitPrice.value).toBe('90.00');
      // No client dropdown: a quote's client cannot be changed.
      expect(el().querySelector('#quote-partner')).toBeNull();
      expect(text()).toContain('Northgate Logistics');
      // A draft is changed in place; a new version is for after it is sent.
      expect(button('Save changes')).toBeTruthy();
      expect(button('Save as new version')).toBeUndefined();
      expect(button('New version')).toBeUndefined();
    });

    it('should save changes in place, sending the version it loaded', async () => {
      const component = await openSaved();
      component.lines.at(0).controls.quantity.setValue('14');

      component.save();

      const put = httpMock.expectOne('/api/quotes/7');
      expect(put.request.method).toBe('PUT');
      expect(put.request.body.version).toBe(3);
      expect(put.request.body).not.toHaveProperty('partnerId');
      expect(put.request.body.lines[0].quantity).toBe('14');
      // Still linked to its catalogue item after the form was reset on load.
      expect(put.request.body.lines[0].itemId).toBe(11);
      expect(put.request.body.lines[0].sku).toBe('CAM-IPD4-28');
      // An untouched price is sent as stored, so the total cannot drift.
      expect(put.request.body.lines[0].basis).toBe('PRICE');
      expect(put.request.body.lines[0].unitPrice).toBe('90.00');

      // Same version number; the server says who edited it.
      const saved = quote({ version: 4 }, { subtotal: '1260.00', updatedBy: { id: 1, name: 'Artan Ramanaj' }, updatedAt: '2026-11-26T10:00:00.000Z' });
      put.flush({ message: 'Quote EC-2026-0007 saved.', quote: saved });
      flushAround(7);
      await stable();

      expect(toast()).toEqual({ text: 'Quote EC-2026-0007 saved.', type: 'success' });
      expect(component.quote()?.version).toBe(4);
      expect(text()).toContain('Version 1.0');
      expect(text()).toContain('edited by Artan Ramanaj');
      expect(component.hasChanges()).toBe(false);
    });

    it('should show the status history, newest first, with notes', async () => {
      await openSaved(
        quote({
          status: 'DECLINED',
          actions: { createProject: false, edit: false, newVersion: true, statuses: [] },
          history: [
            { id: 902, version: '1.0', fromStatus: 'SENT', toStatus: 'DECLINED', note: 'Price too high', changedBy: { id: 5, name: 'Driton Morina' }, changedAt: '2026-11-26T09:00:00.000Z' },
            { id: 901, version: '1.0', fromStatus: 'DRAFT', toStatus: 'SENT', note: null, changedBy: { id: 5, name: 'Driton Morina' }, changedAt: '2026-11-25T12:00:00.000Z' },
            { id: 900, version: '1.0', fromStatus: null, toStatus: 'DRAFT', note: null, changedBy: { id: 5, name: 'Driton Morina' }, changedAt: '2026-11-25T09:00:00.000Z' },
          ],
        }),
      );

      const entries = Array.from(el().querySelectorAll('section[aria-labelledby="history-heading"] li')).map(
        (li) => (li.textContent ?? '').replace(/\s+/g, ' '),
      );
      expect(entries).toHaveLength(3);
      expect(entries[0]).toContain('Sent → Declined');
      expect(entries[0]).toContain('“Price too high”');
      expect(entries[2]).toContain('Created · Draft');
    });

    it('should show a refused save, such as a stale version, on the page', async () => {
      const component = await openSaved();

      component.save();
      httpMock.expectOne('/api/quotes/7').flush(
        { message: 'Someone else saved this quote in the meantime. Reload it and apply your changes again.' },
        { status: 409, statusText: 'Conflict' },
      );
      await stable();

      expect(text()).toContain('Someone else saved this quote in the meantime.');
      expect(toast()).toBeNull();
      expect(component.saving()).toBe(false);
    });

    /** A quote the client has: locked, open to a new version and the sent statuses. */
    const sent = () =>
      quote(
        { status: 'SENT', actions: { createProject: false, edit: false, newVersion: true, statuses: ['DECLINED', 'EXPIRED', 'CANCELLED'] } },
        { isLocked: true, sentAt: '2026-11-25T12:00:00.000Z' },
      );

    it('should lock a sent quote and point to a new version', async () => {
      const component = await openSaved(sent());

      expect(component.editable()).toBe(false);
      expect(component.form.disabled).toBe(true);
      expect(button('Save changes')).toBeUndefined();
      expect(button('New version')).toBeTruthy();
      expect(el().querySelector('app-line-search')).toBeNull();
      expect(text()).toContain('Sent to the client, so this version can no longer be changed.');

      component.save();
      httpMock.expectNone('/api/quotes/7');
    });

    it('should give a new version the default validity again, from its new date', async () => {
      const component = await openSaved(sent(), { ...OPTIONS, defaultValidityDays: 14 });
      expect(component.form.controls.validUntil.value).toBe('2026-12-31');

      button('New version')!.click();
      await stable();

      expect(component.form.controls.quoteDate.value).toBe(dayFromNow(0));
      expect(component.form.controls.validUntil.value).toBe(dayFromNow(14));

      // Dropping the draft brings the sent version's own date back.
      button('Discard')!.click();
      flushAround(7);
      await stable();
      expect(component.form.controls.validUntil.value).toBe('2026-12-31');
    });

    it('should draft a new version of a sent quote and save it as the next version', async () => {
      const component = await openSaved(sent());
      expect(component.form.controls.quoteDate.value).toBe('2026-11-25');

      button('New version')!.click();
      await stable();

      // A new offer: dated today unless another day is picked.
      expect(component.form.controls.quoteDate.value).toBe(dayFromNow(0));
      // No default validity: the old date stays until someone changes it.
      expect(component.form.controls.validUntil.value).toBe('2026-12-31');
      component.form.controls.validUntil.setValue(dayFromNow(30));

      expect(component.editable()).toBe(true);
      expect(component.form.enabled).toBe(true);
      expect(text()).toContain('Drafting version 1.1. Saving keeps version 1.0 exactly as the client received it.');
      // No status changes while a version is being drafted.
      expect(el().querySelector('#quote-status-menu')).toBeNull();

      component.lines.at(0).controls.quantity.setValue('10');
      button('Save as new version')!.click();

      const post = httpMock.expectOne('/api/quotes/7/revisions');
      expect(post.request.method).toBe('POST');
      expect(post.request.body.version).toBe(3);
      expect(post.request.body.quoteDate).toBe(dayFromNow(0));
      expect(post.request.body.lines[0].quantity).toBe('10');

      const saved = quote({ version: 4, revisionCount: 2 }, { id: 71, version: '1.1', subtotal: '900.00' });
      post.flush({ message: 'Quote EC-2026-0007 saved as version 1.1.', quote: saved });
      flushAround(7, [revisionHead({ id: 71, version: '1.1' }), revisionHead({ isCurrent: false, isLocked: true })]);
      await stable();

      expect(toast()).toEqual({ text: 'Quote EC-2026-0007 saved as version 1.1.', type: 'success' });
      expect(component.drafting()).toBe(false);
      expect(text()).toContain('Version 1.1');
      expect(component.revisions().map((r) => r.version)).toEqual(['1.1', '1.0']);
    });

    it('should discard a drafted version and lock the saved figures again', async () => {
      const component = await openSaved(sent());
      button('New version')!.click();
      await stable();
      component.lines.at(0).controls.quantity.setValue('99');

      button('Discard')!.click();
      flushAround(7);
      await stable();

      expect(component.drafting()).toBe(false);
      expect(component.form.disabled).toBe(true);
      expect(component.lines.at(0).controls.quantity.value).toBe('12');
      httpMock.expectNone('/api/quotes/7/revisions');
    });

    it('should show a closed quote read-only, with no menu and no buttons', async () => {
      const component = await openSaved(
        quote({ status: 'ACCEPTED', actions: { createProject: false, edit: false, newVersion: false, statuses: [] } }, { isLocked: true, clientOrderRef: 'PO-2026-118' }),
      );

      expect(component.editable()).toBe(false);
      expect(button('Save changes')).toBeUndefined();
      expect(button('New version')).toBeUndefined();
      expect(el().querySelector('#quote-status-menu')).toBeNull();
      expect(text()).toContain('This quote is closed and can no longer be changed.');
      expect(text()).toContain('Order ref. PO-2026-118');
    });
  });

  describe('the status menu', () => {
    const menu = () => el().querySelector('#quote-status-menu') as HTMLSelectElement;
    const pick = async (status: string) => {
      menu().value = status;
      menu().dispatchEvent(new Event('change'));
      await stable();
    };

    it('should list the targets the server allows', async () => {
      await openSaved();

      const options = Array.from(menu().options).map((o) => o.textContent?.trim());
      expect(options).toEqual(['Change status…', 'Ready to send', 'Sent', 'Cancelled']);
    });

    it('should confirm a status with an optional note, then show the result', async () => {
      // Marking Sent also opens the frozen PDF in a new tab.
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      const realCreate = URL.createObjectURL;
      URL.createObjectURL = vi.fn(() => 'blob:quote-pdf');
      const component = await openSaved();

      await pick('SENT');
      // The menu is an action: it reads "Change status…" again.
      expect(menu().value).toBe('');
      expect(text()).toContain('Change the status to “Sent”');
      expect(text()).toContain('Once sent, this version is locked');

      component.statusNote.setValue('  Emailed to the client ');
      button('Change status')!.click();

      const post = httpMock.expectOne('/api/quotes/7/status');
      // Albanian unless another language is picked for the client's PDF.
      expect(post.request.body).toEqual({ status: 'SENT', version: 3, note: 'Emailed to the client', language: 'sq' });
      post.flush({
        message: 'Quote EC-2026-0007 is now Sent.',
        quote: quote({ status: 'SENT', version: 4, actions: { createProject: false, edit: false, newVersion: true, statuses: ['DECLINED', 'EXPIRED', 'CANCELLED'] } }, { isLocked: true }),
      });
      flushAround(7);
      httpMock.expectOne((r) => r.url === '/api/quotes/7/pdf').flush(new Blob(['%PDF-1.7']));
      await stable();
      open.mockRestore();
      URL.createObjectURL = realCreate;

      expect(toast()).toEqual({ text: 'Quote EC-2026-0007 is now Sent.', type: 'success' });
      expect(component.statusTarget()).toBeNull();
      expect(text()).toContain('Sent to the client');
      expect(button('New version')).toBeTruthy();
    });

    const sentAwaitingAnswer = () =>
      quote({ status: 'SENT', actions: { createProject: false, edit: false, newVersion: true, statuses: ['ACCEPTED', 'DECLINED'] } }, { isLocked: true });

    it('should ask for the order reference, the project manager and the deadline to accept', async () => {
      // Written by someone who cannot run projects, so nobody is preselected.
      const component = await openSaved({ ...sentAwaitingAnswer(), createdBy: { id: 44, name: 'Vlora' } });

      await pick('ACCEPTED');
      expect(text()).toContain('Accepting creates the project');
      expect(component.projectManager.value).toBe('');

      button('Change status')!.click();
      await stable();

      // Everything missing is shown at once, and nothing is sent.
      httpMock.expectNone('/api/quotes/7/status');
      expect(text()).toContain('Enter the client’s order reference');
      expect(text()).toContain('Choose the project manager');
      expect(text()).toContain('Enter the contract deadline');

      component.orderRef.setValue('PO-2026-118');
      component.projectManager.setValue('1');
      component.contractDeadline.setValue(dayFromNow(-1));
      button('Change status')!.click();
      await stable();
      httpMock.expectNone('/api/quotes/7/status');
      expect(text()).toContain('The contract deadline cannot be before today');
    });

    it('should accept with the manager and deadline, and link to the project it created', async () => {
      const component = await openSaved(sentAwaitingAnswer());

      await pick('ACCEPTED');
      // The quote's author may run projects, so they are offered.
      expect(component.projectManager.value).toBe('5');
      const managers = Array.from(el().querySelectorAll('#project-manager option')).map((o) => o.textContent?.trim());
      expect(managers).toEqual(['Choose a project manager…', 'artan', 'Driton Morina']);

      component.orderRef.setValue(' PO-2026-118 ');
      component.projectManager.setValue('1');
      component.contractDeadline.setValue(dayFromNow(30));
      button('Change status')!.click();

      const post = httpMock.expectOne('/api/quotes/7/status');
      expect(post.request.body).toEqual({
        status: 'ACCEPTED',
        version: 3,
        clientOrderRef: 'PO-2026-118',
        pmUserId: 1,
        contractDeadline: dayFromNow(30),
      });
      post.flush({
        message: 'Quote EC-2026-0007 is now Accepted. Project PRJ-2026-0001 created.',
        quote: quote({
          status: 'ACCEPTED',
          version: 4,
          project: { id: 3, projectNumber: 'PRJ-2026-0001' },
          actions: { createProject: false, edit: false, newVersion: false, statuses: [] },
        }),
      });
      flushAround(7);
      await stable();

      expect(toast()).toEqual({ text: 'Quote EC-2026-0007 is now Accepted. Project PRJ-2026-0001 created.', type: 'success' });
      const link = el().querySelector('a[href="/projects/3"]');
      expect(link?.textContent?.trim()).toBe('Project PRJ-2026-0001');
    });

    it('should create the project of a quote that was accepted without one', async () => {
      const component = await openSaved(
        quote({ status: 'ACCEPTED', actions: { createProject: true, edit: false, newVersion: false, statuses: [] } }, { isLocked: true, clientOrderRef: 'PO-2026-118' }),
      );

      expect(text()).toContain('This quote was accepted without a project.');
      // Offered its author, like the accept box.
      expect(component.projectManager.value).toBe('5');

      button('Create project')!.click();
      await stable();
      httpMock.expectNone('/api/quotes/7/project');
      expect(text()).toContain('Enter the contract deadline');

      component.contractDeadline.setValue(dayFromNow(14));
      button('Create project')!.click();
      const post = httpMock.expectOne('/api/quotes/7/project');
      expect(post.request.body).toEqual({ pmUserId: 5, contractDeadline: dayFromNow(14) });
      post.flush({
        message: 'Project PRJ-2026-0002 created.',
        quote: quote({
          status: 'ACCEPTED',
          project: { id: 4, projectNumber: 'PRJ-2026-0002' },
          actions: { createProject: false, edit: false, newVersion: false, statuses: [] },
        }),
      });
      flushAround(7);
      await stable();

      expect(toast()).toEqual({ text: 'Project PRJ-2026-0002 created.', type: 'success' });
      expect(button('Create project')).toBeUndefined();
      expect(el().querySelector('a[href="/projects/4"]')).toBeTruthy();
    });

    it('should not offer to create a project to someone the server does not allow', async () => {
      await openSaved(
        quote({ status: 'ACCEPTED', actions: { createProject: false, edit: false, newVersion: false, statuses: [] } }, { isLocked: true }),
      );

      expect(button('Create project')).toBeUndefined();
      expect(el().querySelector('#project-manager')).toBeNull();
    });

    it('should cancel a picked status without sending anything', async () => {
      const component = await openSaved();

      await pick('CANCELLED');
      button('Cancel')!.click();
      await stable();

      expect(component.statusTarget()).toBeNull();
      httpMock.expectNone('/api/quotes/7/status');
    });

    it('should block status changes while there are unsaved changes', async () => {
      const component = await openSaved();
      expect(menu().disabled).toBe(false);

      // Adding a line from code does not mark the form dirty; it still counts.
      component.addFreeLine('');
      await stable();

      expect(component.hasChanges()).toBe(true);
      expect(menu().disabled).toBe(true);
      expect(text()).toContain('Save or discard your changes before changing the status.');
    });
  });

  describe('the PDF', () => {
    /** The tab the editor opens in the click, filled once the PDF arrives. */
    let tab: { location: { href: string }; close: ReturnType<typeof vi.fn> };
    let open: ReturnType<typeof vi.spyOn>;
    const realCreate = URL.createObjectURL;
    const realRevoke = URL.revokeObjectURL;

    beforeEach(() => {
      tab = { location: { href: '' }, close: vi.fn() };
      open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
      URL.createObjectURL = vi.fn(() => 'blob:quote-pdf');
      URL.revokeObjectURL = vi.fn();
    });

    afterEach(() => {
      open.mockRestore();
      URL.createObjectURL = realCreate;
      URL.revokeObjectURL = realRevoke;
    });

    const pdfBlob = () => new Blob(['%PDF-1.7'], { type: 'application/pdf' });
    const pdfButton = () =>
      Array.from(el().querySelectorAll('header button')).find((b) => b.textContent?.trim() === 'PDF') as HTMLButtonElement;

    it('should preview in the default language from System Settings until another is picked', async () => {
      await openSaved(quote(), { ...OPTIONS, defaultPdfLanguage: 'en' });

      expect((el().querySelector('#quote-pdf-language') as HTMLSelectElement).value).toBe('en');
      pdfButton().click();
      httpMock.expectOne((r) => r.url === '/api/quotes/7/pdf' && r.params.get('lang') === 'en').flush(pdfBlob());
    });

    it('should preview an unsent quote in the chosen language', async () => {
      await openSaved();
      expect(el().querySelector('#quote-pdf-language')).toBeTruthy();

      pdfButton().click();
      // The tab opens in the click, before any request: later it would be blocked.
      expect(open).toHaveBeenCalledWith('', '_blank');
      httpMock.expectOne((r) => r.url === '/api/quotes/7/pdf' && r.params.get('lang') === 'sq').flush(pdfBlob());
      expect(tab.location.href).toBe('blob:quote-pdf');

      const language = el().querySelector('#quote-pdf-language') as HTMLSelectElement;
      language.value = 'en';
      language.dispatchEvent(new Event('change'));
      await stable();
      pdfButton().click();
      httpMock.expectOne((r) => r.url === '/api/quotes/7/pdf' && r.params.get('lang') === 'en').flush(pdfBlob());
    });

    it('should open a sent quote’s PDF as it was sent, with no language choice', async () => {
      await openSaved(
        quote(
          { status: 'SENT', actions: { createProject: false, edit: false, newVersion: true, statuses: ['DECLINED'] } },
          { isLocked: true, pdf: { language: 'en', sha256: 'ab'.repeat(32), generatedAt: '2026-12-01T09:00:00.000Z' } },
        ),
      );

      expect(el().querySelector('#quote-pdf-language')).toBeNull();
      expect(pdfButton().title).toContain('The PDF the client received (English)');
      pdfButton().click();
      httpMock.expectOne((r) => r.url === '/api/quotes/7/pdf' && r.params.get('lang') === 'en').flush(pdfBlob());
    });

    it('should freeze the PDF in the chosen language when marked Sent, and open it', async () => {
      const component = await openSaved();

      const menu = el().querySelector('#quote-status-menu') as HTMLSelectElement;
      menu.value = 'SENT';
      menu.dispatchEvent(new Event('change'));
      await stable();
      expect(text()).toContain('The PDF is generated now');
      component.sentLanguage.setValue('en');

      Array.from(el().querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Change status')!.click();
      expect(open).toHaveBeenCalledTimes(1);

      const post = httpMock.expectOne('/api/quotes/7/status');
      expect(post.request.body).toEqual({ status: 'SENT', version: 3, language: 'en' });
      post.flush({
        message: 'Quote EC-2026-0007 is now Sent.',
        quote: quote(
          { status: 'SENT', version: 4, actions: { createProject: false, edit: false, newVersion: true, statuses: ['DECLINED'] } },
          { isLocked: true, pdf: { language: 'en', sha256: 'cd'.repeat(32), generatedAt: '2026-12-01T09:00:00.000Z' } },
        ),
      });
      flushAround(7);
      // The frozen PDF fills the tab opened in the click.
      httpMock.expectOne((r) => r.url === '/api/quotes/7/pdf' && r.params.get('lang') === 'en').flush(pdfBlob());
      expect(tab.location.href).toBe('blob:quote-pdf');
    });

    it('should close the reserved tab when marking Sent fails', async () => {
      await openSaved();
      const menu = el().querySelector('#quote-status-menu') as HTMLSelectElement;
      menu.value = 'SENT';
      menu.dispatchEvent(new Event('change'));
      await stable();

      Array.from(el().querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Change status')!.click();
      httpMock
        .expectOne('/api/quotes/7/status')
        .flush({ message: 'Someone else saved this quote in the meantime.' }, { status: 409, statusText: 'Conflict' });
      await stable();

      expect(tab.close).toHaveBeenCalled();
      httpMock.expectNone((r) => r.url === '/api/quotes/7/pdf');
    });

    it('should offer each sent version’s PDF in the versions list', async () => {
      const component = await harness.navigateByUrl('/quotes/7', QuoteEditor);
      httpMock.expectOne('/api/quotes/options').flush(OPTIONS);
      httpMock.expectOne('/api/quotes/7').flush({ quote: quote(), canViewCost: true });
      flushAround(7, [
        revisionHead({ id: 71, version: '1.1' }),
        revisionHead({ isCurrent: false, isLocked: true, pdf: { language: 'sq', sha256: 'ef'.repeat(32), generatedAt: '2026-11-30T09:00:00.000Z' } }),
      ]);
      await stable();

      const links = Array.from(el().querySelectorAll('section[aria-labelledby="versions-heading"] li button'));
      expect(links).toHaveLength(1);
      expect(links[0]!.getAttribute('aria-label')).toBe('PDF of version 1.0');

      (links[0] as HTMLButtonElement).click();
      httpMock.expectOne('/api/quotes/7/revisions/70/pdf').flush(pdfBlob());
      expect(component.openingPdf()).toBe(false);
    });
  });

  describe('approval', () => {
    const pending = (createdById: number) =>
      quote(
        { status: 'PENDING_APPROVAL' },
        { approvalStatus: 'PENDING', overallMarkupPct: '4.1667', createdBy: { id: createdById, name: 'Someone' } },
      );

    it('should say why the quote is waiting, and offer the decision to another admin', async () => {
      const component = await openSaved(pending(5));

      expect(text()).toContain('the overall markup is 4.2%, below the minimum of 10.00%');
      expect(component.canDecide()).toBe(true);
      expect(button('Approve')).toBeTruthy();
      expect(button('Reject')).toBeTruthy();
    });

    it('should not offer the decision on a revision you saved yourself', async () => {
      const component = await openSaved(pending(1));

      expect(component.canDecide()).toBe(false);
      expect(button('Approve')).toBeUndefined();
      expect(text()).toContain('An administrator must approve or reject it.');
    });

    it('should not offer the decision to whoever edited the figures last', async () => {
      const edited = quote(
        { status: 'PENDING_APPROVAL' },
        {
          approvalStatus: 'PENDING',
          overallMarkupPct: '4.1667',
          createdBy: { id: 5, name: 'Someone' },
          // Me, editing someone else's revision in place.
          updatedBy: { id: 1, name: 'artan' },
          updatedAt: '2026-11-26T10:00:00.000Z',
        },
      );
      const component = await openSaved(edited);

      expect(component.canDecide()).toBe(false);
      expect(button('Approve')).toBeUndefined();
    });

    it('should not offer the decision without quote.approve', async () => {
      const component = await openSaved(pending(5), { ...OPTIONS, canApprove: false });

      expect(component.canDecide()).toBe(false);
      expect(button('Approve')).toBeUndefined();
    });

    it('should approve and show the quote as ready to send', async () => {
      const component = await openSaved(pending(5));

      button('Approve')?.click();
      const post = httpMock.expectOne('/api/quotes/7/approve');
      expect(post.request.method).toBe('POST');
      post.flush({
        message: 'Quote EC-2026-0007 approved.',
        quote: quote({ status: 'READY_TO_SEND', version: 4 }, { approvalStatus: 'APPROVED', approvedBy: { id: 1, name: 'artan' } }),
      });
      flushAround(7);
      await stable();

      expect(toast()).toEqual({ text: 'Quote EC-2026-0007 approved.', type: 'success' });
      expect(component.quote()?.status).toBe('READY_TO_SEND');
      expect(text()).toContain('Ready to send');
      expect(button('Approve')).toBeUndefined();
    });

    it('should ask for a note before rejecting', async () => {
      const component = await openSaved(pending(5));

      button('Reject')?.click();
      await stable();
      button('Reject quote')?.click();
      await stable();
      httpMock.expectNone('/api/quotes/7/reject');
      expect(text()).toContain('Say why the quote is rejected');

      component.rejectNote.setValue(' Margin too thin ');
      button('Reject quote')?.click();
      const post = httpMock.expectOne('/api/quotes/7/reject');
      expect(post.request.body).toEqual({ note: 'Margin too thin' });
      post.flush({
        message: 'Quote EC-2026-0007 sent back to draft.',
        quote: quote({ status: 'DRAFT', version: 4 }, { approvalStatus: 'REJECTED', approvedBy: { id: 1, name: 'artan' }, rejectionNote: 'Margin too thin' }),
      });
      flushAround(7);
      await stable();

      expect(component.quote()?.status).toBe('DRAFT');
      expect(text()).toContain('Rejected by artan');
      expect(text()).toContain('Margin too thin');
    });
  });
});
