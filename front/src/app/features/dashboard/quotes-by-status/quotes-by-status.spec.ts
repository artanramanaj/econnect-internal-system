import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateTesting } from '../../../core/i18n/translate.testing';
import { QuotesByStatus } from './quotes-by-status';

@Component({
  imports: [QuotesByStatus],
  template: `<app-quotes-by-status [counts]="counts()" />`,
})
class HostComponent {
  // A signal, not a plain field: the app is zoneless.
  readonly counts = signal<Record<string, number>>({
    DECLINED: 2,
    DRAFT: 7,
    SENT: 14,
    ACCEPTED: 0,
  });
}

describe('QuotesByStatus', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [provideTranslateTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    await fixture.whenStable();
  });

  const el = () => fixture.nativeElement as HTMLElement;
  const text = () => el().textContent?.replace(/\s+/g, ' ') ?? '';
  /** Each row as its status and its count. */
  const rows = () =>
    [...el().querySelectorAll('li')].map((row) => [
      row.querySelector('small')?.textContent?.trim(),
      row.querySelector('[data-count]')?.textContent?.trim(),
    ]);

  it('should list the statuses that have quotes, in lifecycle order', () => {
    expect(rows()).toEqual([
      ['Draft', '7'],
      ['Sent', '14'],
      ['Declined', '2'],
    ]);
  });

  it('should leave out a status with none', () => {
    expect(text()).not.toContain('Accepted');
    expect(text()).not.toContain('Cancelled');
  });

  it('should scale each bar to the most common status', () => {
    const widths = [...el().querySelectorAll<HTMLElement>('[data-bar]')].map((bar) => bar.style.width);
    expect(widths).toEqual(['50%', '100%', '14%']);
  });

  it('should total the quotes in the subtitle', async () => {
    expect(text()).toContain('Created this month · 23 quotes');

    host.counts.set({ DRAFT: 1 });
    await fixture.whenStable();
    expect(text()).toContain('Created this month · 1 quote');
    expect(text()).not.toContain('1 quotes');
  });

  it('should say so when no quote was created', async () => {
    host.counts.set({ DRAFT: 0, SENT: 0 });
    await fixture.whenStable();

    expect(text()).toContain('No quotes were created this month.');
    expect(el().querySelector('[data-bar]')).toBeNull();
  });
});
