import { randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";
import Session from "../../src/models/Session.js";
import env from "../../src/config/env.js";

export async function createTestAccessToken(userId) {
  const session = await Session.create({
    user: userId,
    refreshHash: randomBytes(32).toString("hex"),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  return jwt.sign({ sid: session._id.toString() }, env.jwtSecret, {
    subject: userId.toString(),
    expiresIn: "1h",
    algorithm: "HS256",
  });
}
