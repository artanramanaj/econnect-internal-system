import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import {
  AbstractControl,
  FormControl,
  FormRecord,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { finalize } from 'rxjs';
import { Setting, SettingGroup, SettingsResponse } from '../../core/models/settings.model';
import { ApiError } from '../../core/models/user.model';
import { LanguageService } from '../../core/services/language.service';
import { SettingsService } from '../../core/services/settings.service';
import { ToastService } from '../../core/services/toast.service';
import { ErrorMessage } from '../../shared/components/error-message/error-message';
import { notBlank, parseDecimal } from '../../shared/forms/decimal';

/** One field on the screen. The server says what it holds; this says where it goes and what it is called. */
interface FieldView {
  key: string;
  /** Translation keys. */
  label: string;
  hint?: string;
  /** What follows a number: "%" as is, anything else a translation key. */
  suffix?: string;
  /** Takes the card's full width. */
  wide?: boolean;
}

interface SectionView {
  group: SettingGroup;
  heading: string;
  description: string;
  /** Classes placing the card in the page's flex row. */
  width: string;
  /** Classes laying out its fields. */
  grid: string;
  fields: FieldView[];
}

const company = (field: string, hint?: string): FieldView => ({
  key: `company.${field}`,
  label: `settings.company.${field}`,
  ...(hint ? { hint } : {}),
});

/**
 * The screen's layout. A key the server does not send is skipped, so the
 * server's list (back/constants/settings.constants.ts) decides what exists.
 */
const SECTIONS: SectionView[] = [
  {
    group: 'company',
    heading: 'settings.company.heading',
    description: 'settings.company.description',
    width: 'basis-full min-w-0',
    grid: 'grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-3.5',
    fields: [
      { ...company('legalName'), wide: true },
      company('address'),
      company('city'),
      company('fiscalNumber'),
      company('vatNumber'),
      company('phone'),
      company('email'),
      company('website'),
      company('bankName'),
      company('iban'),
      company('swift', 'settings.company.swiftHint'),
    ],
  },
  {
    group: 'approval',
    heading: 'settings.approval.heading',
    description: 'settings.approval.description',
    width: 'flex-[1_1_280px] min-w-0',
    grid: 'grid grid-cols-1 gap-y-3.5',
    fields: [
      {
        key: 'quote.min_markup_pct',
        label: 'settings.approval.minMarkupPct',
        hint: 'settings.approval.minMarkupHint',
        suffix: '%',
      },
    ],
  },
  {
    group: 'quoteDefaults',
    heading: 'settings.quoteDefaults.heading',
    description: 'settings.quoteDefaults.description',
    width: 'flex-[2_1_520px] min-w-0',
    grid: 'grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-3.5',
    fields: [
      {
        key: 'quote.default_markup_pct',
        label: 'settings.quoteDefaults.markupPct',
        hint: 'settings.quoteDefaults.markupHint',
        suffix: '%',
      },
      {
        key: 'quote.default_validity_days',
        label: 'settings.quoteDefaults.validityDays',
        hint: 'settings.quoteDefaults.validityHint',
        suffix: 'settings.quoteDefaults.days',
      },
      {
        key: 'quote.pdf_language',
        label: 'settings.quoteDefaults.pdfLanguage',
        hint: 'settings.quoteDefaults.pdfLanguageHint',
      },
      { key: 'quote.terms_sq', label: 'settings.quoteDefaults.termsSq', wide: true },
      {
        key: 'quote.terms_en',
        label: 'settings.quoteDefaults.termsEn',
        hint: 'settings.quoteDefaults.termsHint',
        wide: true,
      },
    ],
  },
];

const PERCENT = /^\d+([.,]\d{1,2})?$/;
const WHOLE = /^\d+$/;

/** A number of this shape, from the setting's min to its max — as the server checks it. */
function inRange(setting: Setting, shape: RegExp): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const text = String(control.value ?? '').trim();
    if (!shape.test(text)) return { range: true };
    const value = parseDecimal(text);
    return value < (setting.min ?? 0) || value > setting.max ? { range: true } : null;
  };
}

function validatorsFor(setting: Setting): ValidatorFn[] {
  switch (setting.type) {
    case 'text':
      return [Validators.maxLength(setting.max), ...(setting.required ? [notBlank] : [])];
    case 'multiline':
      return [Validators.maxLength(setting.max)];
    case 'percent':
      return [inRange(setting, PERCENT)];
    case 'integer':
      return [inRange(setting, WHOLE)];
    case 'language':
      return [];
  }
}

/**
 * System Settings: eConnect's details for the quote PDF, the approval
 * threshold and what a new quote starts with.
 *
 * A super admin (admin.settings) edits; an admin (admin.settings.view) sees
 * the same screen read-only. The server says which (`canEdit`) and checks it
 * again on save. Only the values that changed are sent.
 */
@Component({
  selector: 'app-system-settings',
  imports: [ReactiveFormsModule, TranslatePipe, ErrorMessage],
  templateUrl: './system-settings.html',
  styleUrl: '../../shared/styles/type-scale.css',
})
export class SystemSettings {
  private settingsService = inject(SettingsService);
  private translate = inject(TranslateService);
  private language = inject(LanguageService);
  private toasts = inject(ToastService);

  protected readonly sections = SECTIONS;

  /** One control per setting key, added once the server has answered. */
  readonly form = new FormRecord<FormControl<string>>({});

  readonly settings = signal<Setting[]>([]);
  readonly canEdit = signal(false);
  readonly loading = signal(true);
  readonly loaded = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly errorDetails = signal<string[]>([]);
  /** The server's word on a field, by setting key, until the next save. */
  readonly serverIssues = signal<Record<string, string>>({});

  /** The values as loaded or last saved, to tell what changed. */
  private readonly initial = signal<Record<string, string>>({});
  /** The form's values as a signal (raw: a read-only form is disabled). */
  private readonly current = signal<Record<string, string>>({});

  private readonly byKey = computed(() => new Map(this.settings().map((s) => [s.key, s])));

  /** The keys whose value differs from the one in force. */
  readonly changedKeys = computed(() => {
    const initial = this.initial();
    const current = this.current();
    return Object.keys(initial).filter((key) => key in current && current[key] !== initial[key]);
  });

  /** Per section, who changed one of its settings last, and when; absent when nobody has on this screen. */
  readonly lastChanges = computed(() => {
    const locale = this.language.locale();
    const latest: Partial<Record<SettingGroup, Setting>> = {};
    for (const setting of this.settings()) {
      if (!setting.updatedAt || !setting.updatedBy) continue;
      const seen = latest[setting.group];
      if (!seen || setting.updatedAt > seen.updatedAt!) latest[setting.group] = setting;
    }
    const result: Partial<Record<SettingGroup, { name: string; date: string }>> = {};
    for (const [group, setting] of Object.entries(latest) as [SettingGroup, Setting][]) {
      result[group] = {
        name: setting.updatedBy!.name,
        date: new Date(setting.updatedAt!).toLocaleDateString(locale, {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        }),
      };
    }
    return result;
  });

  constructor() {
    this.form.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.current.set(this.form.getRawValue()));

    this.settingsService
      .load()
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(),
      )
      .subscribe({
        next: (res) => this.apply(res),
        error: (err: HttpErrorResponse) => this.showError(err),
      });
  }

  spec(key: string): Setting | undefined {
    return this.byKey().get(key);
  }

  control(key: string): FormControl<string> {
    return this.form.controls[key]!;
  }

  /** "company.iban" → "setting-company-iban": a key as an element id. */
  fieldId(key: string): string {
    return `setting-${key.replace(/[._]/g, '-')}`;
  }

  /** What is wrong with a field the user has been in, as a translation key and its params. */
  problem(key: string): { key: string; params?: Record<string, number> } | null {
    const control = this.form.controls[key];
    const setting = this.spec(key);
    if (!control || !setting || control.valid || !(control.dirty || control.touched)) return null;
    if (control.hasError('required')) return { key: 'settings.errors.required' };
    if (control.hasError('maxlength')) return { key: 'settings.errors.tooLong', params: { max: setting.max } };
    return {
      key: setting.type === 'percent' ? 'settings.errors.percent' : 'settings.errors.wholeNumber',
      params: { min: setting.min ?? 0, max: setting.max },
    };
  }

  save(): void {
    if (!this.canEdit() || this.saving()) return;
    this.form.markAllAsTouched();
    if (this.form.invalid) return;

    const values = this.form.getRawValue();
    const changes = Object.fromEntries(this.changedKeys().map((key) => [key, values[key]!]));
    if (Object.keys(changes).length === 0) return;

    this.saving.set(true);
    this.error.set(null);
    this.errorDetails.set([]);
    this.serverIssues.set({});
    this.settingsService
      .save(changes)
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: (res) => {
          this.apply(res);
          this.toasts.success(res.message);
        },
        error: (err: HttpErrorResponse) => this.showError(err),
      });
  }

  /** Back to the values in force. */
  discard(): void {
    this.form.reset(this.initial());
    this.error.set(null);
    this.errorDetails.set([]);
    this.serverIssues.set({});
  }

  /** The server's settings onto the screen: on load, and after every save. */
  private apply(res: SettingsResponse): void {
    for (const setting of res.settings) {
      const existing = this.form.controls[setting.key];
      if (existing) existing.setValidators(validatorsFor(setting));
      else {
        this.form.addControl(
          setting.key,
          new FormControl(setting.value, { nonNullable: true, validators: validatorsFor(setting) }),
          { emitEvent: false },
        );
      }
    }
    const values = Object.fromEntries(res.settings.map((s) => [s.key, s.value]));
    this.settings.set(res.settings);
    this.canEdit.set(res.canEdit);
    this.initial.set(values);
    this.form.reset(values);
    if (res.canEdit) this.form.enable();
    else this.form.disable();
    this.loaded.set(true);
  }

  private showError(err: HttpErrorResponse): void {
    const body = err.error as ApiError | undefined;
    this.error.set(body?.message ?? this.translate.instant('common.somethingWentWrong'));
    // An issue about a field on screen is shown under it; any other, in the banner.
    const onScreen: Record<string, string> = {};
    const elsewhere: string[] = [];
    for (const issue of body?.issues ?? []) {
      if (this.form.controls[issue.field]) onScreen[issue.field] = issue.message;
      else elsewhere.push(issue.message);
    }
    this.serverIssues.set(onScreen);
    this.errorDetails.set(elsewhere);
  }
}
