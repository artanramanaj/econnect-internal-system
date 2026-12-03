import type { NotificationType } from "../generated/prisma/enums.js";

/*
 * The rules of notifications that need no database: who a type is addressed
 * to, who is left out, and what recipients see as the sender. Kept apart from
 * notificationService.ts so they can be tested on their own.
 */

/** Written by the system when something happens; MANUAL is typed by a person. */
export type AutomaticType = Exclude<NotificationType, "MANUAL">;

/**
 * What the text of each automatic type is filled with. Stored on the row and
 * interpolated by the client into `notifications.types.<TYPE>.*`, so the
 * names here are the placeholders of those translations. `actorName` is added
 * by the service whenever a signed-in person caused the event.
 */
export interface NotificationParams {
  QUOTE_PENDING_APPROVAL: { quoteNumber: string };
  QUOTE_APPROVED: { quoteNumber: string };
  QUOTE_REJECTED: { quoteNumber: string; note: string };
  QUOTE_ACCEPTED: { quoteNumber: string; projectNumber: string; pmName: string };
  USER_REGISTERED: { name: string; username: string };
}

/**
 * The types addressed to everyone who holds one of these permissions. A type
 * that is not listed names its recipients itself (an approval or a rejection
 * goes to whoever saved the quote).
 */
export const AUDIENCE: Partial<Record<AutomaticType, readonly string[]>> = {
  // The people who can approve it.
  QUOTE_PENDING_APPROVAL: ["quote.approve"],
  // Admins hold project.manage at ALL, project managers at OWN.
  QUOTE_ACCEPTED: ["project.manage"],
  // The people who can activate the account.
  USER_REGISTERED: ["admin.users", "admin.users.non_admin"],
};

/**
 * Who is actually told: each candidate once, and never the person who caused
 * the event. They know what they just did.
 */
export function recipientIds(candidates: Iterable<number>, actorId: number | null): number[] {
  return [...new Set(candidates)].filter((id) => id !== actorId);
}

/**
 * What recipients see as the sender. Every automatic notification is the
 * system's; a manual one is the system's when a super admin sent it, and
 * carries the sender's name otherwise.
 */
export function sentAsSystem(type: NotificationType, senderIsSuperAdmin: boolean): boolean {
  return type !== "MANUAL" || senderIsSuperAdmin;
}
