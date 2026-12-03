import { DOCUMENT, Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, Observable, Subject, catchError, switchMap, tap } from 'rxjs';
import {
  AppNotification,
  NotificationsResponse,
  SendNotificationRequest,
  SendOptionsResponse,
  SentResponse,
  UnreadResponse,
} from '../models/notification.model';
import { ToastService } from './toast.service';

/** A page of the sent list. */
export const NOTIFICATION_PAGE_SIZE = 10;
/** How many notifications the inbox reads at a time as it is scrolled. */
export const NOTIFICATION_BATCH_SIZE = 20;

const API = '/api/notifications';

/** After a failed recovery: wait this long, doubling up to the cap. */
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 60_000;

/**
 * The signed-in person's notifications: the unread count the sidebar shows,
 * the calls of the two notification screens, and the live stream.
 *
 * The stream is Server-Sent Events on `/api/notifications/stream`: the server
 * pushes a notification down it the moment it is created. Three rules:
 *  - Only a visible tab holds a stream. A browser allows six connections per
 *    site, so a stream per background tab would freeze EMS for someone with
 *    several quotes open; a hidden tab closes its stream and comes back when
 *    shown.
 *  - The stream is never the only source. The unread count is read from the
 *    server whenever a stream opens and whenever a notification arrives, so
 *    whatever was created while nobody was listening is still counted.
 *  - The server ends a stream when the session token that opened it expires.
 *    The browser reconnects by itself; if the server then refuses (the cookie
 *    is gone), one ordinary request goes out, which lets authInterceptor renew
 *    the session — or send the person to the login page — before reopening.
 */
@Injectable({ providedIn: 'root' })
export class NotificationService {
  private http = inject(HttpClient);
  private toasts = inject(ToastService);
  private translate = inject(TranslateService);
  private document = inject(DOCUMENT);

  private readonly _unread = signal(0);
  /** How many notifications the person has not read. */
  readonly unread = this._unread.asReadonly();

  private readonly _arrivals = new Subject<AppNotification>();
  /** Each notification as it arrives on the stream. Nothing is replayed. */
  readonly arrivals = this._arrivals.asObservable();

  private readonly _resyncs = new Subject<void>();
  /**
   * The stream is back after a gap (a renewed session, a dropped connection, a
   * tab that was hidden). Whatever was created meanwhile was never announced,
   * so a list on screen should be read again.
   */
  readonly resyncs = this._resyncs.asObservable();

  /** Set between connect() and disconnect(): the shell is on screen. */
  private wanted = false;
  /** A stream has been open since connect(): the next opening follows a gap. */
  private openedBefore = false;
  private source: EventSource | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelay = RETRY_MIN_MS;

  /** One at a time, latest wins: a slow answer never overwrites a newer count. */
  private readonly countRequests = new Subject<void>();

  private readonly onVisibility = () => this.sync();

  constructor() {
    this.countRequests
      .pipe(
        switchMap(() =>
          // A failed read leaves the last known count; the next one corrects it.
          this.http.get<UnreadResponse>(`${API}/unread-count`).pipe(catchError(() => EMPTY)),
        ),
      )
      .subscribe((res) => this._unread.set(res.unread));
  }

  /* ---------- the live stream ---------- */

  /** Called when the signed-in shell appears. */
  connect(): void {
    if (this.wanted) return;
    this.wanted = true;
    this.document.addEventListener('visibilitychange', this.onVisibility);
    this.sync();
  }

  /** Called when the shell goes away (sign-out, session lost). */
  disconnect(): void {
    this.wanted = false;
    this.openedBefore = false;
    this.document.removeEventListener('visibilitychange', this.onVisibility);
    this.close();
    this._unread.set(0);
  }

  /** Opens the stream when it should be open and closes it when it should not. */
  private sync(): void {
    if (!this.wanted || this.document.visibilityState !== 'visible') {
      this.close();
      return;
    }
    // Already open, or already on its way back.
    if (this.source || this.retryTimer) return;
    this.open();
  }

  private open(): void {
    const Source = this.document.defaultView?.EventSource;
    // No EventSource (a very old browser): the count still loads, just not live.
    if (!Source) {
      this.countRequests.next();
      return;
    }

    const source = new Source(`${API}/stream`, { withCredentials: true });
    this.source = source;

    // Also after each reconnect the browser makes by itself: anything created
    // while the stream was down is in this count.
    source.onopen = () => {
      this.retryDelay = RETRY_MIN_MS;
      this.countRequests.next();
      if (this.openedBefore) this._resyncs.next();
      this.openedBefore = true;
    };

    source.addEventListener('notification', (event) => {
      this.onArrival(JSON.parse((event as MessageEvent<string>).data) as AppNotification);
    });
    // Read in another tab.
    source.addEventListener('unread', (event) => {
      this._unread.set((JSON.parse((event as MessageEvent<string>).data) as UnreadResponse).unread);
    });

    source.onerror = () => {
      // Still CONNECTING: a dropped connection, a restarted server or a stream
      // the server ended. The browser is already retrying.
      if (source.readyState !== Source.CLOSED) return;
      // CLOSED: the server refused, and the browser has given up.
      this.close();
      this.recover();
    };
  }

  private close(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.source?.close();
    this.source = null;
  }

  /**
   * The server refused the stream — nearly always because the session cookie
   * expired. An ordinary request goes through authInterceptor, which renews
   * the session (or sends the person to the login page, which ends the shell
   * and with it this service's work). Only then is the stream reopened.
   */
  private recover(): void {
    this.http.get<UnreadResponse>(`${API}/unread-count`).subscribe({
      next: (res) => {
        // Signed out while this was on its way: nothing to come back to.
        if (!this.wanted) return;
        this._unread.set(res.unread);
        this.sync();
      },
      error: () => this.retryLater(),
    });
  }

  private retryLater(): void {
    if (!this.wanted || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.sync();
    }, this.retryDelay);
    this.retryDelay = Math.min(this.retryDelay * 2, RETRY_MAX_MS);
  }

  private onArrival(notification: AppNotification): void {
    // Counted by the server rather than added up here: a notification that
    // commits while a stream is opening could otherwise be counted twice.
    this.countRequests.next();
    this._arrivals.next(notification);
    this.toasts.info(this.titleOf(notification));
  }

  /** The title in the current language; a manual one carries its own. */
  titleOf(notification: AppNotification): string {
    if (notification.type === 'MANUAL') return notification.title ?? '';
    return this.translate.instant(
      `notifications.types.${notification.type}.title`,
      notification.params ?? {},
    ) as string;
  }

  /* ---------- a person's own notifications ---------- */

  /**
   * A batch of the list, newest first: the ones older than `before` (the id of
   * the oldest already on screen), or the newest when it is null. A cursor
   * rather than a page number, because the list moves while it is read.
   */
  list(before: number | null, unreadOnly: boolean): Observable<NotificationsResponse> {
    let params = new HttpParams().set('limit', String(NOTIFICATION_BATCH_SIZE));
    if (before !== null) params = params.set('before', String(before));
    if (unreadOnly) params = params.set('unread', '1');

    return this.http
      .get<NotificationsResponse>(API, { params })
      .pipe(tap((res) => this._unread.set(res.unread)));
  }

  markRead(id: number): Observable<UnreadResponse> {
    return this.http
      .post<UnreadResponse>(`${API}/${id}/read`, {})
      .pipe(tap((res) => this._unread.set(res.unread)));
  }

  markAllRead(): Observable<UnreadResponse & { message: string }> {
    return this.http
      .post<UnreadResponse & { message: string }>(`${API}/read-all`, {})
      .pipe(tap((res) => this._unread.set(res.unread)));
  }

  /* ---------- sending one (notification.send) ---------- */

  sendOptions(): Observable<SendOptionsResponse> {
    return this.http.get<SendOptionsResponse>(`${API}/send-options`);
  }

  send(body: SendNotificationRequest): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(API, body);
  }

  sent(page: number): Observable<SentResponse> {
    const params = new HttpParams()
      .set('page', String(page))
      .set('pageSize', String(NOTIFICATION_PAGE_SIZE));
    return this.http.get<SentResponse>(`${API}/sent`, { params });
  }
}
