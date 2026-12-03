import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Subject } from 'rxjs';
import { vi } from 'vitest';
import { provideTranslateTesting } from '../../core/i18n/translate.testing';
import { AppNotification, NotificationsResponse } from '../../core/models/notification.model';
import { AuthService } from '../../core/services/auth.service';
import { NotificationService } from '../../core/services/notification.service';
import { ToastService } from '../../core/services/toast.service';
import { Notifications, notificationLink } from './notifications';

function item(overrides: Partial<AppNotification> = {}): AppNotification {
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

function response(notifications: AppNotification[], hasMore = false, unread = 0): NotificationsResponse {
  return { notifications, hasMore, unread };
}

describe('notificationLink', () => {
  it('should lead to the quote a notification is about', () => {
    expect(notificationLink(item())).toEqual(['/quotes', 12]);
  });

  it('should lead to Users for an account waiting to be activated', () => {
    expect(notificationLink(item({ type: 'USER_REGISTERED', quoteId: null }))).toEqual(['/users']);
  });

  it('should lead nowhere for a manual one', () => {
    expect(notificationLink(item({ type: 'MANUAL', quoteId: null }))).toBeNull();
  });
});

describe('Notifications', () => {
  let harness: RouterTestingHarness;
  let httpMock: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;
  /** What the live stream would deliver; the stream itself is the service's business. */
  let arrivals: Subject<AppNotification>;
  let resyncs: Subject<void>;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'notifications', component: Notifications }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTranslateTesting(),
      ],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    arrivals = new Subject<AppNotification>();
    resyncs = new Subject<void>();
    Object.defineProperty(TestBed.inject(NotificationService), 'arrivals', { value: arrivals });
    Object.defineProperty(TestBed.inject(NotificationService), 'resyncs', { value: resyncs });

    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/notifications', Notifications);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  });

  afterEach(() => httpMock.verify());

  const el = () => harness.routeNativeElement as HTMLElement;
  const text = (node: Element = el()) => (node.textContent ?? '').replace(/\s+/g, ' ').trim();
  const rows = () => Array.from(el().querySelectorAll('ul > li button'));
  const stable = () => harness.fixture.whenStable();
  const button = (label: string) =>
    Array.from(el().querySelectorAll('button')).find((b) => text(b).startsWith(label)) as HTMLButtonElement;
  const flushList = (body: NotificationsResponse, params: Record<string, string | null> = {}) =>
    httpMock
      .expectOne(
        (r) => r.url === '/api/notifications' && Object.entries(params).every(([k, v]) => r.params.get(k) === v),
      )
      .flush(body);

  it('should render an automatic notification from its type and params, signed by the system', async () => {
    flushList(response([item()], false, 1), { before: null, unread: null });
    await stable();

    expect(rows()).toHaveLength(1);
    const row = text(rows()[0]);
    expect(row).toContain('Quote EC-2026-0041 was rejected');
    expect(row).toContain('Arta Gashi sent it back to draft: Markup too low');
    expect(row).toContain('System');
    expect(row).toContain('Unread:');
  });

  it('should render a manual notification as typed, under the name of the admin who sent it', async () => {
    flushList(
      response([
        item({
          id: 8,
          type: 'MANUAL',
          params: null,
          title: 'Office closed on Friday',
          body: 'Back on Monday.\nUrgent matters: call the office.',
          sender: { name: 'Besa Hoxha' },
          quoteId: null,
          readAt: '2026-12-02T10:00:00.000Z',
        }),
      ]),
    );
    await stable();

    const row = text(rows()[0]);
    expect(row).toContain('Office closed on Friday');
    expect(row).toContain('Back on Monday. Urgent matters: call the office.');
    expect(row).toContain('Besa Hoxha');
    expect(row).not.toContain('System');
    expect(row).not.toContain('Unread:');
  });

  it('should mark an unread notification read and go to its quote when it is opened', async () => {
    flushList(response([item()], false, 1));
    await stable();

    (rows()[0] as HTMLButtonElement).click();
    httpMock.expectOne('/api/notifications/7/read').flush({ unread: 0 });
    await stable();

    expect(text(rows()[0])).not.toContain('Unread:');
    expect(navigate).toHaveBeenCalledWith(['/quotes', 12]);
  });

  it('should not ask to mark one read that already is', async () => {
    flushList(response([item({ readAt: '2026-12-02T10:00:00.000Z' })]));
    await stable();

    (rows()[0] as HTMLButtonElement).click();

    httpMock.expectNone('/api/notifications/7/read');
    expect(navigate).toHaveBeenCalledWith(['/quotes', 12]);
  });

  it('should show it unread again when the server did not take the read', async () => {
    flushList(response([item()], false, 1));
    await stable();

    (rows()[0] as HTMLButtonElement).click();
    httpMock
      .expectOne('/api/notifications/7/read')
      .flush({ message: 'Notification not found.' }, { status: 404, statusText: 'Not Found' });
    await stable();

    expect(text(rows()[0])).toContain('Unread:');
    expect(text()).toContain('Notification not found.');
  });

  it('should put a notification that arrives on top of the list', async () => {
    flushList(response([item()], false, 1));
    await stable();

    arrivals.next(item({ id: 9, type: 'QUOTE_APPROVED', params: { quoteNumber: 'EC-2026-0042', actorName: 'Arta Gashi' } }));
    await stable();

    expect(rows()).toHaveLength(2);
    expect(text(rows()[0])).toContain('Quote EC-2026-0042 was approved');
  });

  it('should read the list again when the stream comes back after a gap', async () => {
    flushList(response([item()], false, 1));
    await stable();

    // Created while the stream was down, so never announced.
    resyncs.next();
    flushList(response([item({ id: 9, type: 'QUOTE_APPROVED', params: { quoteNumber: 'EC-2026-0042', actorName: 'Arta Gashi' } }), item()], false, 2), { before: null });
    await stable();

    expect(rows()).toHaveLength(2);
    expect(text(rows()[0])).toContain('Quote EC-2026-0042 was approved');
  });

  it('should show only the unread ones, from the newest, when asked', async () => {
    flushList(response([item()], false, 1));
    await stable();

    button('Unread').click();
    flushList(response([]), { unread: '1', before: null });
    await stable();

    expect(text()).toContain('Nothing unread. You are up to date.');
  });

  it('should mark everything read at once and say so', async () => {
    flushList(response([item(), item({ id: 8 })], false, 2));
    await stable();
    expect(button('Mark all as read').disabled).toBe(false);

    button('Mark all as read').click();
    httpMock
      .expectOne('/api/notifications/read-all')
      .flush({ message: 'All notifications marked as read.', unread: 0 });
    await stable();

    expect(rows().every((row) => !text(row).includes('Unread:'))).toBe(true);
    expect(TestBed.inject(ToastService).current()).toEqual({
      text: 'All notifications marked as read.',
      type: 'success',
    });
    expect(button('Mark all as read').disabled).toBe(true);
  });

  it('should say so when there are none', async () => {
    flushList(response([]));
    await stable();

    expect(text()).toContain('You have no notifications yet.');
  });

  it('should offer "Send notification" only to someone who may send one', async () => {
    flushList(response([]));
    await stable();
    expect(el().querySelector('a[href="/notifications/send"]')).toBeNull();

    TestBed.inject(AuthService).me().subscribe();
    httpMock.expectOne('/api/auth/me').flush({
      user: { id: 1, username: 'besa', email: 'besa@example.com', status: 'ACTIVE', locale: 'sq', createdAt: '', lastLoginAt: null, roles: ['admin'], employee: null },
      permissions: [{ code: 'notification.send', scope: 'OWN' }],
    });
    await stable();

    expect(el().querySelector('a[href="/notifications/send"]')).not.toBeNull();
  });

  describe('scrolling', () => {
    // jsdom has no IntersectionObserver, so the end of the list is reached with
    // the button app-scroll-pagination keeps for that case.
    const approved = (id: number) =>
      item({ id, type: 'QUOTE_APPROVED', params: { quoteNumber: `EC-2026-${id}`, actorName: 'Arta Gashi' } });
    const numbers = () => rows().map((row) => /EC-2026-(\d+)/.exec(text(row))?.[1]);

    it('should load the ones older than the last row when the end is reached, and stop at the last batch', async () => {
      flushList(response([approved(9), approved(8)], true), { before: null });
      await stable();

      button('Load more').click();
      flushList(response([approved(7), approved(6)], false), { before: '8' });
      await stable();

      expect(numbers()).toEqual(['9', '8', '7', '6']);
      expect(button('Load more')).toBeUndefined();
    });

    it('should offer nothing to load when the first batch is everything', async () => {
      flushList(response([approved(9)], false));
      await stable();

      expect(button('Load more')).toBeUndefined();
    });

    it('should keep the cursor on the last row when one arrives on top meanwhile', async () => {
      flushList(response([approved(9), approved(8)], true));
      await stable();

      arrivals.next(approved(10));
      await stable();
      button('Load more').click();
      flushList(response([approved(7)], false), { before: '8' });
      await stable();

      expect(numbers()).toEqual(['10', '9', '8', '7']);
    });

    it('should say at the end of the list that a batch failed, keep the rows, and try the same batch again', async () => {
      flushList(response([approved(9), approved(8)], true));
      await stable();

      button('Load more').click();
      httpMock
        .expectOne((r) => r.url === '/api/notifications' && r.params.get('before') === '8')
        .flush({ message: 'Something broke.' }, { status: 500, statusText: 'Server Error' });
      await stable();

      expect(numbers()).toEqual(['9', '8']);
      expect(text(el().querySelector('app-scroll-pagination')!)).toContain('Something broke.');

      button('Try again').click();
      flushList(response([approved(7)], false), { before: '8' });
      await stable();

      expect(numbers()).toEqual(['9', '8', '7']);
      expect(text()).not.toContain('Something broke.');
    });

    it('should keep what was scrolled through when the stream comes back, under what arrived meanwhile', async () => {
      flushList(response([approved(9), approved(8)], true));
      await stable();
      button('Load more').click();
      flushList(response([approved(7), approved(6)], true), { before: '8' });
      await stable();

      resyncs.next();
      // The newest batch reaches back to a row that is on screen: nothing is missing in between.
      flushList(response([approved(10), approved(9)], true), { before: null });
      await stable();

      expect(numbers()).toEqual(['10', '9', '8', '7', '6']);
      // More is still left after the rows that were loaded.
      button('Load more').click();
      flushList(response([], false), { before: '6' });
    });

    it('should start over from the newest when more than a batch arrived while the stream was down', async () => {
      flushList(response([approved(9), approved(8)], true));
      await stable();

      resyncs.next();
      // Nothing on screen is in this batch: 10 to 18 would be missing under it.
      flushList(response([approved(20), approved(19)], true), { before: null });
      await stable();

      expect(numbers()).toEqual(['20', '19']);
      button('Load more').click();
      flushList(response([], false), { before: '19' });
    });

    it('should start from the newest again when the view changes', async () => {
      flushList(response([approved(9), approved(8)], true, 1));
      await stable();

      button('Unread').click();
      await stable();
      // The other view's rows are gone at once, not left under the new ones.
      expect(rows()).toHaveLength(0);
      flushList(response([approved(4)], false, 1), { unread: '1', before: null });
      await stable();

      expect(numbers()).toEqual(['4']);
    });
  });
});
