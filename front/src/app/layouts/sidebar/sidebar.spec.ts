import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { vi } from 'vitest';
import { provideTranslateTesting } from '../../core/i18n/translate.testing';
import { AuthService } from '../../core/services/auth.service';
import { NotificationService } from '../../core/services/notification.service';
import { ToastService } from '../../core/services/toast.service';
import { Sidebar } from './sidebar';

describe('Sidebar', () => {
  let component: Sidebar;
  let fixture: ComponentFixture<Sidebar>;
  let httpMock: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;
  /**
   * The sidebar only opens and closes the notification stream and shows its
   * count; the stream itself is tested with NotificationService.
   */
  let notifications: {
    unread: ReturnType<typeof signal<number>>;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    notifications = { unread: signal(0), connect: vi.fn(), disconnect: vi.fn() };

    await TestBed.configureTestingModule({
      imports: [Sidebar],
      // Nav links need the router; AuthService injects HttpClient at construction.
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTranslateTesting(),
        { provide: NotificationService, useValue: notifications },
      ],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    // No routes are registered, so a real navigation would reject.
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(Sidebar);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  afterEach(() => {
    httpMock.verify();
  });

  const hrefs = () =>
    Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('a')).map((a) =>
      a.getAttribute('href'),
    );

  const toast = () => TestBed.inject(ToastService).current();

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should render a link for every route that needs no permission', () => {
    expect(hrefs()).toEqual([
      '/dashboard',
      '/team-allocations',
      '/daily-cost-engine',
      '/bom',
      '/quote-reconciler',
      '/notifications',
    ]);
  });

  describe('notifications', () => {
    const pill = () =>
      (fixture.nativeElement as HTMLElement).querySelector('a[href="/notifications"] span + span');

    it('should open the live stream while it is on screen and close it when it goes', () => {
      expect(notifications.connect).toHaveBeenCalledTimes(1);
      expect(notifications.disconnect).not.toHaveBeenCalled();

      fixture.destroy();

      expect(notifications.disconnect).toHaveBeenCalledTimes(1);
    });

    it('should show no count when nothing is unread', () => {
      expect(pill()).toBeNull();
    });

    it('should show the unread count on the link, and follow it as it changes', async () => {
      notifications.unread.set(3);
      await fixture.whenStable();

      expect(pill()?.textContent?.trim()).toBe('3');
      expect(pill()?.getAttribute('aria-label')).toBe('3 unread');

      notifications.unread.set(0);
      await fixture.whenStable();
      expect(pill()).toBeNull();
    });

    it('should cap the count at 99+', async () => {
      notifications.unread.set(120);
      await fixture.whenStable();

      expect(pill()?.textContent?.trim()).toBe('99+');
    });
  });

  it('should hide the users link without the admin permission', () => {
    // No session resolved, so permissions are empty and canManageUsers() is false.
    expect(component.canManageUsers()).toBe(false);
    expect(hrefs()).not.toContain('/users');
  });

  it('should hide the products link without a catalogue permission', () => {
    expect(component.canViewCatalog()).toBe(false);
    expect(hrefs()).not.toContain('/products');
  });

  it('should show the products link once the session grants catalog.view', async () => {
    // Nothing stored on this device, so signing in adopts the account's
    // language instead of saving a different one back (no PATCH to expect).
    localStorage.clear();
    TestBed.inject(AuthService).me().subscribe();
    httpMock.expectOne('/api/auth/me').flush({
      user: {
        id: 38,
        username: 'rexhep',
        email: 'rexhep@econnect-ks.com',
        status: 'ACTIVE',
        locale: 'sq',
        createdAt: '',
        lastLoginAt: null,
        roles: ['project_manager'],
        employee: null,
      },
      permissions: [{ code: 'catalog.view', scope: 'ALL' }],
    });
    await fixture.whenStable();

    expect(component.canViewCatalog()).toBe(true);
    expect(hrefs()).toContain('/products');
  });

  describe('links behind a permission', () => {
    const signIn = async (codes: string[]) => {
      localStorage.clear();
      TestBed.inject(AuthService).me().subscribe();
      httpMock.expectOne('/api/auth/me').flush({
        user: {
          id: 38,
          username: 'rexhep',
          email: 'rexhep@econnect-ks.com',
          status: 'ACTIVE',
          locale: 'sq',
          createdAt: '',
          lastLoginAt: null,
          roles: ['project_manager'],
          employee: null,
        },
        permissions: codes.map((code) => ({ code, scope: 'ALL' })),
      });
      await fixture.whenStable();
    };

    it('should be hidden without a quote permission', () => {
      expect(hrefs()).not.toContain('/quotes');
      expect(hrefs()).not.toContain('/quotes/new');
    });

    it('should show Quotes and New quote to someone who writes quotes', async () => {
      await signIn(['quote.manage']);

      // Right after the dashboard, as in the design.
      expect(hrefs().slice(0, 3)).toEqual(['/dashboard', '/quotes', '/quotes/new']);
    });

    it('should show only Quotes to someone who approves but does not write', async () => {
      await signIn(['quote.approve']);

      expect(hrefs()).toContain('/quotes');
      expect(hrefs()).not.toContain('/quotes/new');
    });

    it('should show System Settings to someone who may edit or only view them', async () => {
      expect(component.canViewSettings()).toBe(false);
      expect(hrefs()).not.toContain('/settings');

      await signIn(['admin.settings.view']);

      expect(component.canViewSettings()).toBe(true);
      expect(hrefs()).toContain('/settings');
    });

    it('should show Projects only to someone who manages projects', async () => {
      expect(hrefs()).not.toContain('/projects');

      await signIn(['project.manage']);

      expect(component.canViewProjects()).toBe(true);
      expect(hrefs()).toContain('/projects');
    });

    it('should show Clients to someone who may view or manage clients', async () => {
      expect(component.canViewPartners()).toBe(false);
      expect(hrefs()).not.toContain('/partners');

      await signIn(['partner.view']);

      expect(component.canViewPartners()).toBe(true);
      expect(hrefs()).toContain('/partners');
    });

    it('should not show Clients for the catalogue permissions alone', async () => {
      await signIn(['catalog.manage', 'quote.manage']);

      expect(hrefs()).not.toContain('/partners');
    });
  });

  it('should toast the server message and go to login after signing out', async () => {
    component.logout();
    httpMock.expectOne('/api/auth/logout').flush({ message: 'Signed out successfully' });
    await fixture.whenStable();

    expect(toast()).toEqual({ text: 'Signed out successfully', type: 'success' });
    expect(navigate).toHaveBeenCalledWith(['/login']);
  });

  it('should still go to login, without a toast, when sign-out fails', async () => {
    component.logout();
    httpMock
      .expectOne('/api/auth/logout')
      .flush({ message: 'nope' }, { status: 500, statusText: 'Server Error' });
    await fixture.whenStable();

    expect(toast()).toBeNull();
    expect(navigate).toHaveBeenCalledWith(['/login']);
  });
});
