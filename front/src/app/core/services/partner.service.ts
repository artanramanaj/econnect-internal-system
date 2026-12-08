import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import {
  CreatePartnerRequest,
  Partner,
  PartnerDetailResponse,
  PartnerListResponse,
  PartnerQuery,
  PartnerResponse,
  PartnersResponse,
  Site,
  UpdatePartnerRequest,
} from '../models/partner.model';

/** How many clients one dropdown load shows; the search narrows beyond that. */
export const PARTNER_PICK_SIZE = 100;

/** Rows per page on the Clients screen. */
export const PARTNER_PAGE_SIZE = 10;

/**
 * Partners: the quote screens' client dropdown, quick-create and sites, and
 * the Clients screen's list, edit, deactivate and delete. Stateless — each
 * screen holds what it loaded.
 */
@Injectable({ providedIn: 'root' })
export class PartnerService {
  private http = inject(HttpClient);

  /** Active customers by name, number, city or fiscal number. */
  search(q = ''): Observable<Partner[]> {
    let params = new HttpParams().set('pageSize', String(PARTNER_PICK_SIZE));
    if (q) params = params.set('q', q);
    return this.http
      .get<PartnersResponse>('/api/partners', { params })
      .pipe(map((res) => res.partners));
  }

  create(data: CreatePartnerRequest): Observable<PartnerResponse> {
    return this.http.post<PartnerResponse>('/api/partners', data);
  }

  /** One page of the Clients screen, any status. */
  list(query: PartnerQuery): Observable<PartnerListResponse> {
    let params = new HttpParams()
      .set('page', String(query.page ?? 1))
      .set('pageSize', String(query.pageSize ?? PARTNER_PAGE_SIZE))
      .set('status', query.status ?? 'active');
    if (query.q) params = params.set('q', query.q);
    return this.http.get<PartnerListResponse>('/api/partners', { params });
  }

  /** The screen's create: the server answers with the full row. */
  add(data: CreatePartnerRequest): Observable<PartnerDetailResponse> {
    return this.http.post<PartnerDetailResponse>('/api/partners', data);
  }

  update(id: number, data: UpdatePartnerRequest): Observable<PartnerDetailResponse> {
    return this.http.patch<PartnerDetailResponse>(`/api/partners/${id}`, data);
  }

  remove(id: number): Observable<{ message: string; id: number }> {
    return this.http.delete<{ message: string; id: number }>(`/api/partners/${id}`);
  }

  sites(partnerId: number): Observable<Site[]> {
    return this.http
      .get<{ sites: Site[] }>(`/api/partners/${partnerId}/sites`)
      .pipe(map((res) => res.sites));
  }
}
