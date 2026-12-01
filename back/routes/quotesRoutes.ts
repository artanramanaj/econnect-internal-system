import { Router } from "express";
import {
  getQuote,
  getQuoteOptions,
  getQuotePdf,
  getQuoteRevisions,
  getQuotes,
  getRevisionPdf,
  postApprove,
  postNewVersion,
  postProject,
  postQuote,
  postReject,
  postStatus,
  putQuote,
} from "../controllers/quotesController.js";
import { authenticate } from "../middlewares/authenticate.js";
import { requirePermission } from "../middlewares/requirePermission.js";
import { validateBody } from "../middlewares/validate.js";
import {
  changeStatusSchema,
  createProjectSchema,
  createQuoteSchema,
  rejectQuoteSchema,
  updateQuoteSchema,
} from "../validators/quotes.schema.js";

const router = Router();

// Anyone with a part in the quote's life may read it.
const canRead = requirePermission(["quote.manage", "quote.accept", "quote.approve"]);
// Writing needs both: a line's price is defined on its cost, so a quote
// cannot be built by someone who may not see cost.
const canManage = requirePermission("quote.manage");
const canSeeCost = requirePermission("quote.view_cost");
const canApprove = requirePermission("quote.approve");
const canAccept = requirePermission("quote.accept");
// The status menu: quote.manage for most targets, quote.accept for Accepted.
// The service checks the target against the person's rights.
const canChangeStatus = requirePermission(["quote.manage", "quote.accept"]);

router.use(authenticate);

router.get("/", canRead, getQuotes);
// Declared before "/:id", which would otherwise take "options" for an id.
router.get("/options", canRead, getQuoteOptions);
router.get("/:id", canRead, getQuote);
router.get("/:id/revisions", canRead, getQuoteRevisions);
// The PDF: the current version (stored once sent, else a preview), or an
// earlier version as it was sent.
router.get("/:id/pdf", canRead, getQuotePdf);
router.get("/:id/revisions/:revisionId/pdf", canRead, getRevisionPdf);

router.post("/", canManage, canSeeCost, validateBody(createQuoteSchema), postQuote);
// Save changes: edits the current revision in place (until the quote is sent).
router.put("/:id", canManage, canSeeCost, validateBody(updateQuoteSchema), putQuote);
// Save as a new version: the next revision (once the client has the offer).
router.post("/:id/revisions", canManage, canSeeCost, validateBody(updateQuoteSchema), postNewVersion);
router.post("/:id/status", canChangeStatus, validateBody(changeStatusSchema), postStatus);
// The project of a quote that was accepted without one (accepting creates it).
router.post("/:id/project", canAccept, validateBody(createProjectSchema), postProject);

// No body on approve, so no validateBody (req.body is undefined in Express 5).
router.post("/:id/approve", canApprove, postApprove);
router.post("/:id/reject", canApprove, validateBody(rejectQuoteSchema), postReject);

export default router;
