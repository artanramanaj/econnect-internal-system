import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  EMPTY,
  Subject,
  catchError,
  debounceTime,
  distinctUntilChanged,
  finalize,
  map,
  merge,
  switchMap,
} from 'rxjs';
import { EMPTY_PAGE, PageMeta } from '../../core/models/pagination.model';
import {
  PROJECT_STATUSES,
  ProjectQuery,
  ProjectRow,
  ProjectStatus,
} from '../../core/models/project.model';
import { ApiError } from '../../core/models/user.model';
import { LanguageService } from '../../core/services/language.service';
import { ProjectService } from '../../core/services/project.service';
import { ErrorMessage } from '../../shared/components/error-message/error-message';
import { Pagination } from '../../shared/components/pagination/pagination';
import { PROJECT_STATUS_CLASSES, formatDay, isOverdue } from './project-status';

/**
 * The projects list. Projects are not created here: accepting a quote creates
 * its project. A project manager sees only the projects they manage — the
 * server decides that.
 */
@Component({
  selector: 'app-projects',
  imports: [RouterLink, TranslatePipe, ErrorMessage, Pagination],
  templateUrl: './projects.html',
  styleUrls: ['./projects.css', '../../shared/styles/type-scale.css'],
})
export class Projects {
  private projectService = inject(ProjectService);
  private language = inject(LanguageService);
  private translate = inject(TranslateService);

  readonly projects = signal<ProjectRow[]>([]);
  readonly meta = signal<PageMeta>(EMPTY_PAGE);
  readonly statusCounts = signal<Record<string, number>>({});

  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  readonly searchTerm = signal('');
  readonly status = signal<ProjectStatus | ''>('');

  readonly statuses = PROJECT_STATUSES;
  readonly statusClasses = PROJECT_STATUS_CLASSES;

  private readonly searchInput = new Subject<string>();
  private readonly listLoads = new Subject<ProjectQuery>();

  constructor() {
    // One stream for every load, so switchMap drops the answer of an earlier
    // request when a later one starts (the same shape as the quotes list).
    merge(
      this.searchInput.pipe(
        debounceTime(300),
        distinctUntilChanged(),
        map(() => this.query({ page: 1 })),
      ),
      this.listLoads,
    )
      .pipe(
        switchMap((query) => {
          this.loading.set(true);
          this.error.set(null);
          return this.projectService.loadProjects(query).pipe(
            finalize(() => this.loading.set(false)),
            catchError((err: HttpErrorResponse) => {
              const body = err.error as ApiError | undefined;
              this.error.set(body?.message ?? this.translate.instant('common.somethingWentWrong'));
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((res) => {
        this.projects.set(res.projects);
        this.meta.set(res.meta);
        this.statusCounts.set(res.statusCounts);
      });

    this.listLoads.next(this.query({ page: 1 }));
  }

  onSearch(event: Event): void {
    const term = (event.target as HTMLInputElement).value.trim();
    this.searchTerm.set(term);
    this.searchInput.next(term);
  }

  onStatus(event: Event): void {
    this.status.set((event.target as HTMLSelectElement).value as ProjectStatus | '');
    this.listLoads.next(this.query({ page: 1 }));
  }

  onPage(page: number): void {
    this.listLoads.next(this.query({ page }));
  }

  count(status: ProjectStatus | ''): number {
    return this.statusCounts()[status || 'ALL'] ?? 0;
  }

  clientName(row: ProjectRow): string {
    return row.partner.tradeName || row.partner.legalName;
  }

  /** Called from the template, so it re-renders in the new language on a switch. */
  day(day: string): string {
    return formatDay(day, this.language.locale());
  }

  overdue(row: ProjectRow): boolean {
    return isOverdue(row);
  }

  /** Nothing matches a search or filter, as opposed to there being no projects at all. */
  filtered(): boolean {
    return this.searchTerm() !== '' || this.status() !== '';
  }

  private query(override: Partial<ProjectQuery> = {}): ProjectQuery {
    return {
      q: this.searchTerm() || undefined,
      status: this.status(),
      page: this.meta().page,
      ...override,
    };
  }
}
