import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import request from "supertest";
import app from "../app.js";
import User from "../src/models/User.js";
import Group from "../src/models/Group.js";
import GroupMember from "../src/models/GroupMember.js";
import Game from "../src/models/Game.js";
import QueueItem from "../src/models/QueueItem.js";
import VotingRound from "../src/models/VotingRound.js";
import Vote from "../src/models/Vote.js";
import GameSession from "../src/models/GameSession.js";
import { createTestGameSession } from "./support/game-session.js";
import { createTestAccessToken } from "./support/session.js";

const integration = process.env.TEST_MONGO_URI ? describe : describe.skip;

integration("game sessions", () => {
  beforeAll(async () => mongoose.connect(process.env.TEST_MONGO_URI));
  afterEach(async () => {
    for (const model of [Vote, VotingRound, QueueItem, GroupMember, Group, Game, User])
      await model.deleteMany({});
    await mongoose.connection.collection("gamesessions").deleteMany({});
  });
  afterAll(async () => mongoose.disconnect());

  async function context() {
    const owner = await User.create({
      name: "Owner",
      email: "sessions-owner@example.com",
      passwordHash: "unused",
    });
    const member = await User.create({
      name: "Player",
      email: "sessions-player@example.com",
      passwordHash: "unused",
    });
    const group = await Group.create({
      name: "Session Group",
      owner: owner._id,
      inviteCode: "SESSIONS",
    });
    await GroupMember.create([
      { group: group._id, user: owner._id, role: "OWNER", status: "ACTIVE" },
      { group: group._id, user: member._id, role: "MEMBER", status: "ACTIVE" },
    ]);
    const game = await Game.create({
      title: "Original title",
      normalizedTitle: "original title",
      platforms: ["PC"],
      maxPlayers: 2,
      createdBy: owner._id,
    });
    const item = await QueueItem.create({
      group: group._id,
      game: game._id,
      suggestedBy: member._id,
      status: "VOTING",
      voteCount: 1,
    });
    return {
      owner,
      member,
      group,
      game,
      item,
      auth: { Authorization: `Bearer ${await createTestAccessToken(owner._id)}` },
      memberAuth: { Authorization: `Bearer ${await createTestAccessToken(member._id)}` },
      path: `/api/v1/groups/${group._id}/game-sessions`,
    };
  }

  it("creates a session from a legacy decision and freezes the actual match history", async () => {
    const c = await context();
    const created = await request(app).post(c.path).set(c.auth).send({ queueItemId: c.item.id });
    expect(created.status).toBe(201);
    const path = `${c.path}/${created.body.data.id}`;
    expect(created.body.data).toMatchObject({
      status: "DRAFT",
      startedAt: null,
      game: { title: "Original title", maxPlayers: 2 },
    });
    expect((await QueueItem.findById(c.item._id)).status).toBe("SELECTED");
    expect(
      (await request(app).post(c.path).set(c.auth).send({ queueItemId: c.item.id })).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .patch(`${path}/participants`)
          .set(c.auth)
          .send({ addIds: [c.member.id], removeIds: [] })
      ).status,
    ).toBe(200);
    expect((await request(app).post(`${path}/ready`).set(c.memberAuth)).body.data.status).toBe(
      "READY",
    );
    expect((await request(app).post(`${path}/start`).set(c.memberAuth)).status).toBe(403);
    const started = await request(app).post(`${path}/start`).set(c.auth);
    expect(started.status).toBe(200);
    expect(started.body.data.startedAt).toEqual(expect.any(String));
    expect((await request(app).post(`${path}/start`).set(c.auth)).status).toBe(409);
    await Game.updateOne({ _id: c.game._id }, { title: "Edited title", maxPlayers: 1 });
    await User.updateOne({ _id: c.member._id }, { name: "Edited player" });
    expect((await request(app).post(`${path}/complete`).set(c.auth)).status).toBe(200);
    const history = await request(app).get(`/api/v1/groups/${c.group.id}/history`).set(c.auth);
    expect(history.body.data.historyItems[0]).toMatchObject({
      game: { title: "Original title" },
      participants: [{ name: "Player" }],
      durationSeconds: expect.any(Number),
    });
    expect((await QueueItem.findById(c.item._id)).status).toBe("ARCHIVED");
    expect(
      (
        await request(app)
          .post(`/api/v1/groups/${c.group.id}/queue`)
          .set(c.auth)
          .send({ gameId: c.game.id })
      ).status,
    ).toBe(201);
  });

  it("creates exactly one session when voting is closed concurrently", async () => {
    const c = await context();
    const round = await VotingRound.create({
      group: c.group._id,
      startedBy: c.owner._id,
      candidates: [{ item: c.item._id, gameTitle: c.game.title }],
    });
    await QueueItem.updateOne({ _id: c.item._id }, { votingRound: round._id });
    const close = () =>
      request(app)
        .post(`/api/v1/groups/${c.group.id}/voting-rounds/${round.id}/close`)
        .set(c.auth)
        .send({});
    const results = await Promise.all([close(), close()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const list = await request(app).get(c.path).set(c.auth);
    expect(list.body.data.meta.total).toBe(1);
    expect(list.body.data.gameSessions[0]).toMatchObject({
      votingRoundId: round.id,
      status: "DRAFT",
    });
  });

  it("lets members join right after the voting closes, without pre-enrolling anyone", async () => {
    const c = await context();
    const round = await VotingRound.create({
      group: c.group._id,
      startedBy: c.owner._id,
      candidates: [{ item: c.item._id, gameTitle: c.game.title }],
    });
    await QueueItem.updateOne({ _id: c.item._id }, { votingRound: round._id });
    await request(app)
      .post(`/api/v1/groups/${c.group.id}/voting-rounds/${round.id}/close`)
      .set(c.auth)
      .send({});
    const list = await request(app).get(c.path).set(c.memberAuth);
    const [created] = list.body.data.gameSessions;
    expect(created).toMatchObject({ selfEnrollmentEnabled: true, participantIds: [] });

    const joined = await request(app)
      .post(`${c.path}/${created.id}/participants/me`)
      .set(c.memberAuth)
      .send({});

    expect(joined.status).toBe(200);
    expect(joined.body.data.participantIds).toEqual([c.member.id]);
  });

  it("denies enrollment to someone outside the group", async () => {
    const c = await context();
    const created = await request(app).post(c.path).set(c.auth).send({ queueItemId: c.item.id });
    const outsider = await User.create({
      name: "Outsider",
      email: "outsider@example.com",
      passwordHash: "x",
    });

    const denied = await request(app)
      .post(`${c.path}/${created.body.data.id}/participants/me`)
      .set({ Authorization: `Bearer ${await createTestAccessToken(outsider._id)}` })
      .send({});

    expect(denied.status).toBe(404);
    expect(denied.body.error.code).toBe("GROUP_NOT_FOUND");
  });

  it("lets an admin close the enrollment of a new session", async () => {
    const c = await context();
    const created = await request(app).post(c.path).set(c.auth).send({ queueItemId: c.item.id });
    const path = `${c.path}/${created.body.data.id}`;
    await request(app).patch(`${path}/self-enrollment`).set(c.auth).send({ enabled: false });

    const joined = await request(app).post(`${path}/participants/me`).set(c.memberAuth).send({});

    expect(joined.status).toBe(409);
    expect(joined.body.error.code).toBe("QUEUE_SELF_ENROLLMENT_DISABLED");
  });

  it("freezes cancelled participation, releases the game and keeps cancellation out of history", async () => {
    const c = await context();
    const created = await request(app).post(c.path).set(c.auth).send({ queueItemId: c.item.id });
    const path = `${c.path}/${created.body.data.id}`;
    await request(app)
      .patch(`${path}/participants`)
      .set(c.auth)
      .send({ addIds: [c.member.id], removeIds: [] });
    const cancelled = await request(app).post(`${path}/cancel`).set(c.auth);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data).toMatchObject({
      status: "CANCELLED",
      startedAt: null,
      endedAt: null,
      cancelledAt: expect.any(String),
      endedById: c.owner.id,
    });
    await User.updateOne({ _id: c.member.id }, { name: "Changed after cancellation" });
    const detail = await request(app).get(path).set(c.auth);
    expect(detail.body.data.participants[0].name).toBe("Player");
    expect((await request(app).post(`${path}/start`).set(c.auth)).status).toBe(409);
    expect((await request(app).post(`${path}/cancel`).set(c.auth)).status).toBe(409);
    expect((await request(app).get(c.path).set(c.auth)).body.data.meta.total).toBe(0);
    expect(
      (await request(app).get(`/api/v1/groups/${c.group.id}/history`).set(c.auth)).body.data.meta
        .total,
    ).toBe(0);
    expect(
      (
        await request(app)
          .post(`/api/v1/groups/${c.group.id}/queue`)
          .set(c.auth)
          .send({ gameId: c.game.id })
      ).status,
    ).toBe(201);
  });

  it("rolls back session completion if its origin cannot be archived", async () => {
    const c = await context();
    const created = await request(app).post(c.path).set(c.auth).send({ queueItemId: c.item.id });
    const path = `${c.path}/${created.body.data.id}`;
    await request(app)
      .patch(`${path}/participants`)
      .set(c.auth)
      .send({ addIds: [c.member.id], removeIds: [] });
    await request(app).post(`${path}/ready`).set(c.memberAuth);
    await request(app).post(`${path}/start`).set(c.auth);
    await QueueItem.updateOne({ _id: c.item.id }, { status: "ARCHIVED" });
    expect((await request(app).post(`${path}/complete`).set(c.auth)).status).toBe(409);
    expect(await GameSession.findById(created.body.data.id)).toMatchObject({
      status: "PLAYING",
      endedAt: null,
    });
  });

  it("protects session access, origin and server-controlled fields", async () => {
    const c = await context();
    expect((await request(app).get(c.path)).status).toBe(401);
    expect(
      (await request(app).post(c.path).set(c.memberAuth).send({ queueItemId: c.item.id })).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(c.path)
          .set(c.auth)
          .send({ queueItemId: c.item.id, startedAt: new Date().toISOString() })
      ).status,
    ).toBe(422);
    const created = await request(app).post(c.path).set(c.auth).send({ queueItemId: c.item.id });
    const path = `${c.path}/${created.body.data.id}`;
    expect((await request(app).post(`${path}/complete`).set(c.auth)).status).toBe(409);
    const other = await Group.create({
      name: "Other group",
      owner: c.owner.id,
      inviteCode: "OTHERSESSION",
    });
    await GroupMember.create({ group: other.id, user: c.owner.id, role: "OWNER" });
    expect(
      (
        await request(app)
          .get(`/api/v1/groups/${other.id}/game-sessions/${created.body.data.id}`)
          .set(c.auth)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .post(`/api/v1/groups/${c.group.id}/queue`)
          .set(c.auth)
          .send({ gameId: c.game.id })
      ).status,
    ).toBe(409);
    expect(
      (await request(app).get(`/api/v1/groups/${c.group.id}/queue`).set(c.auth)).body.data
        .queueItems,
    ).toHaveLength(0);
  });

  it("keeps the capacity selected before later catalog edits", async () => {
    const c = await context();
    await Game.updateOne({ _id: c.game.id }, { maxPlayers: 1 });
    const created = await request(app).post(c.path).set(c.auth).send({ queueItemId: c.item.id });
    await Game.updateOne({ _id: c.game.id }, { maxPlayers: 4 });
    const response = await request(app)
      .patch(`${c.path}/${created.body.data.id}/participants`)
      .set(c.auth)
      .send({ addIds: [c.owner.id, c.member.id], removeIds: [] });
    expect(response.status).toBe(422);
    expect((await GameSession.findById(created.body.data.id)).participants).toHaveLength(0);
  });

  it("paginates active sessions without mixing completed or other-group records", async () => {
    const c = await context();
    const created = await request(app).post(c.path).set(c.auth).send({ queueItemId: c.item.id });
    const ids = [created.body.data.id];
    for (let index = 0; index < 20; index += 1) {
      const game = await Game.create({
        title: `Paged ${index}`,
        normalizedTitle: `paged ${index}`,
        platforms: ["PC"],
        createdBy: c.owner.id,
      });
      const item = await createTestGameSession({
        group: c.group.id,
        game: game.id,
        status: "DRAFT",
      });
      ids.push(item.id);
    }
    await createTestGameSession({
      group: c.group.id,
      game: c.game.id,
      status: "COMPLETED",
      endedAt: new Date(),
    });
    const first = await request(app).get(c.path).set(c.auth);
    const second = await request(app).get(`${c.path}?page=2`).set(c.auth);
    expect(first.body.data.meta).toMatchObject({ page: 1, limit: 20, total: 21, totalPages: 2 });
    expect(first.body.data.gameSessions.map((item) => item.id)).toEqual(ids.slice(0, 20));
    expect(second.body.data.gameSessions.map((item) => item.id)).toEqual(ids.slice(20));
    expect((await request(app).get(`${c.path}?limit=101`).set(c.auth)).status).toBe(422);
    expect((await request(app).get(`${c.path}?status=SCHEDULED`).set(c.auth)).status).toBe(422);
  });

  it("freezes the started roster through member removal and records a playing cancellation", async () => {
    const c = await context();
    const created = await request(app).post(c.path).set(c.auth).send({ queueItemId: c.item.id });
    const path = `${c.path}/${created.body.data.id}`;
    await request(app)
      .patch(`${path}/participants`)
      .set(c.auth)
      .send({ addIds: [c.member.id], removeIds: [] });
    await request(app).post(`${path}/ready`).set(c.memberAuth);
    await request(app).post(`${path}/start`).set(c.auth);
    expect(
      (await request(app).delete(`/api/v1/groups/${c.group.id}/members/${c.member.id}`).set(c.auth))
        .status,
    ).toBe(200);
    expect((await request(app).get(path).set(c.memberAuth)).status).toBe(404);
    const cancelled = await request(app).post(`${path}/cancel`).set(c.auth);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data).toMatchObject({
      status: "CANCELLED",
      participantIds: [c.member.id],
      startedAt: expect.any(String),
      endedAt: expect.any(String),
      cancelledAt: expect.any(String),
      durationSeconds: expect.any(Number),
    });
    expect(
      (
        await request(app)
          .patch(`${path}/participants`)
          .set(c.auth)
          .send({ addIds: [], removeIds: [c.member.id] })
      ).status,
    ).toBe(409);
  });
});
