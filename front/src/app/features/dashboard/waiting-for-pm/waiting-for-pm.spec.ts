import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateTesting } from '../../../core/i18n/translate.testing';
import { DashboardQuote } from '../../../core/models/dashboard.model';
import { WaitingForPm } from './waiting-for-pm';

const QUOTE: DashboardQuote = {
  id: 7,
  quoteNumber: 'EC-2026-0007',
  version: '1.1',
  title: 'Office access control',
  client: 'Arena Business Center',
  createdAt: '2026-10-02T12:00:00.000Z',
  subtotal: '15620.00',
  status: 'ACCEPTED',
};

@Component({
  imports: [WaitingForPm],
  template: `<app-waiting-for-pm [quotes]="quotes()" />`,
})
class HostComponent {
  // A signal, not a plain field: the app is zoneless.
  readonly quotes = signal<DashboardQuote[]>([QUOTE]);
}

describe('WaitingForPm', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  beforeEach(async () => {
    // Start in English: the amount is worded for the locale.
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

  it('should show the client, the quote, its version and its amount', () => {
    expect(text()).toContain('Accepted — waiting for a PM');
    expect(text()).toContain('Arena Business Center');
    expect(el().querySelector('[data-quote]')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'EC-2026-0007 · v1.1',
    );
    expect(text()).toContain('€15,620.00');
  });

  it('should send Assign PM to the quote, named for a screen reader', () => {
    const assign = el().querySelector('a')!;
    expect(assign.textContent?.trim()).toBe('Assign PM');
    expect(assign.getAttribute('href')).toBe('/quotes/7');
    expect(assign.getAttribute('aria-label')).toBe('Assign a project manager to quote EC-2026-0007');
  });

  it('should say so when nothing is waiting', async () => {
    host.quotes.set([]);
    await fixture.whenStable();

    expect(text()).toContain('No accepted quote is waiting for a project manager.');
    expect(el().querySelector('a')).toBeNull();
  });
});
