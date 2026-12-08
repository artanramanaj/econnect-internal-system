import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateTesting } from '../../core/i18n/translate.testing';
import { Setting, SettingsResponse } from '../../core/models/settings.model';
import { ToastService } from '../../core/services/toast.service';
import { SystemSettings } from './system-settings';

const text = (key: string, value: string, max = 255, extra: Partial<Setting> = {}): Setting => ({
  key,
  group: 'company',
  type: 'text',
  value,
  max,
  updatedAt: null,
  updatedBy: null,
  ...extra,
});

/** What GET /api/settings answers, in the registry's order. */
function settings(overrides: Partial<Record<string, Partial<Setting>>> = {}): Setting[] {
  const list: Setting[] = [
    text('company.legalName', 'eConnect Sh.p.k.', 160, { required: true }),
    text('company.address', ''),
    text('company.city', 'Prishtinë', 100),
    text('company.fiscalNumber', '', 40),
    text('company.vatNumber', '', 40),
    text('company.phone', '', 50),
    text('company.email', '', 120),
    text('company.website', '', 120),
    text('company.bankName', '', 120),
    text('company.iban', 'XK05 1212 0123 4567 8906', 50),
    text('company.swift', '', 20),
    { ...text('quote.min_markup_pct', '10', 100), group: 'approval', type: 'percent', min: 0 },
    { ...text('quote.default_markup_pct', '20', 1000), group: 'quoteDefaults', type: 'percent', min: 0 },
    { ...text('quote.default_validity_days', '0', 365), group: 'quoteDefaults', type: 'integer', min: 0 },
    { ...text('quote.pdf_language', 'sq', 2), group: 'quoteDefaults', type: 'language' },
    { ...text('quote.terms_sq', '', 4000), group: 'quoteDefaults', type: 'multiline' },
    { ...text('quote.terms_en', '', 4000), group: 'quoteDefaults', type: 'multiline' },
  ];
  return list.map((s) => ({ ...s, ...overrides[s.key] }));
}

describe('SystemSettings', () => {
  let fixture: ComponentFixture<SystemSettings>;
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    // Dates in English, like the translations the spec serves.
    localStorage.setItem('econnect.language', 'en');
    await TestBed.configureTestingModule({
      imports: [SystemSettings],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateTesting()],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SystemSettings);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.clear();
  });

  const open = async (response: SettingsResponse = { settings: settings(), canEdit: true }) => {
    await fixture.whenStable();
    httpMock.expectOne('/api/settings').flush(response);
    await fixture.whenStable();
  };

  const page = () => fixture.nativeElement as HTMLElement;
  const field = <T extends HTMLElement = HTMLInputElement>(key: string) =>
    page().querySelector<T>(`#setting-${key.replace(/[._]/g, '-')}`)!;
  const button = (label: string) =>
    Array.from(page().querySelectorAll('button')).find((b) => b.textContent?.trim() === label)!;

  const type = async (key: string, value: string) => {
    const input = field(key);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
  };

  it('shows each setting in its card, with the value in force', async () => {
    await open();

    const headings = Array.from(page().querySelectorAll('h6')).map((h) => h.textContent?.trim());
    expect(headings).toEqual(['Company details', 'Approval', 'Quote defaults']);
    expect(field('company.legalName').value).toBe('eConnect Sh.p.k.');
    expect(field('company.iban').value).toBe('XK05 1212 0123 4567 8906');
    expect(field('quote.min_markup_pct').value).toBe('10');
    expect(field<HTMLSelectElement>('quote.pdf_language').value).toBe('sq');
    expect(field<HTMLTextAreaElement>('quote.terms_en').tagName).toBe('TEXTAREA');
    expect(page().textContent).not.toContain('Only a Super admin can change them');
  });

  it('shows the screen read-only, without buttons, to someone who may only view it', async () => {
    await open({ settings: settings(), canEdit: false });

    expect(page().textContent).toContain('Only a Super admin can change them');
    expect(field('company.iban').disabled).toBe(true);
    expect(field<HTMLSelectElement>('quote.pdf_language').disabled).toBe(true);
    expect(button('Save changes')).toBeUndefined();
  });

  it('sends only what changed, then shows what the server stored', async () => {
    await open();
    expect(button('Save changes').disabled).toBe(true);

    await type('company.swift', 'RBKOXKPR');
    await type('quote.min_markup_pct', '12,5');
    expect(page().textContent).toContain('Unsaved changes: 2');

    button('Save changes').click();
    const request = httpMock.expectOne('/api/settings');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ 'company.swift': 'RBKOXKPR', 'quote.min_markup_pct': '12,5' });

    request.flush({
      message: 'Settings saved.',
      canEdit: true,
      settings: settings({
        'company.swift': { value: 'RBKOXKPR', updatedAt: '2026-12-03T10:00:00Z', updatedBy: { id: 1, name: 'Artan Ramanaj' } },
        'quote.min_markup_pct': { value: '12.5', updatedAt: '2026-12-03T10:00:00Z', updatedBy: { id: 1, name: 'Artan Ramanaj' } },
      }),
    });
    await fixture.whenStable();

    expect(TestBed.inject(ToastService).current()).toEqual({ text: 'Settings saved.', type: 'success' });
    expect(field('quote.min_markup_pct').value).toBe('12.5');
    expect(button('Save changes').disabled).toBe(true);
    expect(page().textContent).not.toContain('Unsaved changes');
    expect(page().textContent).toContain('Last changed by Artan Ramanaj on 3 December 2026');
  });

  it('puts the loaded values back on discard', async () => {
    await open();
    await type('company.city', 'Prizren');

    button('Discard changes').click();
    await fixture.whenStable();

    expect(field('company.city').value).toBe('Prishtinë');
    expect(button('Save changes').disabled).toBe(true);
  });

  it('says what is wrong with a value, and sends nothing while it is', async () => {
    await open();

    await type('quote.default_validity_days', '400');
    expect(page().textContent).toContain('A whole number from 0 to 365');

    await type('quote.min_markup_pct', '10.123');
    expect(page().textContent).toContain('A number from 0 to 100, with at most 2 decimals');

    await type('company.legalName', '  ');
    expect(page().textContent).toContain('This field is required');

    button('Save changes').click();
    httpMock.expectNone('/api/settings');
  });

  it("shows the server's word on a field under that field", async () => {
    await open();
    await type('company.email', 'office@econnect-ks.com');

    button('Save changes').click();
    httpMock.expectOne('/api/settings').flush(
      {
        message: 'Please correct the highlighted fields.',
        issues: [{ field: 'company.email', message: 'Must be at most 120 characters' }],
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await fixture.whenStable();

    expect(page().textContent).toContain('Please correct the highlighted fields.');
    const emailField = field('company.email').closest('div')!;
    expect(emailField.textContent).toContain('Must be at most 120 characters');
  });
});
