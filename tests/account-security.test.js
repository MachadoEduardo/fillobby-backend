import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import bcrypt from "bcrypt";
import app from "../app.js";
import User from "../src/models/User.js";
import Session from "../src/models/Session.js";
import AccountToken from "../src/models/AccountToken.js";
import Group from "../src/models/Group.js";
import GroupMember from "../src/models/GroupMember.js";
import Game from "../src/models/Game.js";
import QueueItem from "../src/models/QueueItem.js";
import GameSession from "../src/models/GameSession.js";
import { createTestGameSession } from "./support/game-session.js";
import Vote from "../src/models/Vote.js";
import { sendAccountEmail } from "../src/modules/auth/mail.service.js";
import { login as createSession } from "../src/modules/auth/auth.service.js";

vi.mock("../src/modules/auth/mail.service.js", () => ({
  sendAccountEmail: vi.fn(async () => {}),
}));

function sessionCookie(response) {
  return response.headers["set-cookie"][0].split(";")[0];
}

// Direto pelo serviço: não gasta o limite de logins por IP dos outros testes.
async function openSession() {
  const { refreshToken } = await createSession({
    email: "security@example.com",
    password: "Password123",
  });
  return `fillobby.refresh=${refreshToken}`;
}

function renew(cookie) {
  return request(app).post("/api/v1/auth/refresh").set("Cookie", cookie);
}

async function endRenewalRetryWindow() {
  await Session.updateMany({}, { $set: { refreshRotatedAt: new Date(Date.now() - 61_000) } });
}

const integration = process.env.TEST_MONGO_URI ? describe : describe.skip;

integration("account security", () => {
  let mongoose;

  beforeAll(async () => {
    mongoose = await import("mongoose");
    await mongoose.default.connect(process.env.TEST_MONGO_URI);
  });

  afterEach(async () => {
    vi.clearAllMocks();
    await Vote.deleteMany({});
    await QueueItem.deleteMany({});
    await GameSession.deleteMany({});
    await Game.deleteMany({});
    await GroupMember.deleteMany({});
    await Group.deleteMany({});
    await Session.deleteMany({});
    await AccountToken.deleteMany({});
    await User.deleteMany({});
  });

  afterAll(async () => mongoose.default.disconnect());

  async function register(email = "security@example.com") {
    await User.create({
      name: "Security User",
      email,
      passwordHash: await bcrypt.hash("Password123", 4),
    });
  }

  async function login(email = "security@example.com") {
    return request(app).post("/api/v1/auth/login").send({ email, password: "Password123" });
  }

  async function sessionAuth(email = "security@example.com") {
    const { token } = await createSession({ email, password: "Password123" });
    return { Authorization: `Bearer ${token}` };
  }

  it("keeps the session renewable when a renewal fails halfway", async () => {
    await register();
    const { refreshToken } = await createSession({
      email: "security@example.com",
      password: "Password123",
    });
    const cookie = `fillobby.refresh=${refreshToken}`;
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const findUser = vi.spyOn(User, "findOne").mockRejectedValueOnce(new Error("connection lost"));

    const failed = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie);
    const retried = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie);
    findUser.mockRestore();
    consoleError.mockRestore();

    expect(failed.status).toBe(500);
    expect(retried.status).toBe(200);
  });

  it("keeps the session when the renewal response never reaches the browser", async () => {
    await register();
    const oldCookie = await openSession();
    const lost = await renew(oldCookie);

    const retried = await renew(oldCookie);

    expect(retried.status).toBe(200);
    expect(sessionCookie(retried)).toBe(sessionCookie(lost));
    expect((await renew(sessionCookie(retried))).status).toBe(200);
  });

  it("gives simultaneous renewals the same session", async () => {
    await register();
    const oldCookie = await openSession();

    const renewals = await Promise.all([1, 2, 3, 4].map(() => renew(oldCookie)));

    expect(renewals.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    expect(new Set(renewals.map(sessionCookie)).size).toBe(1);
    expect((await renew(sessionCookie(renewals[0]))).status).toBe(200);
  });

  it("does not extend the retry window at each retry", async () => {
    await register();
    const oldCookie = await openSession();
    await renew(oldCookie);
    const { refreshRotatedAt } = await Session.findOne().lean();
    expect(refreshRotatedAt).toBeInstanceOf(Date);

    await renew(oldCookie);

    expect((await Session.findOne().lean()).refreshRotatedAt).toEqual(refreshRotatedAt);
  });

  it("does not accept a retry once the new token was already used", async () => {
    await register();
    const oldCookie = await openSession();
    const renewed = await renew(oldCookie);
    const latest = await renew(sessionCookie(renewed));

    expect((await renew(oldCookie)).status).toBe(401);
    expect((await renew(sessionCookie(latest))).status).toBe(200);
  });

  it("does not accept a retry for a session rotated before the retry window existed", async () => {
    await register();
    const oldCookie = await openSession();
    await renew(oldCookie);
    await Session.updateMany({}, { $unset: { refreshRotatedAt: 1 } });

    expect((await renew(oldCookie)).status).toBe(401);
  });

  it("does not accept a retry after logout", async () => {
    await register();
    const oldCookie = await openSession();
    const renewed = await renew(oldCookie);
    await request(app)
      .post("/api/v1/auth/logout")
      .set("Authorization", `Bearer ${renewed.body.data.token}`);

    expect((await renew(oldCookie)).status).toBe(401);
  });

  it("rotates the refresh cookie and revokes a reused token", async () => {
    await register();
    const first = await login();
    expect(first.status).toBe(200);
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(first.headers["set-cookie"][0]).toContain("HttpOnly");
    expect(first.headers["set-cookie"][0]).toContain("SameSite=Lax");
    expect(first.headers["set-cookie"][0]).toContain("Path=/api/v1/auth");
    const oldCookie = first.headers["set-cookie"][0].split(";")[0];

    const denied = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", oldCookie)
      .set("Origin", "https://outro-site.example");
    expect(denied.status).toBe(403);

    const refreshed = await request(app).post("/api/v1/auth/refresh").set("Cookie", oldCookie);
    expect(refreshed.status).toBe(200);
    const newCookie = refreshed.headers["set-cookie"][0].split(";")[0];
    expect(newCookie).not.toBe(oldCookie);

    await endRenewalRetryWindow();
    const reused = await request(app).post("/api/v1/auth/refresh").set("Cookie", oldCookie);
    expect(reused.status).toBe(401);
    expect((await request(app).post("/api/v1/auth/refresh").set("Cookie", newCookie)).status).toBe(
      401,
    );
    expect(
      (
        await request(app)
          .get("/api/v1/auth/me")
          .set("Authorization", `Bearer ${first.body.data.token}`)
      ).status,
    ).toBe(401);
  });

  it("logs out only the current device and clears its cookie", async () => {
    await register();
    const first = await login();
    const second = await login();
    const auth = { Authorization: `Bearer ${first.body.data.token}` };
    const logout = await request(app).post("/api/v1/auth/logout").set(auth);
    expect(logout.status).toBe(200);
    expect(logout.headers["set-cookie"][0]).toContain("Max-Age=0");
    expect((await request(app).get("/api/v1/auth/me").set(auth)).status).toBe(401);
    expect(
      (
        await request(app)
          .get("/api/v1/auth/me")
          .set("Authorization", `Bearer ${second.body.data.token}`)
      ).status,
    ).toBe(200);
  });

  it("revokes all devices and allows password recovery without exposing account existence", async () => {
    await register();
    const first = await login();
    const second = await login();
    const unknown = await request(app)
      .post("/api/v1/auth/password/forgot")
      .send({ email: "nobody@example.com" });
    const known = await request(app)
      .post("/api/v1/auth/password/forgot")
      .send({ email: "security@example.com" });
    expect(known.status).toBe(200);
    expect(unknown.body).toEqual(known.body);

    const all = await request(app)
      .post("/api/v1/auth/logout-all")
      .set("Authorization", `Bearer ${first.body.data.token}`);
    expect(all.status).toBe(200);
    expect(
      (
        await request(app)
          .get("/api/v1/auth/me")
          .set("Authorization", `Bearer ${second.body.data.token}`)
      ).status,
    ).toBe(401);
  });

  it("verifies e-mail with a one-use link while allowing access before verification", async () => {
    await register();
    const auth = await sessionAuth();
    const me = await request(app).get("/api/v1/auth/me").set(auth);
    expect(me.status).toBe(200);
    expect(me.body.data.user.emailVerified).toBe(false);

    const sent = await request(app).post("/api/v1/auth/verify/resend").set(auth);
    expect(sent.status).toBe(200);
    const token = vi.mocked(sendAccountEmail).mock.calls[0][0].token;
    const verified = await request(app).post("/api/v1/auth/verify").send({ token });
    expect(verified.status).toBe(200);
    expect((await request(app).post("/api/v1/auth/verify").send({ token })).status).toBe(422);
    expect((await request(app).get("/api/v1/auth/me").set(auth)).body.data.user.emailVerified).toBe(
      true,
    );
  });

  it("resets a password, revokes old sessions and reactivates a deactivated account", async () => {
    await register();
    const auth = await sessionAuth();
    const deactivated = await request(app)
      .post("/api/v1/profile/deactivate")
      .set(auth)
      .send({ password: "Password123" });
    expect(deactivated.status).toBe(200);
    expect((await request(app).get("/api/v1/auth/me").set(auth)).status).toBe(401);
    expect((await login()).status).toBe(401);

    const forgot = await request(app)
      .post("/api/v1/auth/password/forgot")
      .send({ email: "security@example.com" });
    expect(forgot.status).toBe(200);
    const token = vi.mocked(sendAccountEmail).mock.calls[0][0].token;
    const changed = await request(app)
      .post("/api/v1/auth/password/reset")
      .send({ token, password: "ChangedPassword123" });
    expect(changed.status).toBe(200);
    expect(
      (
        await request(app)
          .post("/api/v1/auth/password/reset")
          .send({ token, password: "AnotherPassword123" })
      ).status,
    ).toBe(422);
    const restored = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "security@example.com", password: "ChangedPassword123" });
    expect(restored.status).toBe(200);
  });

  it("invalidates pending recovery links when the password changes", async () => {
    await register();
    const auth = await sessionAuth();
    await request(app).post("/api/v1/auth/password/forgot").send({ email: "security@example.com" });
    const token = vi.mocked(sendAccountEmail).mock.calls[0][0].token;

    const changed = await request(app).patch("/api/v1/profile/password").set(auth).send({
      currentPassword: "Password123",
      newPassword: "ChangedPassword123",
      confirmPassword: "ChangedPassword123",
    });
    expect(changed.status).toBe(200);
    expect((await request(app).get("/api/v1/auth/me").set(auth)).status).toBe(401);
    const reused = await request(app)
      .post("/api/v1/auth/password/reset")
      .send({ token, password: "AnotherPassword123" });
    expect(reused.status).toBe(422);
  });

  it("exports only own data and requires transferring active owned groups before deactivation", async () => {
    await register();
    const auth = await sessionAuth();
    const group = await request(app).post("/api/v1/groups").set(auth).send({ name: "Owned Group" });
    expect(group.status).toBe(201);
    const blocked = await request(app)
      .post("/api/v1/profile/deactivate")
      .set(auth)
      .send({ password: "Password123" });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe("OWNED_GROUPS_REMAIN");

    const exported = await request(app)
      .post("/api/v1/profile/export")
      .set(auth)
      .send({ password: "Password123" });
    expect(exported.status).toBe(200);
    expect(exported.headers["cache-control"]).toBe("no-store");
    expect(exported.body.data.account.email).toBe("security@example.com");
    expect(exported.body.data.account).not.toHaveProperty("passwordHash");
    expect(exported.body.data.memberships).toHaveLength(1);
  });

  it("removes a deactivated member from active participation while preserving the group", async () => {
    await register("owner@example.com");
    await register();
    const ownerAuth = await sessionAuth("owner@example.com");
    const memberAuth = await sessionAuth();
    const created = await request(app)
      .post("/api/v1/groups")
      .set(ownerAuth)
      .send({ name: "Play Group" });
    expect(created.status).toBe(201);
    const groupId = created.body.data.id;
    const joined = await request(app)
      .post("/api/v1/groups/join")
      .set(memberAuth)
      .send({ inviteCode: created.body.data.inviteCode });
    expect(joined.status).toBe(201);
    const ownerUser = await User.findOne({ email: "owner@example.com" });
    const memberUser = await User.findOne({ email: "security@example.com" });
    const game = await Game.create({
      title: "Party Game",
      normalizedTitle: "party game",
      platforms: ["PC"],
      createdBy: ownerUser._id,
    });
    const item = await createTestGameSession({
      group: groupId,
      game: game._id,
      suggestedBy: ownerUser._id,
      status: "READY",
      participants: [memberUser._id],
      readyUsers: [memberUser._id],
      voteCount: 1,
    });
    await Vote.create({ queueItem: item.sourceQueueItem, user: memberUser._id });

    const deactivated = await request(app)
      .post("/api/v1/profile/deactivate")
      .set(memberAuth)
      .send({ password: "Password123" });
    expect(deactivated.status).toBe(200);
    expect((await GroupMember.findOne({ group: groupId, user: memberUser._id })).status).toBe(
      "INACTIVE",
    );
    const updatedItem = await GameSession.findById(item._id);
    expect(updatedItem.participants).toHaveLength(0);
    expect(updatedItem.readyUsers).toHaveLength(0);
    expect(updatedItem.status).toBe("DRAFT");
    expect(updatedItem.voteCount).toBe(1);
    expect(await Vote.countDocuments({ queueItem: item.sourceQueueItem })).toBe(1);
    expect((await Group.findById(groupId)).isActive).toBe(true);
  });
});
