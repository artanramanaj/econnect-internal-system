import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { SettingsResponse, SettingsSaveResponse } from '../models/settings.model';

/**
 * System settings. Reading needs admin.settings or admin.settings.view;
 * saving needs admin.settings (a super admin). The server checks both.
 */
@Injectable({ providedIn: 'root' })
export class SettingsService {
  private http = inject(HttpClient);

  load(): Observable<SettingsResponse> {
    return this.http.get<SettingsResponse>('/api/settings');
  }

  /** Only the keys that changed: `{ "company.iban": "XK05 …" }`. */
  save(changes: Record<string, string>): Observable<SettingsSaveResponse> {
    return this.http.patch<SettingsSaveResponse>('/api/settings', changes);
  }
}
