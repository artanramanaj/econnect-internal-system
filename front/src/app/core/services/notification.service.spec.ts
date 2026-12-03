import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { vi } from 'vitest';
import { provideTranslateTesting } from '../i18n/translate.testing';
import { AppNotification } from '../models/notification.model';
import { NotificationService } from './notification.service';
import { ToastService } from './toast.service';

/**
 * Stands in for the browser's EventSource: jsdom has none. The test plays the
 * server — opening the stream, pushing events, dropping or refusing it.
 */
class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FakeEventSource[] = [];

  readyState = FakeEventSource.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  /** Closed by the service, as opposed to refused by the server. */
  closedByClient = false;
  private listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>();

  constructor(
    readonly url: string,
    readonly init?: EventSourceInit,
  ) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  close(): void {
    this.readyState = FakeEventSource.CLOSED;
    this.closedByClient = true;
  }

  /** The server accepted the stream. */
  accept(): void {
    this.readyState = FakeEventSource.OPEN;
    this.onopen?.();
  }

  /** The server pushed an event. */
  push(type: string, data: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data: JSON.stringify(data) } as MessageEvent<string>);
    }
  }

  /** The connection dropped; the browser is retrying by itself. */
  drop(): void {
    this.readyState = FakeEventSource.CONNECTING;
    this.onerror?.();
  }

  /** The server answered with an error (an expired session): the browser gives up. */
  refuse(): void {
    this.readyState = FakeEventSource.CLOSED;
    this.onerror?.();
  }
}

function notification(overrides: Partial<AppNotification> = {}): AppNotification {
  return {
    id: 7,
    type: 'QUOTE_REJECTED',
    params: { quoteNumber: 'EC-2026-0041', actorName: 'Arta Gashi', note: 'Markup too low' },
    title: null,
    body: null,
    sender: null,
    quoteId: 12,
    createdAt: '2026-12-02T09:00:00.000Z',
    readAt: null,
    ...overrides,
  };
}

describe('NotificationService', () => {
  let service: NotificationService;
  let httpMock: HttpTestingController;
  let visibility: DocumentVisibilityState;

  const COUNT = '/api/notifications/unread-count';
  const streams = () => FakeEventSource.instances;
  const stream = () => streams()[streams().length - 1]!;
  const toast = () => TestBed.inject(ToastService).current();
  const answerCount = (unread: number) => httpMock.expectOne(COUNT).flush({ unread });

  /** The tab is shown or hidden, as the browser would report it. */
  const setVisible = (visible: boolean) => {
    visibility = visible ? 'visible' : 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
  };

  beforeEach(() => {
    FakeEventSource.instances = [];
    (window as unknown as { EventSource: unknown }).EventSource = FakeEventSource;
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });

    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateTesting()],
    });
    service = TestBed.inject(NotificationService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    service.disconnect();
    httpMock.verify();
    vi.useRealTimers();
    delete (window as unknown as { EventSource?: unknown }).EventSource;
    // Back to jsdom's own getter on the prototype.
    delete (document as unknown as { visibilityState?: unknown }).visibilityState;
  });

  describe('the live stream', () => {
    it('should open one stream, with the session cookie, when the shell appears', () => {
      service.connect();
      service.connect();

      expect(streams()).toHaveLength(1);
      expect(stream().url).toBe('/api/notifications/stream');
      expect(stream().init).toEqual({ withCredentials: true });
    });

    it('should read the unread count once the stream is open', () => {
      service.connect();
      httpMock.expectNone(COUNT);

      stream().accept();
      answerCount(3);

      expect(service.unread()).toBe(3);
    });

    it('should announce a notification that arrives: a toast, the arrival, and a fresh count', () => {
      const arrived: AppNotification[] = [];
      service.arrivals.subscribe((n) => arrived.push(n));
      service.connect();
      stream().accept();
      answerCount(0);

      stream().push('notification', notification());

      expect(arrived.map((n) => n.id)).toEqual([7]);
      // The title is translated here, from the type and its params.
      expect(toast()).toEqual({ text: 'Quote EC-2026-0041 was rejected', type: 'info' });
      // Counted by the server, not added up locally.
      answerCount(1);
      expect(service.unread()).toBe(1);
    });

    it('should toast a manual notification with the title its sender typed', () => {
      service.connect();
      stream().accept();
      answerCount(0);

      stream().push(
        'notification',
        notification({ type: 'MANUAL', params: null, title: 'Server maintenance', body: 'Tonight at 22:00.', quoteId: null }),
      );

      expect(toast()).toEqual({ text: 'Server maintenance', type: 'info' });
      answerCount(1);
    });

    it('should take the count another tab reports after reading', () => {
      service.connect();
      stream().accept();
      answerCount(4);

      stream().push('unread', { unread: 2 });

      expect(service.unread()).toBe(2);
    });

    it('should keep the newest count when two answers come back out of order', () => {
      service.connect();
      stream().accept();
      const first = httpMock.expectOne(COUNT);

      // A second read starts before the first has answered: the first is dropped.
      stream().push('notification', notification());
      expect(first.cancelled).toBe(true);
      answerCount(5);

      expect(service.unread()).toBe(5);
    });

    it('should hold a stream only while the tab is visible', () => {
      service.connect();
      const first = stream();
      first.accept();
      answerCount(1);

      setVisible(false);
      expect(first.closedByClient).toBe(true);
      expect(streams()).toHaveLength(1);

      // Shown again: a new stream, and the count is read again on opening.
      setVisible(true);
      expect(streams()).toHaveLength(2);
      stream().accept();
      answerCount(6);
      expect(service.unread()).toBe(6);
    });

    it('should not open a stream for a tab that starts hidden', () => {
      visibility = 'hidden';
      service.connect();
      expect(streams()).toHaveLength(0);

      setVisible(true);
      expect(streams()).toHaveLength(1);
    });

    it('should leave a dropped connection to the browser, and read the count when it is back', () => {
      service.connect();
      stream().accept();
      answerCount(1);

      stream().drop();
      expect(streams()).toHaveLength(1);
      expect(stream().closedByClient).toBe(false);

      stream().accept();
      answerCount(2);
      expect(service.unread()).toBe(2);
    });

    it('should say when the stream is back after a gap, but not when it first opens', () => {
      let resyncs = 0;
      service.resyncs.subscribe(() => resyncs++);
      service.connect();
      stream().accept();
      answerCount(0);
      expect(resyncs).toBe(0);

      // Dropped and reconnected by the browser.
      stream().drop();
      stream().accept();
      answerCount(0);
      expect(resyncs).toBe(1);

      // Hidden and shown again.
      setVisible(false);
      setVisible(true);
      stream().accept();
      answerCount(0);
      expect(resyncs).toBe(2);
    });

    it('should renew the session with an ordinary request before reopening a refused stream', () => {
      service.connect();
      stream().accept();
      answerCount(1);

      // The session token expired: the server refuses the reconnect.
      stream().refuse();
      expect(streams()).toHaveLength(1);

      // This request is what authInterceptor renews the session on.
      answerCount(4);
      expect(service.unread()).toBe(4);
      expect(streams()).toHaveLength(2);
      expect(stream().closedByClient).toBe(false);
    });

    it('should try again later, waiting longer each time, when the server cannot be reached', () => {
      vi.useFakeTimers();
      service.connect();
      stream().refuse();
      httpMock.expectOne(COUNT).flush(null, { status: 503, statusText: 'Service Unavailable' });
      expect(streams()).toHaveLength(1);

      vi.advanceTimersByTime(1_999);
      expect(streams()).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(streams()).toHaveLength(2);

      // The second failure waits twice as long.
      stream().refuse();
      httpMock.expectOne(COUNT).flush(null, { status: 503, statusText: 'Service Unavailable' });
      vi.advanceTimersByTime(3_999);
      expect(streams()).toHaveLength(2);
      vi.advanceTimersByTime(1);
      expect(streams()).toHaveLength(3);
    });

    it('should close the stream and forget the count at sign-out', () => {
      service.connect();
      stream().accept();
      answerCount(3);

      service.disconnect();

      expect(stream().closedByClient).toBe(true);
      expect(service.unread()).toBe(0);
      // The tab coming back must not reopen it.
      setVisible(true);
      expect(streams()).toHaveLength(1);
    });
  });

  describe('reading', () => {
    it('should ask for the batch older than the cursor, unread only when asked, and take its count', () => {
      service.list(41, true).subscribe();

      const req = httpMock.expectOne((r) => r.url === '/api/notifications');
      expect(req.request.params.get('before')).toBe('41');
      expect(req.request.params.get('limit')).toBe('20');
      expect(req.request.params.get('unread')).toBe('1');
      req.flush({ notifications: [], hasMore: false, unread: 9 });

      expect(service.unread()).toBe(9);
    });

    it('should ask for the newest batch when there is no cursor', () => {
      service.list(null, false).subscribe();

      const req = httpMock.expectOne((r) => r.url === '/api/notifications');
      expect(req.request.params.has('before')).toBe(false);
      expect(req.request.params.has('unread')).toBe(false);
      req.flush({ notifications: [], hasMore: false, unread: 0 });
    });

    it('should take the count the server returns after marking one read', () => {
      service.markRead(7).subscribe();
      httpMock.expectOne('/api/notifications/7/read').flush({ unread: 2 });

      expect(service.unread()).toBe(2);
    });
  });
});
