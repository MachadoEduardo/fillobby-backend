import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import app from "../app.js";
import env from "../src/config/env.js";
import Session from "../src/models/Session.js";

const databaseError = new Error("connection lost");

describe("authentication during a transient failure", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps the refresh cookie when the session cannot be checked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(Session, "findOne").mockRejectedValue(databaseError);

    const response = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", "fillobby.refresh=still-valid");

    expect(response.status).toBe(500);
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  it("clears the refresh cookie when the session is invalid", async () => {
    const response = await request(app).post("/api/v1/auth/refresh");

    expect(response.status).toBe(401);
    expect(response.headers["set-cookie"][0]).toContain("Max-Age=0");
  });

  it("does not report a database failure as an invalid access token", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(Session, "findOne").mockRejectedValue(databaseError);
    const token = jwt.sign({ sid: "507f1f77bcf86cd799439011" }, env.jwtSecret, {
      subject: "507f1f77bcf86cd799439012",
      expiresIn: "1m",
      algorithm: "HS256",
    });

    const response = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(500);
  });

  it("rejects a malformed access token as unauthorized", async () => {
    const response = await request(app).get("/api/v1/auth/me").set("Authorization", "Bearer nope");

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("AUTH_TOKEN_INVALID");
  });
});
