import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateTesting } from '../../../core/i18n/translate.testing';
import { DashboardProduct } from '../../../core/models/dashboard.model';
import { TopProducts } from './top-products';

const CABLE: DashboardProduct = {
  itemId: 12,
  sku: 'CAB-UTP6',
  description: 'UTP cable Cat6 LSZH',
  brand: 'NetLink',
  category: 'Cabling',
  unitCode: 'm',
  quantity: '18400.0000',
  total: '13110.00',
};

const BRACKET: DashboardProduct = {
  itemId: 30,
  sku: 'BRK-UNI',
  description: 'Universal bracket',
  brand: null,
  category: null,
  unitCode: 'pcs',
  quantity: '2.5000',
  total: '49.95',
};

@Component({
  imports: [TopProducts],
  template: `<app-top-products [products]="products()" [quarter]="quarter()" />`,
})
class HostComponent {
  // Signals, not plain fields: the app is zoneless.
  readonly products = signal<DashboardProduct[]>([CABLE, BRACKET]);
  readonly quarter = signal(4);
}

describe('TopProducts', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  beforeEach(async () => {
    // Start in English: the quantities are worded for the locale.
    localStorage.setItem('econnect.language', 'en');
    await TestBed.configureTestingModule({
      imports: [HostComponent],
      // LanguageService injects AuthService, which injects HttpClient at construction.
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    await fixture.whenStable();
  });

  afterEach(() => localStorage.clear());

  const el = () => fixture.nativeElement as HTMLElement;
  const text = () => el().textContent?.replace(/\s+/g, ' ') ?? '';
  const clean = (node: Element | null) => node?.textContent?.replace(/\s+/g, ' ').trim();
  /** Each row as its rank, its name, where it comes from and the quantity sold. */
  const rows = () =>
    [...el().querySelectorAll('li')].map((row) => [
      clean(row.querySelector('[aria-hidden]')),
      clean(row.querySelector('[title]')),
      clean(row.querySelector('small')),
      clean(row.querySelector('[data-quantity]')),
    ]);

  it('should name the quarter in the heading', async () => {
    expect(text()).toContain('Top products · Q4');

    host.quarter.set(1);
    await fixture.whenStable();
    expect(text()).toContain('Top products · Q1');
  });

  it('should rank the products in the order given, with the quantity sold and its unit', () => {
    expect(rows()).toEqual([
      ['1', 'UTP cable Cat6 LSZH', 'NetLink · Cabling', '18,400 Metres'],
      ['2', 'Universal bracket', 'BRK-UNI', '2.5 Pieces'],
    ]);
  });

  it('should fall back to the code only for a product with neither brand nor category', () => {
    expect(rows()[1]![2]).toBe('BRK-UNI');
    expect(text()).not.toContain('CAB-UTP6');
  });

  it('should say so when nothing sold', async () => {
    host.products.set([]);
    await fixture.whenStable();

    expect(text()).toContain('No products on accepted quotes this quarter yet.');
  });
});
