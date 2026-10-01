import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import env from "../src/config/env.js";
import { sendAccountEmail } from "../src/modules/auth/mail.service.js";

const { send } = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send };
  },
}));

describe("account email", () => {
  const original = {
    resendApiKey: env.resendApiKey,
    mailFrom: env.mailFrom,
    appPublicUrl: env.appPublicUrl,
  };

  beforeEach(() => {
    env.resendApiKey = "re_test_key";
    env.mailFrom = "onboarding@resend.dev";
    env.appPublicUrl = "http://localhost:5173";
    send.mockReset();
  });

  afterEach(() => Object.assign(env, original));

  it("sends a verification link through the Resend SDK", async () => {
    send.mockResolvedValue({ data: { id: "email-id" }, error: null });

    await sendAccountEmail({ to: "member@example.com", purpose: "verify", token: "safe-token" });

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "onboarding@resend.dev",
        to: ["member@example.com"],
        subject: "Confirme seu e-mail no Fillobby",
        html: expect.stringContaining("http://localhost:5173/verify-email?token=safe-token"),
      }),
    );
  });

  it("rejects provider errors rather than treating them as a successful send", async () => {
    send.mockResolvedValue({
      data: null,
      error: { name: "validation_error", statusCode: 403, message: "Domain is not verified" },
    });

    await expect(
      sendAccountEmail({ to: "member@example.com", purpose: "reset", token: "safe-token" }),
    ).rejects.toMatchObject({ code: "EMAIL_UNAVAILABLE", statusCode: 503 });
  });

  it("maps provider connection failures to a temporary email error", async () => {
    send.mockRejectedValue(new Error("network unavailable"));

    await expect(
      sendAccountEmail({ to: "member@example.com", purpose: "verify", token: "safe-token" }),
    ).rejects.toMatchObject({ code: "EMAIL_UNAVAILABLE", statusCode: 503 });
  });

  it("does not send when credentials are absent", async () => {
    env.resendApiKey = "";

    await expect(
      sendAccountEmail({ to: "member@example.com", purpose: "verify", token: "safe-token" }),
    ).rejects.toMatchObject({ code: "EMAIL_UNAVAILABLE", statusCode: 503 });
    expect(send).not.toHaveBeenCalled();
  });
});
