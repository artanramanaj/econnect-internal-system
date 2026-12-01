import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateTesting } from '../../../core/i18n/translate.testing';
import { ProjectDetail as Project } from '../../../core/models/project.model';
import { ProjectDetail } from './project-detail';

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: 3,
    projectNumber: 'PRJ-2026-0001',
    title: 'Warehouse CCTV',
    status: 'PLANNING',
    contractDeadline: '2099-12-31',
    createdAt: '2026-12-01T09:00:00.000Z',
    partner: { id: 1, partnerNumber: 'P-0001', legalName: 'Northgate Logistics Sh.p.k.', tradeName: 'Northgate Logistics', city: 'Prishtinë' },
    manager: { id: 38, name: 'Rexhep Krasniqi' },
    quote: { id: 7, quoteNumber: 'EC-2026-0007' },
    plannedStartDate: null,
    plannedEndDate: null,
    site: { id: 9, name: 'Main warehouse', address: 'Zona Industriale', city: 'Fushë Kosovë' },
    acceptance: {
      revisionId: 71,
      version: '1.1',
      clientOrderRef: 'PO-2026-118',
      acceptedAt: '2026-12-01T09:00:00.000Z',
      acceptedBy: { id: 1, name: 'Artan Ramanaj' },
      hasPdf: true,
    },
    equipmentBudget: '1081.31',
    serviceBudget: '265.50',
    bom: [
      { id: 1, itemId: 11, sku: 'CAM-IPD4-28', description: 'IP dome camera 4 MP', unitCode: 'pcs', qtyContracted: '12.0000', unitCost: '72.0000', lineCost: '864.00' },
      { id: 2, itemId: null, sku: null, description: 'UTP cable Cat. 6', unitCode: 'm', qtyContracted: '305.5000', unitCost: '0.7125', lineCost: '217.67' },
    ],
    ...overrides,
  };
}

describe('ProjectDetail', () => {
  let harness: RouterTestingHarness;
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'projects/:id', component: ProjectDetail }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTranslateTesting(),
      ],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => httpMock.verify());

  const el = () => harness.routeNativeElement as HTMLElement;
  const text = (node: Element = el()) => (node.textContent ?? '').replace(/\s+/g, ' ');
  const stable = () => harness.fixture.whenStable();
  const open = async (body: { project: Project; canViewCost: boolean }) => {
    const component = await harness.navigateByUrl('/projects/3', ProjectDetail);
    httpMock.expectOne('/api/projects/3').flush(body);
    await stable();
    return component;
  };

  it('should show what the accepted quote made of the project', async () => {
    await open({ project: project(), canViewCost: true });

    expect(text()).toContain('PRJ-2026-0001');
    expect(text()).toContain('Planning');
    expect(text()).toContain('Warehouse CCTV');
    expect(text()).toContain('Northgate Logistics');
    expect(text()).toContain('Main warehouse');
    expect(text()).toContain('Rexhep Krasniqi');
    expect(text()).toContain('PO-2026-118');
    expect(text()).toContain('Accepted by Artan Ramanaj');
    // Back to the quote, at the version the client accepted.
    expect(el().querySelector('a[href="/quotes/7"]')?.textContent?.trim()).toBe('EC-2026-0007');
    expect(text()).toContain('Version 1.1');
  });

  it('should show the cost budgets and their total to someone who may see cost', async () => {
    const component = await open({ project: project(), canViewCost: true });

    // 1081.31 + 265.50, summed as decimals.
    expect(component.totalBudget()).toBe('1346.81');
    const budgets = text(el().querySelector('section[aria-labelledby="budgets-heading"]')!);
    expect(budgets).toContain('Equipment');
    expect(budgets).toMatch(/1[\s.,]?081[.,]31/);
    expect(budgets).toMatch(/265[.,]50/);
    expect(budgets).toMatch(/1[\s.,]?346[.,]81/);
  });

  it('should list the bill of materials with quantities and costs', async () => {
    await open({ project: project(), canViewCost: true });

    /** Each row as its cells' texts: #, code, description, qty, unit, unit cost, cost. */
    const rows = Array.from(el().querySelectorAll('section[aria-labelledby="bom-heading"] tbody tr')).map((r) =>
      Array.from(r.querySelectorAll('td')).map((td) => text(td).trim()),
    );
    expect(rows).toHaveLength(2);
    // "12.0000" reads as 12; "305.5000" as 305.5.
    expect(rows[0].slice(0, 5)).toEqual(['1', 'CAM-IPD4-28', 'IP dome camera 4 MP', '12', 'pcs']);
    expect(rows[0][6]).toMatch(/864[.,]00/);
    // A free line has no code.
    expect(rows[1].slice(0, 5)).toEqual(['2', '—', 'UTP cable Cat. 6', '305.5', 'm']);
    expect(rows[1][5]).toMatch(/0[.,]7125/);
  });

  it('should show no budgets and no costs without cost access', async () => {
    const { equipmentBudget, serviceBudget, ...withoutBudgets } = project();
    void equipmentBudget;
    void serviceBudget;
    const component = await open({
      project: { ...withoutBudgets, bom: project().bom.map(({ unitCost, lineCost, ...line }) => (void unitCost, void lineCost, line)) },
      canViewCost: false,
    });

    expect(component.totalBudget()).toBeNull();
    expect(el().querySelector('section[aria-labelledby="budgets-heading"]')).toBeNull();
    const headers = Array.from(el().querySelectorAll('section[aria-labelledby="bom-heading"] th')).map((th) => text(th).trim());
    expect(headers).toEqual(['#', 'Code', 'Description', 'Qty', 'Unit']);
    // The materials themselves are still listed.
    expect(text()).toContain('CAM-IPD4-28');
  });

  it('should say when the accepted quote had no product lines', async () => {
    await open({ project: project({ bom: [], equipmentBudget: '0.00' }), canViewCost: true });

    expect(text()).toContain('The accepted quote has no product lines.');
  });

  it('should open the PDF the client received for the accepted version', async () => {
    const tab = { location: { href: '' }, close: vi.fn() };
    const openTab = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    const realCreate = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:quote-pdf');
    await open({ project: project(), canViewCost: true });

    (Array.from(el().querySelectorAll('button')).find((b) => b.textContent?.trim() === 'PDF sent to the client') as HTMLButtonElement).click();
    httpMock.expectOne('/api/quotes/7/revisions/71/pdf').flush(new Blob(['%PDF-1.7']));

    expect(tab.location.href).toBe('blob:quote-pdf');
    openTab.mockRestore();
    URL.createObjectURL = realCreate;
  });

  it('should not offer that PDF when none was stored', async () => {
    const p = project();
    await open({ project: { ...p, acceptance: { ...p.acceptance, hasPdf: false } }, canViewCost: true });

    expect(Array.from(el().querySelectorAll('button')).some((b) => b.textContent?.includes('PDF sent'))).toBe(false);
  });

  it('should show the server message for a project that is not theirs to see', async () => {
    const component = await harness.navigateByUrl('/projects/3', ProjectDetail);
    httpMock.expectOne('/api/projects/3').flush({ message: 'Project not found.' }, { status: 404, statusText: 'Not Found' });
    await stable();

    expect(text()).toContain('Project not found.');
    expect(component.project()).toBeNull();
  });
});
