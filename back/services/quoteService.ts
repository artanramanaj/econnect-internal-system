import { Decimal } from "decimal.js";
import { StatusCodes } from "http-status-codes";
import { transaction } from "../lib/afterCommit.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { ApprovalStatus, QuoteStatus } from "../generated/prisma/enums.js";
import { customError } from "../middlewares/errorHandler.js";
import { MAX_TOTAL } from "../constants/quote.constants.js";
import type {
  ChangeStatusInput,
  CreateProjectInput,
  CreateQuoteInput,
  QuoteLineInput,
  UpdateQuoteInput,
} from "../validators/quotes.schema.js";
import { dateToDay, dayToDate, todayIso } from "../utils/day.js";
import { discardQuotePdf } from "../utils/quotePdfStorage.js";
import { reserveQuoteNumber } from "./documentSequence.js";
import { notify } from "./notificationService.js";
import { frozenColumns, writeFrozenPdf } from "./quotePdf.js";
import { getEffectivePermissions, hasPermission } from "./permissionService.js";
import { createProjectForQuote, type CreatedProject } from "./projectService.js";
import { getDefaultPdfLanguage, getMinMarkupPct } from "./settingsService.js";
import {
  needsApproval,
  priceLine,
  totalise,
  type PricedLine,
  type QuoteTotals,
} from "./quotePricing.js";
import {
  approvalOnSave,
  canCreateVersion,
  canEditInPlace,
  canTransition,
  manualRefusal,
  statusAfterEdit,
  statusAfterSave,
  type QuoteViewerRights,
  type SaveApproval,
} from "./quoteStatus.js";

/*
 * Every write to a quote. Controllers validate and translate; the rules live
 * here, the status rules in quoteStatus.ts:
 *  - a quote and its revision 1.0 are created together, with the number
 *    reserved in that same transaction (gap-free);
 *  - "Save changes" edits the current revision in place until the quote is
 *    sent; after that a change is a new version, which retires the current
 *    revision (flagged, never rewritten) and creates the next;
 *  - the server recalculates every derived number, whatever the client sent;
 *  - every save re-runs the approval check, so an approval never outlives the
 *    figures it was given for. Below the threshold, an approver's own save is
 *    approved by them on the spot; anyone else's waits for an approver;
 *  - every status change is written to the quote's status history;
 *  - the people an event concerns are notified in its own transaction (a
 *    quote that starts waiting for approval, an approval, a rejection), which
 *    is why these transactions are opened with transaction(): it delivers the
 *    notification to open browsers once the write has committed.
 */

type Tx = Prisma.TransactionClient;

interface Priced {
  lines: PricedLine[];
  totals: QuoteTotals;
}

function price(lines: QuoteLineInput[]): Priced {
  const priced = lines.map((line) =>
    priceLine({
      quantity: line.quantity,
      unitCost: line.unitCost,
      basis: line.basis,
      markupPct: line.markupPct,
      unitPrice: line.unitPrice,
      vatRate: line.vatRate,
    }),
  );
  const totals = totalise(priced);

  // Decimal(14, 2) columns: refuse here rather than fail in the database with
  // an error the client cannot be shown.
  const tooLarge =
    totals.grandTotal.greaterThanOrEqualTo(MAX_TOTAL) ||
    totals.totalCost.greaterThanOrEqualTo(MAX_TOTAL);
  if (tooLarge) {
    throw new customError("quotes.amountTooLarge", StatusCodes.BAD_REQUEST);
  }

  return { lines: priced, totals };
}

/**
 * The partner must exist and be active; the site, if any, must be one of that
 * partner's. Foreign keys would catch a wrong id too, but as an untranslated
 * 500 — and they cannot tell that a site belongs to someone else.
 */
async function assertPartnerAndSite(
  tx: Tx,
  partnerId: number,
  siteId: number | null,
  options: { checkPartner: boolean },
): Promise<void> {
  if (options.checkPartner) {
    const partner = await tx.partner.findFirst({
      where: { id: partnerId, isActive: true },
      select: { id: true },
    });
    if (!partner) {
      throw new customError("quotes.unknownPartner", StatusCodes.BAD_REQUEST);
    }
  }

  if (siteId !== null) {
    const site = await tx.site.findFirst({
      where: { id: siteId, partnerId, isActive: true },
      select: { id: true },
    });
    if (!site) {
      throw new customError("quotes.unknownSite", StatusCodes.BAD_REQUEST);
    }
  }
}

/**
 * What the lines point at must exist: units, catalogue items, and VAT. The
 * VAT rate is a snapshot sent by the client, so it is checked against every
 * rate that code has ever had — a line carried over from an older revision may
 * rightly hold a rate that is no longer in force, but never an invented one.
 */
async function assertLineReferences(tx: Tx, lines: QuoteLineInput[]): Promise<void> {
  const unitCodes = [...new Set(lines.map((line) => line.unitCode))];
  if (unitCodes.length) {
    const found = await tx.unit.findMany({
      where: { code: { in: unitCodes } },
      select: { code: true },
    });
    const known = new Set(found.map((unit) => unit.code));
    const missing = unitCodes.find((code) => !known.has(code));
    if (missing !== undefined) {
      throw new customError("quotes.unknownUnit", StatusCodes.BAD_REQUEST, {
        params: { code: missing },
      });
    }
  }

  const itemIds = [...new Set(lines.map((line) => line.itemId).filter((id) => id != null))];
  if (itemIds.length) {
    const found = await tx.item.count({ where: { id: { in: itemIds } } });
    if (found !== itemIds.length) {
      throw new customError("quotes.unknownItem", StatusCodes.BAD_REQUEST);
    }
  }

  const vatCodes = [...new Set(lines.map((line) => line.vatCode))];
  if (vatCodes.length) {
    const rates = await tx.vatRate.findMany({
      where: { code: { in: vatCodes } },
      select: { code: true, rate: true },
    });
    for (const line of lines) {
      const ok = rates.some((rate) => rate.code === line.vatCode && rate.rate.equals(line.vatRate));
      if (!ok) {
        throw new customError("quotes.unknownVatRate", StatusCodes.BAD_REQUEST, {
          params: { code: line.vatCode, rate: line.vatRate },
        });
      }
    }
  }
}

/** Decimals go to Prisma as fixed strings, never as numbers. */
function lineRows(lines: QuoteLineInput[], priced: PricedLine[]) {
  return lines.map((line, index) => {
    const p = priced[index]!;
    return {
      sortOrder: index + 1,
      section: line.section || null,
      kind: line.kind,
      itemId: line.itemId ?? null,
      sku: line.sku || null,
      description: line.description,
      unitCode: line.unitCode,
      quantity: p.quantity.toFixed(4),
      unitCost: p.unitCost.toFixed(4),
      markupPct: p.markupPct === null ? null : p.markupPct.toFixed(4),
      unitPrice: p.unitPrice.toFixed(4),
      lineCost: p.lineCost.toFixed(2),
      lineTotal: p.lineTotal.toFixed(2),
      vatCode: line.vatCode,
      vatRate: p.vatRate.toFixed(2),
    };
  });
}

function totalColumns(totals: QuoteTotals) {
  return {
    subtotal: totals.subtotal.toFixed(2),
    totalCost: totals.totalCost.toFixed(2),
    overallMarkupPct:
      totals.overallMarkupPct === null ? null : clampMarkup(totals.overallMarkupPct).toFixed(4),
    vatTotal: totals.vatTotal.toFixed(2),
    grandTotal: totals.grandTotal.toFixed(2),
  };
}

/**
 * Decimal(9, 4) holds up to 99999.9999. A near-zero cost can push the overall
 * markup past that; the exact figure stops mattering long before, so it is
 * capped rather than allowed to fail the save.
 */
function clampMarkup(value: Decimal): Decimal {
  const limit = new Decimal("99999.9999");
  return Decimal.min(Decimal.max(value, limit.negated()), limit);
}

/**
 * The quote date may be any day; "valid until" may not come before it, nor
 * be a day already gone. A saved quote whose valid-until day has since passed
 * keeps it on later saves — only a new or changed day is checked against
 * today — so an expired quote can still be edited.
 */
function assertValidUntil(
  input: { quoteDate: string; validUntil?: string | null },
  stored: Date | null,
): void {
  const { validUntil } = input;
  if (!validUntil) return;
  if (validUntil < input.quoteDate) {
    throw new customError("quotes.validUntilBeforeDate", StatusCodes.BAD_REQUEST);
  }
  if (stored !== null && dateToDay(stored) === validUntil) return;
  if (validUntil < todayIso()) {
    throw new customError("quotes.validUntilPast", StatusCodes.BAD_REQUEST);
  }
}

function headerColumns(input: CreateQuoteInput | UpdateQuoteInput) {
  return {
    siteId: input.siteId ?? null,
    title: input.title,
    label: input.label || null,
    // DATE columns: midnight UTC stores exactly the calendar day.
    quoteDate: dayToDate(input.quoteDate),
    validUntil: input.validUntil ? dayToDate(input.validUntil) : null,
    paymentTerms: input.paymentTerms || null,
    notes: input.notes || null,
  };
}


/** What a write decided, for the controller's message. */
export interface SaveOutcome {
  id: number;
  status: QuoteStatus;
  /** Overall markup below the threshold — held for approval or not. */
  lowMarkup: boolean;
  /** The project an acceptance created. */
  project?: CreatedProject;
}

/** One person's rights over quotes, read once per request. */
export interface QuoteRights extends QuoteViewerRights {
  mayViewCost: boolean;
  mayApprove: boolean;
}

export async function quoteRightsOf(userId: number): Promise<QuoteRights> {
  const held = new Set((await getEffectivePermissions(userId)).map((p) => p.code));
  return {
    mayManage: held.has("quote.manage"),
    mayAccept: held.has("quote.accept"),
    mayApprove: held.has("quote.approve"),
    mayViewCost: held.has("quote.view_cost"),
    mayWrite: held.has("quote.manage") && held.has("quote.view_cost"),
  };
}

interface SaveDecision {
  lowMarkup: boolean;
  approval: SaveApproval;
}

/** The approval check for one save, by the person saving it. */
async function decideOnSave(totals: QuoteTotals, userId: number): Promise<SaveDecision> {
  const [threshold, mayApprove] = await Promise.all([
    getMinMarkupPct(),
    hasPermission(userId, "quote.approve"),
  ]);
  const lowMarkup = needsApproval(totals.overallMarkupPct, threshold);
  return { lowMarkup, approval: approvalOnSave(lowMarkup, mayApprove) };
}

/**
 * The approval columns a save writes. Every one is set, so an edit clears an
 * earlier decision (approver, time, rejection note) along with the figures it
 * was about. An approver's own low-markup save is recorded as approved by
 * them, so the record shows who accepted the thin margin even after the
 * threshold changes.
 */
function approvalColumns(approval: SaveApproval, userId: number) {
  const approved = approval === "APPROVED";
  return {
    approvalStatus: approval,
    approvedById: approved ? userId : null,
    approvedAt: approved ? new Date() : null,
    rejectionNote: null,
  };
}

/** One line of the status history; nothing is written when nothing moved. */
async function recordStatus(
  tx: Tx,
  entry: {
    quoteId: number;
    revisionId: number;
    from: QuoteStatus | null;
    to: QuoteStatus;
    userId: number;
    note?: string | null;
  },
): Promise<void> {
  if (entry.from === entry.to) return;
  await tx.quoteStatusChange.create({
    data: {
      quoteId: entry.quoteId,
      revisionId: entry.revisionId,
      fromStatus: entry.from,
      toStatus: entry.to,
      note: entry.note || null,
      changedById: entry.userId,
    },
  });
}

/**
 * Tells the approvers that a quote is waiting for them: when it starts to
 * wait, not on every save while it does (the same rule as the status history).
 */
async function announcePending(
  tx: Tx,
  entry: {
    quoteId: number;
    quoteNumber: string;
    from: QuoteStatus | null;
    to: QuoteStatus;
    userId: number;
  },
): Promise<void> {
  if (entry.to !== "PENDING_APPROVAL" || entry.from === entry.to) return;
  await notify(tx, {
    type: "QUOTE_PENDING_APPROVAL",
    params: { quoteNumber: entry.quoteNumber },
    actorId: entry.userId,
    quoteId: entry.quoteId,
  });
}

/** A quote about to be written, with its current revision. */
async function loadForWrite(tx: Tx, id: number) {
  const quote = await tx.quote.findUnique({
    where: { id },
    select: {
      quoteNumber: true,
      status: true,
      version: true,
      partnerId: true,
      siteId: true,
      validUntil: true,
      revisions: {
        where: { isCurrent: true },
        select: {
          id: true,
          revisionMajor: true,
          revisionMinor: true,
          isLocked: true,
          approvalStatus: true,
          createdById: true,
          updatedById: true,
        },
      },
    },
  });
  if (!quote) {
    throw new customError("quotes.notFound", StatusCodes.NOT_FOUND);
  }
  const current = quote.revisions[0];
  if (!current) {
    throw new Error(`quote ${id} has no current revision`);
  }
  return { ...quote, current };
}

/**
 * Moves the quote's own row, bumping its version. The version is part of the
 * WHERE, so of two writes racing from the same loaded version exactly one
 * matches; the other is told it is stale.
 */
async function bumpQuote(
  tx: Tx,
  id: number,
  version: number,
  data: Prisma.QuoteUpdateManyMutationInput,
): Promise<void> {
  const bumped = await tx.quote.updateMany({
    where: { id, version },
    data: { ...data, version: { increment: 1 } },
  });
  if (bumped.count !== 1) {
    throw new customError("quotes.stale", StatusCodes.CONFLICT);
  }
}

export async function createQuote(input: CreateQuoteInput, userId: number): Promise<SaveOutcome> {
  assertValidUntil(input, null);
  const { lines: priced, totals } = price(input.lines);
  const { lowMarkup, approval } = await decideOnSave(totals, userId);
  const status = statusAfterSave(approval);

  return transaction(async (tx) => {
    await assertPartnerAndSite(tx, input.partnerId, input.siteId ?? null, { checkPartner: true });
    await assertLineReferences(tx, input.lines);

    // Reserved last, inside this transaction: anything that throws from here
    // on rolls the number back with everything else.
    const quoteNumber = await reserveQuoteNumber(tx);

    const quote = await tx.quote.create({
      data: {
        quoteNumber,
        partnerId: input.partnerId,
        ...headerColumns(input),
        status,
        createdById: userId,
        revisions: {
          create: {
            revisionMajor: 1,
            revisionMinor: 0,
            ...totalColumns(totals),
            ...approvalColumns(approval, userId),
            createdById: userId,
            lines: { create: lineRows(input.lines, priced) },
          },
        },
      },
      select: { id: true, revisions: { select: { id: true } } },
    });

    await recordStatus(tx, {
      quoteId: quote.id,
      revisionId: quote.revisions[0]!.id,
      from: null,
      to: status,
      userId,
    });
    await announcePending(tx, { quoteId: quote.id, quoteNumber, from: null, to: status, userId });

    return { id: quote.id, status, lowMarkup };
  });
}

/**
 * Save changes: the current revision is edited in place — same version
 * number, new lines and figures — while the quote has not been sent. The
 * approval check runs again with the editor as the saver.
 */
export async function editQuote(
  id: number,
  input: UpdateQuoteInput,
  userId: number,
): Promise<SaveOutcome> {
  const { lines: priced, totals } = price(input.lines);
  const { lowMarkup, approval } = await decideOnSave(totals, userId);

  return transaction(async (tx) => {
    const quote = await loadForWrite(tx, id);
    const { current } = quote;

    if (!canEditInPlace(quote.status, current.isLocked)) {
      // Sent (or declined, expired): the client holds these figures.
      throw new customError(
        canCreateVersion(quote.status) ? "quotes.lockedUseNewVersion" : "quotes.notEditable",
        StatusCodes.CONFLICT,
      );
    }
    if (quote.version !== input.version) {
      throw new customError("quotes.stale", StatusCodes.CONFLICT);
    }
    assertValidUntil(input, quote.validUntil);

    const status = statusAfterEdit(quote.status, approval);
    if (!canTransition(quote.status, status)) {
      throw new customError("quotes.notEditable", StatusCodes.CONFLICT);
    }

    await assertPartnerAndSite(tx, quote.partnerId, input.siteId ?? null, { checkPartner: false });
    await assertLineReferences(tx, input.lines);

    await bumpQuote(tx, id, input.version, { ...headerColumns(input), status });

    // The lines are replaced wholesale: they are the revision's, and the
    // editor sends them all, in order.
    await tx.quoteLine.deleteMany({ where: { revisionId: current.id } });
    await tx.quoteRevision.update({
      where: { id: current.id },
      data: {
        ...totalColumns(totals),
        ...approvalColumns(approval, userId),
        updatedById: userId,
        updatedAt: new Date(),
        lines: { create: lineRows(input.lines, priced) },
      },
    });

    await recordStatus(tx, { quoteId: id, revisionId: current.id, from: quote.status, to: status, userId });
    await announcePending(tx, {
      quoteId: id,
      quoteNumber: quote.quoteNumber,
      from: quote.status,
      to: status,
      userId,
    });

    return { id, status, lowMarkup };
  });
}

/**
 * Save as a new version (1.0 → 1.1 → 1.2), once the client has the offer:
 * sent, declined or expired. The current revision is retired — flagged,
 * never rewritten — and the quote goes back to draft (or to approval).
 */
export async function saveNewVersion(
  id: number,
  input: UpdateQuoteInput,
  userId: number,
): Promise<SaveOutcome> {
  const { lines: priced, totals } = price(input.lines);
  const { lowMarkup, approval } = await decideOnSave(totals, userId);
  const status = statusAfterSave(approval);

  return transaction(async (tx) => {
    const quote = await loadForWrite(tx, id);
    const { current } = quote;

    if (!canCreateVersion(quote.status) || !canTransition(quote.status, status)) {
      throw new customError("quotes.newVersionNotAllowed", StatusCodes.CONFLICT);
    }
    if (quote.version !== input.version) {
      throw new customError("quotes.stale", StatusCodes.CONFLICT);
    }
    assertValidUntil(input, quote.validUntil);

    await assertPartnerAndSite(tx, quote.partnerId, input.siteId ?? null, { checkPartner: false });
    await assertLineReferences(tx, input.lines);

    await bumpQuote(tx, id, input.version, { ...headerColumns(input), status });

    await tx.quoteRevision.update({
      where: { id: current.id },
      data: { isCurrent: false, isLocked: true },
    });

    const created = await tx.quoteRevision.create({
      data: {
        quoteId: id,
        revisionMajor: current.revisionMajor,
        revisionMinor: current.revisionMinor + 1,
        ...totalColumns(totals),
        // A fresh revision starts with a fresh approval state: whatever was
        // approved or rejected before applied to other figures.
        ...approvalColumns(approval, userId),
        createdById: userId,
        lines: { create: lineRows(input.lines, priced) },
      },
      select: { id: true },
    });

    await recordStatus(tx, { quoteId: id, revisionId: created.id, from: quote.status, to: status, userId });
    await announcePending(tx, {
      quoteId: id,
      quoteNumber: quote.quoteNumber,
      from: quote.status,
      to: status,
      userId,
    });

    return { id, status, lowMarkup };
  });
}

/**
 * The status menu: a person moves the quote along (sent, declined, …). The
 * target must be one MANUAL_TRANSITIONS allows, the person must hold the
 * right permission, and nothing leaves without its approval. Sent locks the
 * current revision and freezes its PDF — generated once, stored with its
 * SHA-256, in the language picked; accepted records who, when and the
 * client's order reference.
 */
export async function changeStatus(
  id: number,
  input: ChangeStatusInput,
  userId: number,
): Promise<SaveOutcome> {
  const rights = await quoteRightsOf(userId);
  // The frozen PDF is written before the transaction commits; if it then
  // rolls back, the file goes too.
  const written: { file: string | null } = { file: null };

  try {
    return await transaction(
      (tx) => moveStatus(tx, id, input, userId, rights, written),
      // Rendering the PDF happens inside: more than the default 5 s of headroom.
      { timeout: 20_000 },
    );
  } catch (err) {
    discardQuotePdf(written.file);
    throw err;
  }
}

async function moveStatus(
  tx: Tx,
  id: number,
  input: ChangeStatusInput,
  userId: number,
  rights: QuoteRights,
  written: { file: string | null },
): Promise<SaveOutcome> {
  const quote = await loadForWrite(tx, id);
  const { current } = quote;

  // Stale first: if someone moved the quote meanwhile, that is the news.
  if (quote.version !== input.version) {
    throw new customError("quotes.stale", StatusCodes.CONFLICT);
  }

  const refusal = manualRefusal(quote.status, input.status, current.approvalStatus, rights);
  if (refusal === "noPermission") {
    throw new customError(
      input.status === "ACCEPTED" ? "quotes.cannotAccept" : "quotes.cannotChangeStatus",
      StatusCodes.FORBIDDEN,
    );
  }
  if (refusal === "approvalFirst") {
    throw new customError("quotes.approvalFirst", StatusCodes.CONFLICT);
  }
  if (refusal === "notAllowed") {
    throw new customError("quotes.statusNotAllowed", StatusCodes.CONFLICT);
  }

  await bumpQuote(tx, id, input.version, { status: input.status });

  const now = new Date();
  if (input.status === "SENT") {
    // Rendered from the revision as stored, with the quote's own date: what the client gets.
    // No language picked: the default on the System Settings screen.
    const language = input.language ?? (await getDefaultPdfLanguage());
    const frozen = await writeFrozenPdf(id, current.id, language);
    written.file = frozen.file;
    await tx.quoteRevision.update({
      where: { id: current.id },
      data: { isLocked: true, sentAt: now, ...frozenColumns(frozen) },
    });
  }
  let project: CreatedProject | undefined;
  if (input.status === "ACCEPTED") {
    await tx.quoteRevision.update({
      where: { id: current.id },
      data: { acceptedAt: now, acceptedById: userId, clientOrderRef: input.clientOrderRef ?? null },
    });
    // The project is born with the acceptance: if it cannot be created, the
    // quote is not accepted either. The schema guarantees both fields.
    project = await createProjectForQuote(tx, {
      quoteId: id,
      quoteNumber: quote.quoteNumber,
      actorId: userId,
      revisionId: current.id,
      partnerId: quote.partnerId,
      siteId: quote.siteId,
      pmUserId: input.pmUserId!,
      contractDeadline: input.contractDeadline!,
    });
  }

  await recordStatus(tx, {
    quoteId: id,
    revisionId: current.id,
    from: quote.status,
    to: input.status,
    userId,
    note: input.note,
  });

  return { id, status: input.status, lowMarkup: false, ...(project ? { project } : {}) };
}

/**
 * The project of a quote that was accepted before projects existed (or whose
 * project could not be made then): same rules, asked for separately.
 */
export async function createMissingProject(
  id: number,
  input: CreateProjectInput,
  userId: number,
): Promise<CreatedProject> {
  return transaction(async (tx) => {
    const quote = await loadForWrite(tx, id);
    if (quote.status !== "ACCEPTED") {
      throw new customError("projects.quoteNotAccepted", StatusCodes.CONFLICT);
    }
    return createProjectForQuote(tx, {
      quoteId: id,
      quoteNumber: quote.quoteNumber,
      actorId: userId,
      revisionId: quote.current.id,
      partnerId: quote.partnerId,
      siteId: quote.siteId,
      pmUserId: input.pmUserId,
      contractDeadline: input.contractDeadline,
    });
  });
}

/**
 * An approver's decision on a quote that is waiting for approval — one saved
 * by someone without quote.approve, since an approver's own save is never
 * held. Whoever saved the figures last (the last in-place editor, else the
 * creator) may not decide on them: a saver who has gained quote.approve since
 * clears it by saving again.
 */
async function decide(
  id: number,
  userId: number,
  decision: Extract<ApprovalStatus, "APPROVED" | "REJECTED">,
  note: string | null,
): Promise<SaveOutcome> {
  const status: QuoteStatus = decision === "APPROVED" ? "READY_TO_SEND" : "DRAFT";

  return transaction(async (tx) => {
    const quote = await loadForWrite(tx, id);
    const { current } = quote;
    // Whoever saved the figures being decided on: they may not decide, and
    // they are the one who is told.
    const saver = current.updatedById ?? current.createdById;

    if (quote.status !== "PENDING_APPROVAL" || !canTransition(quote.status, status)) {
      throw new customError("quotes.notPendingApproval", StatusCodes.CONFLICT);
    }
    if (saver === userId) {
      throw new customError("quotes.cannotApproveOwn", StatusCodes.FORBIDDEN);
    }

    // Status in the WHERE: two admins deciding at once cannot both win.
    const moved = await tx.quote.updateMany({
      where: { id, status: "PENDING_APPROVAL" },
      data: { status, version: { increment: 1 } },
    });
    if (moved.count !== 1) {
      throw new customError("quotes.notPendingApproval", StatusCodes.CONFLICT);
    }

    await tx.quoteRevision.update({
      where: { id: current.id },
      data: {
        approvalStatus: decision,
        approvedById: userId,
        approvedAt: new Date(),
        rejectionNote: note,
      },
    });

    await recordStatus(tx, { quoteId: id, revisionId: current.id, from: quote.status, to: status, userId, note });

    const told = { actorId: userId, quoteId: id, to: [saver] };
    if (decision === "APPROVED") {
      await notify(tx, { type: "QUOTE_APPROVED", params: { quoteNumber: quote.quoteNumber }, ...told });
    } else {
      await notify(tx, {
        type: "QUOTE_REJECTED",
        params: { quoteNumber: quote.quoteNumber, note: note ?? "" },
        ...told,
      });
    }

    return { id, status, lowMarkup: true };
  });
}

export function approveQuote(id: number, userId: number): Promise<SaveOutcome> {
  return decide(id, userId, "APPROVED", null);
}

export function rejectQuote(id: number, userId: number, note: string): Promise<SaveOutcome> {
  return decide(id, userId, "REJECTED", note);
}
