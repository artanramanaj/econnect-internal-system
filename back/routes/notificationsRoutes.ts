import { Router } from "express";
import {
  getNotifications,
  getSendOptions,
  getSent,
  getStream,
  getUnreadCount,
  postNotification,
  postRead,
  postReadAll,
} from "../controllers/notificationsController.js";
import { authenticate } from "../middlewares/authenticate.js";
import { requirePermission } from "../middlewares/requirePermission.js";
import { validateBody } from "../middlewares/validate.js";
import { sendNotificationSchema } from "../validators/notifications.schema.js";

const router = Router();

// Sending is for admins and super admins; reading one's own is for everyone.
const canSend = requirePermission("notification.send");

router.use(authenticate);

// The live stream (Server-Sent Events): stays open, see the controller.
router.get("/stream", getStream);

router.get("/", getNotifications);
router.get("/unread-count", getUnreadCount);
// No body on either, so no validateBody (req.body is undefined in Express 5).
router.post("/read-all", postReadAll);
router.post("/:id/read", postRead);

router.get("/send-options", canSend, getSendOptions);
router.get("/sent", canSend, getSent);
router.post("/", canSend, validateBody(sendNotificationSchema), postNotification);

export default router;
