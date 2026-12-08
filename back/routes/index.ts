import { Router } from "express";
import authRoutes from "./authRoutes.js";
import userRoutes from "./userRoutes.js";
import peopleRoutes from "./peopleRoutes.js";
import roleRoutes from "./roleRoutes.js";
import positionsRoutes from "./positionsRoutes.js";
import itemsRoutes from "./itemsRoutes.js";
import { brandsRoutes, categoriesRoutes } from "./catalogRefsRoutes.js";
import partnersRoutes from "./partnersRoutes.js";
import quotesRoutes from "./quotesRoutes.js";
import projectsRoutes from "./projectsRoutes.js";
import dashboardRoutes from "./dashboardRoutes.js";
import notificationsRoutes from "./notificationsRoutes.js";
import settingsRoutes from "./settingsRoutes.js";

const router = Router();

router.use("/auth", authRoutes);
// /users is keyed by user id (accounts); /people by employee id (the roster,
// which includes staff who have no login at all).
router.use("/users", userRoutes);
router.use("/people", peopleRoutes);
router.use("/roles", roleRoutes);
router.use("/positions", positionsRoutes);
router.use("/items", itemsRoutes);
router.use("/categories", categoriesRoutes);
router.use("/brands", brandsRoutes);
router.use("/partners", partnersRoutes);
router.use("/quotes", quotesRoutes);
router.use("/projects", projectsRoutes);
router.use("/dashboard", dashboardRoutes);
router.use("/notifications", notificationsRoutes);
router.use("/settings", settingsRoutes);

export default router;
