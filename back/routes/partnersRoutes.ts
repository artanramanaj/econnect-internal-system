import { Router } from "express";
import {
  createPartner,
  deletePartner,
  getPartner,
  getPartners,
  getPartnerSites,
  updatePartner,
} from "../controllers/partnersController.js";
import { authenticate } from "../middlewares/authenticate.js";
import { requirePermission } from "../middlewares/requirePermission.js";
import { validateBody } from "../middlewares/validate.js";
import { createPartnerSchema, updatePartnerSchema } from "../validators/partners.schema.js";

const router = Router();

// The Clients screen is partner.view / partner.manage. Whoever writes quotes
// or keeps the catalogue must still be able to pick a client and quick-create
// one from the quote editor, so those codes read and create too.
const canRead = requirePermission([
  "quote.manage",
  "catalog.view",
  "catalog.manage",
  "partner.view",
  "partner.manage",
]);
const canCreate = requirePermission(["quote.manage", "catalog.manage", "partner.manage"]);
const canManage = requirePermission("partner.manage");

router.use(authenticate);

router.get("/", canRead, getPartners);
router.post("/", canCreate, validateBody(createPartnerSchema), createPartner);
router.get("/:id", canRead, getPartner);
router.patch("/:id", canManage, validateBody(updatePartnerSchema), updatePartner);
router.delete("/:id", canManage, deletePartner);
router.get("/:id/sites", canRead, getPartnerSites);

export default router;
