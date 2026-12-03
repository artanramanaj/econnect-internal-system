import { StatusCodes } from "http-status-codes";
import { prisma } from "../lib/prisma.js";
import { afterCommit, transaction } from "../lib/afterCommit.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { NotificationType } from "../generated/prisma/enums.js";
import { customError } from "../middlewares/errorHandler.js";
import { paginate } from "../utils/pagination.js";
import { personName, personSelect } from "../utils/person.js";
import type { PaginationQuery } from "../validators/pagination.schema.js";
import type { SendNotificationInput } from "../validators/notifications.schema.js";
import { publish } from "./notificationHub.js";
import {
  AUDIENCE,
  recipientIds,
  sentAsSystem,
  type AutomaticType,
  type NotificationParams,
} from "./notificationRules.js";
import { holdersWhere } from "./permissionService.js";
import { ACTIVE_SUPER_ADMIN } from "./userAdminService.js";

/*
 * Notifications: written here, read here, pushed from here.
 *  - An automatic one is written by `notify(tx, …)` inside the transaction of
 *    the event it reports, so it exists exactly when that event committed.
 *  - A manual one is typed by an admin or a super admin (`sendManual`).
 *  - Either way the row is pushed to the recipients' open browsers once its
 *    transaction has committed (lib/afterCommit.ts, notificationHub.ts). The
 *    push is a convenience: whoever was not listening finds the row in their
 *    list, which is always read from the database.
 * Who is told, and what they see as the sender, is in notificationRules.ts.
 */

type Tx = Prisma.TransactionClient;

const notificationSelect = {
  id: true,
  type: true,
  params: true,
  title: true,
  body: true,
  fromSystem: true,
  quoteId: true,
  createdAt: true,
  createdBy: { select: personSelect },
} as const satisfies Prisma.NotificationSelect;

type NotificationRow = Prisma.NotificationGetPayload<{ select: typeof notificationSelect }>;

/** A notification as its recipient sees it: in the list and on the stream alike. */
export interface NotificationDto {
  id: number;
  type: NotificationType;
  /** Automatic types: what the client interpolates into the translated text. */
  params: Record<string, string> | null;
  /** MANUAL only: the text as typed. */
  title: string | null;
  body: string | null;
  /** Null: the system. The person behind a "System" message is never sent. */
  sender: { name: string } | null;
  quoteId: number | null;
  createdAt: Date;
  readAt: Date | null;
}

function toDto(row: NotificationRow, readAt: Date | null): NotificationDto {
  return {
    id: row.id,
    type: row.type,
    params: (row.params as Record<string, string> | null) ?? null,
    title: row.title,
    body: row.body,
    sender: row.fromSystem || !row.createdBy ? null : { name: personName(row.createdBy) },
    quoteId: row.quoteId,
    createdAt: row.createdAt,
    readAt,
  };
}

/** The row, its recipients, and the push once the transaction has committed. */
async function write(
  tx: Tx,
  data: Prisma.NotificationUncheckedCreateInput,
  userIds: number[],
): Promise<void> {
  const row = await tx.notification.create({
    data: { ...data, recipients: { createMany: { data: userIds.map((userId) => ({ userId })) } } },
    select: notificationSelect,
  });
  afterCommit(tx, () => publish(userIds, "notification", toDto(row, null)));
}

export interface NotifyEvent<T extends AutomaticType> {
  type: T;
  params: NotificationParams[T];
  /** Whoever caused it: never among the recipients. Null when nobody was signed in. */
  actorId: number | null;
  quoteId?: number;
  /** The recipients of a type that names them; otherwise the type's audience. */
  to?: number[];
}

/**
 * Reports an event, inside the transaction that makes it. `tx` must come from
 * `transaction()` (lib/afterCommit.ts), which is what delivers the push.
 * Every read is one flat query: a transaction has a single connection.
 */
export async function notify<T extends AutomaticType>(tx: Tx, event: NotifyEvent<T>): Promise<void> {
  const audience = AUDIENCE[event.type];
  let candidates = event.to ?? [];
  if (!event.to && audience) {
    const holders = await tx.user.findMany({ where: holdersWhere(audience), select: { id: true } });
    candidates = holders.map((user) => user.id);
  }

  const userIds = recipientIds(candidates, event.actorId);
  // The only approver saved it, say: nobody is left to tell.
  if (!userIds.length) return;

  const actor =
    event.actorId === null
      ? null
      : await tx.user.findUnique({ where: { id: event.actorId }, select: personSelect });

  await write(
    tx,
    {
      type: event.type,
      params: { ...event.params, ...(actor ? { actorName: personName(actor) } : {}) },
      fromSystem: sentAsSystem(event.type, false),
      createdById: event.actorId,
      quoteId: event.quoteId ?? null,
    },
    userIds,
  );
}

/* ---------- a person's own notifications ---------- */

export function unreadCount(userId: number): Promise<number> {
  return prisma.notificationRecipient.count({ where: { userId, readAt: null } });
}

/**
 * A batch of the person's notifications, newest first: the `limit` ones older
 * than `before`, or the newest when there is no cursor. `hasMore` says whether
 * older ones are left after this batch.
 */
export async function listMine(
  userId: number,
  query: { before?: number; limit: number; unreadOnly: boolean },
): Promise<{ notifications: NotificationDto[]; hasMore: boolean; unread: number }> {
  const [rows, unread] = await Promise.all([
    prisma.notificationRecipient.findMany({
      where: {
        userId,
        ...(query.unreadOnly ? { readAt: null } : {}),
        ...(query.before ? { notificationId: { lt: query.before } } : {}),
      },
      // Ids grow with time, and (userId, notificationId) is the primary key.
      orderBy: { notificationId: "desc" },
      // One more than asked for: its presence is the answer to "is there more?".
      take: query.limit + 1,
      select: { readAt: true, notification: { select: notificationSelect } },
    }),
    unreadCount(userId),
  ]);

  return {
    notifications: rows.slice(0, query.limit).map((row) => toDto(row.notification, row.readAt)),
    hasMore: rows.length > query.limit,
    unread,
  };
}

/** The person's other tabs learn the new count too. */
async function announceUnread(userId: number): Promise<number> {
  const unread = await unreadCount(userId);
  publish([userId], "unread", { unread });
  return unread;
}

/** Marks one of the person's notifications read; returns what is still unread. */
export async function markRead(userId: number, notificationId: number): Promise<number> {
  const marked = await prisma.notificationRecipient.updateMany({
    where: { userId, notificationId, readAt: null },
    data: { readAt: new Date() },
  });
  if (marked.count > 0) return announceUnread(userId);

  // Nothing changed: already read is fine, someone else's (or none) is not found.
  const mine = await prisma.notificationRecipient.findUnique({
    where: { userId_notificationId: { userId, notificationId } },
    select: { userId: true },
  });
  if (!mine) {
    throw new customError("notifications.notFound", StatusCodes.NOT_FOUND);
  }
  return unreadCount(userId);
}

export async function markAllRead(userId: number): Promise<number> {
  await prisma.notificationRecipient.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  });
  return announceUnread(userId);
}

/* ---------- manual notifications ---------- */

async function isSuperAdmin(userId: number): Promise<boolean> {
  // From the database, not the token: a group changed a minute ago counts.
  return (await prisma.user.count({ where: { id: userId, ...ACTIVE_SUPER_ADMIN } })) > 0;
}

/** What the send form needs: who can be chosen, and how the message will be signed. */
export async function sendOptions(senderId: number) {
  const [users, superAdmin] = await Promise.all([
    prisma.user.findMany({
      // Never the sender: nobody notifies themselves.
      where: { status: "ACTIVE", id: { not: senderId } },
      select: { id: true, ...personSelect, roles: { select: { role: { select: { code: true } } } } },
    }),
    isSuperAdmin(senderId),
  ]);

  return {
    users: users
      .map((user) => ({
        id: user.id,
        name: personName(user),
        username: user.username,
        roles: user.roles.map((held) => held.role.code),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    fromSystem: sentAsSystem("MANUAL", superAdmin),
  };
}

/**
 * Sends a typed notification to every active account or to the chosen ones.
 * Returns how many people received it.
 */
export async function sendManual(senderId: number, input: SendNotificationInput): Promise<number> {
  const fromSystem = sentAsSystem("MANUAL", await isSuperAdmin(senderId));
  const chosen = input.audience === "ALL" ? null : [...new Set(input.userIds ?? [])];

  return transaction(async (tx) => {
    const found = await tx.user.findMany({
      where: {
        status: "ACTIVE",
        id: chosen ? { in: chosen, not: senderId } : { not: senderId },
      },
      select: { id: true },
    });
    // Every id sent must be a person who can receive it, or none is sent.
    if (chosen && found.length !== chosen.length) {
      throw new customError("notifications.invalidRecipients", StatusCodes.BAD_REQUEST);
    }
    if (!found.length) {
      throw new customError("notifications.noRecipients", StatusCodes.BAD_REQUEST);
    }

    const userIds = found.map((user) => user.id);
    await write(
      tx,
      {
        type: "MANUAL",
        title: input.title,
        body: input.body,
        fromSystem,
        toAll: input.audience === "ALL",
        createdById: senderId,
      },
      userIds,
    );
    return userIds.length;
  });
}

const sentSelect = {
  id: true,
  title: true,
  body: true,
  toAll: true,
  fromSystem: true,
  createdAt: true,
  createdBy: { select: personSelect },
  _count: { select: { recipients: true } },
} as const satisfies Prisma.NotificationSelect;

/**
 * The manual notifications that were sent, newest first. `seesAll` is
 * notification.send at ALL (a super admin): everyone's, with who sent each.
 * At OWN, only the viewer's own — so the list never tells an admin who is
 * behind a "System" message.
 */
export async function listSent(viewerId: number, seesAll: boolean, query: PaginationQuery) {
  const where: Prisma.NotificationWhereInput = {
    type: "MANUAL",
    ...(seesAll ? {} : { createdById: viewerId }),
  };

  const total = await prisma.notification.count({ where });
  const { skip, take, meta } = paginate(query, total);

  const rows = await prisma.notification.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip,
    take,
    select: sentSelect,
  });

  const readRows = rows.length
    ? await prisma.notificationRecipient.groupBy({
        by: ["notificationId"],
        where: { notificationId: { in: rows.map((row) => row.id) }, readAt: { not: null } },
        _count: { _all: true },
      })
    : [];
  const readBy = new Map(readRows.map((row) => [row.notificationId, row._count._all]));

  return {
    sent: rows.map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      toAll: row.toAll,
      fromSystem: row.fromSystem,
      recipients: row._count.recipients,
      read: readBy.get(row.id) ?? 0,
      createdAt: row.createdAt,
      ...(seesAll ? { sentBy: row.createdBy ? personName(row.createdBy) : null } : {}),
    })),
    meta,
  };
}
