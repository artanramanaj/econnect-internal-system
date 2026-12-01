import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Decimal } from 'decimal.js';
import { finalize } from 'rxjs';
import { ProjectDetail as Project } from '../../../core/models/project.model';
import { ApiError } from '../../../core/models/user.model';
import { LanguageService } from '../../../core/services/language.service';
import { ProjectService } from '../../../core/services/project.service';
import { QuoteService } from '../../../core/services/quote.service';
import { ToastService } from '../../../core/services/toast.service';
import { ErrorMessage } from '../../../shared/components/error-message/error-message';
import { MoneyPipe } from '../../../shared/pipes/money.pipe';
import { PROJECT_STATUS_CLASSES, formatDay, isOverdue } from '../project-status';

/**
 * One project (/projects/:id), read-only: what the accepted quote made of it —
 * client, manager, deadline, the cost budgets and the bill of materials.
 * Budgets and unit costs arrive only for users with project.view_cost.
 */
@Component({
  selector: 'app-project-detail',
  imports: [RouterLink, TranslatePipe, ErrorMessage, MoneyPipe],
  templateUrl: './project-detail.html',
  styleUrls: ['../../../shared/styles/type-scale.css'],
})
export class ProjectDetail {
  private projectService = inject(ProjectService);
  private quoteService = inject(QuoteService);
  private language = inject(LanguageService);
  private translate = inject(TranslateService);
  private toasts = inject(ToastService);

  readonly project = signal<Project | null>(null);
  /** From the server: whether it sent budgets and unit costs at all. */
  readonly canViewCost = signal(false);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  readonly statusClasses = PROJECT_STATUS_CLASSES;

  /** Equipment + services, summed as decimals; null without cost access. */
  readonly totalBudget = computed(() => {
    const project = this.project();
    if (project?.equipmentBudget === undefined || project.serviceBudget === undefined) return null;
    return new Decimal(project.equipmentBudget).plus(project.serviceBudget).toFixed(2);
  });

  readonly overdue = computed(() => {
    const project = this.project();
    return project !== null && isOverdue(project);
  });

  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed())
      .subscribe((params) => this.load(Number(params.get('id'))));
  }

  private load(id: number): void {
    this.loading.set(true);
    this.error.set(null);
    this.projectService
      .getProject(id)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => {
          this.project.set(res.project);
          this.canViewCost.set(res.canViewCost);
        },
        error: (err: HttpErrorResponse) => {
          const body = err.error as ApiError | undefined;
          this.project.set(null);
          this.error.set(body?.message ?? this.translate.instant('common.somethingWentWrong'));
        },
      });
  }

  /** The PDF the client received for the accepted version. */
  openSentPdf(): void {
    const project = this.project();
    if (!project) return;
    this.quoteService.openRevisionPdf(project.quote.id, project.acceptance.revisionId).subscribe({
      error: () => this.toasts.error(this.translate.instant('quotes.pdf.failed')),
    });
  }

  clientName(project: Project): string {
    return project.partner.tradeName || project.partner.legalName;
  }

  /** Called from the template, so it re-renders in the new language on a switch. */
  day(day: string): string {
    return formatDay(day, this.language.locale());
  }

  when(iso: string): string {
    return new Date(iso).toLocaleString(this.language.locale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }

  /** "12.0000" as "12"; "305.5000" as "305.5" — a quantity, not money. */
  quantity(value: string): string {
    return new Decimal(value).toDecimalPlaces(4).toString();
  }
}
