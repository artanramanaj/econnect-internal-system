import { StatusCodes } from "http-status-codes";
import { prisma } from "../lib/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import { customError } from "../middlewares/errorHandler.js";
import { dayToDate, todayIso } from "../utils/day.js";
import { personName, personSelect } from "../utils/person.js";
import { reserveProjectNumber } from "./documentSequence.js";
import { notify } from "./notificationService.js";
import { holdersWhere } from "./permissionService.js";
import { projectFigures } from "./projectFigures.js";

/*
 * Projects are created from an accepted quote, never by hand: by the status
 * change that accepts the quote (same transaction — an acceptance without its
 * project cannot exist), or afterwards for a quote accepted before projects
 * existed. What the project takes from the quote is in projectFigures.ts.
 * Either way the admins and the project managers are notified, in that same
 * transaction.
 */

type Tx = Prisma.TransactionClient;

/** Who may run a project: an active account holding project.manage. */
const managerWhere = holdersWhere(["project.manage"]);

/** The accounts the "project manager" dropdown offers. */
export function listProjectManagers() {
  return prisma.user.findMany({
    where: managerWhere,
    select: {
      id: true,
      username: true,
      employee: { select: { firstName: true, lastName: true } },
    },
    orderBy: { username: "asc" },
  });
}

export interface NewProjectInput {
  quoteId: number;
  /** For the notification: "EC-2026-0041". */
  quoteNumber: string;
  /** Whoever accepted the quote, or is creating its missing project. */
  actorId: number;
  /** The revision the client accepted. */
  revisionId: number;
  partnerId: number;
  siteId: number | null;
  pmUserId: number;
  /** "2026-12-31" */
  contractDeadline: string;
}

export interface CreatedProject {
  id: number;
  projectNumber: string;
}

/**
 * Creates the quote's project inside the caller's transaction: its number,
 * its budgets (cost) and its bill of materials (the product lines, copied),
 * and tells the admins and the project managers. The transaction must be one
 * opened with transaction() (lib/afterCommit.ts), which delivers that
 * notification. Every read here is one flat query — a transaction has a
 * single connection, which must not be handed several queries at once.
 */
export async function createProjectForQuote(tx: Tx, input: NewProjectInput): Promise<CreatedProject> {
  if (input.contractDeadline < todayIso()) {
    throw new customError("projects.deadlinePast", StatusCodes.BAD_REQUEST);
  }

  const manager = await tx.user.findFirst({
    where: { id: input.pmUserId, ...managerWhere },
    select: { id: true, ...personSelect },
  });
  if (!manager) {
    throw new customError("projects.invalidManager", StatusCodes.BAD_REQUEST);
  }

  const existing = await tx.project.findUnique({
    where: { quoteId: input.quoteId },
    select: { id: true },
  });
  if (existing) {
    throw new customError("projects.alreadyExists", StatusCodes.CONFLICT);
  }

  const lines = await tx.quoteLine.findMany({
    where: { revisionId: input.revisionId },
    orderBy: { sortOrder: "asc" },
    select: {
      id: true,
      kind: true,
      itemId: true,
      sku: true,
      description: true,
      unitCode: true,
      quantity: true,
      unitCost: true,
      lineCost: true,
    },
  });
  const figures = projectFigures(
    lines.map((line) => ({
      ...line,
      quantity: line.quantity.toString(),
      unitCost: line.unitCost.toString(),
      lineCost: line.lineCost.toString(),
    })),
  );

  // Reserved last, inside this transaction: anything that throws from here on
  // hands the number back with everything else (gap-free).
  const projectNumber = await reserveProjectNumber(tx);

  const project = await tx.project.create({
    data: {
      projectNumber,
      quoteId: input.quoteId,
      acceptedRevisionId: input.revisionId,
      partnerId: input.partnerId,
      siteId: input.siteId,
      pmUserId: input.pmUserId,
      equipmentBudget: figures.equipmentBudget.toFixed(2),
      serviceBudget: figures.serviceBudget.toFixed(2),
      contractDeadline: dayToDate(input.contractDeadline),
    },
    select: { id: true },
  });

  if (figures.bom.length) {
    await tx.bomItem.createMany({
      data: figures.bom.map((row) => ({
        projectId: project.id,
        itemId: row.itemId,
        sku: row.sku,
        description: row.description,
        unitCode: row.unitCode,
        qtyContracted: row.qtyContracted.toFixed(4),
        unitCost: row.unitCost.toFixed(4),
        sourceQuoteLineId: row.sourceQuoteLineId,
      })),
    });
  }

  // To everyone who may run a project: the admins, and every project manager,
  // not only the one chosen here.
  await notify(tx, {
    type: "QUOTE_ACCEPTED",
    params: { quoteNumber: input.quoteNumber, projectNumber, pmName: personName(manager) },
    actorId: input.actorId,
    quoteId: input.quoteId,
  });

  return { id: project.id, projectNumber };
}
