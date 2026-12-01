import { PageMeta } from './pagination.model';
import { Person, QuotePartner } from './quote.model';

export type ProjectStatus =
  | 'PLANNING'
  | 'SCHEDULED'
  | 'IN_PROGRESS'
  | 'ON_HOLD'
  | 'COMPLETED'
  | 'CLOSED'
  | 'CANCELLED';

/** In lifecycle order; the list's status filter follows it. */
export const PROJECT_STATUSES: ProjectStatus[] = [
  'PLANNING',
  'SCHEDULED',
  'IN_PROGRESS',
  'ON_HOLD',
  'COMPLETED',
  'CLOSED',
  'CANCELLED',
];

/** A row of the projects list. A project is created by accepting its quote. */
export interface ProjectRow {
  id: number;
  /** "PRJ-2026-0001" */
  projectNumber: string;
  /** The quote's project name. */
  title: string;
  status: ProjectStatus;
  /** "2026-12-31" */
  contractDeadline: string;
  createdAt: string;
  partner: QuotePartner;
  manager: Person;
  quote: { id: number; quoteNumber: string };
}

export interface ProjectsResponse {
  projects: ProjectRow[];
  /** Per status plus "ALL", under the current search. */
  statusCounts: Record<string, number>;
  meta: PageMeta;
}

/** One row of the bill of materials: a product line of the accepted quote, copied. */
export interface BomLine {
  id: number;
  itemId: number | null;
  sku: string | null;
  description: string;
  unitCode: string;
  /** Decimal text: "12.0000". */
  qtyContracted: string;
  /** The two below are absent unless the user holds project.view_cost. */
  unitCost?: string;
  lineCost?: string;
}

export interface ProjectDetail extends ProjectRow {
  plannedStartDate: string | null;
  plannedEndDate: string | null;
  site: { id: number; name: string; address: string | null; city: string | null } | null;
  /** The quote version the client accepted. */
  acceptance: {
    revisionId: number;
    /** "1.1" */
    version: string;
    clientOrderRef: string | null;
    acceptedAt: string | null;
    acceptedBy: Person | null;
    /** Whether the PDF the client received is stored for that version. */
    hasPdf: boolean;
  };
  /** Cost budgets; absent — not null — unless the user holds project.view_cost. */
  equipmentBudget?: string;
  serviceBudget?: string;
  bom: BomLine[];
}

export interface ProjectDetailResponse {
  project: ProjectDetail;
  canViewCost: boolean;
}

/** What one load of the list asks for. */
export interface ProjectQuery {
  q?: string;
  status?: ProjectStatus | '';
  page: number;
}
