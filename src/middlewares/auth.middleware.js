import jwt from "jsonwebtoken";
import User from "../models/User.js";
import Session from "../models/Session.js";
import mongoose from "mongoose";
import env from "../config/env.js";
import AppError from "../shared/errors/AppError.js";

function verifyAccessToken(token) {
  try {
    return jwt.verify(token, env.jwtSecret, { algorithms: ["HS256"] });
  } catch {
    throw new AppError("AUTH_TOKEN_INVALID", "Token invalido ou expirado.", 401);
  }
}

export default async function authMiddleware(req, res, next) {
  try {
    const header = req.get("authorization");
    if (!header?.startsWith("Bearer "))
      throw new AppError("AUTH_TOKEN_REQUIRED", "Token de autenticacao obrigatorio.", 401);

    const token = header.slice(7).trim();
    if (!token)
      throw new AppError("AUTH_TOKEN_REQUIRED", "Token de autenticacao obrigatorio.", 401);

    const payload = verifyAccessToken(token);
    if (!mongoose.isValidObjectId(payload.sid))
      throw new AppError("AUTH_TOKEN_INVALID", "Token invalido.", 401);
    const session = await Session.findOne({
      _id: payload.sid,
      user: payload.sub,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    });
    if (!session) throw new AppError("AUTH_TOKEN_INVALID", "Sessao invalida.", 401);
    const user = await User.findOne({ _id: payload.sub, isActive: true });
    if (!user) throw new AppError("AUTH_TOKEN_INVALID", "Token invalido.", 401);

    req.user = user;
    req.authSession = session;
    return next();
  } catch (error) {
    return next(error);
  }
}
