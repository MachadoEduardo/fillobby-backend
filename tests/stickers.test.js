import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import request from "supertest";
import app from "../app.js";
import Game from "../src/models/Game.js";
import Group from "../src/models/Group.js";
import GroupMember from "../src/models/GroupMember.js";
import GameSession from "../src/models/GameSession.js";
import QueueItem from "../src/models/QueueItem.js";
import Session from "../src/models/Session.js";
import User from "../src/models/User.js";
import { STICKERS, resolveSticker } from "../src/shared/stickers.js";
import { createTestGameSession } from "./support/game-session.js";
import { createTestAccessToken } from "./support/session.js";

describe("sticker rules", () => {
  it("keeps the chosen sticker", () => {
    expect(resolveSticker("wizard", "507f1f77bcf86cd799439011")).toBe("wizard");
  });

  it("gives a stable sticker to who has not chosen one", () => {
    const sticker = resolveSticker(null, "507f1f77bcf86cd799439011");

    expect(STICKERS).toContain(sticker);
    expect(resolveSticker(undefined, "507f1f77bcf86cd799439011")).toBe(sticker);
  });

  it("gives a sticker even when the person no longer exists", () => {
    expect(STICKERS).toContain(resolveSticker(undefined, undefined));
  });

  it("spreads the stickers among users created in sequence", () => {
    const stickers = STICKERS.map((_, index) =>
      resolveSticker(null, `507f1f77bcf86cd7994390${(16 + index).toString(16)}`),
    );

    expect(new Set(stickers).size).toBe(STICKERS.length);
  });

  it("requires authentication to choose a sticker", async () => {
    const response = await request(app).patch("/api/v1/profile/sticker").send({ sticker: "dj" });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("AUTH_TOKEN_REQUIRED");
  });
});

const integration = process.env.TEST_MONGO_URI ? describe : describe.skip;
const models = [User, Session, Group, GroupMember, Game, QueueItem, GameSession];

integration("sticker integration", () => {
  let user;
  let token;

  beforeAll(async () => {
    await mongoose.connect(process.env.TEST_MONGO_URI);
  });

  beforeEach(async () => {
    await Promise.all(models.map((model) => model.deleteMany({})));
    user = await User.create({ name: "Ana Silva", email: "ana@example.com", passwordHash: "x" });
    token = await createTestAccessToken(user._id);
  });

  afterAll(async () => {
    await Promise.all(models.map((model) => model.deleteMany({})));
    await mongoose.disconnect();
  });

  function chooseSticker(body) {
    return request(app)
      .patch("/api/v1/profile/sticker")
      .set("Authorization", `Bearer ${token}`)
      .send(body);
  }

  async function createGroupWithGame() {
    const group = await Group.create({
      name: "Grupo de teste",
      owner: user._id,
      inviteCode: "ABCDEF123456",
    });
    await GroupMember.create({ group: group._id, user: user._id, role: "OWNER" });
    const game = await Game.create({
      title: "Jogo",
      normalizedTitle: "jogo",
      platforms: ["PC"],
      createdBy: user._id,
    });
    return { group, game };
  }

  it("updates only the authenticated user sticker", async () => {
    const other = await User.create({
      name: "Bia Souza",
      email: "bia@example.com",
      passwordHash: "x",
    });
    const response = await chooseSticker({ sticker: "wizard" });
    const repeated = await chooseSticker({ sticker: "wizard" });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ id: user._id.toString(), sticker: "wizard" });
    expect(repeated.status).toBe(200);
    expect((await User.findById(user._id)).sticker).toBe("wizard");
    expect((await User.findById(other._id)).sticker).toBeNull();
  });

  it("rejects unknown stickers and extra fields", async () => {
    const unknown = await chooseSticker({ sticker: "<svg>" });
    const extra = await chooseSticker({ sticker: "dj", email: "outro@example.com" });

    expect(unknown.status).toBe(422);
    expect(unknown.body.error.code).toBe("VALIDATION_ERROR");
    expect(extra.status).toBe(422);
    expect((await User.findById(user._id)).sticker).toBeNull();
  });

  it("lists the queue when the author of a suggestion no longer exists", async () => {
    const { group, game } = await createGroupWithGame();
    const missingAuthor = new mongoose.Types.ObjectId();
    await QueueItem.create({ group: group._id, game: game._id, suggestedBy: missingAuthor });

    const response = await request(app)
      .get(`/api/v1/groups/${group._id}/queue`)
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.data.queueItems).toHaveLength(1);
    expect(STICKERS).toContain(response.body.data.queueItems[0].suggestedBy.sticker);
  });

  it("gives a sticker to players of matches recorded before stickers existed", async () => {
    const { group, game } = await createGroupWithGame();
    const session = await createTestGameSession({
      group: group._id,
      game: game._id,
      status: "COMPLETED",
      participants: [user._id],
    });
    await GameSession.collection.updateOne(
      { _id: session._id },
      { $unset: { "participantSnapshot.0.sticker": "" } },
    );

    const response = await request(app)
      .get(`/api/v1/groups/${group._id}/game-sessions/${session._id}`)
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.data.participants[0].sticker).toBe(resolveSticker(null, user._id));
  });

  it("keeps the sticker used in a match after the player changes it", async () => {
    await chooseSticker({ sticker: "wizard" });
    const { group, game } = await createGroupWithGame();
    const session = await createTestGameSession({
      group: group._id,
      game: game._id,
      status: "READY",
      participants: [user._id],
      readyUsers: [user._id],
    });
    const path = `/api/v1/groups/${group._id}/game-sessions/${session._id}`;
    const started = await request(app)
      .post(`${path}/start`)
      .set("Authorization", `Bearer ${token}`)
      .send({});
    await chooseSticker({ sticker: "dj" });
    const completed = await request(app)
      .post(`${path}/complete`)
      .set("Authorization", `Bearer ${token}`)
      .send({});

    expect(started.body.data.participants?.[0] ?? started.body).toMatchObject({
      sticker: "wizard",
    });
    expect(completed.body.data.participants[0].sticker).toBe("wizard");
  });
});
