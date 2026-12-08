import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateTesting } from '../../../core/i18n/translate.testing';
import { PartnerDetail } from '../../../core/models/partner.model';
import { PartnerDrawer, PartnerFormValue } from './partner-drawer';

function partner(overrides: Partial<PartnerDetail> = {}): PartnerDetail {
  return {
    id: 4,
    partnerNumber: 'P-0004',
    legalName: 'Banka Kombëtare',
    tradeName: null,
    businessNumber: '810000000',
    fiscalNumber: '600123456',
    vatNumber: null,
    billingAddress: 'Rr. Agim Ramadani',
    city: 'Prishtinë',
    email: null,
    phone: null,
    paymentTerms: null,
    isCustomer: true,
    isSupplier: false,
    isActive: true,
    version: 1,
    quoteCount: 0,
    projectCount: 0,
    ...overrides,
  };
}

/** Signals on the host, so rebinding an input re-renders in a zoneless spec. */
@Component({
  imports: [PartnerDrawer],
  template: `<app-partner-drawer
    [partner]="partner()"
    [canManage]="canManage()"
    (save)="saved.push($event)"
    (setActive)="active.push($event)"
    (remove)="removed = removed + 1"
  />`,
})
class Host {
  readonly partner = signal<PartnerDetail | null>(partner());
  readonly canManage = signal(true);
  saved: PartnerFormValue[] = [];
  active: boolean[] = [];
  removed = 0;
}

describe('PartnerDrawer', () => {
  let fixture: ComponentFixture<Host>;
  let host: Host;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Host],
      providers: [provideTranslateTesting()],
    }).compileComponents();
    fixture = TestBed.createComponent(Host);
    host = fixture.componentInstance;
    await fixture.whenStable();
  });

  const el = () => fixture.nativeElement as HTMLElement;
  const input = (name: string) => el().querySelector(`#partner-${name}`) as HTMLInputElement;
  const buttonByText = (text: string) =>
    [...el().querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as
      | HTMLButtonElement
      | undefined;

  it('should fill the form from the client', () => {
    expect(input('legalName').value).toBe('Banka Kombëtare');
    expect(input('billingAddress').value).toBe('Rr. Agim Ramadani');
    expect(input('tradeName').value).toBe('');
    expect(el().textContent).toContain('P-0004');
  });

  it('should emit the trimmed values on save', async () => {
    input('city').value = '  Pejë  ';
    input('city').dispatchEvent(new Event('input'));
    buttonByText('Save changes')!.click();
    await fixture.whenStable();

    expect(host.saved).toHaveLength(1);
    expect(host.saved[0].city).toBe('Pejë');
    expect(host.saved[0].legalName).toBe('Banka Kombëtare');
  });

  it('should not save without a legal name', async () => {
    input('legalName').value = ' ';
    input('legalName').dispatchEvent(new Event('input'));
    buttonByText('Save changes')!.click();
    await fixture.whenStable();

    expect(host.saved).toHaveLength(0);
    expect(el().textContent).toContain('Name must be at least 2 characters');
  });

  it('should open empty, with an Add button, for a new client', async () => {
    host.partner.set(null);
    await fixture.whenStable();

    expect(input('legalName').value).toBe('');
    expect(el().textContent).toContain('New client');
    expect(buttonByText('Add client')).toBeDefined();
    // Nothing to deactivate or delete yet.
    expect(buttonByText('Delete client')).toBeUndefined();
  });

  it('should be read-only without partner.manage', async () => {
    host.canManage.set(false);
    await fixture.whenStable();

    expect(input('legalName').disabled).toBe(true);
    expect(buttonByText('Save changes')).toBeUndefined();
    expect(buttonByText('Delete client')).toBeUndefined();
    expect(el().textContent).toContain('You can view this client but not change it.');
  });

  it('should deactivate, and restore an inactive client', async () => {
    buttonByText('Deactivate')!.click();
    host.partner.set(partner({ isActive: false }));
    await fixture.whenStable();
    buttonByText('Restore')!.click();

    expect(host.active).toEqual([false, true]);
  });

  it('should disable Delete for a client on a project or quote', async () => {
    buttonByText('Delete client')!.click();
    expect(host.removed).toBe(1);

    host.partner.set(partner({ projectCount: 1, quoteCount: 1 }));
    await fixture.whenStable();

    expect(buttonByText('Delete client')!.disabled).toBe(true);
  });
});
