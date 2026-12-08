import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { vi } from 'vitest';
import { provideTranslateTesting } from '../../core/i18n/translate.testing';
import { PartnerDetail } from '../../core/models/partner.model';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { Partners } from './partners';

const META = { page: 1, pageSize: 10, total: 1, totalPages: 1 };

function partner(overrides: Partial<PartnerDetail> = {}): PartnerDetail {
  return {
    id: 4,
    partnerNumber: 'P-0004',
    legalName: 'Banka Kombëtare',
    tradeName: 'BK',
    businessNumber: null,
    fiscalNumber: '600123456',
    vatNumber: null,
    billingAddress: null,
    city: 'Prishtinë',
    email: 'it@bk.example',
    phone: '+383 44 000 000',
    paymentTerms: null,
    isCustomer: true,
    isSupplier: false,
    isActive: true,
    version: 3,
    quoteCount: 0,
    projectCount: 0,
    ...overrides,
  };
}

const USER = {
  id: 1,
  username: 'artan',
  email: 'artan@econnect-ks.com',
  status: 'ACTIVE',
  locale: 'sq',
  createdAt: '',
  lastLoginAt: null,
  roles: ['admin'],
  employee: null,
};

describe('Partners', () => {
  let component: Partners;
  let fixture: ComponentFixture<Partners>;
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [Partners],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateTesting()],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(Partners);
    component = fixture.componentInstance;

    httpMock
      .expectOne((r) => r.url === '/api/partners')
      .flush({ partners: [partner()], meta: META });
    await fixture.whenStable();
  });

  afterEach(() => {
    httpMock.verify();
    vi.useRealTimers();
  });

  const el = () => fixture.nativeElement as HTMLElement;
  const toast = () => TestBed.inject(ToastService).current();
  const buttonByText = (text: string) =>
    [...el().querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as
      | HTMLButtonElement
      | undefined;

  const signIn = async (codes: string[]) => {
    TestBed.inject(AuthService).me().subscribe();
    httpMock
      .expectOne('/api/auth/me')
      .flush({ user: USER, permissions: codes.map((code) => ({ code, scope: 'ALL' })) });
    await fixture.whenStable();
  };

  function expectListReload(partners: PartnerDetail[] = [], meta = META): void {
    httpMock
      .expectOne((r) => r.url === '/api/partners' && r.method === 'GET')
      .flush({ partners, meta });
  }

  it('should ask for the first page of active clients and render them', () => {
    component.onPage(1);
    const request = httpMock.expectOne((r) => r.url === '/api/partners');
    expect(request.request.params.get('page')).toBe('1');
    expect(request.request.params.get('pageSize')).toBe('10');
    expect(request.request.params.get('status')).toBe('active');
    request.flush({ partners: [partner()], meta: META });

    expect(el().textContent).toContain('P-0004');
    expect(el().textContent).toContain('Banka Kombëtare');
  });

  it('should search after a pause, back on page 1, keeping the status filter', async () => {
    vi.useFakeTimers();
    component.onStatus('inactive');
    httpMock.expectOne((r) => r.url === '/api/partners').flush({ partners: [], meta: META });

    component.onSearch('bank');
    httpMock.expectNone((r) => r.url === '/api/partners');
    vi.advanceTimersByTime(300);

    const request = httpMock.expectOne((r) => r.url === '/api/partners');
    expect(request.request.params.get('q')).toBe('bank');
    expect(request.request.params.get('status')).toBe('inactive');
    expect(request.request.params.get('page')).toBe('1');
    request.flush({ partners: [], meta: META });
  });

  it('should offer New client and Edit only to someone who manages clients', async () => {
    expect(buttonByText('+ New client')).toBeUndefined();
    expect(buttonByText('View')).toBeDefined();

    await signIn(['partner.manage']);

    expect(buttonByText('+ New client')).toBeDefined();
    expect(buttonByText('Edit')).toBeDefined();
  });

  it('should create a client, leaving empty fields out', async () => {
    await signIn(['partner.manage']);
    component.openNew();
    await fixture.whenStable();

    component.save({
      legalName: 'Telkos',
      tradeName: '',
      businessNumber: '',
      fiscalNumber: '',
      vatNumber: '',
      billingAddress: '',
      city: 'Pejë',
      email: '',
      phone: '',
      paymentTerms: '',
    });

    const request = httpMock.expectOne((r) => r.url === '/api/partners' && r.method === 'POST');
    expect(request.request.body).toEqual({ legalName: 'Telkos', city: 'Pejë' });
    request.flush({ message: '"Telkos" added.', partner: partner({ id: 9, legalName: 'Telkos' }) });
    expectListReload();
    await fixture.whenStable();

    expect(toast()).toEqual({ text: '"Telkos" added.', type: 'success' });
    expect(component.drawer()).toBeNull();
  });

  it('should save an edit with its version, clearing emptied fields', async () => {
    await signIn(['partner.manage']);
    component.openPartner(partner());

    component.save({
      legalName: 'Banka Kombëtare',
      tradeName: '',
      businessNumber: '',
      fiscalNumber: '600123456',
      vatNumber: '',
      billingAddress: '',
      city: 'Prishtinë',
      email: 'it@bk.example',
      phone: '+383 44 000 000',
      paymentTerms: '30 days',
    });

    const request = httpMock.expectOne('/api/partners/4');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toMatchObject({
      tradeName: null,
      paymentTerms: '30 days',
      version: 3,
    });
    request.flush({ message: '"Banka Kombëtare" saved.', partner: partner({ version: 4 }) });
    expectListReload([partner({ version: 4 })]);

    // Stays open on the saved copy, so the next save carries the new version.
    expect(component.drawerPartner()?.version).toBe(4);
  });

  it('should show a refused edit inside the drawer', async () => {
    await signIn(['partner.manage']);
    component.openPartner(partner());
    component.setActive(false);

    httpMock
      .expectOne('/api/partners/4')
      .flush(
        { message: 'Someone else saved this client in the meantime.' },
        { status: 409, statusText: 'Conflict' },
      );
    await fixture.whenStable();

    expect(component.drawerError()).toBe('Someone else saved this client in the meantime.');
    expect(el().querySelector('app-partner-drawer')?.textContent).toContain(
      'Someone else saved this client in the meantime.',
    );
  });

  it('should delete only after the modal says yes', async () => {
    await signIn(['partner.manage']);
    component.openPartner(partner());
    await fixture.whenStable();

    buttonByText('Delete client')!.click();
    await fixture.whenStable();
    httpMock.expectNone((r) => r.method === 'DELETE');
    expect(el().querySelector('app-delete-modal')).not.toBeNull();

    buttonByText('Delete')!.click();
    await fixture.whenStable();

    httpMock
      .expectOne((r) => r.url === '/api/partners/4' && r.method === 'DELETE')
      .flush({ message: '"Banka Kombëtare" deleted.', id: 4 });
    expectListReload();
    await fixture.whenStable();

    expect(toast()).toEqual({ text: '"Banka Kombëtare" deleted.', type: 'success' });
    expect(component.drawer()).toBeNull();
  });

  it('should not let a client on a quote be deleted', async () => {
    await signIn(['partner.manage']);
    component.openPartner(partner({ quoteCount: 2 }));
    await fixture.whenStable();

    expect(buttonByText('Delete client')!.disabled).toBe(true);
    expect(el().textContent).toContain('Deactivate it instead.');
  });

  it('should show a failed load in the page banner', async () => {
    component.onPage(1);
    httpMock
      .expectOne((r) => r.url === '/api/partners')
      .flush({ message: 'Invalid search filters or page.' }, { status: 400, statusText: 'Bad' });
    await fixture.whenStable();

    expect(el().textContent).toContain('Invalid search filters or page.');
  });
});
