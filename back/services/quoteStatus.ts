import type { ApprovalStatus, QuoteStatus } from "../generated/prisma/enums.js";

/*
 * The quote lifecycle in one place. Controllers and services ask this module;
 * none of them compares statuses on its own.
 *
 * Three ways to change a quote:
 *  - Save changes (edit in place) while DRAFT, PENDING_APPROVAL or
 *    READY_TO_SEND and the current revision is not locked. Re-runs the
 *    approval check.
 *  - A new version (1.0 -> 1.1) once the client has the offer: SENT, DECLINED
 *    or EXPIRED. Lands in DRAFT or PENDING_APPROVAL.
 *  - The status menu (MANUAL_TRANSITIONS), plus Approve / Reject for a quote
 *    waiting for approval.
 *
 *   DRAFT ──save below threshold, by someone who may not approve──▶ PENDING_APPROVAL
 *   DRAFT ──save below threshold, by an approver──▶ DRAFT (approved by the saver)
 *   PENDING_APPROVAL ──approve──▶ READY_TO_SEND     ──reject──▶ DRAFT
 *   DRAFT | READY_TO_SEND ──mark sent──▶ SENT (the revision is locked)
 *   SENT ──▶ ACCEPTED | DECLINED | EXPIRED
 *   SENT | DECLINED | EXPIRED ──new version──▶ DRAFT or PENDING_APPROVAL
 *   any open status ──▶ CANCELLED
 */
export const QUOTE_TRANSITIONS: Readonly<Record<QuoteStatus, readonly QuoteStatus[]>> = {
  DRAFT: ["PENDING_APPROVAL", "READY_TO_SEND", "SENT", "CANCELLED"],
  PENDING_APPROVAL: ["DRAFT", "READY_TO_SEND", "CANCELLED"],
  READY_TO_SEND: ["DRAFT", "PENDING_APPROVAL", "SENT", "CANCELLED"],
  SENT: ["DRAFT", "PENDING_APPROVAL", "ACCEPTED", "DECLINED", "EXPIRED", "CANCELLED"],
  ACCEPTED: [],
  DECLINED: ["DRAFT", "PENDING_APPROVAL"],
  EXPIRED: ["DRAFT", "PENDING_APPROVAL"],
  CANCELLED: [],
};

/** Staying in the same status is always allowed: it is not a transition. */
export function canTransition(from: QuoteStatus, to: QuoteStatus): boolean {
  return from === to || QUOTE_TRANSITIONS[from].includes(to);
}

/**
 * Statuses in which the current revision may be edited in place. Once the
 * quote is sent, its figures are what the client holds: the revision is
 * locked, and changes go into a new version.
 */
export const EDITABLE_STATUSES: readonly QuoteStatus[] = [
  "DRAFT",
  "PENDING_APPROVAL",
  "READY_TO_SEND",
];

export function canEditInPlace(status: QuoteStatus, isLocked: boolean): boolean {
  return !isLocked && EDITABLE_STATUSES.includes(status);
}

/** Statuses from which a new version (the next revision) may be saved. */
export const NEW_VERSION_STATUSES: readonly QuoteStatus[] = ["SENT", "DECLINED", "EXPIRED"];

export function canCreateVersion(status: QuoteStatus): boolean {
  return NEW_VERSION_STATUSES.includes(status);
}

/**
 * What a person may pick in the status menu, per status. Leaving
 * PENDING_APPROVAL any other way than cancelling goes through Approve /
 * Reject or an edit; DECLINED and EXPIRED move on only through a new version.
 * Every entry is also in QUOTE_TRANSITIONS.
 */
export const MANUAL_TRANSITIONS: Readonly<Record<QuoteStatus, readonly QuoteStatus[]>> = {
  DRAFT: ["READY_TO_SEND", "SENT", "CANCELLED"],
  PENDING_APPROVAL: ["CANCELLED"],
  READY_TO_SEND: ["DRAFT", "SENT", "CANCELLED"],
  SENT: ["ACCEPTED", "DECLINED", "EXPIRED", "CANCELLED"],
  ACCEPTED: [],
  DECLINED: [],
  EXPIRED: [],
  CANCELLED: [],
};

/**
 * How a sent quote ends: the client accepts, declines, or gives no answer in
 * time. The dashboard's win rate is the share of these that are ACCEPTED.
 */
export const OUTCOME_STATUSES: readonly QuoteStatus[] = ["ACCEPTED", "DECLINED", "EXPIRED"];

/** Targets that would let a quote out without its approval. */
const NEEDS_CLEARED_APPROVAL: readonly QuoteStatus[] = ["READY_TO_SEND", "SENT"];

/** Approval states that let a quote be made ready or sent. */
export function approvalCleared(approval: ApprovalStatus): boolean {
  return approval === "NOT_REQUIRED" || approval === "APPROVED";
}

export interface StatusPermissions {
  /** quote.manage: every target but ACCEPTED. */
  mayManage: boolean;
  /** quote.accept: ACCEPTED. */
  mayAccept: boolean;
}

/** Why a status-menu target is refused, or null when it is allowed. */
export type StatusRefusal = "notAllowed" | "approvalFirst" | "noPermission";

export function manualRefusal(
  from: QuoteStatus,
  to: QuoteStatus,
  approval: ApprovalStatus,
  perms: StatusPermissions,
): StatusRefusal | null {
  if (!MANUAL_TRANSITIONS[from].includes(to)) return "notAllowed";
  if (to === "ACCEPTED" ? !perms.mayAccept : !perms.mayManage) return "noPermission";
  if (NEEDS_CLEARED_APPROVAL.includes(to) && !approvalCleared(approval)) return "approvalFirst";
  return null;
}

/** The status-menu targets this person may pick now. */
export function manualTargets(
  from: QuoteStatus,
  approval: ApprovalStatus,
  perms: StatusPermissions,
): QuoteStatus[] {
  return MANUAL_TRANSITIONS[from].filter((to) => manualRefusal(from, to, approval, perms) === null);
}

/** The approval state a save gives its revision. */
export type SaveApproval = Extract<ApprovalStatus, "NOT_REQUIRED" | "PENDING" | "APPROVED">;

/**
 * Below the threshold, whoever saves the revision decides who answers for it:
 * someone who may approve (quote.approve) answers for it themselves — the
 * revision is recorded as approved by them and they are only warned — while
 * anyone else's save waits for an approver. Decided per save, by the person
 * saving, not by the quote's original author.
 */
export function approvalOnSave(belowThreshold: boolean, saverMayApprove: boolean): SaveApproval {
  if (!belowThreshold) return "NOT_REQUIRED";
  return saverMayApprove ? "APPROVED" : "PENDING";
}

/**
 * Where a new quote or a new version lands. Every save re-runs the approval
 * check, so an approval given to earlier figures never carries over.
 */
export function statusAfterSave(approval: SaveApproval): QuoteStatus {
  return approval === "PENDING" ? "PENDING_APPROVAL" : "DRAFT";
}

/**
 * Where an edit in place lands: held for approval when the check says so; out
 * of PENDING_APPROVAL into DRAFT once it no longer needs it; otherwise where
 * it was — fixing a typo does not take a ready quote back to draft.
 */
export function statusAfterEdit(previous: QuoteStatus, approval: SaveApproval): QuoteStatus {
  if (approval === "PENDING") return "PENDING_APPROVAL";
  if (previous === "PENDING_APPROVAL") return "DRAFT";
  return previous;
}

/** What one person may do with one quote: the buttons and menu the editor shows. */
export interface QuoteActions {
  /** Save changes in place. */
  edit: boolean;
  /** Save as a new version. */
  newVersion: boolean;
  /** Status-menu targets. */
  statuses: QuoteStatus[];
  /** Create the project of a quote that was accepted without one. */
  createProject: boolean;
}

export interface QuoteViewerRights extends StatusPermissions {
  /** quote.manage and quote.view_cost: a price is defined on its cost. */
  mayWrite: boolean;
}

export function quoteActions(
  quote: {
    status: QuoteStatus;
    isLocked: boolean;
    approvalStatus: ApprovalStatus;
    /** Whether the quote already has its project. */
    hasProject: boolean;
  },
  rights: QuoteViewerRights,
): QuoteActions {
  return {
    createProject: quote.status === "ACCEPTED" && !quote.hasProject && rights.mayAccept,
    edit: rights.mayWrite && canEditInPlace(quote.status, quote.isLocked),
    newVersion: rights.mayWrite && canCreateVersion(quote.status),
    statuses: manualTargets(quote.status, quote.approvalStatus, rights),
  };
}
