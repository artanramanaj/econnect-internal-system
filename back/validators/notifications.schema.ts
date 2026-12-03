import { z } from "zod";
import { PAGE_SIZE_MAX } from "./pagination.schema.js";

/** The most people one manual notification can name. "ALL" has no such limit. */
const MAX_CHOSEN = 500;

/**
 * POST /api/notifications: a notification typed by an admin or a super admin.
 * The text is stored as typed — it is the sender's own words, in whichever
 * language they wrote it.
 */
export const sendNotificationSchema = z
  .strictObject({
    title: z.string().trim().min(2, "validation.notificationTitleRequired").max(150),
    body: z.string().trim().min(2, "validation.notificationBodyRequired").max(2000),
    // ALL: every active account. SELECTED: the accounts in userIds.
    audience: z.enum(["ALL", "SELECTED"]),
    userIds: z.array(z.number().int().positive()).max(MAX_CHOSEN).optional(),
  })
  .superRefine((body, ctx) => {
    if (body.audience === "SELECTED" && !body.userIds?.length) {
      ctx.addIssue({ code: "custom", path: ["userIds"], message: "validation.recipientsRequired" });
    }
  });
export type SendNotificationInput = z.infer<typeof sendNotificationSchema>;

export const NOTIFICATION_BATCH_DEFAULT = 20;

/**
 * A person's own list, read in batches as they scroll: `before` is the id of
 * the oldest notification they already have (absent: start from the newest),
 * and `unread=1` keeps only what is unread.
 *
 * A cursor, not a page number: the list moves while it is being read (one
 * arrives on top, one is read out of the unread view), which would shift every
 * page and repeat or skip rows.
 */
export const notificationQuerySchema = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(NOTIFICATION_BATCH_DEFAULT),
  unread: z.enum(["1"]).optional(),
});
export type NotificationQuery = z.infer<typeof notificationQuerySchema>;
