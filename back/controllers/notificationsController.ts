import type { Request, Response } from "express";
import { StatusCodes } from "http-status-codes";
import { customError } from "../middlewares/errorHandler.js";
import { join } from "../services/notificationHub.js";
import {
  listMine,
  listSent,
  markAllRead,
  markRead,
  sendManual,
  sendOptions,
  unreadCount,
} from "../services/notificationService.js";
import { getEffectivePermissions } from "../services/permissionService.js";
import { paginationQuerySchema } from "../validators/pagination.schema.js";
import {
  notificationQuerySchema,
  type SendNotificationInput,
} from "../validators/notifications.schema.js";
import { actorId } from "../utils/actor.js";
import { ACCESS_TOKEN_TTL_MS } from "../utils/tokenUtils.js";
import { t } from "../i18n/index.js";

/*
 * A person's own notifications, the live stream that announces new ones, and
 * the screen from which an admin or a super admin sends one. The rules are in
 * services/notificationService.ts; this file validates, maps and translates.
 */

function parseId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) {
    throw new customError("notifications.invalidId", StatusCodes.BAD_REQUEST);
  }
  return id;
}

/* ---------- the live stream ---------- */

/** A comment line this often keeps a proxy from closing a quiet stream. */
const HEARTBEAT_MS = 25_000;
/**
 * How long the browser waits before it reconnects by itself. Short: nothing is
 * pushed to it meanwhile (it reads what it missed when it is back).
 */
const RETRY_MS = 1_000;
/** The longest delay a Node timer can hold. */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * GET /api/notifications/stream — Server-Sent Events. The response stays open
 * and each notification written for this person is pushed down it.
 *
 * The stream lives exactly as long as the access token that opened it: the
 * server ends it at the token's expiry and the browser comes back with
 * whatever session it then has. Someone suspended or signed out therefore
 * stops receiving when their token does, with nothing else to switch off.
 */
export function getStream(req: Request, res: Response) {
  const userId = actorId(req);
  const expiresAt = req.user?.exp ? req.user.exp * 1000 : Date.now() + ACCESS_TOKEN_TTL_MS;

  res.writeHead(StatusCodes.OK, {
    "Content-Type": "text/event-stream",
    // no-transform: a proxy that compresses would hold events back to fill its buffer.
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    // nginx buffers responses unless told not to.
    "X-Accel-Buffering": "no",
  });
  res.write(`retry: ${RETRY_MS}\n\n`);

  const leave = join(userId, res);
  const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), HEARTBEAT_MS);
  const expiry = setTimeout(
    () => res.end(),
    Math.min(Math.max(0, expiresAt - Date.now()), MAX_TIMER_MS),
  );

  // Fires when the browser goes away and when the stream is ended above.
  res.on("close", () => {
    clearInterval(heartbeat);
    clearTimeout(expiry);
    leave();
  });
}

/* ---------- a person's own notifications ---------- */

export async function getNotifications(req: Request, res: Response) {
  // Parsed here rather than by middleware: in Express 5 req.query is a getter.
  const parsed = notificationQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    throw new customError("notifications.invalidPage", StatusCodes.BAD_REQUEST);
  }
  const { before, limit, unread } = parsed.data;

  const result = await listMine(actorId(req), { before, limit, unreadOnly: unread === "1" });
  res.status(StatusCodes.OK).json(result);
}

export async function getUnreadCount(req: Request, res: Response) {
  res.status(StatusCodes.OK).json({ unread: await unreadCount(actorId(req)) });
}

export async function postRead(req: Request, res: Response) {
  const id = parseId(req.params.id as string);
  res.status(StatusCodes.OK).json({ unread: await markRead(actorId(req), id) });
}

export async function postReadAll(req: Request, res: Response) {
  const unread = await markAllRead(actorId(req));
  res.status(StatusCodes.OK).json({ message: t(req, "notifications.allRead"), unread });
}

/* ---------- sending one ---------- */

export async function getSendOptions(req: Request, res: Response) {
  res.status(StatusCodes.OK).json(await sendOptions(actorId(req)));
}

export async function postNotification(req: Request, res: Response) {
  const count = await sendManual(actorId(req), req.body as SendNotificationInput);
  res.status(StatusCodes.CREATED).json({ message: t(req, "notifications.sent", { count }) });
}

export async function getSent(req: Request, res: Response) {
  const parsed = paginationQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    throw new customError("notifications.invalidPage", StatusCodes.BAD_REQUEST);
  }

  const me = actorId(req);
  // notification.send at ALL sees what everyone sent; at OWN, only their own.
  const send = (await getEffectivePermissions(me)).find((p) => p.code === "notification.send");
  res.status(StatusCodes.OK).json(await listSent(me, send?.scope === "ALL", parsed.data));
}
