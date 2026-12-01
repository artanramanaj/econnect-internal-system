import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { ProjectDetailResponse, ProjectQuery, ProjectsResponse } from '../models/project.model';

export const PROJECT_PAGE_SIZE = 10;

/**
 * Reads for projects. There is no create here: a project is born when its
 * quote is accepted (QuoteService.changeStatus / createProject).
 */
@Injectable({ providedIn: 'root' })
export class ProjectService {
  private http = inject(HttpClient);

  loadProjects(query: ProjectQuery): Observable<ProjectsResponse> {
    let params = new HttpParams()
      .set('page', String(query.page))
      .set('pageSize', String(PROJECT_PAGE_SIZE));
    if (query.q) params = params.set('q', query.q);
    if (query.status) params = params.set('status', query.status);

    return this.http.get<ProjectsResponse>('/api/projects', { params });
  }

  /** The project with its acceptance, budgets (with project.view_cost) and bill of materials. */
  getProject(id: number): Observable<ProjectDetailResponse> {
    return this.http.get<ProjectDetailResponse>(`/api/projects/${id}`);
  }
}
