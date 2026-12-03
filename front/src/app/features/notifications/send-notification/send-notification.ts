import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { EMPTY, Subject, catchError, finalize, switchMap } from 'rxjs';
import {
  NotificationAudience,
  NotificationRecipient,
  SendNotificationRequest,
  SentNotification,
} from '../../../core/models/notification.model';
import { EMPTY_PAGE, PageMeta } from '../../../core/models/pagination.model';
import { ApiError } from '../../../core/models/user.model';
import { AuthService } from '../../../core/services/auth.service';
import { LanguageService } from '../../../core/services/language.service';
import { NotificationService } from '../../../core/services/notification.service';
import { ToastService } from '../../../core/services/toast.service';
import { ErrorMessage } from '../../../shared/components/error-message/error-message';
import { Pagination } from '../../../shared/components/pagination/pagination';
import { RoleNamePipe } from '../../../shared/pipes/role-name.pipe';

/** The server trims before it measures, so spaces alone must not pass here either. */
function atLeastTwoCharacters(control: AbstractControl<string>): ValidationErrors | null {
  return control.value.trim().length >= 2 ? null : { tooShort: true };
}

/**
 * Where an admin or a super admin writes a notification, to every active user
 * or to chosen ones, and sees what was sent before and how many have read it.
 *
 * Recipients see a super admin's message as sent by "System" and an admin's
 * under the admin's name; the server decides which, and the form says so
 * before anything is sent.
 */
@Component({
  selector: 'app-send-notification',
  imports: [ReactiveFormsModule, RouterLink, TranslatePipe, RoleNamePipe, ErrorMessage, Pagination],
  templateUrl: './send-notification.html',
  styleUrl: '../../../shared/styles/type-scale.css',
})
export class SendNotification {
  private notificationService = inject(NotificationService);
  private auth = inject(AuthService);
  private language = inject(LanguageService);
  private translate = inject(TranslateService);
  private toasts = inject(ToastService);

  readonly form = inject(FormBuilder).nonNullable.group({
    title: ['', [atLeastTwoCharacters, Validators.maxLength(150)]],
    body: ['', [atLeastTwoCharacters, Validators.maxLength(2000)]],
  });

  /** Everyone who can receive one: every active account but the sender's. */
  readonly users = signal<NotificationRecipient[]>([]);
  /** How the message will be signed. Null until the server has said. */
  readonly fromSystem = signal<boolean | null>(null);

  readonly audience = signal<NotificationAudience>('ALL');
  // A signal rather than a FormArray: the list re-renders by itself when it changes.
  readonly selected = signal<ReadonlySet<number>>(new Set());
  readonly searchTerm = signal('');

  readonly sending = signal(false);
  readonly error = signal<string | null>(null);
  readonly errorDetails = signal<string[]>([]);

  readonly sent = signal<SentNotification[]>([]);
  readonly sentMeta = signal<PageMeta>(EMPTY_PAGE);
  readonly sentLoading = signal(false);

  readonly displayName = this.auth.displayName;

  /** notification.send at ALL (a super admin): the list shows what everyone sent, and who. */
  readonly seesAllSent = computed(
    () => this.auth.permissions().find((p) => p.code === 'notification.send')?.scope === 'ALL',
  );

  /** The people the search box leaves in the list. */
  readonly matches = computed(() => {
    const term = this.searchTerm().trim().toLowerCase();
    if (!term) return this.users();
    return this.users().filter(
      (user) => user.name.toLowerCase().includes(term) || user.username.toLowerCase().includes(term),
    );
  });

  /** How many people the notification would reach as the form stands. */
  readonly recipientCount = computed(() =>
    this.audience() === 'ALL' ? this.users().length : this.selected().size,
  );

  private readonly sentLoads = new Subject<number>();

  constructor() {
    this.notificationService
      .sendOptions()
      .pipe(takeUntilDestroyed())
      .subscribe({
        next: (res) => {
          this.users.set(res.users);
          this.fromSystem.set(res.fromSystem);
        },
        error: (err: HttpErrorResponse) => this.showError(err),
      });

    this.sentLoads
      .pipe(
        switchMap((page) => {
          this.sentLoading.set(true);
          return this.notificationService.sent(page).pipe(
            finalize(() => this.sentLoading.set(false)),
            catchError((err: HttpErrorResponse) => {
              this.showError(err);
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((res) => {
        this.sent.set(res.sent);
        this.sentMeta.set(res.meta);
      });

    this.sentLoads.next(1);
  }

  setAudience(audience: NotificationAudience): void {
    this.audience.set(audience);
  }

  onSearch(event: Event): void {
    this.searchTerm.set((event.target as HTMLInputElement).value);
  }

  toggle(userId: number): void {
    this.selected.update((current) => {
      const next = new Set(current);
      if (!next.delete(userId)) next.add(userId);
      return next;
    });
  }

  onSentPage(page: number): void {
    this.sentLoads.next(page);
  }

  send(): void {
    if (this.sending()) return;
    if (this.form.invalid || this.recipientCount() === 0) {
      this.form.markAllAsTouched();
      return;
    }

    const { title, body } = this.form.getRawValue();
    const request: SendNotificationRequest = {
      title: title.trim(),
      body: body.trim(),
      audience: this.audience(),
      ...(this.audience() === 'SELECTED' ? { userIds: [...this.selected()] } : {}),
    };

    this.sending.set(true);
    this.error.set(null);
    this.errorDetails.set([]);

    this.notificationService
      .send(request)
      .pipe(finalize(() => this.sending.set(false)))
      .subscribe({
        next: (res) => {
          this.toasts.success(res.message);
          this.form.reset();
          this.audience.set('ALL');
          this.selected.set(new Set());
          this.searchTerm.set('');
          this.sentLoads.next(1);
        },
        error: (err: HttpErrorResponse) => this.showError(err),
      });
  }

  /** Called from the template, so it re-renders in the new language on a switch. */
  when(iso: string): string {
    return new Date(iso).toLocaleString(this.language.locale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }

  private showError(err: HttpErrorResponse): void {
    const body = err.error as ApiError | undefined;
    this.error.set(body?.message ?? this.translate.instant('common.somethingWentWrong'));
    this.errorDetails.set(body?.issues?.map((issue) => issue.message) ?? []);
  }
}
