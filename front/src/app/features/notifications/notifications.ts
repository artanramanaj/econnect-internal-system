import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { EMPTY, Subject, catchError, finalize, map, switchMap } from 'rxjs';
import { AppNotification, NotificationsResponse } from '../../core/models/notification.model';
import { ApiError } from '../../core/models/user.model';
import { AuthService } from '../../core/services/auth.service';
import { LanguageService } from '../../core/services/language.service';
import { NotificationService } from '../../core/services/notification.service';
import { ToastService } from '../../core/services/toast.service';
import { ErrorMessage } from '../../shared/components/error-message/error-message';
import { ScrollPagination } from '../../shared/components/scroll-pagination/scroll-pagination';

/** Which notifications a request is for: the newest, or the ones after the last row loaded. */
type Batch = 'top' | 'more';

/**
 * Where a notification leads: the quote it is about, or the Users screen for
 * an account waiting to be activated. A manual one leads nowhere.
 */
export function notificationLink(notification: AppNotification): unknown[] | null {
  if (notification.quoteId !== null) return ['/quotes', notification.quoteId];
  if (notification.type === 'USER_REGISTERED') return ['/users'];
  return null;
}

/**
 * The signed-in person's notifications, newest first, loaded a batch at a
 * time as the page is scrolled (no page numbers: the list moves while it is
 * read). One that arrives while the page is open is put on top without a
 * reload (the live stream is owned by NotificationService). Opening one marks
 * it read and goes to what it is about.
 */
@Component({
  selector: 'app-notifications',
  imports: [RouterLink, TranslatePipe, ErrorMessage, ScrollPagination],
  templateUrl: './notifications.html',
  styleUrl: '../../shared/styles/type-scale.css',
})
export class Notifications {
  private notificationService = inject(NotificationService);
  private auth = inject(AuthService);
  private language = inject(LanguageService);
  private translate = inject(TranslateService);
  private toasts = inject(ToastService);
  private router = inject(Router);

  /** What has been loaded so far, newest first; it grows as the page is scrolled. */
  readonly items = signal<AppNotification[]>([]);
  /** Older ones are left on the server. */
  readonly hasMore = signal(false);
  readonly loading = signal(false);
  /** A failure of the first batch: shown above the list. */
  readonly error = signal<string | null>(null);
  /** A failure of a later batch: shown where the person is, at the end of the list. */
  readonly moreError = signal<string | null>(null);

  /** The "Unread" view. */
  readonly unreadOnly = signal(false);
  /** Everything unread, loaded or not: the same number as the sidebar's. */
  readonly unread = this.notificationService.unread;

  /** The "Send notification" button, for admins and super admins. */
  readonly canSend = computed(() => this.auth.hasPermission('notification.send'));

  /**
   * A batch to load: the newest ones ('top') or the ones after the last row on
   * screen ('more'). switchMap drops the answer of an earlier request.
   */
  private readonly loads = new Subject<Batch>();

  constructor() {
    this.loads
      .pipe(
        switchMap((batch) => {
          this.loading.set(true);
          this.error.set(null);
          this.moreError.set(null);
          const before = batch === 'more' ? (this.items().at(-1)?.id ?? null) : null;
          return this.notificationService.list(before, this.unreadOnly()).pipe(
            map((res) => ({ batch, res })),
            finalize(() => this.loading.set(false)),
            catchError((err: HttpErrorResponse) => {
              if (batch === 'more') this.moreError.set(this.messageOf(err));
              else this.showError(err);
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe(({ batch, res }) => {
        if (batch === 'more') this.append(res);
        else this.takeNewest(res);
      });

    this.notificationService.arrivals
      .pipe(takeUntilDestroyed())
      .subscribe((notification) => this.onArrival(notification));

    // The stream was down for a moment: what arrived meanwhile was not
    // announced, so the newest batch is read again.
    this.notificationService.resyncs
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.loads.next('top'));

    this.loads.next('top');
  }

  showAll(): void {
    this.setUnreadOnly(false);
  }

  showUnread(): void {
    this.setUnreadOnly(true);
  }

  /** The end of the list came into view (or "Load more" / "Try again" was pressed). */
  loadMore(): void {
    if (this.loading() || !this.hasMore()) return;
    this.loads.next('more');
  }

  /** Marks it read and goes to what it is about. */
  open(notification: AppNotification): void {
    if (!notification.readAt) {
      // Shown as read at once; put back if the server did not take it.
      this.setRead(notification.id, new Date().toISOString());
      this.notificationService.markRead(notification.id).subscribe({
        error: (err: HttpErrorResponse) => {
          this.setRead(notification.id, null);
          this.showError(err);
        },
      });
    }

    const link = notificationLink(notification);
    if (link) void this.router.navigate(link);
  }

  markAllRead(): void {
    this.notificationService.markAllRead().subscribe({
      next: (res) => {
        this.toasts.success(res.message);
        if (this.unreadOnly()) {
          // Nothing is unread any more: the view empties.
          this.restart();
        } else {
          const now = new Date().toISOString();
          this.items.update((list) => list.map((item) => ({ ...item, readAt: item.readAt ?? now })));
        }
      },
      error: (err: HttpErrorResponse) => this.showError(err),
    });
  }

  hasLink(notification: AppNotification): boolean {
    return notificationLink(notification) !== null;
  }

  /** Called from the template, so it re-renders in the new language on a switch. */
  when(iso: string): string {
    return new Date(iso).toLocaleString(this.language.locale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }

  private setUnreadOnly(unreadOnly: boolean): void {
    if (this.unreadOnly() === unreadOnly) return;
    this.unreadOnly.set(unreadOnly);
    this.restart();
  }

  /** A different list (the other view): what is on screen goes, and it starts from the newest. */
  private restart(): void {
    this.items.set([]);
    this.hasMore.set(false);
    this.loads.next('top');
  }

  /** The batch after the last row on screen. */
  private append(res: NotificationsResponse): void {
    this.items.update((list) => [...list, ...res.notifications]);
    this.hasMore.set(res.hasMore);
  }

  /**
   * The newest batch: the first one, or the same one read again after the
   * stream was down. Read again, it must not throw away what the person has
   * scrolled through, so the rows already loaded stay under it whenever they
   * carry on from it: when the batch reaches back to a row that is on screen.
   * If it does not (more than a batch arrived meanwhile), notifications would
   * be missing in between, and the list starts over from this batch.
   */
  private takeNewest(res: NotificationsResponse): void {
    const oldest = res.notifications.at(-1)?.id;
    const loaded = this.items();
    const carriesOn =
      res.hasMore && oldest !== undefined && loaded.some((item) => item.id >= oldest);

    if (carriesOn) {
      // `hasMore` stays as it was: it speaks of what follows the loaded rows.
      this.items.set([...res.notifications, ...loaded.filter((item) => item.id < oldest)]);
    } else {
      this.items.set(res.notifications);
      this.hasMore.set(res.hasMore);
    }
  }

  /** One that just arrived goes on top, wherever the person has scrolled to. */
  private onArrival(notification: AppNotification): void {
    this.items.update((list) => [
      notification,
      ...list.filter((item) => item.id !== notification.id),
    ]);
  }

  private setRead(id: number, readAt: string | null): void {
    this.items.update((list) => list.map((item) => (item.id === id ? { ...item, readAt } : item)));
  }

  private showError(err: HttpErrorResponse): void {
    this.error.set(this.messageOf(err));
  }

  private messageOf(err: HttpErrorResponse): string {
    const body = err.error as ApiError | undefined;
    return body?.message ?? this.translate.instant('common.somethingWentWrong');
  }
}
