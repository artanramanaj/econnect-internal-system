import { Router } from "express";
import { getSettings, patchSettings } from "../controllers/settingsController.js";
import { authenticate } from "../middlewares/authenticate.js";
import { requirePermission } from "../middlewares/requirePermission.js";
import { validateBody } from "../middlewares/validate.js";
import { saveSettingsSchema } from "../validators/settings.schema.js";

const router = Router();

// A super admin edits (admin.settings); an admin only looks (admin.settings.view).
const canRead = requirePermission(["admin.settings", "admin.settings.view"]);
const canEdit = requirePermission("admin.settings");

router.use(authenticate);

router.get("/", canRead, getSettings);
router.patch("/", canEdit, validateBody(saveSettingsSchema), patchSettings);

export default router;
