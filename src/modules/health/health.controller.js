import * as healthService from "./health.service.js";

export async function check(req, res, next) {
  res.set("Cache-Control", "no-store");
  try {
    return res.status(200).json({ success: true, data: await healthService.checkHealth() });
  } catch (error) {
    return next(error);
  }
}
