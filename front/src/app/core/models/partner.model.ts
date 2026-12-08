import { PageMeta } from './pagination.model';

/**
 * A company EMS does business with — "client" in the UI when it is a customer.
 * One table with two flags on the server, since a client can also be a supplier.
 */
export interface Partner {
  id: number;
  /** Assigned by the server: "P-0001". */
  partnerNumber: string;
  legalName: string;
  tradeName: string | null;
  fiscalNumber: string | null;
  city: string | null;
  email: string | null;
  phone: string | null;
  paymentTerms: string | null;
  isCustomer: boolean;
  isSupplier: boolean;
}

/** Where the work happens: a partner's branch, warehouse or building. */
export interface Site {
  id: number;
  name: string;
  address: string | null;
  city: string | null;
}

export interface PartnersResponse {
  partners: Partner[];
  meta: PageMeta;
}

export interface PartnerResponse {
  message: string;
  partner: Partner;
}

/** Create, from the quote editor or the Clients screen. Only the legal name is required. */
export interface CreatePartnerRequest {
  legalName: string;
  tradeName?: string;
  businessNumber?: string;
  fiscalNumber?: string;
  vatNumber?: string;
  billingAddress?: string;
  city?: string;
  email?: string;
  phone?: string;
  paymentTerms?: string;
}

/** A client as the Clients screen sees it: every field, plus what refers to it. */
export interface PartnerDetail extends Partner {
  businessNumber: string | null;
  vatNumber: string | null;
  billingAddress: string | null;
  isActive: boolean;
  /** Optimistic lock: sent back with every edit. */
  version: number;
  /** A client on any quote or project cannot be deleted, only deactivated. */
  quoteCount: number;
  projectCount: number;
}

export type PartnerStatusFilter = 'active' | 'inactive' | 'all';

export interface PartnerQuery {
  q?: string;
  status?: PartnerStatusFilter;
  page?: number;
  pageSize?: number;
}

export interface PartnerListResponse {
  partners: PartnerDetail[];
  meta: PageMeta;
}

export interface PartnerDetailResponse {
  message: string;
  partner: PartnerDetail;
}

/** Edit on the Clients screen: null clears a field. `version` is required. */
export interface UpdatePartnerRequest {
  legalName?: string;
  tradeName?: string | null;
  businessNumber?: string | null;
  fiscalNumber?: string | null;
  vatNumber?: string | null;
  billingAddress?: string | null;
  city?: string | null;
  email?: string | null;
  phone?: string | null;
  paymentTerms?: string | null;
  isActive?: boolean;
  version: number;
}
