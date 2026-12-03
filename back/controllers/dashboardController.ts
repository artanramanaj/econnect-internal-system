import type { Request, Response } from "express";
import { StatusCodes } from "http-status-codes";
import { Decimal } from "decimal.js";
import { prisma } from "../lib/prisma.js";
import { Prisma } from "../generated/prisma/client.js";
import { QuoteStatus } from "../generated/prisma/enums.js";
import { getEffectivePermissions } from "../services/permissionService.js";
import { OUTCOME_STATUSES } from "../services/quoteStatus.js";
import {
  acceptedIn,
  daysSince,
  lastMonths,
  monthRange,
  quarterOf,
  quotedVsAccepted,
  weightedMarkupPct,
  winRatePct,
  type Period,
} from "../services/dashboardFigures.js";
import { actorId } from "../utils/actor.js";
import { dateToDay } from "../utils/day.js";

/*
 * The sales dashboard: one read, GET /api/dashboard. The arithmetic lives in
 * services/dashboardFigures.ts; this file reads, scopes and maps.
 *
 * Three things depend on who asks, all decided here and never by the client:
 *  - report.sales held only as OWN (a sales user) counts only the quotes that
 *    person wrote;
 *  - the average markup is omitted — not nulled — without quote.view_cost;
 *  - the quotes waiting for a project manager go only to people who may
 *    assign one (quote.accept).
 *
 * Amounts are net (subtotal, excl. VAT) and leave as fixed strings. Statuses
 * and months leave as codes ("SENT", "2026-12"): the client words them, so a
 * language switch needs no refetch.
 */

/** The bars of "Quoted vs accepted", this month included. */
const CHART_MONTHS = 6;
const RECENT_LIMIT = 6;
const WAITING_LIMIT = 5;
const TOP_PRODUCTS_LIMIT = 5;

/** What the signed-in user may see of the sales figures. */
interface DashboardViewer {
  userId: number;
  /** report.sales at ALL: every quote; at OWN: only the quotes they wrote. */
  seesAll: boolean;
  /** quote.view_cost: the markup. */
  mayViewCost: boolean;
  /** quote.accept: may give an accepted quote its project manager. */
  mayAccept: boolean;
}

async function viewerOf(userId: number): Promise<DashboardViewer> {
  const permissions = await getEffectivePermissions(userId);
  const sales = permissions.find((p) => p.code === "report.sales");
  return {
    userId,
    seesAll: sales?.scope === "ALL",
    mayViewCost: permissions.some((p) => p.code === "quote.view_cost"),
    mayAccept: permissions.some((p) => p.code === "quote.accept"),
  };
}

/** The filter that keeps an OWN-scoped viewer to the quotes they wrote. */
function visibleTo(viewer: DashboardViewer): Prisma.QuoteWhereInput {
  return viewer.seesAll ? {} : { createdById: viewer.userId };
}

const within = (period: Period) => ({ gte: period.from, lt: period.to });

const quoteSelect = {
  id: true,
  quoteNumber: true,
  title: true,
  status: true,
  quoteDate: true,
  partner: { select: { legalName: true, tradeName: true } },
  revisions: {
    where: { isCurrent: true },
    select: { revisionMajor: true, revisionMinor: true, subtotal: true },
  },
} as const satisfies Prisma.QuoteSelect;

type QuoteRow = Prisma.QuoteGetPayload<{ select: typeof quoteSelect }>;

function toQuoteRow(row: QuoteRow) {
  const current = row.revisions[0];
  return {
    id: row.id,
    quoteNumber: row.quoteNumber,
    version: current ? `${current.revisionMajor}.${current.revisionMinor}` : null,
    title: row.title,
    // The name the client goes by, as the Quotes list shows it.
    client: row.partner.tradeName || row.partner.legalName,
    // The day the quote is dated, as the Quotes list shows it.
    quoteDate: dateToDay(row.quoteDate),
    subtotal: current ? current.subtotal.toFixed(2) : null,
    status: row.status,
  };
}

/** The whole dashboard in one answer: it is one screen, loaded once. */
export async function getDashboard(req: Request, res: Response) {
  const viewer = await viewerOf(actorId(req));
  const mine = visibleTo(viewer);

  const now = new Date();
  const months = lastMonths(now, CHART_MONTHS);
  const thisMonth = months[months.length - 1]!;
  const current = monthRange(thisMonth);
  const previous = monthRange(months[months.length - 2]!);
  const chart: Period = { from: monthRange(months[0]!).from, to: current.to };
  const quarter = quarterOf(now);

  const [byStatus, previousCount, awaiting, sent, accepted, outcomes, recent, waiting, topLines] =
    await Promise.all([
      prisma.quote.groupBy({
        by: ["status"],
        where: { ...mine, createdAt: within(current) },
        _count: { _all: true },
      }),
      prisma.quote.count({ where: { ...mine, createdAt: within(previous) } }),
      // With the client now, whenever they were sent.
      prisma.quoteRevision.aggregate({
        where: { isCurrent: true, quote: { ...mine, status: "SENT" } },
        _sum: { subtotal: true },
        _count: { _all: true },
        _min: { sentAt: true },
      }),
      prisma.quoteRevision.findMany({
        where: { sentAt: within(chart), quote: mine },
        select: { quoteId: true, sentAt: true, subtotal: true },
      }),
      prisma.quoteRevision.findMany({
        where: { acceptedAt: within(chart), quote: mine },
        select: { acceptedAt: true, subtotal: true, totalCost: true },
      }),
      prisma.quoteStatusChange.groupBy({
        by: ["toStatus"],
        where: {
          changedAt: within(current),
          toStatus: { in: [...OUTCOME_STATUSES] },
          quote: mine,
        },
        _count: { _all: true },
      }),
      prisma.quote.findMany({
        where: mine,
        select: quoteSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: RECENT_LIMIT,
      }),
      // Accepted, yet no project: nobody runs it. Longest-waiting first — an
      // accepted quote is never touched again, so updatedAt is its acceptance.
      viewer.mayAccept
        ? prisma.quote.findMany({
            where: { ...mine, status: "ACCEPTED", project: null },
            select: quoteSelect,
            orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
            take: WAITING_LIMIT,
          })
        : null,
      // What sold this quarter: catalogue products on the versions clients
      // accepted. Per unit as well, so metres and boxes are never added up.
      prisma.quoteLine.groupBy({
        by: ["itemId", "unitCode"],
        where: {
          kind: "PRODUCT",
          itemId: { not: null },
          revision: { acceptedAt: within(quarter), quote: mine },
        },
        _sum: { quantity: true, lineTotal: true },
        orderBy: [{ _sum: { lineTotal: "desc" } }, { itemId: "asc" }, { unitCode: "asc" }],
        take: TOP_PRODUCTS_LIMIT,
      }),
    ]);

  const itemIds = topLines.flatMap((line) => (line.itemId === null ? [] : [line.itemId]));
  const items = itemIds.length
    ? await prisma.item.findMany({
        where: { id: { in: itemIds } },
        select: {
          id: true,
          sku: true,
          description: true,
          brand: { select: { name: true } },
          category: { select: { name: true } },
        },
      })
    : [];
  const itemById = new Map(items.map((item) => [item.id, item]));

  const statusCounts: Record<string, number> = {};
  for (const code of Object.values(QuoteStatus)) statusCounts[code] = 0;
  let created = 0;
  for (const group of byStatus) {
    statusCounts[group.status] = group._count._all;
    created += group._count._all;
  }

  const decided: Record<string, number> = {};
  for (const group of outcomes) decided[group.toStatus] = group._count._all;

  // Decimal.js arithmetic on what Prisma returns goes through its text form.
  const acceptedRevisions = accepted.flatMap((revision) =>
    revision.acceptedAt === null
      ? []
      : [
          {
            acceptedAt: revision.acceptedAt,
            subtotal: revision.subtotal.toString(),
            totalCost: revision.totalCost.toString(),
          },
        ],
  );
  const sentRevisions = sent.flatMap((revision) =>
    revision.sentAt === null
      ? []
      : [{ quoteId: revision.quoteId, sentAt: revision.sentAt, subtotal: revision.subtotal.toString() }],
  );

  const acceptedNow = acceptedIn(thisMonth, acceptedRevisions);
  // The count of acceptances is the one shown beside it, so the rate and the
  // "14 quotes" on the same card can never disagree.
  const winRate = winRatePct(acceptedNow.count, decided.DECLINED ?? 0, decided.EXPIRED ?? 0);
  const markup = weightedMarkupPct(acceptedNow.subtotal, acceptedNow.totalCost);

  const kpis = {
    created: { count: created, previousCount },
    awaitingAnswer: {
      total: new Decimal(awaiting._sum.subtotal?.toString() ?? 0).toFixed(2),
      count: awaiting._count._all,
      oldestDays: awaiting._min.sentAt ? daysSince(awaiting._min.sentAt, now) : null,
    },
    accepted: {
      total: acceptedNow.subtotal.toFixed(2),
      count: acceptedNow.count,
      winRatePct: winRate === null ? null : winRate.toFixed(4),
    },
  };

  res.status(StatusCodes.OK).json({
    scope: viewer.seesAll ? "ALL" : "OWN",
    period: { month: thisMonth, quarter: quarter.quarter, year: quarter.year },
    kpis: viewer.mayViewCost
      ? { ...kpis, averageMarkupPct: markup === null ? null : markup.toFixed(4) }
      : kpis,
    quotedVsAccepted: quotedVsAccepted(months, sentRevisions, acceptedRevisions).map((row) => ({
      month: row.month,
      quoted: row.quoted.toFixed(2),
      accepted: row.accepted.toFixed(2),
    })),
    byStatus: statusCounts,
    recentQuotes: recent.map(toQuoteRow),
    ...(waiting ? { waitingForPm: waiting.map(toQuoteRow) } : {}),
    topProducts: topLines.flatMap((line) => {
      const item = line.itemId === null ? undefined : itemById.get(line.itemId);
      if (!item) return [];
      return [
        {
          itemId: item.id,
          sku: item.sku,
          description: item.description,
          brand: item.brand?.name ?? null,
          category: item.category?.name ?? null,
          unitCode: line.unitCode,
          quantity: new Decimal(line._sum.quantity?.toString() ?? 0).toFixed(4),
          total: new Decimal(line._sum.lineTotal?.toString() ?? 0).toFixed(2),
        },
      ];
    }),
  });
}
