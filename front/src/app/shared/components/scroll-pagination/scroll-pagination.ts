import { Component, DOCUMENT, ElementRef, effect, inject, input, output, viewChild } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * The least look-ahead, in pixels. A list in a short window is only a few
 * hundred pixels tall, and one screen of it is less than a single flick of the
 * wheel covers. 800 still does not load a second batch on arrival when a batch
 * of rows is taller than the area plus this (20 notifications are ~1,860 px).
 */
const MIN_AHEAD_PX = 800;

/**
 * The nearest ancestor that scrolls its own content, or null when it is the
 * window that scrolls. Stops below <body>: an overflow set there belongs to
 * the window.
 */
function scrollingAncestor(element: HTMLElement, view: Window): HTMLElement | null {
  const body = element.ownerDocument.body;
  for (let node = element.parentElement; node && node !== body; node = node.parentElement) {
    const overflow = view.getComputedStyle(node).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return node;
  }
  return null;
}

/**
 * The foot of a list that grows as it is scrolled. Put it right after the
 * rows, inside whatever scrolls them: when it comes near the bottom of that
 * scrolling area it asks for the next batch (`loadMore`), and the caller
 * appends what it gets.
 *
 * The scrolling area is found by itself: the nearest ancestor with its own
 * scrollbar (`overflow-y: auto` or `scroll`), or the window when there is none.
 *
 * The caller owns the data and tells this component three things:
 *  - `hasMore`: older rows are left. When false, nothing is rendered.
 *  - `loading`: a request is on its way. Nothing is asked for meanwhile.
 *  - `error`: the last batch failed. Asking by itself stops (it would retry in
 *    a loop for as long as the foot is on screen) and a "Try again" button
 *    shows under the message.
 *
 * A "Load more" button is always there as well: for the keyboard, and for a
 * browser without IntersectionObserver.
 */
@Component({
  selector: 'app-scroll-pagination',
  imports: [TranslatePipe],
  templateUrl: './scroll-pagination.html',
  // A block when there is more to load, and no box at all otherwise, so a
  // border or padding the caller puts on it disappears with it.
  host: { '[class.block]': 'hasMore()', '[class.hidden]': '!hasMore()' },
})
export class ScrollPagination {
  private document = inject(DOCUMENT);

  /** Older rows are left to load. */
  readonly hasMore = input.required<boolean>();

  /** A batch is being loaded. */
  readonly loading = input(false);

  /** Why the last batch failed, already translated; null when it did not. */
  readonly error = input<string | null>(null);

  /**
   * How far below the visible part of the scrolling area the foot may still be
   * when the next batch is asked for, as a CSS length (`'300px'`) or a
   * percentage of the area's own height. By default one whole screen of that
   * area, and never less than MIN_AHEAD_PX: the batch is then already there
   * when the person scrolls to it, rather than the list stopping at its last
   * row until it arrives.
   */
  readonly ahead = input<string | null>(null);

  /** The next batch is wanted. Never emitted while `loading`. */
  readonly loadMore = output<void>();

  private readonly foot = viewChild<ElementRef<HTMLElement>>('foot');

  constructor() {
    effect((onCleanup) => {
      const foot = this.foot()?.nativeElement;
      if (!foot || !this.hasMore() || this.loading() || this.error()) return;

      const view = this.document.defaultView;
      const Observer = view?.IntersectionObserver;
      if (!view || !Observer) return;

      // A new observer after every batch, on purpose: an observer reports when
      // an element comes into view, not that it is still there. If a batch was
      // too short to push the foot out of view, only a fresh observer (which
      // reports where the element is as soon as it starts) asks again.
      //
      // The margin only reaches past the edge of the observer's own root, so
      // the root has to be the area that scrolls.
      const root = scrollingAncestor(foot, view);
      // Measured each time a batch has come in, so a resized window counts
      // from the next batch on.
      const screen = root ? root.clientHeight : view.innerHeight;
      const ahead = this.ahead() ?? `${Math.max(screen, MIN_AHEAD_PX)}px`;

      const observer = new Observer(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) this.more();
        },
        { root, rootMargin: `0px 0px ${ahead} 0px` },
      );
      observer.observe(foot);
      onCleanup(() => observer.disconnect());
    });
  }

  /** From the observer and from the button. */
  more(): void {
    if (this.loading()) return;
    this.loadMore.emit();
  }
}
