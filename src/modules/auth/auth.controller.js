import * as authService from "./auth.service.js";
import AppError from "../../shared/errors/AppError.js";

const COOKIE_NAME = "fillobby.refresh";
const COOKIE_PATH = "/api/v1/auth";
const COOKIE_AGE = 30 * 24 * 60 * 60;

function refreshCookie(req) {
  const raw = req.get("cookie") || "";
  const pair = raw
    .split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith(`${COOKIE_NAME}=`));
  return pair ? pair.slice(COOKIE_NAME.length + 1) : null;
}

function setRefreshCookie(res, token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=${COOKIE_PATH}; Max-Age=${COOKIE_AGE}${secure}`,
  );
}

function clearRefreshCookie(res) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=${COOKIE_PATH}; Max-Age=0${secure}`,
  );
}

function publicSession(result) {
  return { token: result.token, user: result.user };
}

export async function register(req, res, next) {
  try {
    return res.status(201).json({ success: true, data: await authService.register(req.body) });
  } catch (error) {
    return next(error);
  }
}

export async function login(req, res, next) {
  try {
    const result = await authService.login(req.body);
    setRefreshCookie(res, result.refreshToken);
    return res.status(200).json({ success: true, data: publicSession(result) });
  } catch (error) {
    return next(error);
  }
}

export async function refresh(req, res, next) {
  try {
    const result = await authService.refresh(refreshCookie(req));
    setRefreshCookie(res, result.refreshToken);
    return res.status(200).json({ success: true, data: publicSession(result) });
  } catch (error) {
    const isSessionInvalid = error instanceof AppError && error.statusCode === 401;
    if (isSessionInvalid) clearRefreshCookie(res);
    return next(error);
  }
}

export async function logout(req, res, next) {
  try {
    await authService.logout(req.authSession._id);
    clearRefreshCookie(res);
    return res.status(200).json({ success: true, data: { message: "Sessao encerrada." } });
  } catch (error) {
    return next(error);
  }
}

export async function logoutAll(req, res, next) {
  try {
    await authService.logoutAll(req.user._id);
    clearRefreshCookie(res);
    return res
      .status(200)
      .json({ success: true, data: { message: "Todas as sessoes foram encerradas." } });
  } catch (error) {
    return next(error);
  }
}

export async function requestVerification(req, res, next) {
  try {
    return res
      .status(200)
      .json({ success: true, data: await authService.requestVerification(req.user) });
  } catch (error) {
    return next(error);
  }
}

export async function verifyEmail(req, res, next) {
  try {
    return res
      .status(200)
      .json({ success: true, data: await authService.verifyEmail(req.body.token) });
  } catch (error) {
    return next(error);
  }
}

export async function forgotPassword(req, res, next) {
  try {
    return res
      .status(200)
      .json({ success: true, data: await authService.forgotPassword(req.body.email) });
  } catch (error) {
    return next(error);
  }
}

export async function resetPassword(req, res, next) {
  try {
    return res.status(200).json({ success: true, data: await authService.resetPassword(req.body) });
  } catch (error) {
    return next(error);
  }
}

export function me(req, res) {
  return res.status(200).json({
    success: true,
    data: { user: authService.serializeUser(req.user) },
  });
}
