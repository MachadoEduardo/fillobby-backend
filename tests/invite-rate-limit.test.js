import { describe, expect, it } from "vitest";
import request from "supertest";
import app from "../app.js";

const INVITE_LOOKUP_RATE_LIMIT = 120;

describe("invite rate limit contract", () => {
  it("returns a standardized error after too many invite lookups", async () => {
    // Código longo demais é recusado antes do banco, mas também conta para o limite.
    const lookup = () => request(app).get(`/api/v1/groups/invites/${"A".repeat(33)}`);
    for (let attempt = 0; attempt < INVITE_LOOKUP_RATE_LIMIT; attempt += 1) {
      expect((await lookup()).status).toBe(422);
    }

    const response = await lookup();

    expect(response.status).toBe(429);
    expect(response.body).toEqual({
      success: false,
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Muitas consultas de convite. Aguarde alguns minutos e tente novamente.",
        details: [],
      },
    });
    const authenticated = await request(app).get("/api/v1/groups");
    expect(authenticated.status).toBe(401);
  });
});
