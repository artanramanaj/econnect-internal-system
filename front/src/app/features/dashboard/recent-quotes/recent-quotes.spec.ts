import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateTesting } from '../../../core/i18n/translate.testing';
import { DashboardQuote } from '../../../core/models/dashboard.model';
import { RecentQuotes } from './recent-quotes';

const QUOTE: DashboardQuote = {
  id: 3,
  quoteNumber: 'EC-2026-0003',
  version: '1.0',
  title: 'Warehouse CCTV',
  client: 'Northgate Logistics',
  // Midday, so the day is the same in whatever zone the spec runs.
  createdAt: '2026-11-25T12:00:00.000Z',
  subtotal: '1320.00',
  status: 'DRAFT',
};

@Component({
  imports: [RecentQuotes],
  template: `<app-recent-quotes [quotes]="quotes()" [canOpen]="canOpen()" />`,
})
class HostComponent {
  // Signals, not plain fields: the app is zoneless.
  readonly quotes = signal<DashboardQuote[]>([QUOTE]);
  readonly canOpen = signal(true);
}

describe('RecentQuotes', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  beforeEach(async () => {
    // Start in English: the date and the amount are worded for the locale.
    localStorage.setItem('econnect.language', 'en');
    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [
        provideRouter([]),
        // LanguageService injects AuthService, which injects HttpClient at construction.
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTranslateTesting(),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    await fixture.whenStable();
  });

  afterEach(() => localStorage.clear());

  const el = () => fixture.nativeElement as HTMLElement;
  const text = () => el().textContent?.replace(/\s+/g, ' ') ?? '';

  it('should show a quote with its version, client, project, day, amount and status', () => {
    expect(text()).toContain('EC-2026-0003');
    expect(text()).toContain('Version 1.0');
    expect(text()).toContain('Northgate Logistics');
    expect(text()).toContain('Warehouse CCTV');
    expect(text()).toContain('25/11/2026');
    expect(text()).toContain('€1,320.00');
    expect(text()).toContain('Draft');
  });

  it('should link each number to its quote, and the heading to the list', () => {
    expect(el().querySelector('tbody a')?.getAttribute('href')).toBe('/quotes/3');

    const viewAll = el().querySelector('a[href="/quotes"]');
    expect(viewAll?.textContent?.trim()).toBe('View all');
  });

  it('should show plain numbers to someone who may not open quotes', async () => {
    host.canOpen.set(false);
    await fixture.whenStable();

    expect(el().querySelector('a')).toBeNull();
    expect(text()).toContain('EC-2026-0003');
  });

  it('should say so when there is no quote', async () => {
    host.quotes.set([]);
    await fixture.whenStable();

    expect(text()).toContain('No quotes yet.');
  });
});
