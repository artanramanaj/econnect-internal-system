import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { provideTranslateTesting } from '../../../core/i18n/translate.testing';
import { ScrollPagination } from './scroll-pagination';

/**
 * Stands in for the browser's IntersectionObserver: jsdom has none, and has no
 * layout to observe anyway. The test says when the foot comes into view.
 */
class FakeObserver {
  static instances: FakeObserver[] = [];

  target: Element | null = null;
  disconnected = false;

  constructor(
    private readonly callback: (entries: { isIntersecting: boolean }[]) => void,
    readonly options?: IntersectionObserverInit,
  ) {
    FakeObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.target = target;
  }

  disconnect(): void {
    this.disconnected = true;
  }

  /** The browser's report of where the observed element is. */
  report(isIntersecting: boolean): void {
    this.callback([{ isIntersecting }]);
  }
}

@Component({
  imports: [ScrollPagination],
  template: `
    <div id="panel" [style.overflow-y]="panelScrolls() ? 'auto' : null">
      <app-scroll-pagination
        [hasMore]="hasMore()"
        [loading]="loading()"
        [error]="error()"
        [ahead]="ahead()"
        (loadMore)="asked.update((n) => n + 1)"
      />
    </div>
  `,
})
class HostComponent {
  // Signals, not plain fields: the app is zoneless, so a plain mutation would
  // never mark the view dirty and the rerender assertions would read stale DOM.
  readonly hasMore = signal(true);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly asked = signal(0);
  /** Null: the component's own default. */
  readonly ahead = signal<string | null>(null);
  /** The list sits in a panel with its own scrollbar, rather than scrolling with the window. */
  readonly panelScrolls = signal(false);
}

describe('ScrollPagination', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  const el = () => fixture.nativeElement as HTMLElement;
  const text = () => (el().textContent ?? '').replace(/\s+/g, ' ').trim();
  const button = () => el().querySelector<HTMLButtonElement>('button');
  /** The observer now watching the foot, if any. */
  const watching = () => FakeObserver.instances.filter((o) => !o.disconnected);

  async function create(withObserver = true, panelScrolls = false): Promise<void> {
    FakeObserver.instances = [];
    const view = window as unknown as { IntersectionObserver?: unknown };
    if (withObserver) view.IntersectionObserver = FakeObserver;
    else delete view.IntersectionObserver;

    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [provideTranslateTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    host.panelScrolls.set(panelScrolls);
    await fixture.whenStable();
  }

  afterEach(() => {
    delete (window as unknown as { IntersectionObserver?: unknown }).IntersectionObserver;
  });

  it('should ask for the next batch when its foot comes into view, ahead of the end', async () => {
    await create();

    expect(watching()).toHaveLength(1);
    expect(watching()[0].target).toBe(el().querySelector('app-scroll-pagination > div'));
    // A whole screen below the visible part, at least 800 px: the batch is
    // there before the person is. jsdom's window is 768 px tall.
    expect(watching()[0].options?.rootMargin).toBe('0px 0px 800px 0px');
    // Nothing around it scrolls by itself: the window does.
    expect(watching()[0].options?.root).toBeNull();

    watching()[0].report(false);
    expect(host.asked()).toBe(0);

    watching()[0].report(true);
    expect(host.asked()).toBe(1);
  });

  it('should look one screen ahead when the screen is taller than the least look-ahead', async () => {
    const tall = vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(1400);
    await create();

    expect(watching()[0].options?.rootMargin).toBe('0px 0px 1400px 0px');
    tall.mockRestore();
  });

  it('should look as far ahead as the caller asks', async () => {
    await create();

    host.ahead.set('200px');
    await fixture.whenStable();

    expect(watching()).toHaveLength(1);
    expect(watching()[0].options?.rootMargin).toBe('0px 0px 200px 0px');
  });

  it('should measure against the panel that scrolls the list, when it is in one', async () => {
    await create(true, true);

    expect(watching()[0].options?.root).toBe(el().querySelector('#panel'));

    watching()[0].report(true);
    expect(host.asked()).toBe(1);
  });

  it('should not watch while a batch is loading, and say that it is', async () => {
    await create();

    host.loading.set(true);
    await fixture.whenStable();

    expect(watching()).toHaveLength(0);
    expect(el().querySelector('[role="status"]')?.textContent).toContain('Loading more…');
    expect(button()).toBeNull();
  });

  it('should look again after each batch, so one too short to fill the window is followed by the next', async () => {
    await create();
    const first = watching()[0];

    host.loading.set(true);
    await fixture.whenStable();
    host.loading.set(false);
    await fixture.whenStable();

    // A fresh observer: the first one would never report a foot that stayed in view.
    expect(watching()).toHaveLength(1);
    expect(watching()[0]).not.toBe(first);

    watching()[0].report(true);
    expect(host.asked()).toBe(1);
  });

  it('should stop asking by itself after a failure, and offer to try again', async () => {
    await create();

    host.error.set('Something went wrong. Please try again.');
    await fixture.whenStable();

    expect(watching()).toHaveLength(0);
    expect(el().querySelector('[role="alert"]')?.textContent).toContain('Something went wrong.');
    expect(button()?.textContent).toContain('Try again');

    button()!.click();
    expect(host.asked()).toBe(1);
  });

  it('should render nothing and take no room once everything is loaded', async () => {
    await create();

    host.hasMore.set(false);
    await fixture.whenStable();

    expect(text()).toBe('');
    expect(watching()).toHaveLength(0);
    expect(el().querySelector('app-scroll-pagination')?.classList.contains('hidden')).toBe(true);
  });

  it('should still load from its button in a browser without IntersectionObserver', async () => {
    await create(false);

    expect(FakeObserver.instances).toHaveLength(0);
    expect(button()?.textContent).toContain('Load more');

    button()!.click();
    expect(host.asked()).toBe(1);
  });
});
