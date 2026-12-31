import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { ipKeyGenerator } from "express-rate-limit";
import env from "../../config/env.js";

const CLIENT_IP_HEADER = "x-fillobby-client-ip";
const PROXY_SECRET_HEADER = "x-fillobby-proxy-secret";

function digest(value) {
  return createHash("sha256").update(value).digest();
}

function isFrontendProxy(req) {
  const secret = req.get(PROXY_SECRET_HEADER);
  if (!env.proxySecret || !secret) return false;
  return timingSafeEqual(digest(secret), digest(env.proxySecret));
}

// The API is reachable both directly and through the frontend proxy, so a "trust proxy" hop
// count would let direct callers forge their address. Only the frontend proxy, identified by
// the shared secret, may tell which client a request came from.
export function clientIpKey(req) {
  const forwardedIp = req.get(CLIENT_IP_HEADER);
  if (isIP(forwardedIp ?? "") && isFrontendProxy(req)) return ipKeyGenerator(forwardedIp);
  return ipKeyGenerator(req.ip);
}
