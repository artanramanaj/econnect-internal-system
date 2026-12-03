import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateTesting } from '../../../core/i18n/translate.testing';
import {
  NotificationRecipient,
  SentNotification,
} from '../../../core/models/notification.model';
import { PermissionScope } from '../../../core/models/user.model';
import { AuthService } from '../../../core/services/auth.service';
import { ToastService } from '../../../core/services/toast.service';
import { SendNotification } from './send-notification';

const USERS: NotificationRecipient[] = [
  { id: 2, name: 'Arta Gashi', username: 'arta', roles: ['admin'] },
  { id: 3, name: 'Driton Berisha', username: 'driton', roles: ['project_manager'] },
  { id: 4, name: 'Lum Krasniqi', username: 'lumi', roles: ['technician'] },
];

function sentRow(overrides: Partial<SentNotification> = {}): SentNotification {
  return {
    id: 5,
    title: 'Office closed on Friday',
    body: 'Back on Monday.',
    toAll: true,
    fromSystem: false,
    recipients: 23,
    read: 7,
    createdAt: '2026-12-02T09:00:00.000Z',
    ...overrides,
  };
}

describe('SendNotification', () => {
  let harness: RouterTestingHarness;
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'notifications/send', component: SendNotification }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTranslateTesting(),
      ],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/notifications/send', SendNotification);
  });

  afterEach(() => httpMock.verify());

  const el = () => harness.routeNativeElement as HTMLElement;
  const text = (node: Element = el()) => (node.textContent ?? '').replace(/\s+/g, ' ').trim();
  const stable = () => harness.fixture.whenStable();
  const submit = () => el().querySelector('button[type="submit"]') as HTMLButtonElement;
  const sentRows = () => Array.from(el().querySelectorAll('tbody tr'));
  const picker = () => Array.from(el().querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];

  /** Answers the two reads the screen makes when it opens. */
  const open = async (options: { fromSystem?: boolean; sent?: SentNotification[] } = {}) => {
    httpMock
      .expectOne('/api/notifications/send-options')
      .flush({ users: USERS, fromSystem: options.fromSystem ?? false });
    flushSent(options.sent ?? []);
    await stable();
  };

  const flushSent = (sent: SentNotification[]) =>
    httpMock
      .expectOne((r) => r.url === '/api/notifications/sent')
      .flush({ sent, meta: { page: 1, pageSize: 10, total: sent.length, totalPages: 1 } });

  const type = async (selector: string, value: string) => {
    const field = el().querySelector(selector) as HTMLInputElement | HTMLTextAreaElement;
    field.value = value;
    field.dispatchEvent(new Event('input'));
    await stable();
  };

  const write = async (title = 'Office closed on Friday', body = 'Back on Monday.') => {
    await type('#notification-title', title);
    await type('#notification-body', body);
  };

  const chooseSelected = async () => {
    (el().querySelectorAll('input[type="radio"]')[1] as HTMLInputElement).click();
    await stable();
  };

  const signIn = async (scope: PermissionScope) => {
    TestBed.inject(AuthService).me().subscribe();
    httpMock.expectOne('/api/auth/me').flush({
      user: {
        id: 1,
        username: 'besa',
        email: 'besa@example.com',
        status: 'ACTIVE',
        locale: 'sq',
        createdAt: '',
        lastLoginAt: null,
        roles: ['admin'],
        employee: { id: 1, firstName: 'Besa', lastName: 'Hoxha', position: null, positionId: null, phone: null },
      },
      permissions: [{ code: 'notification.send', scope }],
    });
    await stable();
  };

  it('should keep Send disabled until there is a title and a message', async () => {
    await open();
    expect(submit().disabled).toBe(true);

    await write();

    expect(submit().disabled).toBe(false);
    // Everyone by default, and the button says how many that is.
    expect(text(submit())).toBe('Send to 3 users');
  });

  it('should not take spaces for a title', async () => {
    await open();

    await write('   ', 'Back on Monday.');

    expect(submit().disabled).toBe(true);
  });

  it('should send to every user, then clear the form and reload what was sent', async () => {
    await open();
    await write('  Office closed on Friday ', 'Back on Monday.');

    submit().click();
    const req = httpMock.expectOne({ method: 'POST', url: '/api/notifications' });
    // Trimmed, and no list of people: the server addresses everyone.
    expect(req.request.body).toEqual({
      title: 'Office closed on Friday',
      body: 'Back on Monday.',
      audience: 'ALL',
    });
    req.flush({ message: 'Notification sent to 3 users.' });
    flushSent([sentRow({ recipients: 3, read: 0 })]);
    await stable();

    expect(TestBed.inject(ToastService).current()).toEqual({
      text: 'Notification sent to 3 users.',
      type: 'success',
    });
    expect((el().querySelector('#notification-title') as HTMLInputElement).value).toBe('');
    expect(submit().disabled).toBe(true);
    expect(text(sentRows()[0])).toContain('Office closed on Friday');
  });

  it('should send to the chosen users only', async () => {
    await open();
    await write();
    await chooseSelected();
    // Nobody chosen yet: nothing to send.
    expect(submit().disabled).toBe(true);

    picker()[0].click();
    picker()[2].click();
    await stable();
    expect(text()).toContain('2 selected');
    expect(text(submit())).toBe('Send to 2 users');

    submit().click();
    const req = httpMock.expectOne({ method: 'POST', url: '/api/notifications' });
    expect(req.request.body).toEqual({
      title: 'Office closed on Friday',
      body: 'Back on Monday.',
      audience: 'SELECTED',
      userIds: [2, 4],
    });
    req.flush({ message: 'Notification sent to 2 users.' });
    flushSent([]);
  });

  it('should take a person out again when they are unticked', async () => {
    await open();
    await write();
    await chooseSelected();

    picker()[1].click();
    await stable();
    expect(text(submit())).toBe('Send to 1 user');

    picker()[1].click();
    await stable();
    expect(submit().disabled).toBe(true);
  });

  it('should narrow the list of users by name or username, keeping who was ticked', async () => {
    await open();
    await chooseSelected();
    picker()[0].click();
    await stable();

    await type('input[type="search"]', 'lumi');

    expect(picker()).toHaveLength(1);
    expect(text(el().querySelector('ul')!)).toContain('Lum Krasniqi');
    expect(text(el().querySelector('ul')!)).toContain('Technician');
    expect(text()).toContain('1 selected');

    await type('input[type="search"]', 'nobody');
    expect(text()).toContain('No user matches.');
  });

  it('should say a super admin’s message goes out as System', async () => {
    await open({ fromSystem: true });

    expect(text(el().querySelector('[data-signed-as]')!)).toBe('Recipients will see this as sent by System.');
  });

  it('should say an admin’s message goes out under their name', async () => {
    await open({ fromSystem: false });
    await signIn('OWN');

    expect(text(el().querySelector('[data-signed-as]')!)).toBe(
      'Recipients will see this as sent by Besa Hoxha.',
    );
  });

  it('should list what was sent, to whom, and how many have read it', async () => {
    await open({ sent: [sentRow(), sentRow({ id: 6, title: 'Stock count', toAll: false, recipients: 2, read: 2 })] });

    expect(sentRows()).toHaveLength(2);
    expect(text(sentRows()[0])).toContain('All users');
    expect(text(sentRows()[0])).toContain('7 / 23');
    expect(text(sentRows()[1])).toContain('2 users');
    expect(text(sentRows()[1])).toContain('2 / 2');
    // An admin sees only their own: no "Sent by" column.
    expect(text(el().querySelector('thead')!)).not.toContain('Sent by');
  });

  it('should show a super admin who sent each one, and which went out as System', async () => {
    await open({
      sent: [
        sentRow({ sentBy: 'Besa Hoxha' }),
        sentRow({ id: 6, fromSystem: true, sentBy: 'Ilir Morina' }),
      ],
    });
    await signIn('ALL');

    expect(text(el().querySelector('thead')!)).toContain('Sent by');
    expect(text(sentRows()[0])).toContain('Besa Hoxha');
    expect(text(sentRows()[0])).not.toContain('shown as System');
    expect(text(sentRows()[1])).toContain('Ilir Morina');
    expect(text(sentRows()[1])).toContain('shown as System');
  });

  it('should show why the server refused, and keep what was written', async () => {
    await open();
    await write();

    submit().click();
    httpMock.expectOne({ method: 'POST', url: '/api/notifications' }).flush(
      {
        message: 'Please correct the highlighted fields.',
        issues: [{ field: 'userIds', message: 'Choose at least one person' }],
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await stable();

    expect(text()).toContain('Please correct the highlighted fields.');
    expect(text()).toContain('Choose at least one person');
    expect((el().querySelector('#notification-title') as HTMLInputElement).value).toBe(
      'Office closed on Friday',
    );
    expect(submit().disabled).toBe(false);
  });
});
