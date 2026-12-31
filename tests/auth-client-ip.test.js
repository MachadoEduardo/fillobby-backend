import { describe, expect, it, vi } from "vitest";
import request from "supertest";

const proxySecret = vi.hoisted(() => {
  process.env.PROXY_SECRET = "proxy-secret-for-tests";
  return process.env.PROXY_SECRET;
});

import app from "../app.js";
import env from "../src/config/env.js";

function attempt(path, clientIp, secret) {
  return request(app)
    .post(path)
    .set("X-Fillobby-Client-IP", clientIp)
    .set("X-Fillobby-Proxy-Secret", secret)
    .send({});
}

describe("client IP behind the frontend proxy", () => {
  it("counts registration attempts separately for each forwarded client", async () => {
    for (let index = 0; index <= env.authRegisterRateLimit; index += 1) {
      const response = await attempt("/api/v1/auth/register", `203.0.113.${index}`, proxySecret);
      expect(response.status).toBe(422);
    }
  });

  it("still limits repeated attempts from the same forwarded client", async () => {
    let response;
    for (let index = 0; index <= env.authRegisterRateLimit; index += 1) {
      response = await attempt("/api/v1/auth/register", "198.51.100.7", proxySecret);
    }
    expect(response.status).toBe(429);
  });

  it("ignores a forwarded address without the correct secret", async () => {
    let response;
    for (let index = 0; index <= env.authLoginRateLimit; index += 1) {
      response = await attempt("/api/v1/auth/login", `203.0.113.${index}`, "wrong-secret");
    }
    expect(response.status).toBe(429);
  });
});
