import type { Request, Response } from "express";
import { StatusCodes } from "http-status-codes";
import { Decimal } from "decimal.js";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { Prisma } from "../generated/prisma/client.js";
import { ProjectStatus } from "../generated/prisma/enums.js";
import { customError } from "../middlewares/errorHandler.js";
import { getEffectivePermissions } from "../services/permissionService.js";
import { money } from "../services/quotePricing.js";
import { paginationQuerySchema } from "../validators/pagination.schema.js";
import { paginate } from "../utils/pagination.js";
import { actorId } from "../utils/actor.js";
import { dateToDay } from "../utils/day.js";

/*
 * Reads for projects. A project is created by accepting its quote
 * (services/projectService.ts); nothing here writes.
 *
 * Two things depend on who asks, both decided here and never by the client:
 *  - project.manage held only as OWN (project managers) shows only the
 *    projects that person manages; a project of someone else is "not found";
 *  - budgets and unit costs are omitted — not nulled — without
 *    project.view_cost.
 */

const userSelect = {
  id: true,
  username: true,
  employee: { select: { firstName: true, lastName: true } },
} as const satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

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

const listSelect = {
  id: true,
  projectNumber: true,
  status: true,
  contractDeadline: true,
  createdAt: true,
  partner: { select: partnerSelect },
  pm: { select: userSelect },
  // The project carries no name of its own: it is the quote's project name.
  quote: { select: { id: true, quoteNumber: true, title: true } },
} as const satisfies Prisma.ProjectSelect;

const detailSelect = {
  ...listSelect,
  equipmentBudget: true,
  serviceBudget: true,
  plannedStartDate: true,
  plannedEndDate: true,
  site: { select: { id: true, name: true, address: true, city: true } },
  acceptedRevision: {
    select: {
      id: true,
      revisionMajor: true,
      revisionMinor: true,
      clientOrderRef: true,
      acceptedAt: true,
      pdfSha256: true,
      acceptedBy: { select: userSelect },
    },
  },
  bomItems: {
    where: { isSuperseded: false },
    orderBy: { id: "asc" },
    select: {
      id: true,
      itemId: true,
      sku: true,
      description: true,
      unitCode: true,
      qtyContracted: true,
      unitCost: true,
    },
  },
} as const satisfies Prisma.ProjectSelect;

type ListRow = Prisma.ProjectGetPayload<{ select: typeof listSelect }>;
type DetailRow = Prisma.ProjectGetPayload<{ select: typeof detailSelect }>;

/** What the signed-in user may see of projects. */
interface ProjectViewer {
  userId: number;
  /** project.manage at ALL: every project; at OWN: only those they manage. */
  seesAll: boolean;
  /** project.view_cost: budgets and unit costs. */
  mayViewCost: boolean;
}

async function viewerOf(userId: number): Promise<ProjectViewer> {
  const permissions = await getEffectivePermissions(userId);
  const manage = permissions.find((p) => p.code === "project.manage");
  return {
    userId,
    seesAll: manage?.scope === "ALL",
    mayViewCost: permissions.some((p) => p.code === "project.view_cost"),
  };
}

/** The filter that keeps an OWN-scoped viewer to their own projects. */
function visibleTo(viewer: ProjectViewer): Prisma.ProjectWhereInput {
  return viewer.seesAll ? {} : { pmUserId: viewer.userId };
}

function toListRow(row: ListRow) {
  return {
    id: row.id,
    projectNumber: row.projectNumber,
    // The quote's project name.
    title: row.quote.title,
    status: row.status,
    contractDeadline: dateToDay(row.contractDeadline),
    createdAt: row.createdAt,
    partner: row.partner,
    manager: toPerson(row.pm),
    quote: { id: row.quote.id, quoteNumber: row.quote.quoteNumber },
  };
}

function toDetail(row: DetailRow, withCost: boolean) {
  const revision = row.acceptedRevision;
  const base = {
    ...toListRow(row),
    plannedStartDate: row.plannedStartDate ? dateToDay(row.plannedStartDate) : null,
    plannedEndDate: row.plannedEndDate ? dateToDay(row.plannedEndDate) : null,
    site: row.site,
    acceptance: {
      revisionId: revision.id,
      version: `${revision.revisionMajor}.${revision.revisionMinor}`,
      clientOrderRef: revision.clientOrderRef,
      acceptedAt: revision.acceptedAt,
      acceptedBy: revision.acceptedBy ? toPerson(revision.acceptedBy) : null,
      // Whether the PDF the client received is stored for that version.
      hasPdf: revision.pdfSha256 !== null,
    },
  };

  const bom = row.bomItems.map((item) => {
    const line = {
      id: item.id,
      itemId: item.itemId,
      sku: item.sku,
      description: item.description,
      unitCode: item.unitCode,
      qtyContracted: item.qtyContracted.toFixed(4),
    };
    if (!withCost) return line;
    const quantity = new Decimal(item.qtyContracted.toString());
    const unitCost = new Decimal(item.unitCost.toString());
    return {
      ...line,
      unitCost: unitCost.toFixed(4),
      lineCost: money(quantity.times(unitCost)).toFixed(2),
    };
  });

  return withCost
    ? {
        ...base,
        equipmentBudget: row.equipmentBudget.toFixed(2),
        serviceBudget: row.serviceBudget.toFixed(2),
        bom,
      }
    : { ...base, bom };
}

function parseId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) {
    throw new customError("projects.invalidId", StatusCodes.BAD_REQUEST);
  }
  return id;
}

/** Search box, status filter and pager of the Projects list. */
const projectQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  status: z.enum(ProjectStatus).optional(),
});

/** The list, newest first. `q` matches the project or quote number, the project name or the client. */
export async function getProjects(req: Request, res: Response) {
  // Parsed here rather than by middleware: in Express 5 req.query is a getter.
  const parsed = projectQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    throw new customError("projects.invalidFilters", StatusCodes.BAD_REQUEST);
  }
  const { q, status, page, pageSize } = parsed.data;
  const viewer = await viewerOf(actorId(req));

  const contains = (value: string) => ({ contains: value, mode: "insensitive" as const });
  // Everything but the status, so the status counts stay true under a search.
  const filters: Prisma.ProjectWhereInput = {
    ...visibleTo(viewer),
    ...(q
      ? {
          OR: [
            { projectNumber: contains(q) },
            { quote: { quoteNumber: contains(q) } },
            { quote: { title: contains(q) } },
            { partner: { legalName: contains(q) } },
            { partner: { tradeName: contains(q) } },
          ],
        }
      : {}),
  };
  const where: Prisma.ProjectWhereInput = { ...filters, ...(status ? { status } : {}) };

  const [total, byStatus] = await Promise.all([
    prisma.project.count({ where }),
    prisma.project.groupBy({ by: ["status"], where: filters, _count: { _all: true } }),
  ]);
  const { skip, take, meta } = paginate({ page, pageSize }, total);

  const rows = await prisma.project.findMany({
    where,
    select: listSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip,
    take,
  });

  const statusCounts: Record<string, number> = { ALL: 0 };
  for (const code of Object.values(ProjectStatus)) statusCounts[code] = 0;
  for (const group of byStatus) {
    statusCounts[group.status] = group._count._all;
    statusCounts.ALL! += group._count._all;
  }

  res.status(StatusCodes.OK).json({ projects: rows.map(toListRow), statusCounts, meta });
}

/** One project with its acceptance, budgets (with project.view_cost) and bill of materials. */
export async function getProject(req: Request, res: Response) {
  const id = parseId(req.params.id as string);
  const viewer = await viewerOf(actorId(req));

  // Someone else's project is "not found" for an OWN-scoped viewer: its
  // existence is not theirs to learn.
  const row = await prisma.project.findFirst({
    where: { id, ...visibleTo(viewer) },
    select: detailSelect,
  });
  if (!row) {
    throw new customError("projects.notFound", StatusCodes.NOT_FOUND);
  }

  res
    .status(StatusCodes.OK)
    .json({ project: toDetail(row, viewer.mayViewCost), canViewCost: viewer.mayViewCost });
}
