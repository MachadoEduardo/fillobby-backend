import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import request from "supertest";
import app from "../app.js";

const unavailable = {
  success: false,
  error: {
    code: "DATABASE_UNAVAILABLE",
    message: "Banco de dados indisponivel.",
    details: [],
  },
};

describe("health check without a database", () => {
  it("reports the service as unavailable", async () => {
    const response = await request(app).get("/health");

    expect(response.status).toBe(503);
    expect(response.body).toEqual(unavailable);
    expect(response.headers["cache-control"]).toBe("no-store");
  });
});

const integration = process.env.TEST_MONGO_URI ? describe : describe.skip;

integration("health check with a database", () => {
  beforeAll(async () => {
    await mongoose.connect(process.env.TEST_MONGO_URI);
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => mongoose.disconnect());

  it("reports the service as available when the database answers", async () => {
    const response = await request(app).get("/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, data: { status: "ok" } });
  });

  it("does not wait for a database that never answers", async () => {
    vi.spyOn(mongoose.connection.db, "command").mockReturnValue(new Promise(() => {}));
    const startedAt = Date.now();

    const response = await request(app).get("/health");

    expect(response.status).toBe(503);
    expect(Date.now() - startedAt).toBeLessThan(4500);
  });

  it("hides the failure reason when the database does not answer", async () => {
    vi.spyOn(mongoose.connection.db, "command").mockRejectedValue(
      new Error("connect ECONNREFUSED cluster.example.com"),
    );

    const response = await request(app).get("/health");

    expect(response.status).toBe(503);
    expect(response.body).toEqual(unavailable);
  });
});
