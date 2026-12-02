import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateTesting } from '../../../core/i18n/translate.testing';
import { DashboardMonth } from '../../../core/models/dashboard.model';
import { LanguageService } from '../../../core/services/language.service';
import { QuotedVsAccepted } from './quoted-vs-accepted';

const MONTHS: DashboardMonth[] = [
  { month: '2026-10', quoted: '200000.00', accepted: '100000.00' },
  { month: '2026-11', quoted: '8940.00', accepted: '0.00' },
  { month: '2026-12', quoted: '50000.00', accepted: '25000.00' },
];

@Component({
  imports: [QuotedVsAccepted],
  template: `<app-quoted-vs-accepted [months]="months()" />`,
})
class HostComponent {
  // A signal, not a plain field: the app is zoneless.
  readonly months = signal<DashboardMonth[]>(MONTHS);
}

describe('QuotedVsAccepted', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  beforeEach(async () => {
    // Start in English: the months and figures are worded for the locale.
    localStorage.setItem('econnect.language', 'en');
    await TestBed.configureTestingModule({
      imports: [HostComponent],
      // LanguageService injects AuthService, which injects HttpClient at construction.
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    await fixture.whenStable();
  });

  afterEach(() => localStorage.clear());

  const el = () => fixture.nativeElement as HTMLElement;
  const heights = (series: 'quoted' | 'accepted') =>
    [...el().querySelectorAll<HTMLElement>(`[data-bar="${series}"]`)].map((bar) => bar.style.height);
  const values = () =>
    [...el().querySelectorAll('[data-values]')].map((cell) => cell.textContent?.replace(/\s+/g, ' ').trim());

  it('should draw every bar as a share of the tallest one', () => {
    expect(heights('quoted')).toEqual(['100%', '4.47%', '25%']);
    expect(heights('accepted')).toEqual(['50%', '0%', '12.5%']);
  });

  it('should print each month with its two figures in thousand €', () => {
    expect(el().textContent).toContain('Oct');
    expect(el().textContent).toContain('Nov');
    expect(el().textContent).toContain('Dec');
    // One decimal below a hundred thousand, none from there up.
    expect(values()).toEqual(['200 / 100', '8.9 / 0', '50 / 25']);
  });

  it('should name both series in a legend', () => {
    const legend = el().querySelector('ul')!;
    expect(legend.textContent).toContain('Quoted');
    expect(legend.textContent).toContain('Accepted');
  });

  it('should give each month its exact amounts for a screen reader, and make it focusable', () => {
    const months = el().querySelectorAll('[data-month]');
    expect(months.length).toBe(3);
    expect(months[0]!.getAttribute('aria-label')).toBe(
      'October 2026: quoted €200,000.00, accepted €100,000.00',
    );
    expect(months[0]!.getAttribute('tabindex')).toBe('0');
  });

  it('should say so when no month has a figure', async () => {
    expect(el().textContent).not.toContain('Nothing was sent or accepted');

    host.months.set(MONTHS.map((month) => ({ ...month, quoted: '0.00', accepted: '0.00' })));
    await fixture.whenStable();

    expect(el().textContent).toContain('Nothing was sent or accepted in these months.');
    expect(heights('quoted')).toEqual(['0%', '0%', '0%']);
  });

  it('should follow a switch to Albanian', async () => {
    await TestBed.inject(LanguageService).use('sq');
    // Any change that re-renders the view: the locale is read from the template.
    host.months.set([...MONTHS]);
    await fixture.whenStable();

    // A decimal comma.
    expect(values()[1]).toBe('8,9 / 0');
  });
});
