import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/guards/auth.guard';
import { permissionGuard } from './core/guards/permission.guard';

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/login/login').then((m) => m.Login),
  },
  {
    path: 'register',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/register/register').then((m) => m.Register),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./layouts/main-layout/main-layout').then((m) => m.MainLayout),
    children: [
      {
        path: 'dashboard',
        loadComponent: () => import('./features/dashboard/dashboard').then((m) => m.Dashboard),
      },
      {
        path: 'projects',
        canActivate: [permissionGuard('project.manage')],
        loadComponent: () => import('./features/projects/projects').then((m) => m.Projects),
      },
      {
        // Read-only: a project is created by accepting its quote.
        path: 'projects/:id',
        canActivate: [permissionGuard('project.manage')],
        loadComponent: () =>
          import('./features/projects/project-detail/project-detail').then((m) => m.ProjectDetail),
      },
      {
        path: 'products',
        canActivate: [permissionGuard('catalog.view', 'catalog.manage')],
        loadComponent: () => import('./features/products/products').then((m) => m.Products),
      },
      {
        // Clients: partner.manage edits, partner.view (sales) looks.
        path: 'partners',
        canActivate: [permissionGuard('partner.view', 'partner.manage')],
        loadComponent: () => import('./features/partners/partners').then((m) => m.Partners),
      },
      {
        path: 'quotes',
        canActivate: [permissionGuard('quote.manage', 'quote.accept', 'quote.approve')],
        loadComponent: () => import('./features/quotes/quotes').then((m) => m.Quotes),
      },
      {
        // Declared before 'quotes/:id', which would otherwise take "new" for an id.
        path: 'quotes/new',
        canActivate: [permissionGuard('quote.manage')],
        loadComponent: () =>
          import('./features/quotes/quote-editor/quote-editor').then((m) => m.QuoteEditor),
      },
      {
        path: 'quotes/:id',
        canActivate: [permissionGuard('quote.manage', 'quote.accept', 'quote.approve')],
        loadComponent: () =>
          import('./features/quotes/quote-editor/quote-editor').then((m) => m.QuoteEditor),
      },
      {
        path: 'team-allocations',
        loadComponent: () =>
          import('./features/team-allocations/team-allocations').then((m) => m.TeamAllocations),
      },
      {
        path: 'daily-cost-engine',
        loadComponent: () =>
          import('./features/daily-cost-engine/daily-cost-engine').then((m) => m.DailyCostEngine),
      },
      {
        path: 'bom',
        loadComponent: () =>
          import('./features/bill-of-materials/bill-of-materials').then((m) => m.BillOfMaterials),
      },
      {
        path: 'quote-reconciler',
        loadComponent: () =>
          import('./features/quote-reconciler/quote-reconciler').then((m) => m.QuoteReconciler),
      },
      {
        // A super admin edits (admin.settings); an admin only looks.
        path: 'settings',
        canActivate: [permissionGuard('admin.settings', 'admin.settings.view')],
        loadComponent: () =>
          import('./features/system-settings/system-settings').then((m) => m.SystemSettings),
      },
      {
        // No guard: everyone has notifications of their own.
        path: 'notifications',
        loadComponent: () =>
          import('./features/notifications/notifications').then((m) => m.Notifications),
      },
      {
        // Writing one to other people is for admins and super admins.
        path: 'notifications/send',
        canActivate: [permissionGuard('notification.send')],
        loadComponent: () =>
          import('./features/notifications/send-notification/send-notification').then(
            (m) => m.SendNotification,
          ),
      },
      {
        path: 'users',
        canActivate: [permissionGuard('admin.users', 'admin.users.non_admin')],
        loadComponent: () => import('./features/admin/users/users').then((m) => m.Users),
      },
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
    ],
  },
  { path: '**', redirectTo: '' },
];
