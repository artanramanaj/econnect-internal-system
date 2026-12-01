import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateTesting } from '../../core/i18n/translate.testing';
import { ProjectRow, ProjectsResponse } from '../../core/models/project.model';
import { Projects } from './projects';

function row(overrides: Partial<ProjectRow> = {}): ProjectRow {
  return {
    id: 3,
    projectNumber: 'PRJ-2026-0001',
    title: 'Warehouse CCTV',
    status: 'PLANNING',
    // Far in the future: never overdue while these tests are run.
    contractDeadline: '2099-12-31',
    createdAt: '2026-12-01T09:00:00.000Z',
    partner: { id: 1, partnerNumber: 'P-0001', legalName: 'Northgate Logistics Sh.p.k.', tradeName: 'Northgate Logistics', city: 'Prishtinë' },
    manager: { id: 38, name: 'Rexhep Krasniqi' },
    quote: { id: 7, quoteNumber: 'EC-2026-0007' },
    ...overrides,
  };
}

function response(projects: ProjectRow[], total = projects.length): ProjectsResponse {
  return {
    projects,
    statusCounts: { ALL: total, PLANNING: total, SCHEDULED: 0, IN_PROGRESS: 0, ON_HOLD: 0, COMPLETED: 0, CLOSED: 0, CANCELLED: 0 },
    meta: { page: 1, pageSize: 10, total, totalPages: Math.max(1, Math.ceil(total / 10)) },
  };
}

describe('Projects', () => {
  let harness: RouterTestingHarness;
  let httpMock: HttpTestingController;
  let component: Projects;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'projects', component: Projects }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTranslateTesting(),
      ],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    component = await harness.navigateByUrl('/projects', Projects);
  });

  afterEach(() => httpMock.verify());

  const el = () => harness.routeNativeElement as HTMLElement;
  const text = (node: Element = el()) => (node.textContent ?? '').replace(/\s+/g, ' ');
  const rows = () => Array.from(el().querySelectorAll('tbody tr'));
  const stable = () => harness.fixture.whenStable();
  /** Answers the list request matching the given params. */
  const flushList = (body: ProjectsResponse, params: Record<string, string> = {}) =>
    httpMock
      .expectOne((r) => r.url === '/api/projects' && Object.entries(params).every(([k, v]) => r.params.get(k) === v))
      .flush(body);

  it('should list the projects with their client, manager, status, deadline and quote', async () => {
    flushList(response([row(), row({ id: 4, projectNumber: 'PRJ-2026-0002', status: 'IN_PROGRESS', partner: { id: 2, partnerNumber: 'P-0002', legalName: 'Blue River Hotel Sh.p.k.', tradeName: null, city: null } })]), { page: '1' });
    await stable();

    expect(rows()).toHaveLength(2);
    const first = text(rows()[0]);
    expect(first).toContain('PRJ-2026-0001');
    expect(first).toContain('Northgate Logistics');
    expect(first).toContain('Warehouse CCTV');
    expect(first).toContain('Rexhep Krasniqi');
    expect(first).toContain('Planning');
    expect(rows()[0].querySelector('a')?.getAttribute('href')).toBe('/projects/3');
    expect(rows()[0].querySelector('td:last-child a')?.getAttribute('href')).toBe('/quotes/7');
    // No trade name falls back to the legal name.
    expect(text(rows()[1])).toContain('Blue River Hotel Sh.p.k.');
    expect(text(rows()[1])).toContain('In progress');
  });

  it('should flag a passed deadline on an open project, not on an ended one', async () => {
    flushList(response([row({ contractDeadline: '2020-01-31' }), row({ id: 4, contractDeadline: '2020-01-31', status: 'COMPLETED' })]));
    await stable();

    const deadline = (r: Element) => r.querySelectorAll('td')[4];
    expect(deadline(rows()[0]).classList.contains('text-danger')).toBe(true);
    expect(deadline(rows()[0]).getAttribute('title')).toBe('Past the contract deadline');
    expect(deadline(rows()[1]).classList.contains('text-danger')).toBe(false);
  });

  it('should say that accepting a quote creates projects when there are none', async () => {
    flushList(response([]));
    await stable();

    expect(text()).toContain('No projects yet. Accepting a quote creates its project.');
  });

  it('should filter by status, from page 1, and say when nothing matches', async () => {
    flushList(response([row()]));
    await stable();

    const filter = el().querySelector('#project-status-filter') as HTMLSelectElement;
    expect(Array.from(filter.options).map((o) => o.textContent?.trim())).toContain('Planning (1)');
    filter.value = 'ON_HOLD';
    filter.dispatchEvent(new Event('change'));

    flushList(response([]), { status: 'ON_HOLD', page: '1' });
    await stable();
    expect(component.status()).toBe('ON_HOLD');
    expect(text()).toContain('No projects match.');
  });

  it('should page when there is more than one page', async () => {
    flushList(response([row()], 25));
    await stable();

    (Array.from(el().querySelectorAll('app-pagination button')).find((b) => text(b).trim() === '2') as HTMLButtonElement).click();
    flushList(response([row({ id: 9 })], 25), { page: '2' });
  });

  it('should show a failed load on the page', async () => {
    httpMock.expectOne((r) => r.url === '/api/projects').flush({ message: 'Invalid search filters or page.' }, { status: 400, statusText: 'Bad Request' });
    await stable();

    expect(text()).toContain('Invalid search filters or page.');
    expect(component.loading()).toBe(false);
  });
});
