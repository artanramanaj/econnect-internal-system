import type { Request, Response } from "express";
import { StatusCodes } from "http-status-codes";
import { prisma } from "../lib/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import { customError } from "../middlewares/errorHandler.js";
import { reservePartnerNumber } from "../services/documentSequence.js";
import {
  partnerQuerySchema,
  type CreatePartnerInput,
  type UpdatePartnerInput,
} from "../validators/partners.schema.js";
import { paginate } from "../utils/pagination.js";
import { t } from "../i18n/index.js";

/*
 * Partners for the quote editor (the client dropdown, a quick-create, a
 * partner's sites) and the Clients screen (list, edit, deactivate, delete).
 *
 * A client on any quote or project is never deleted: the foreign keys are
 * RESTRICT and the quote history must stay whole. It is deactivated instead,
 * which takes it out of the dropdown for new quotes and nothing else.
 */

const partnerSelect = {
  id: true,
  partnerNumber: true,
  legalName: true,
  tradeName: true,
  businessNumber: true,
  fiscalNumber: true,
  vatNumber: true,
  billingAddress: true,
  city: true,
  email: true,
  phone: true,
  paymentTerms: true,
  isCustomer: true,
  isSupplier: true,
  isActive: true,
  version: true,
  _count: { select: { quotes: true, projects: true } },
} as const satisfies Prisma.PartnerSelect;

type PartnerRow = Prisma.PartnerGetPayload<{ select: typeof partnerSelect }>;

function toPartner({ _count, ...row }: PartnerRow) {
  // The UI needs these to explain a refused delete before it is clicked.
  return { ...row, quoteCount: _count.quotes, projectCount: _count.projects };
}

/** "" and null both clear an optional text field; undefined leaves it alone. */
function blankToNull(value: string | null | undefined): string | null | undefined {
  return value === undefined ? undefined : value || null;
}

function parseId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) {
    throw new customError("partners.invalidId", StatusCodes.BAD_REQUEST);
  }
  return id;
}

/** Customers: active ones by default (the client dropdown), any status on the Clients screen. */
export async function getPartners(req: Request, res: Response) {
  // Parsed here rather than by middleware: in Express 5 req.query is a
  // getter, so middleware cannot write the parsed value back.
  const parsed = partnerQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    throw new customError("partners.invalidFilters", StatusCodes.BAD_REQUEST);
  }
  const { q, status, page, pageSize } = parsed.data;

  const where: Prisma.PartnerWhereInput = {
    isCustomer: true,
    ...(status === "active" ? { isActive: true } : {}),
    ...(status === "inactive" ? { isActive: false } : {}),
    ...(q
      ? {
          OR: [
            { legalName: { contains: q, mode: "insensitive" as const } },
            { tradeName: { contains: q, mode: "insensitive" as const } },
            { partnerNumber: { contains: q, mode: "insensitive" as const } },
            { city: { contains: q, mode: "insensitive" as const } },
            { fiscalNumber: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  const total = await prisma.partner.count({ where });
  const { skip, take, meta } = paginate({ page, pageSize }, total);

  const rows = await prisma.partner.findMany({
    where,
    select: partnerSelect,
    orderBy: [{ isActive: "desc" }, { legalName: "asc" }, { id: "asc" }],
    skip,
    take,
  });

  res.status(StatusCodes.OK).json({ partners: rows.map(toPartner), meta });
}

export async function getPartner(req: Request, res: Response) {
  const id = parseId(req.params.id as string);
  const row = await prisma.partner.findUnique({ where: { id }, select: partnerSelect });
  if (!row) {
    throw new customError("partners.notFound", StatusCodes.NOT_FOUND);
  }
  res.status(StatusCodes.OK).json({ partner: toPartner(row) });
}

/**
 * Quick-create from the quote editor. The partner number comes from the same
 * gap-free sequence table as quote numbers, reserved in this transaction.
 */
export async function createPartner(req: Request, res: Response) {
  const input = req.body as CreatePartnerInput;

  const row = await prisma.$transaction(async (tx) => {
    const partnerNumber = await reservePartnerNumber(tx);
    return tx.partner.create({
      data: {
        partnerNumber,
        legalName: input.legalName,
        tradeName: input.tradeName || null,
        businessNumber: input.businessNumber || null,
        fiscalNumber: input.fiscalNumber || null,
        vatNumber: input.vatNumber || null,
        billingAddress: input.billingAddress || null,
        city: input.city || null,
        email: input.email || null,
        phone: input.phone || null,
        paymentTerms: input.paymentTerms || null,
        isCustomer: true,
      },
      select: partnerSelect,
    });
  });

  res.status(StatusCodes.CREATED).json({
    message: t(req, "partners.added", { name: row.legalName }),
    partner: toPartner(row),
  });
}

/**
 * Edit, deactivate or restore. Guarded by `version`: a save based on an older
 * read is refused rather than silently overwriting someone else's.
 */
export async function updatePartner(req: Request, res: Response) {
  const id = parseId(req.params.id as string);
  const { version, isActive, legalName, ...text } = req.body as UpdatePartnerInput;

  const current = await prisma.partner.findUnique({
    where: { id },
    select: { isActive: true },
  });
  if (!current) {
    throw new customError("partners.notFound", StatusCodes.NOT_FOUND);
  }

  const textData: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(text)) {
    const cleared = blankToNull(value);
    if (cleared !== undefined) textData[key] = cleared;
  }

  const { count } = await prisma.partner.updateMany({
    where: { id, version },
    data: {
      ...textData,
      ...(legalName !== undefined ? { legalName } : {}),
      ...(isActive !== undefined ? { isActive } : {}),
      version: { increment: 1 },
    },
  });
  if (count === 0) {
    throw new customError("partners.stale", StatusCodes.CONFLICT);
  }

  const row = await prisma.partner.findUniqueOrThrow({ where: { id }, select: partnerSelect });

  const key =
    isActive === undefined || isActive === current.isActive
      ? "partners.updated"
      : isActive
        ? "partners.restored"
        : "partners.deactivated";

  res.status(StatusCodes.OK).json({
    message: t(req, key, { name: row.legalName }),
    partner: toPartner(row),
  });
}

/** Only a client no quote or project refers to; its sites go with it. */
export async function deletePartner(req: Request, res: Response) {
  const id = parseId(req.params.id as string);

  const row = await prisma.partner.findUnique({ where: { id }, select: partnerSelect });
  if (!row) {
    throw new customError("partners.notFound", StatusCodes.NOT_FOUND);
  }

  // The FKs are ON DELETE RESTRICT, so the database would refuse this anyway.
  // Checking here turns a constraint violation into a message that says what
  // to do about it. A project always comes from a quote of the same client,
  // so the quote count is the one worth naming.
  if (row._count.quotes > 0 || row._count.projects > 0) {
    throw new customError("partners.stillUsed", StatusCodes.CONFLICT, {
      params: { count: Math.max(row._count.quotes, 1), name: row.legalName },
    });
  }

  await prisma.partner.delete({ where: { id } });

  res
    .status(StatusCodes.OK)
    .json({ message: t(req, "partners.deleted", { name: row.legalName }), id });
}

/** A partner's active sites, for the editor's site dropdown. */
export async function getPartnerSites(req: Request, res: Response) {
  const id = parseId(req.params.id as string);

  const partner = await prisma.partner.findUnique({ where: { id }, select: { id: true } });
  if (!partner) {
    throw new customError("partners.notFound", StatusCodes.NOT_FOUND);
  }

  const sites = await prisma.site.findMany({
    where: { partnerId: id, isActive: true },
    select: { id: true, name: true, address: true, city: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });

  res.status(StatusCodes.OK).json({ sites });
}
