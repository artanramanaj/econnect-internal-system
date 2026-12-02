import { Router } from "express";
import { getDashboard } from "../controllers/dashboardController.js";
import { authenticate } from "../middlewares/authenticate.js";
import { requirePermission } from "../middlewares/requirePermission.js";

const router = Router();

// report.sales at either scope: the controller narrows an OWN-scoped viewer
// (a sales user) to the quotes they wrote.
const canRead = requirePermission("report.sales");

router.use(authenticate);

router.get("/", canRead, getDashboard);

export default router;
