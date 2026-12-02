import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateTesting } from '../../core/i18n/translate.testing';
import { DashboardResponse } from '../../core/models/dashboard.model';
import { AuthService } from '../../core/services/auth.service';
import { Dashboard } from './dashboard';

const USER = {
  id: 1,
  username: 'artan',
  email: 'artan@econnect-ks.com',
  status: 'ACTIVE',
  // The language the spec starts in, so signing in never PATCHes a locale.
  locale: 'en',
  createdAt: '',
  lastLoginAt: null,
  roles: ['admin'],
  employee: null,
};

const RESPONSE: DashboardResponse = {
  scope: 'ALL',
  period: { month: '2026-12', quarter: 4, year: 2026 },
  kpis: {
    created: { count: 44, previousCount: 38 },
    awaitingAnswer: { total: '186420.00', count: 17, oldestDays: 21 },
    accepted: { total: '128940.00', count: 14, winRatePct: '38.8889' },
    averageMarkupPct: '21.4000',
  },
  quotedVsAccepted: [
    { month: '2026-11', quoted: '274000.00', accepted: '129000.00' },
    { month: '2026-12', quoted: '90000.00', accepted: '128940.00' },
  ],
  byStatus: { DRAFT: 7, SENT: 17, ACCEPTED: 14, DECLINED: 4, CANCELLED: 2 },
  recentQuotes: [
    {
      id: 3,
      quoteNumber: 'EC-2026-0003',
      version: '1.0',
      title: 'Warehouse CCTV',
      client: 'Northgate Logistics',
      createdAt: '2026-12-01T12:00:00.000Z',
      subtotal: '1320.00',
      status: 'DRAFT',
    },
  ],
  waitingForPm: [],
  topProducts: [
    {
      itemId: 12,
      sku: 'CAB-UTP6',
      description: 'UTP cable Cat6 LSZH',
      brand: 'NetLink',
      category: 'Cabling',
      unitCode: 'm',
      quantity: '18400.0000',
      total: '13110.00',
    },
  ],
};

const ADMIN = ['report.sales', 'quote.manage', 'quote.view_cost', 'quote.accept', 'quote.approve'];

describe('Dashboard', () => {
  let fixture: ComponentFixture<Dashboard>;
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    // Start in English: the month and the amounts are worded for the locale.
    localStorage.setItem('econnect.language', 'en');
    await TestBed.configureTestingModule({
      imports: [Dashboard],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTranslateTesting(),
      ],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.clear();
  });

  /**
   * Signs in with these permissions, then opens the page — in that order, as
   * the auth guard does: the page decides what to load when it is created.
   */
  function open(permissions: string[]): void {
    TestBed.inject(AuthService).me().subscribe();
    httpMock.expectOne('/api/auth/me').flush({
      user: USER,
      permissions: permissions.map((code) => ({ code, scope: 'ALL' })),
    });
    fixture = TestBed.createComponent(Dashboard);
  }

  /** Opens the page and answers its one request. */
  async function load(body: DashboardResponse = RESPONSE, permissions: string[] = ADMIN): Promise<void> {
    open(permissions);
    httpMock.expectOne('/api/dashboard').flush(body);
    await fixture.whenStable();
  }

  const el = () => fixture.nativeElement as HTMLElement;
  const text = () => el().textContent?.replace(/\s+/g, ' ') ?? '';
  const cards = () =>
    [...el().querySelectorAll('app-kpi-card')].map((card) => card.textContent?.replace(/\s+/g, ' ').trim());

  it('should head the page with the month, whose quotes it counts and what the amounts are', async () => {
    await load();

    expect(el().querySelector('h1')?.textContent?.trim()).toBe('Sales overview');
    expect(text()).toContain('December 2026 · all sales users · amounts excl. VAT');
  });

  it('should say "your quotes" to someone who sees only their own', async () => {
    await load({ ...RESPONSE, scope: 'OWN' });

    expect(text()).toContain('December 2026 · your quotes · amounts excl. VAT');
  });

  it('should show the four figures, each with its line of context', async () => {
    await load();

    expect(cards()).toEqual([
      'Quotes created 44 +6 compared with last month',
      'Sent, awaiting answer €186,420 17 quotes · oldest 21 days',
      'Accepted this month €128,940 14 quotes · win rate 39%',
      'Average markup (accepted) 21.4% Calculated on cost price',
    ]);
  });

  it('should word a fall, a quiet month and a single quote', async () => {
    await load({
      ...RESPONSE,
      kpis: {
        created: { count: 3, previousCount: 5 },
        awaitingAnswer: { total: '900.00', count: 1, oldestDays: 0 },
        accepted: { total: '0.00', count: 0, winRatePct: null },
        averageMarkupPct: null,
      },
    });

    expect(cards()).toEqual([
      'Quotes created 3 −2 compared with last month',
      'Sent, awaiting answer €900 1 quote · oldest sent today',
      'Accepted this month €0 0 quotes',
      'Average markup (accepted) — Calculated on cost price',
    ]);
  });

  it('should say so when no quote is with a client', async () => {
    await load({
      ...RESPONSE,
      kpis: { ...RESPONSE.kpis, awaitingAnswer: { total: '0.00', count: 0, oldestDays: null } },
    });

    expect(cards()[1]).toBe('Sent, awaiting answer €0 No quote is waiting for an answer');
  });

  it('should show three figures when the server sends no markup', async () => {
    const { averageMarkupPct: _hidden, ...kpis } = RESPONSE.kpis;
    await load({ ...RESPONSE, kpis });

    expect(cards().length).toBe(3);
    expect(text()).not.toContain('Average markup');
  });

  it('should compose every widget from the one answer', async () => {
    await load();

    expect(el().querySelector('app-quoted-vs-accepted')?.textContent).toContain('Quoted vs accepted');
    expect(el().querySelector('app-quotes-by-status')?.textContent).toContain('Quotes by status');
    expect(el().querySelector('app-recent-quotes')?.textContent).toContain('EC-2026-0003');
    expect(el().querySelector('app-waiting-for-pm')?.textContent).toContain('Accepted — waiting for a PM');
    expect(el().querySelector('app-top-products')?.textContent).toContain('UTP cable Cat6 LSZH');
  });

  it('should leave the waiting panel out when the server sends no list', async () => {
    const { waitingForPm: _hidden, ...rest } = RESPONSE;
    await load(rest);

    expect(el().querySelector('app-waiting-for-pm')).toBeNull();
    expect(el().querySelector('app-top-products')).toBeTruthy();
  });

  it('should link quotes only for someone who may open them', async () => {
    await load(RESPONSE, ['report.sales']);

    expect(el().querySelector('app-recent-quotes a')).toBeNull();
    expect(el().querySelector('app-recent-quotes')?.textContent).toContain('EC-2026-0003');
  });

  it('should offer New quote only to someone who may write quotes', async () => {
    await load(RESPONSE, ['report.sales', 'quote.manage']);
    expect(el().querySelector('a[href="/quotes/new"]')).toBeNull();
    fixture.destroy();

    await load(RESPONSE, ['report.sales', 'quote.manage', 'quote.view_cost']);
    expect(el().querySelector('a[href="/quotes/new"]')).toBeTruthy();
  });

  it('should ask for nothing and show no figures without report.sales', async () => {
    open(['field.assignment']);
    await fixture.whenStable();

    httpMock.expectNone('/api/dashboard');
    expect(el().querySelector('h1')?.textContent?.trim()).toBe('Dashboard');
    expect(text()).toContain('There is nothing on your dashboard yet.');
    expect(el().querySelector('app-kpi-card')).toBeNull();
  });

  it('should show a failed load on the page', async () => {
    open(ADMIN);
    httpMock
      .expectOne('/api/dashboard')
      .flush({ message: 'You do not have permission for this.' }, { status: 403, statusText: 'Forbidden' });
    await fixture.whenStable();

    expect(text()).toContain('You do not have permission for this.');
    expect(el().querySelector('app-kpi-card')).toBeNull();
    expect(text()).not.toContain('Loading');
  });
});
