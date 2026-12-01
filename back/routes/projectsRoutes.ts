import { Router } from "express";
import { getProject, getProjects } from "../controllers/projectsController.js";
import { authenticate } from "../middlewares/authenticate.js";
import { requirePermission } from "../middlewares/requirePermission.js";

const router = Router();

// project.manage at either scope: the controller narrows an OWN-scoped
// viewer (a project manager) to the projects they manage.
const canRead = requirePermission("project.manage");

router.use(authenticate);

// Projects are created by accepting a quote (POST /api/quotes/:id/status);
// there is no POST here.
router.get("/", canRead, getProjects);
router.get("/:id", canRead, getProject);

export default router;
