import * as service from "./game-sessions.service.js";

function input(req) {
  return {
    groupId: req.validated.params.groupId,
    userId: req.user._id,
    sessionId: req.validated.params.sessionId,
    ...req.validated.body,
    ...req.validated.query,
  };
}
async function respond(req, res, next, operation, status = 200) {
  try {
    return res.status(status).json({ success: true, data: await operation(input(req)) });
  } catch (error) {
    return next(error);
  }
}
export const create = (req, res, next) => respond(req, res, next, service.createLegacySession, 201);
export const list = (req, res, next) => respond(req, res, next, service.listGameSessions);
export const detail = (req, res, next) => respond(req, res, next, service.getGameSession);
export const selectParticipants = (req, res, next) =>
  respond(req, res, next, service.selectSessionParticipants);
export const adjustParticipants = (req, res, next) =>
  respond(req, res, next, service.adjustSessionParticipants);
export const setSelfEnrollment = (req, res, next) =>
  respond(req, res, next, service.setSessionSelfEnrollment);
export const joinParticipants = (req, res, next) =>
  respond(req, res, next, (data) => service.changeOwnSessionParticipation({ ...data, join: true }));
export const leaveParticipants = (req, res, next) =>
  respond(req, res, next, (data) =>
    service.changeOwnSessionParticipation({ ...data, join: false }),
  );
export const markReady = (req, res, next) =>
  respond(req, res, next, (data) => service.setSessionReadiness({ ...data, isReady: true }));
export const unmarkReady = (req, res, next) =>
  respond(req, res, next, (data) => service.setSessionReadiness({ ...data, isReady: false }));
export const start = (req, res, next) => respond(req, res, next, service.startGameSession);
export const complete = (req, res, next) =>
  respond(req, res, next, (data) => service.finishGameSession({ ...data, cancel: false }));
export const cancel = (req, res, next) =>
  respond(req, res, next, (data) => service.finishGameSession({ ...data, cancel: true }));
