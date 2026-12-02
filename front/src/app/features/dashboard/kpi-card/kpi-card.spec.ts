import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { KpiCard, KpiTone } from './kpi-card';

@Component({
  imports: [KpiCard],
  template: `<app-kpi-card [label]="label()" [value]="value()" [tone]="tone()">{{ sub() }}</app-kpi-card>`,
})
class HostComponent {
  // Signals, not plain fields: the app is zoneless.
  readonly label = signal('Quotes created');
  readonly value = signal('44');
  readonly tone = signal<KpiTone>('neutral');
  readonly sub = signal('Same as last month');
}

describe('KpiCard', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [HostComponent] }).compileComponents();

    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    await fixture.whenStable();
  });

  const el = () => fixture.nativeElement as HTMLElement;
  const sub = () => el().querySelector('[data-kpi-sub]')!;

  it('should show the label, the figure and the projected line under it', () => {
    expect(el().textContent).toContain('Quotes created');
    expect(el().querySelector('[data-kpi-value]')?.textContent?.trim()).toBe('44');
    expect(sub().textContent?.trim()).toBe('Same as last month');
  });

  it('should keep the line muted when it is only context', () => {
    expect(sub().className).toContain('text-muted');
  });

  it('should colour a rise and a fall', async () => {
    host.tone.set('up');
    await fixture.whenStable();
    expect(sub().className).toContain('text-success');

    host.tone.set('down');
    await fixture.whenStable();
    expect(sub().className).toContain('text-danger');
    expect(sub().className).not.toContain('text-success');
  });

  it('should follow a new figure', async () => {
    host.value.set('€186,420');
    await fixture.whenStable();

    expect(el().querySelector('[data-kpi-value]')?.textContent?.trim()).toBe('€186,420');
  });
});
