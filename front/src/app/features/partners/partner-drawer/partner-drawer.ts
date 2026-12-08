import { Component, computed, effect, inject, input, output } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { PartnerDetail } from '../../../core/models/partner.model';
import { ErrorMessage } from '../../../shared/components/error-message/error-message';
import { notBlank } from '../../../shared/forms/decimal';

/** The form's values, trimmed; '' is an empty field. */
export interface PartnerFormValue {
  legalName: string;
  tradeName: string;
  businessNumber: string;
  fiscalNumber: string;
  vatNumber: string;
  billingAddress: string;
  city: string;
  email: string;
  phone: string;
  paymentTerms: string;
}

type OptionalField = Exclude<keyof PartnerFormValue, 'legalName' | 'email'>;

/**
 * The optional text fields, in the order the drawer shows them. Limits match
 * the server's partners.schema.ts. `half` pairs two fields on one row.
 */
const OPTIONAL_FIELDS: ReadonlyArray<{ name: OptionalField; max: number; half?: boolean }> = [
  { name: 'tradeName', max: 160 },
  { name: 'businessNumber', max: 30, half: true },
  { name: 'fiscalNumber', max: 30, half: true },
  { name: 'vatNumber', max: 30, half: true },
  { name: 'city', max: 80, half: true },
  { name: 'billingAddress', max: 255 },
  { name: 'phone', max: 30, half: true },
];

@Component({
  selector: 'app-partner-drawer',
  imports: [ReactiveFormsModule, TranslatePipe, ErrorMessage],
  templateUrl: './partner-drawer.html',
  styleUrls: ['../../../shared/styles/type-scale.css'],
  // `contents` keeps the host out of the layout box model, so the inner
  // overlay keeps its own fixed positioning.
  host: { class: 'contents' },
})
export class PartnerDrawer {
  /** The client being looked at or edited; null opens the drawer on a new one. */
  readonly partner = input<PartnerDetail | null>(null);

  /** Without partner.manage the drawer is a read-only view. */
  readonly canManage = input(false);

  readonly saving = input(false);

  /** A failed write. Shown in here: a page banner would sit behind the backdrop. */
  readonly error = input<string | null>(null);

  /** The `issues[]` messages that came with it. */
  readonly issues = input<readonly string[]>([]);

  readonly close = output<void>();
  readonly save = output<PartnerFormValue>();
  /** true restores, false deactivates. */
  readonly setActive = output<boolean>();
  /** Asks the page to confirm and delete; it opens the modal. */
  readonly remove = output<void>();

  private fb = inject(FormBuilder);

  readonly optionalFields = OPTIONAL_FIELDS;

  readonly form = this.fb.nonNullable.group({
    legalName: ['', [notBlank, Validators.minLength(2), Validators.maxLength(160)]],
    tradeName: ['', Validators.maxLength(160)],
    businessNumber: ['', Validators.maxLength(30)],
    fiscalNumber: ['', Validators.maxLength(30)],
    vatNumber: ['', Validators.maxLength(30)],
    billingAddress: ['', Validators.maxLength(255)],
    city: ['', Validators.maxLength(80)],
    email: ['', [Validators.email, Validators.maxLength(120)]],
    phone: ['', Validators.maxLength(30)],
    paymentTerms: ['', Validators.maxLength(160)],
  });

  readonly isNew = computed(() => this.partner() === null);

  /** On a quote or a project: the database keeps it, so it can only be deactivated. */
  readonly inUse = computed(() => {
    const partner = this.partner();
    return !!partner && partner.quoteCount + partner.projectCount > 0;
  });

  constructor() {
    // Refills whenever the parent opens another client or swaps in the saved copy.
    effect(() => this.fill(this.partner()));
    effect(() => {
      if (this.canManage()) this.form.enable({ emitEvent: false });
      else this.form.disable({ emitEvent: false });
    });
  }

  private fill(partner: PartnerDetail | null): void {
    this.form.reset({
      legalName: partner?.legalName ?? '',
      tradeName: partner?.tradeName ?? '',
      businessNumber: partner?.businessNumber ?? '',
      fiscalNumber: partner?.fiscalNumber ?? '',
      vatNumber: partner?.vatNumber ?? '',
      billingAddress: partner?.billingAddress ?? '',
      city: partner?.city ?? '',
      email: partner?.email ?? '',
      phone: partner?.phone ?? '',
      paymentTerms: partner?.paymentTerms ?? '',
    });
  }

  /** Touched and wrong: when a field shows its message. */
  invalid(control: AbstractControl): boolean {
    return control.touched && control.invalid;
  }

  onSubmit(): void {
    if (!this.canManage()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const raw = this.form.getRawValue();
    const trimmed = Object.fromEntries(
      Object.entries(raw).map(([key, value]) => [key, value.trim()]),
    ) as unknown as PartnerFormValue;
    this.save.emit(trimmed);
  }
}
