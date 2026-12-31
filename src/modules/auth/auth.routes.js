import { Router } from "express";
import rateLimit from "express-rate-limit";
import * as controller from "./auth.controller.js";
import { clientIpKey } from "./client-ip.js";
import {
  registerSchema,
  loginSchema,
  emailSchema,
  tokenSchema,
  resetPasswordSchema,
} from "./auth.validation.js";
import { validate } from "../../middlewares/validation.middleware.js";
import authMiddleware from "../../middlewares/auth.middleware.js";
import env from "../../config/env.js";

const router = Router();

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

function createRateLimitHandler(message) {
  return (req, res) =>
    res.status(429).json({
      success: false,
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message,
        details: [],
      },
    });
}

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: env.authRegisterRateLimit,
  keyGenerator: clientIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  handler: createRateLimitHandler("Limite de cadastros atingido. Tente novamente mais tarde."),
});

function accountActionLimiter(message) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: env.authLoginRateLimit,
    keyGenerator: clientIpKey,
    standardHeaders: true,
    legacyHeaders: false,
    handler: createRateLimitHandler(message),
  });
}

const loginLimiter = accountActionLimiter(
  "Muitas tentativas de login. Aguarde alguns minutos e tente novamente.",
);
const sensitiveActionLimiter = () =>
  accountActionLimiter("Muitas tentativas. Aguarde alguns minutos e tente novamente.");

const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  keyGenerator: clientIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  handler: createRateLimitHandler(
    "Muitas tentativas de renovar a sessao. Tente novamente mais tarde.",
  ),
});

function requireTrustedOrigin(req, res, next) {
  const origin = req.get("origin");
  const allowed =
    env.nodeEnv === "production"
      ? [env.frontendUrl]
      : [
          env.frontendUrl,
          "http://localhost:5173",
          "http://localhost:5174",
          "http://127.0.0.1:5173",
          "http://127.0.0.1:5174",
        ];
  if (origin && !allowed.includes(origin))
    return res.status(403).json({
      success: false,
      error: { code: "ORIGIN_NOT_ALLOWED", message: "Origem nao permitida.", details: [] },
    });
  if (!origin && env.nodeEnv === "production")
    return res.status(403).json({
      success: false,
      error: { code: "ORIGIN_NOT_ALLOWED", message: "Origem nao permitida.", details: [] },
    });
  return next();
}

router.post("/register", registerLimiter, validate(registerSchema), controller.register);
router.post("/login", loginLimiter, validate(loginSchema), controller.login);
router.post("/refresh", refreshLimiter, requireTrustedOrigin, controller.refresh);
router.post("/logout", authMiddleware, controller.logout);
router.post("/logout-all", authMiddleware, controller.logoutAll);
router.post(
  "/verify/resend",
  sensitiveActionLimiter(),
  authMiddleware,
  controller.requestVerification,
);
router.post("/verify", sensitiveActionLimiter(), validate(tokenSchema), controller.verifyEmail);
router.post(
  "/password/forgot",
  sensitiveActionLimiter(),
  validate(emailSchema),
  controller.forgotPassword,
);
router.post(
  "/password/reset",
  sensitiveActionLimiter(),
  validate(resetPasswordSchema),
  controller.resetPassword,
);
router.get("/me", authMiddleware, controller.me);

export default router;
