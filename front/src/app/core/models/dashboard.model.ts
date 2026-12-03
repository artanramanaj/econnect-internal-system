import { QuoteStatus } from './quote.model';

/**
 * Whose quotes the figures count: everyone's (report.sales at ALL) or only the
 * ones the viewer wrote (at OWN). The server decides; this only words it.
 */
export type DashboardScope = 'ALL' | 'OWN';

/** Amounts are net (excl. VAT) and arrive as fixed decimal strings, never floats. */
export interface DashboardKpis {
  /** Quotes created this month, and last month for the comparison. */
  created: { count: number; previousCount: number };
  /** With the client now, whenever they were sent. `oldestDays` is null when none is. */
  awaitingAnswer: { total: string; count: number; oldestDays: number | null };
  /** Accepted this month. `winRatePct` ("38.8889") is null when nothing was decided. */
  accepted: { total: string; count: number; winRatePct: string | null };
  /** Absent — not null — unless the user holds quote.view_cost. Null with no cost to mark up. */
  averageMarkupPct?: string | null;
}

/** One month of "Quoted vs accepted". */
export interface DashboardMonth {
  /** "2026-12" */
  month: string;
  quoted: string;
  accepted: string;
}

export interface DashboardQuote {
  id: number;
  quoteNumber: string;
  /** The current revision: "1.2". */
  version: string | null;
  title: string;
  /** The client's trade name, else its legal name. */
  client: string;
  /** The day the quote is dated: "2026-12-20". */
  quoteDate: string;
  subtotal: string | null;
  status: QuoteStatus;
}

export interface DashboardProduct {
  itemId: number;
  sku: string;
  description: string;
  brand: string | null;
  category: string | null;
  unitCode: string;
  /** "18400.0000" */
  quantity: string;
  /** Net value sold: what the ranking goes by. */
  total: string;
}

export interface DashboardResponse {
  scope: DashboardScope;
  period: { month: string; quarter: number; year: number };
  kpis: DashboardKpis;
  /** The last six months, oldest first. */
  quotedVsAccepted: DashboardMonth[];
  /** Quotes created this month, per status. */
  byStatus: Record<string, number>;
  recentQuotes: DashboardQuote[];
  /** Absent unless the user may assign a project manager (quote.accept). */
  waitingForPm?: DashboardQuote[];
  topProducts: DashboardProduct[];
}
