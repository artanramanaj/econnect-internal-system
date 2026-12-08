import type { Request, Response } from "express";
import { StatusCodes } from "http-status-codes";
import { hasPermission } from "../services/permissionService.js";
import { getAllSettings, saveSettings } from "../services/settingsService.js";
import type { SaveSettingsInput } from "../validators/settings.schema.js";
import { actorId } from "../utils/actor.js";
import { t } from "../i18n/index.js";

/*
 * The System Settings screen: eConnect's details for the quote PDF, the
 * approval threshold and what a new quote starts with. Reading needs
 * admin.settings or admin.settings.view (routes/settingsRoutes.ts); only
 * admin.settings may save, and `canEdit` tells the screen which it is.
 *
 * Values leave as strings, labels as nothing: the client words each key.
 */

/** GET /api/settings */
export async function getSettings(req: Request, res: Response) {
  const [settings, canEdit] = await Promise.all([
    getAllSettings(),
    hasPermission(actorId(req), "admin.settings"),
  ]);
  res.status(StatusCodes.OK).json({ settings, canEdit });
}

/** PATCH /api/settings: the keys that changed, already checked by the schema. */
export async function patchSettings(req: Request, res: Response) {
  await saveSettings(req.body as SaveSettingsInput, actorId(req));
  res.status(StatusCodes.OK).json({
    message: t(req, "settings.saved"),
    settings: await getAllSettings(),
    canEdit: true,
  });
}
