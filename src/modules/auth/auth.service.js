import { createHash, createHmac, randomBytes } from "node:crypto";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import User from "../../models/User.js";
import Session from "../../models/Session.js";
import AccountToken from "../../models/AccountToken.js";
import env from "../../config/env.js";
import AppError from "../../shared/errors/AppError.js";
import { resolveSticker } from "../../shared/stickers.js";
import { sendAccountEmail } from "./mail.service.js";

const REFRESH_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
// Se a resposta da renovacao se perder (rede, pagina recarregada), o navegador repete o token antigo.
// Aceitar a repeticao evita derrubar o login; em troca, nesse prazo um token antigo roubado ainda pode
// ser trocado pelo vigente. A reutilizacao so e detectada depois.
const REFRESH_RETRY_WINDOW_MS = 60 * 1000;
const ACCOUNT_TOKEN_LIFETIME_MS = 24 * 60 * 60 * 1000;

function randomToken() {
  return randomBytes(32).toString("base64url");
}

function hashToken(value) {
  return createHash("sha256").update(value).digest("hex");
}

// Derivado do anterior: repetir a renovacao devolve o mesmo token, sem guarda-lo no banco.
function nextRefreshToken(refreshToken) {
  return createHmac("sha256", env.jwtSecret).update(`refresh:${refreshToken}`).digest("base64url");
}

function accessToken(userId, sessionId) {
  return jwt.sign({ sid: sessionId.toString() }, env.jwtSecret, {
    subject: userId.toString(),
    expiresIn: env.jwtExpiresIn,
    algorithm: "HS256",
  });
}

export function serializeUser(user) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    avatarUrl: user.avatarUrl ?? null,
    sticker: resolveSticker(user.sticker, user._id),
    preferredPlatforms: user.preferredPlatforms ?? [],
    emailVerified: Boolean(user.emailVerifiedAt),
  };
}

async function issueAccountToken(user, purpose) {
  const token = randomToken();
  const record = await AccountToken.create({
    user: user._id,
    purpose,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + ACCOUNT_TOKEN_LIFETIME_MS),
  });
  try {
    await sendAccountEmail({ to: user.email, purpose, token });
  } catch (error) {
    await AccountToken.deleteOne({ _id: record._id });
    throw error;
  }
  await AccountToken.deleteMany({ user: user._id, purpose, _id: { $ne: record._id } });
}

export async function register({ name, email, password }) {
  const existing = await User.findOne({ email });
  if (existing) throw new AppError("EMAIL_ALREADY_EXISTS", "Email ja cadastrado.", 409);

  const passwordHash = await bcrypt.hash(password, env.bcryptRounds);
  try {
    const user = await User.create({ name, email, passwordHash });
    if (env.resendApiKey && env.mailFrom) {
      try {
        await issueAccountToken(user, "verify");
      } catch (error) {
        console.error("Nao foi possivel enviar o e-mail de verificacao:", error.message);
      }
    }
    return serializeUser(user);
  } catch (error) {
    if (error?.code === 11000)
      throw new AppError("EMAIL_ALREADY_EXISTS", "Email ja cadastrado.", 409);
    throw error;
  }
}

export async function login({ email, password }) {
  const user = await User.findOne({ email }).select("+passwordHash");
  if (!user || !user.isActive || !(await bcrypt.compare(password, user.passwordHash)))
    throw new AppError("INVALID_CREDENTIALS", "Email ou senha invalidos.", 401);

  const refreshToken = randomToken();
  const session = await Session.create({
    user: user._id,
    refreshHash: hashToken(refreshToken),
    expiresAt: new Date(Date.now() + REFRESH_LIFETIME_MS),
  });
  return { token: accessToken(user._id, session._id), refreshToken, user: serializeUser(user) };
}

async function rejectRefreshToken(tokenHash) {
  await Session.updateOne(
    { previousRefreshHash: tokenHash, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
  throw new AppError("AUTH_TOKEN_INVALID", "Sessao invalida.", 401);
}

export async function refresh(refreshToken) {
  if (!refreshToken) throw new AppError("AUTH_TOKEN_INVALID", "Sessao invalida.", 401);
  const tokenHash = hashToken(refreshToken);
  const renewedToken = nextRefreshToken(refreshToken);
  const renewedHash = hashToken(renewedToken);
  const now = new Date();
  const usable = { revokedAt: null, expiresAt: { $gt: now } };
  const current = { ...usable, refreshHash: tokenHash };
  const justRotated = {
    ...usable,
    refreshHash: renewedHash,
    refreshRotatedAt: { $gt: new Date(now.getTime() - REFRESH_RETRY_WINDOW_MS) },
  };
  const session = (await Session.findOne(current)) ?? (await Session.findOne(justRotated));
  if (!session) return rejectRefreshToken(tokenHash);
  const user = await User.findOne({ _id: session.user, isActive: true });
  if (!user) {
    await logout(session._id);
    throw new AppError("AUTH_TOKEN_INVALID", "Sessao invalida.", 401);
  }

  // Rotate last: failing after the rotation would leave the client with a token that counts as reused.
  const rotated = await Session.findOneAndUpdate(current, {
    $set: {
      refreshHash: renewedHash,
      previousRefreshHash: tokenHash,
      refreshRotatedAt: now,
    },
  });
  if (!rotated && !(await Session.exists(justRotated))) return rejectRefreshToken(tokenHash);
  return {
    token: accessToken(user._id, session._id),
    refreshToken: renewedToken,
    user: serializeUser(user),
  };
}

export async function logout(sessionId) {
  await Session.updateOne({ _id: sessionId }, { $set: { revokedAt: new Date() } });
}

export async function logoutAll(userId) {
  await Session.updateMany({ user: userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
}

export async function requestVerification(user) {
  if (user.emailVerifiedAt) return { message: "E-mail ja verificado." };
  await issueAccountToken(user, "verify");
  return { message: "Enviamos um link de verificacao para seu e-mail." };
}

export async function verifyEmail(token) {
  await mongoose.connection.transaction(async (session) => {
    const record = await AccountToken.findOneAndUpdate(
      {
        tokenHash: hashToken(token),
        purpose: "verify",
        usedAt: null,
        expiresAt: { $gt: new Date() },
      },
      { $set: { usedAt: new Date() } },
      { returnDocument: "after", session },
    );
    if (!record) throw new AppError("ACCOUNT_TOKEN_INVALID", "Link invalido ou expirado.", 422);
    const user = await User.findByIdAndUpdate(
      record.user,
      { $set: { emailVerifiedAt: new Date() } },
      { returnDocument: "after", session },
    );
    if (!user) throw new AppError("ACCOUNT_TOKEN_INVALID", "Link invalido ou expirado.", 422);
  });
  return { message: "E-mail verificado com sucesso." };
}

export async function forgotPassword(email) {
  const result = { message: "Se o e-mail estiver cadastrado, enviaremos um link de recuperacao." };
  const user = await User.findOne({ email });
  if (user) {
    try {
      await issueAccountToken(user, "reset");
    } catch (error) {
      console.error("Nao foi possivel enviar o e-mail de recuperacao:", error.message);
    }
  }
  return result;
}

export async function resetPassword({ token, password }) {
  const passwordHash = await bcrypt.hash(password, env.bcryptRounds);
  await mongoose.connection.transaction(async (session) => {
    const record = await AccountToken.findOneAndUpdate(
      {
        tokenHash: hashToken(token),
        purpose: "reset",
        usedAt: null,
        expiresAt: { $gt: new Date() },
      },
      { $set: { usedAt: new Date() } },
      { returnDocument: "after", session },
    );
    if (!record) throw new AppError("ACCOUNT_TOKEN_INVALID", "Link invalido ou expirado.", 422);
    const updated = await User.updateOne(
      { _id: record.user },
      { $set: { passwordHash, isActive: true } },
      { session },
    );
    if (!updated.matchedCount)
      throw new AppError("ACCOUNT_TOKEN_INVALID", "Link invalido ou expirado.", 422);
    await Session.updateMany(
      { user: record.user, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { session },
    );
    await AccountToken.deleteMany(
      { user: record.user, purpose: "reset", _id: { $ne: record._id } },
      { session },
    );
  });
  return { message: "Senha atualizada. Entre novamente." };
}
