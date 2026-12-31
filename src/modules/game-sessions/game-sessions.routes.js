import { Router } from "express";
import authMiddleware from "../../middlewares/auth.middleware.js";
import { validate } from "../../middlewares/validation.middleware.js";
import * as controller from "./game-sessions.controller.js";
import {
  createSessionSchema,
  listSessionsSchema,
  sessionParamSchema,
  selectParticipantsSchema,
  adjustParticipantsSchema,
  selfEnrollmentSchema,
  readinessSchema,
} from "./game-sessions.validation.js";

const router = Router({ mergeParams: true });
router.use(authMiddleware);
router.post("/", validate(createSessionSchema), controller.create);
router.get("/", validate(listSessionsSchema), controller.list);
router.get("/:sessionId", validate(sessionParamSchema), controller.detail);
router.put(
  "/:sessionId/participants",
  validate(selectParticipantsSchema),
  controller.selectParticipants,
);
router.patch(
  "/:sessionId/participants",
  validate(adjustParticipantsSchema),
  controller.adjustParticipants,
);
router.post("/:sessionId/participants/me", validate(readinessSchema), controller.joinParticipants);
router.delete(
  "/:sessionId/participants/me",
  validate(readinessSchema),
  controller.leaveParticipants,
);
router.patch(
  "/:sessionId/self-enrollment",
  validate(selfEnrollmentSchema),
  controller.setSelfEnrollment,
);
router.post("/:sessionId/ready", validate(readinessSchema), controller.markReady);
router.delete("/:sessionId/ready", validate(readinessSchema), controller.unmarkReady);
router.post("/:sessionId/start", validate(sessionParamSchema), controller.start);
router.post("/:sessionId/complete", validate(sessionParamSchema), controller.complete);
router.post("/:sessionId/cancel", validate(sessionParamSchema), controller.cancel);
export default router;
