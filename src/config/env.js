import dotenv from "dotenv";

dotenv.config({ quiet: true });

const isProduction = process.env.NODE_ENV === "production";
const jwtSecret = process.env.JWT_SECRET;

if (!jwtSecret && isProduction) {
  throw new Error("JWT_SECRET deve ser configurado em producao");
}
if (isProduction && (!process.env.RESEND_API_KEY || !process.env.MAIL_FROM)) {
  throw new Error("RESEND_API_KEY e MAIL_FROM devem ser configurados em producao");
}

if (isProduction && !process.env.PROXY_SECRET) {
  console.warn("PROXY_SECRET ausente: o limite por IP sera compartilhado por todos os usuarios.");
}

const env = {
  port: process.env.PORT || 3000,
  mongoUri: process.env.MONGO_URI,
  jwtSecret: jwtSecret || "development-only-secret-change-me",
  jwtExpiresIn: "15m",
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS || 12),
  authRegisterRateLimit: Number(process.env.AUTH_REGISTER_RATE_LIMIT || 5),
  authLoginRateLimit: Number(process.env.AUTH_LOGIN_RATE_LIMIT || 10),
  nodeEnv: process.env.NODE_ENV || "development",
  proxySecret: process.env.PROXY_SECRET || "",
  frontendUrl: process.env.FRONTEND_URL || "",
  resendApiKey: process.env.RESEND_API_KEY || "",
  mailFrom: process.env.MAIL_FROM || "",
  appPublicUrl: process.env.APP_PUBLIC_URL || process.env.FRONTEND_URL || "http://localhost:5173",
};

export default env;
