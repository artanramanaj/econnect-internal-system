import type { NextFunction, Request, Response } from "express";
import { StatusCodes } from "http-status-codes";
import { create as contentDisposition } from "content-disposition";
import { Decimal } from "decimal.js";
import { prisma } from "../lib/prisma.js";
import { Prisma } from "../generated/prisma/client.js";
import { QuoteStatus } from "../generated/prisma/enums.js";
import { customError } from "../middlewares/errorHandler.js";
import {
  approveQuote,
  changeStatus,
  createMissingProject,
  createQuote,
  editQuote,
  quoteRightsOf,
  rejectQuote,
  saveNewVersion,
  type QuoteRights,
  type SaveOutcome,
} from "../services/quoteService.js";
import { totalise } from "../services/quotePricing.js";
import { listProjectManagers } from "../services/projectService.js";
import { quoteActions } from "../services/quoteStatus.js";
import {
  getDefaultPdfLanguage,
  getMinMarkupPct,
  getPdfSettings,
  getQuoteDefaults,
} from "../services/settingsService.js";
import {
  buildQuoteDocument,
  freezeSentRevision,
  loadPdfData,
  renderPdf,
} from "../services/quotePdf.js";
import { QUOTE_PDFS_DIR } from "../utils/quotePdfStorage.js";
import { isLanguage, type Language } from "../i18n/languages.js";
import {
  quoteQuerySchema,
  type ChangeStatusInput,
  type CreateProjectInput,
  type CreateQuoteInput,
  type RejectQuoteInput,
  type UpdateQuoteInput,
} from "../validators/quotes.schema.js";
import { paginate } from "../utils/pagination.js";
import { dateToDay, dayToDate } from "../utils/day.js";
import { actorId } from "../utils/actor.js";
import { vatInForceToday } from "../utils/vat.js";
import { t } from "../i18n/index.js";

/*
 * Reads and DTOs for quotes. Writes go through services/quoteService.ts, which
 * owns the rules; this file validates, maps and translates.
 *
 * Money leaves as fixed strings ("1080.00"), never as numbers. Cost, markup
 * and the internal totals are omitted — not nulled — for users without
 * quote.view_cost, the same way the catalogue hides cost.
 */

const userSelect = {
  id: true,
  username: true,
  employee: { select: { firstName: true, lastName: true } },
} as const satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

/** The person's name when the account has an employee, else the username. */
function toPerson(user: UserRow) {
  const name = user.employee
    ? `${user.employee.firstName} ${user.employee.lastName}`.trim()
    : user.username;
  return { id: user.id, name };
}

const partnerSelect = {
  id: true,
  partnerNumber: true,
  legalName: true,
  tradeName: true,
  city: true,
} as const satisfies Prisma.PartnerSelect;

const lineSelect = {
  id: true,
  sortOrder: true,
  section: true,
  kind: true,
  itemId: true,
  sku: true,
  description: true,
  unitCode: true,
  quantity: true,
  unitCost: true,
  markupPct: true,
  unitPrice: true,
  lineCost: true,
  lineTotal: true,
  vatCode: true,
  vatRate: true,
} as const satisfies Prisma.QuoteLineSelect;

const revisionHeadSelect = {
  id: true,
  revisionMajor: true,
  revisionMinor: true,
  kind: true,
  isCurrent: true,
  isLocked: true,
  subtotal: true,
  totalCost: true,
  overallMarkupPct: true,
  vatTotal: true,
  grandTotal: true,
  approvalStatus: true,
  approvedAt: true,
  rejectionNote: true,
  sentAt: true,
  acceptedAt: true,
  clientOrderRef: true,
  pdfSha256: true,
  pdfLanguage: true,
  pdfGeneratedAt: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: userSelect },
  updatedBy: { select: userSelect },
  approvedBy: { select: userSelect },
  acceptedBy: { select: userSelect },
} as const satisfies Prisma.QuoteRevisionSelect;

/** How much status history the editor shows. */
const HISTORY_LIMIT = 50;

const historySelect = {
  id: true,
  fromStatus: true,
  toStatus: true,
  note: true,
  changedAt: true,
  changedBy: { select: userSelect },
  revision: { select: { revisionMajor: true, revisionMinor: true } },
} as const satisfies Prisma.QuoteStatusChangeSelect;

const detailSelect = {
  id: true,
  quoteNumber: true,
  title: true,
  label: true,
  status: true,
  quoteDate: true,
  validUntil: true,
  paymentTerms: true,
  notes: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  partner: { select: partnerSelect },
  site: { select: { id: true, name: true } },
  createdBy: { select: userSelect },
  _count: { select: { revisions: true } },
  project: { select: { id: true, projectNumber: true } },
  revisions: {
    where: { isCurrent: true },
    select: { ...revisionHeadSelect, lines: { select: lineSelect, orderBy: { sortOrder: "asc" } } },
  },
  statusChanges: {
    select: historySelect,
    orderBy: [{ changedAt: "desc" }, { id: "desc" }],
    take: HISTORY_LIMIT,
  },
} as const satisfies Prisma.QuoteSelect;

const listSelect = {
  id: true,
  quoteNumber: true,
  title: true,
  label: true,
  status: true,
  quoteDate: true,
  createdAt: true,
  partner: { select: partnerSelect },
  createdBy: { select: userSelect },
  _count: { select: { revisions: true } },
  project: { select: { id: true, projectNumber: true } },
  revisions: {
    where: { isCurrent: true },
    select: {
      revisionMajor: true,
      revisionMinor: true,
      subtotal: true,
      grandTotal: true,
      overallMarkupPct: true,
      approvalStatus: true,
      isLocked: true,
    },
  },
} as const satisfies Prisma.QuoteSelect;

type RevisionHeadRow = Prisma.QuoteRevisionGetPayload<{ select: typeof revisionHeadSelect }>;
type LineRow = Prisma.QuoteLineGetPayload<{ select: typeof lineSelect }>;
type DetailRow = Prisma.QuoteGetPayload<{ select: typeof detailSelect }>;
type ListRow = Prisma.QuoteGetPayload<{ select: typeof listSelect }>;

/**
 * Who is looking: cost, markup and the internal totals need quote.view_cost;
 * the actions (edit, new version, status menu) depend on the other rights.
 * Decided here, never by the client.
 */
function viewerOf(userId: number): Promise<QuoteRights> {
  return quoteRightsOf(userId);
}

/** "1.2" */
function versionLabel(revision: { revisionMajor: number; revisionMinor: number }): string {
  return `${revision.revisionMajor}.${revision.revisionMinor}`;
}

/** A DATE column as the calendar day it holds. */
function toDay(date: Date | null): string | null {
  return date === null ? null : date.toISOString().slice(0, 10);
}

function toLine(row: LineRow, withCost: boolean) {
  const { unitCost, markupPct, lineCost, quantity, unitPrice, lineTotal, vatRate, ...line } = row;
  const base = {
    ...line,
    quantity: quantity.toFixed(4),
    unitPrice: unitPrice.toFixed(4),
    lineTotal: lineTotal.toFixed(2),
    vatRate: vatRate.toFixed(2),
  };
  return withCost
    ? {
        ...base,
        unitCost: unitCost.toFixed(4),
        markupPct: markupPct === null ? null : markupPct.toFixed(4),
        lineCost: lineCost.toFixed(2),
      }
    : base;
}

function toRevisionHead(row: RevisionHeadRow, withCost: boolean) {
  const base = {
    id: row.id,
    version: versionLabel(row),
    kind: row.kind,
    isCurrent: row.isCurrent,
    isLocked: row.isLocked,
    subtotal: row.subtotal.toFixed(2),
    vatTotal: row.vatTotal.toFixed(2),
    grandTotal: row.grandTotal.toFixed(2),
    approvalStatus: row.approvalStatus,
    approvedBy: row.approvedBy ? toPerson(row.approvedBy) : null,
    approvedAt: row.approvedAt,
    rejectionNote: row.rejectionNote,
    sentAt: row.sentAt,
    acceptedBy: row.acceptedBy ? toPerson(row.acceptedBy) : null,
    acceptedAt: row.acceptedAt,
    clientOrderRef: row.clientOrderRef,
    // The PDF frozen when the version was sent: what the client received.
    pdf:
      row.pdfSha256 === null
        ? null
        : { language: row.pdfLanguage, sha256: row.pdfSha256, generatedAt: row.pdfGeneratedAt },
    createdBy: toPerson(row.createdBy),
    createdAt: row.createdAt,
    // The last in-place edit, if any.
    updatedBy: row.updatedBy ? toPerson(row.updatedBy) : null,
    updatedAt: row.updatedAt,
  };
  return withCost
    ? {
        ...base,
        totalCost: row.totalCost.toFixed(2),
        overallMarkupPct: row.overallMarkupPct === null ? null : row.overallMarkupPct.toFixed(4),
      }
    : base;
}

function toDetail(row: DetailRow, viewer: QuoteRights) {
  const withCost = viewer.mayViewCost;
  const { revisions, _count, quoteDate, validUntil, partner, createdBy, statusChanges, project, ...quote } =
    row;
  const current = revisions[0];
  if (!current) {
    throw new Error(`quote ${row.id} has no current revision`);
  }
  const { lines, ...head } = current;

  // The VAT bands are not stored; they follow from the stored lines.
  const { vatBreakdown } = totalise(
    lines.map((line) => ({
      lineTotal: new Decimal(line.lineTotal.toString()),
      lineCost: new Decimal(line.lineCost.toString()),
      vatRate: new Decimal(line.vatRate.toString()),
    })),
  );

  return {
    ...quote,
    quoteDate: dateToDay(quoteDate),
    validUntil: toDay(validUntil),
    partner,
    createdBy: toPerson(createdBy),
    revisionCount: _count.revisions,
    // What this viewer may do with it: the editor's buttons and status menu.
    actions: quoteActions(
      {
        status: quote.status,
        isLocked: head.isLocked,
        approvalStatus: head.approvalStatus,
        hasProject: project !== null,
      },
      viewer,
    ),
    // The project the acceptance created; null until then.
    project,
    history: statusChanges.map((change) => ({
      id: change.id,
      version: versionLabel(change.revision),
      fromStatus: change.fromStatus,
      toStatus: change.toStatus,
      note: change.note,
      changedBy: toPerson(change.changedBy),
      changedAt: change.changedAt,
    })),
    revision: {
      ...toRevisionHead(head, withCost),
      vatBreakdown: vatBreakdown.map((band) => ({
        rate: band.rate.toFixed(2),
        base: band.base.toFixed(2),
        vat: band.vat.toFixed(2),
      })),
      lines: lines.map((line) => toLine(line, withCost)),
    },
  };
}

function toListRow(row: ListRow, viewer: QuoteRights) {
  const current = row.revisions[0];
  const actions = current
    ? quoteActions(
        {
          status: row.status,
          isLocked: current.isLocked,
          approvalStatus: current.approvalStatus,
          hasProject: row.project !== null,
        },
        viewer,
      )
    : null;
  const base = {
    id: row.id,
    quoteNumber: row.quoteNumber,
    title: row.title,
    label: row.label,
    status: row.status,
    quoteDate: dateToDay(row.quoteDate),
    createdAt: row.createdAt,
    partner: row.partner,
    createdBy: toPerson(row.createdBy),
    version: current ? versionLabel(current) : null,
    revisionCount: row._count.revisions,
    subtotal: current ? current.subtotal.toFixed(2) : null,
    grandTotal: current ? current.grandTotal.toFixed(2) : null,
    approvalStatus: current?.approvalStatus ?? null,
    // Anything this viewer can still change: the list shows Edit, else View.
    editable: actions !== null && (actions.edit || actions.newVersion || actions.statuses.length > 0),
  };
  return viewer.mayViewCost
    ? {
        ...base,
        overallMarkupPct:
          current?.overallMarkupPct == null ? null : current.overallMarkupPct.toFixed(4),
      }
    : base;
}

function parseId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) {
    throw new customError("quotes.invalidId", StatusCodes.BAD_REQUEST);
  }
  return id;
}

async function loadDetail(id: number, viewer: QuoteRights) {
  const row = await prisma.quote.findUnique({ where: { id }, select: detailSelect });
  if (!row) {
    throw new customError("quotes.notFound", StatusCodes.NOT_FOUND);
  }
  return toDetail(row, viewer);
}

/** The list. `q` matches the quote number, the title or the partner's name. */
export async function getQuotes(req: Request, res: Response) {
  // Parsed here rather than by middleware: in Express 5 req.query is a
  // getter, so middleware cannot write the parsed value back.
  const parsed = quoteQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    throw new customError("quotes.invalidFilters", StatusCodes.BAD_REQUEST);
  }
  const { q, partnerId, createdById, dateFrom, dateTo, status, sortBy, sortDir, page, pageSize } =
    parsed.data;

  // Everything but the status: the status views show their counts under the
  // other filters, so "Drafts 3" stays true while a client is selected.
  const filters: Prisma.QuoteWhereInput = {
    ...(partnerId ? { partnerId } : {}),
    ...(createdById ? { createdById } : {}),
    // By the quote date, the one the list shows: a DATE, so both ends are inclusive days.
    ...(dateFrom || dateTo
      ? {
          quoteDate: {
            ...(dateFrom ? { gte: dayToDate(dateFrom) } : {}),
            ...(dateTo ? { lte: dayToDate(dateTo) } : {}),
          },
        }
      : {}),
    ...(q
      ? {
          OR: [
            { quoteNumber: { contains: q, mode: "insensitive" as const } },
            { title: { contains: q, mode: "insensitive" as const } },
            { partner: { legalName: { contains: q, mode: "insensitive" as const } } },
            { partner: { tradeName: { contains: q, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  };
  const where: Prisma.QuoteWhereInput = { ...filters, ...(status ? { status } : {}) };

  const [total, byStatus] = await Promise.all([
    prisma.quote.count({ where }),
    prisma.quote.groupBy({ by: ["status"], where: filters, _count: { _all: true } }),
  ]);
  const { skip, take, meta } = paginate({ page, pageSize }, total);

  const rows = await prisma.quote.findMany({
    where,
    select: listSelect,
    // id last: without a total order two rows could swap between pages.
    orderBy: [{ [sortBy]: sortDir }, { id: "desc" }],
    skip,
    take,
  });

  const statusCounts: Record<string, number> = { ALL: 0 };
  for (const code of Object.values(QuoteStatus)) statusCounts[code] = 0;
  for (const group of byStatus) {
    statusCounts[group.status] = group._count._all;
    statusCounts.ALL! += group._count._all;
  }

  const viewer = await viewerOf(actorId(req));

  res.status(StatusCodes.OK).json({
    quotes: rows.map((row) => toListRow(row, viewer)),
    statusCounts,
    canViewCost: viewer.mayViewCost,
    meta,
  });
}

/**
 * Everything the list filters and the editor offer: the people who have
 * written quotes, the units, the VAT rates in force today, the approval
 * threshold the editor warns against, and what a new quote starts with (the
 * System Settings screen). What may be done with one quote comes with that
 * quote (`actions`), not from here.
 */
export async function getQuoteOptions(req: Request, res: Response) {
  const [authors, units, vatRates, threshold, defaults, viewer, managers] = await Promise.all([
    prisma.user.findMany({
      where: { quotes: { some: {} } },
      select: userSelect,
      orderBy: { username: "asc" },
    }),
    prisma.unit.findMany({ select: { code: true, name: true }, orderBy: { code: "asc" } }),
    prisma.vatRate.findMany({
      where: vatInForceToday(),
      select: { code: true, name: true, rate: true },
      orderBy: [{ rate: "desc" }, { code: "asc" }],
    }),
    getMinMarkupPct(),
    getQuoteDefaults(),
    viewerOf(actorId(req)),
    listProjectManagers(),
  ]);

  res.status(StatusCodes.OK).json({
    authors: authors.map(toPerson),
    units,
    vatRates: vatRates.map((rate) => ({
      code: rate.code,
      name: rate.name,
      rate: rate.rate.toFixed(2),
    })),
    minMarkupPct: threshold.toFixed(2),
    defaultMarkupPct: defaults.markupPct,
    defaultValidityDays: defaults.validityDays,
    defaultPdfLanguage: defaults.pdfLanguage,
    canViewCost: viewer.mayViewCost,
    canApprove: viewer.mayApprove,
    // Who can be given the project when a quote is accepted; only those who
    // may accept need the list.
    projectManagers: viewer.mayAccept ? managers.map(toPerson) : [],
  });
}

/** The quote with its current revision, that revision's lines and its history. */
export async function getQuote(req: Request, res: Response) {
  const id = parseId(req.params.id as string);
  const viewer = await viewerOf(actorId(req));

  res
    .status(StatusCodes.OK)
    .json({ quote: await loadDetail(id, viewer), canViewCost: viewer.mayViewCost });
}

/** Every revision's header, newest first. Lines are served for the current one only. */
export async function getQuoteRevisions(req: Request, res: Response) {
  const id = parseId(req.params.id as string);

  const quote = await prisma.quote.findUnique({ where: { id }, select: { id: true } });
  if (!quote) {
    throw new customError("quotes.notFound", StatusCodes.NOT_FOUND);
  }

  const rows = await prisma.quoteRevision.findMany({
    where: { quoteId: id },
    select: revisionHeadSelect,
    orderBy: [{ revisionMajor: "desc" }, { revisionMinor: "desc" }],
  });
  const viewer = await viewerOf(actorId(req));

  res
    .status(StatusCodes.OK)
    .json({ revisions: rows.map((row) => toRevisionHead(row, viewer.mayViewCost)) });
}

/** Which save it was: its message names it. */
type SaveKind = "created" | "updated" | "version";

const SAVE_MESSAGES = {
  created: "quotes.created",
  updated: "quotes.updated",
  version: "quotes.saved",
} as const;

/**
 * The message for a save, and the fresh quote. A save below the threshold
 * says so after the usual message: held for approval when the saver may not
 * approve, a warning only when they may. `lowMarkup` lets the client show it
 * as a warning rather than a plain success.
 */
async function respondSaved(
  req: Request,
  res: Response,
  outcome: SaveOutcome,
  statusCode: number,
  kind: SaveKind,
) {
  const quote = await loadDetail(outcome.id, await viewerOf(actorId(req)));
  const params = { number: quote.quoteNumber, version: quote.revision.version };
  let message = t(req, SAVE_MESSAGES[kind], params);

  if (outcome.lowMarkup) {
    const threshold = (await getMinMarkupPct()).toDecimalPlaces(2).toString();
    if (outcome.status === "PENDING_APPROVAL") {
      message += ` ${t(req, "quotes.pendingNote", { threshold })}`;
    } else {
      // Saving needs quote.view_cost, so the markup is there; `in` narrows the DTO.
      const markup = "overallMarkupPct" in quote.revision ? quote.revision.overallMarkupPct : null;
      message += ` ${t(req, "quotes.lowMarkupNote", {
        markup: markup == null ? "0" : new Decimal(markup).toDecimalPlaces(2).toString(),
        threshold,
      })}`;
    }
  }

  res.status(statusCode).json({ message, quote, lowMarkup: outcome.lowMarkup });
}

export async function postQuote(req: Request, res: Response) {
  const outcome = await createQuote(req.body as CreateQuoteInput, actorId(req));
  await respondSaved(req, res, outcome, StatusCodes.CREATED, "created");
}

/** Save changes: the current revision, edited in place. */
export async function putQuote(req: Request, res: Response) {
  const id = parseId(req.params.id as string);
  const outcome = await editQuote(id, req.body as UpdateQuoteInput, actorId(req));
  await respondSaved(req, res, outcome, StatusCodes.OK, "updated");
}

/** Save as a new version: the next revision. */
export async function postNewVersion(req: Request, res: Response) {
  const id = parseId(req.params.id as string);
  const outcome = await saveNewVersion(id, req.body as UpdateQuoteInput, actorId(req));
  await respondSaved(req, res, outcome, StatusCodes.CREATED, "version");
}

/** The status menu. */
export async function postStatus(req: Request, res: Response) {
  const id = parseId(req.params.id as string);
  const me = actorId(req);
  const outcome = await changeStatus(id, req.body as ChangeStatusInput, me);
  const quote = await loadDetail(outcome.id, await viewerOf(me));

  let message = t(req, "quotes.statusChanged", {
    number: quote.quoteNumber,
    status: t(req, `quotes.statusNames.${outcome.status}`),
  });
  // Accepting creates the project: say so, with its number.
  if (outcome.project) {
    message += ` ${t(req, "projects.created", { number: outcome.project.projectNumber })}`;
  }

  res.status(StatusCodes.OK).json({ message, quote });
}

/** The project of a quote that was accepted without one. */
export async function postProject(req: Request, res: Response) {
  const id = parseId(req.params.id as string);
  const me = actorId(req);
  const project = await createMissingProject(id, req.body as CreateProjectInput, me);
  const quote = await loadDetail(id, await viewerOf(me));

  res
    .status(StatusCodes.CREATED)
    .json({ message: t(req, "projects.created", { number: project.projectNumber }), quote });
}

export async function postApprove(req: Request, res: Response) {
  const id = parseId(req.params.id as string);
  const me = actorId(req);
  const outcome = await approveQuote(id, me);
  const quote = await loadDetail(outcome.id, await viewerOf(me));

  res
    .status(StatusCodes.OK)
    .json({ message: t(req, "quotes.approved", { number: quote.quoteNumber }), quote });
}

export async function postReject(req: Request, res: Response) {
  const id = parseId(req.params.id as string);
  const me = actorId(req);
  const { note } = req.body as RejectQuoteInput;
  const outcome = await rejectQuote(id, me, note);
  const quote = await loadDetail(outcome.id, await viewerOf(me));

  res
    .status(StatusCodes.OK)
    .json({ message: t(req, "quotes.rejected", { number: quote.quoteNumber }), quote });
}

/* ---------- the quote PDF ---------- */

/** "?lang=sq|en" picks the language; without it, the default on the System Settings screen. */
async function pdfLanguage(req: Request): Promise<Language> {
  return isLanguage(req.query.lang) ? req.query.lang : getDefaultPdfLanguage();
}

/**
 * Streams a stored PDF inline. sendFile brings Range/ETag handling and, via
 * `root`, path containment; its errors arrive in the callback, so a file the
 * row names but the disk lost is mapped there.
 */
function sendStoredPdf(res: Response, next: NextFunction, storedName: string, fileName: string): void {
  res.sendFile(
    storedName,
    {
      root: QUOTE_PDFS_DIR,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": contentDisposition(fileName, { type: "inline" }),
      },
    },
    (err?: Error) => {
      if (!err) return;
      if (res.headersSent) {
        res.end();
        return;
      }
      next(
        (err as NodeJS.ErrnoException).code === "ENOENT"
          ? new customError("quotes.pdfMissing", StatusCodes.NOT_FOUND)
          : err,
      );
    },
  );
}

/**
 * One revision's PDF. A version that was sent is served exactly as stored —
 * whatever language is asked for, since that is what the client received —
 * and one sent before PDFs existed is frozen on this first download. Any
 * other version is rendered on the spot with the preview mark, when
 * `allowPreview` says so; nothing is stored for it.
 */
async function sendQuotePdf(
  req: Request,
  res: Response,
  next: NextFunction,
  quoteId: number,
  revisionId: number | undefined,
  allowPreview: boolean,
): Promise<void> {
  const loaded = await loadPdfData(prisma, quoteId, revisionId);
  if (!loaded) {
    throw new customError("quotes.notFound", StatusCodes.NOT_FOUND);
  }
  const { data, revision } = loaded;
  const fileName = `${data.quoteNumber} v${data.version}.pdf`;
  const lang = await pdfLanguage(req);

  const stored =
    revision.pdfFile ??
    (revision.sentAt !== null ? await freezeSentRevision(quoteId, revision.id, lang) : null);
  if (stored) {
    sendStoredPdf(res, next, stored, fileName);
    return;
  }
  if (!allowPreview) {
    throw new customError("quotes.pdfMissing", StatusCodes.NOT_FOUND);
  }

  const { company, terms } = await getPdfSettings(lang);
  const bytes = await renderPdf(buildQuoteDocument(data, company, lang, { preview: true, terms }));
  res
    .status(StatusCodes.OK)
    .set({
      "Content-Type": "application/pdf",
      "Content-Disposition": contentDisposition(fileName, { type: "inline" }),
      // A preview changes with every edit: never cache it.
      "Cache-Control": "no-store",
    })
    .send(bytes);
}

/** GET /api/quotes/:id/pdf?lang=sq|en — the current version. */
export async function getQuotePdf(req: Request, res: Response, next: NextFunction) {
  const id = parseId(req.params.id as string);
  await sendQuotePdf(req, res, next, id, undefined, true);
}

/** GET /api/quotes/:id/revisions/:revisionId/pdf — an earlier version, only as sent. */
export async function getRevisionPdf(req: Request, res: Response, next: NextFunction) {
  const id = parseId(req.params.id as string);
  const revisionId = parseId(req.params.revisionId as string);
  await sendQuotePdf(req, res, next, id, revisionId, false);
}
