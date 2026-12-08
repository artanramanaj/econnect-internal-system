import { z } from "zod";
import { paginationQuerySchema } from "./pagination.schema.js";

/*
 * Messages are i18n keys (see i18n/locales/*.json); validateBody translates
 * them per request. Bodies are strict: unknown keys are refused.
 */

/** Optional free text; "" is accepted and stored as null. */
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

/**
 * Quick-create from the quote editor: only the legal name is required, the
 * rest can be filled in later on the Clients screen. The number is assigned by
 * the server; a partner created here is a customer.
 */
export const createPartnerSchema = z.strictObject({
  legalName: z.string().trim().min(2, "validation.legalNameRequired").max(160),
  tradeName: optionalText(160),
  businessNumber: optionalText(30),
  fiscalNumber: optionalText(30),
  vatNumber: optionalText(30),
  billingAddress: optionalText(255),
  city: optionalText(80),
  // "" must pass: an untouched email field is not an invalid email.
  email: z
    .union([z.literal(""), z.email("validation.emailInvalid").max(120)])
    .nullable()
    .optional(),
  phone: optionalText(30),
  paymentTerms: optionalText(160),
});
export type CreatePartnerInput = z.infer<typeof createPartnerSchema>;

/**
 * Any subset of the fields, plus deactivate/restore, on the Clients screen.
 * `version` is the optimistic lock: the save is refused if someone else saved
 * the client in between. Nullable text clears a field.
 */
export const updatePartnerSchema = z
  .strictObject({
    legalName: z.string().trim().min(2, "validation.legalNameRequired").max(160).optional(),
    tradeName: optionalText(160),
    businessNumber: optionalText(30),
    fiscalNumber: optionalText(30),
    vatNumber: optionalText(30),
    billingAddress: optionalText(255),
    city: optionalText(80),
    email: z
      .union([z.literal(""), z.email("validation.emailInvalid").max(120)])
      .nullable()
      .optional(),
    phone: optionalText(30),
    paymentTerms: optionalText(160),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .refine(
    (data) => Object.keys(data).some((key) => key !== "version"),
    "validation.nothingToUpdate",
  );
export type UpdatePartnerInput = z.infer<typeof updatePartnerSchema>;

export const PARTNER_STATUSES = ["active", "inactive", "all"] as const;

/**
 * The client dropdown (active customers, the default) and the Clients screen
 * (any status), searched by name, number, city or fiscal number.
 */
export const partnerQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  status: z.enum(PARTNER_STATUSES).default("active"),
});
export type PartnerQueryInput = z.infer<typeof partnerQuerySchema>;
