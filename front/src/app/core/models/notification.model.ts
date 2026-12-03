import { PageMeta } from './pagination.model';

/** MANUAL is typed by an admin or a super admin; the others are written by the system. */
export type NotificationType =
  | 'QUOTE_PENDING_APPROVAL'
  | 'QUOTE_APPROVED'
  | 'QUOTE_REJECTED'
  | 'QUOTE_ACCEPTED'
  | 'USER_REGISTERED'
  | 'MANUAL';

/**
 * A notification as its recipient gets it, in the list and on the live stream
 * alike. Named so because `Notification` is the browser's own (desktop) one.
 */
export interface AppNotification {
  id: number;
  type: NotificationType;
  /**
   * Automatic types: the values of `notifications.types.<TYPE>.title|text`.
   * The server sends no text for these, so a language switch re-renders them.
   */
  params: Record<string, string> | null;
  /** MANUAL only: the text as the sender typed it. */
  title: string | null;
  body: string | null;
  /** Null: the system. */
  sender: { name: string } | null;
  quoteId: number | null;
  createdAt: string;
  readAt: string | null;
}

/** One batch of the list, newest first; the list is read in batches as it is scrolled. */
export interface NotificationsResponse {
  notifications: AppNotification[];
  /** Older ones are left after this batch. */
  hasMore: boolean;
  /** Everything unread, whatever the batch or the filter. */
  unread: number;
}

export interface UnreadResponse {
  unread: number;
}

/* ---------- sending one ---------- */

export type NotificationAudience = 'ALL' | 'SELECTED';

/** Someone a manual notification can be sent to. */
export interface NotificationRecipient {
  id: number;
  name: string;
  username: string;
  /** Group codes, rendered with the roleName pipe. */
  roles: string[];
}

export interface SendOptionsResponse {
  /** Every active account but the sender's own. */
  users: NotificationRecipient[];
  /** How this sender's messages are signed: "System" (a super admin) or their name. */
  fromSystem: boolean;
}

export interface SendNotificationRequest {
  title: string;
  body: string;
  audience: NotificationAudience;
  userIds?: number[];
}

export interface SentNotification {
  id: number;
  title: string | null;
  body: string | null;
  toAll: boolean;
  fromSystem: boolean;
  /** How many people received it, and how many of them have read it. */
  recipients: number;
  read: number;
  createdAt: string;
  /** Present only for someone who sees what everyone sent (a super admin). */
  sentBy?: string | null;
}

export interface SentResponse {
  sent: SentNotification[];
  meta: PageMeta;
}
