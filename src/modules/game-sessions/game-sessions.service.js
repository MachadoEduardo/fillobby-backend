import mongoose from "mongoose";
import Game from "../../models/Game.js";
import GroupMember from "../../models/GroupMember.js";
import User from "../../models/User.js";
import QueueItem from "../../models/QueueItem.js";
import GameSession from "../../models/GameSession.js";
import AppError from "../../shared/errors/AppError.js";
import { resolveSticker } from "../../shared/stickers.js";
import { getActiveGroupContext } from "../groups/groups.service.js";
import { serializeGameSession } from "./game-sessions.serializer.js";
import { participationUpdate, readinessStatusUpdate } from "./game-sessions.participation.js";
import { SESSION_STATUS } from "./game-sessions.constants.js";

function id(value) {
  return value?.toString();
}
async function serializeSessionForViewer(item) {
  if (!item.participantsFrozen) await item.populate("participants", "name avatarUrl sticker");
  return serializeGameSession(item);
}
function requireAdmin(membership) {
  if (!["OWNER", "ADMIN"].includes(membership.role)) {
    throw new AppError(
      "INSUFFICIENT_GROUP_ROLE",
      "Voce nao possui permissao para esta operacao.",
      403,
    );
  }
}

function participantsNotEditableError() {
  return new AppError(
    "QUEUE_PARTICIPANTS_NOT_EDITABLE",
    "Os participantes nao podem ser alterados no estado atual.",
    409,
  );
}

function readinessNotEditableError() {
  return new AppError(
    "QUEUE_READINESS_NOT_EDITABLE",
    "A prontidao nao pode ser alterada no estado atual.",
    409,
  );
}

const participationStatuses = [SESSION_STATUS.DRAFT, SESSION_STATUS.READY];

function capacityFilter(addIds, removeIds, maxPlayers) {
  if (maxPlayers === null || maxPlayers === undefined) return {};
  return {
    $expr: {
      $lte: [
        {
          $size: {
            $setUnion: [{ $setDifference: ["$participants", removeIds] }, addIds],
          },
        },
        maxPlayers,
      ],
    },
  };
}

async function findGameSession(groupId, sessionId) {
  const item = await GameSession.findOne({ _id: sessionId, group: groupId });
  if (!item) throw new AppError("GAME_SESSION_NOT_FOUND", "Partida não encontrada.", 404);
  return item;
}

export async function createSessionFromDecision({ item, userId, votingRoundId = null, session }) {
  const game = await Game.findById(item.game).session(session);
  if (!game) throw new AppError("GAME_NOT_FOUND", "Jogo não encontrado.", 404);
  const selected = await QueueItem.updateOne(
    { _id: item._id, group: item.group, status: "VOTING" },
    { $set: { status: "SELECTED" } },
    { session },
  );
  if (selected.modifiedCount !== 1)
    throw new AppError("GAME_SESSION_ALREADY_EXISTS", "Esta escolha já possui uma partida.", 409);
  const [created] = await GameSession.create(
    [
      {
        group: item.group,
        game: item.game,
        sourceQueueItem: item._id,
        votingRound: votingRoundId,
        createdBy: userId,
        selfEnrollmentEnabled: true,
        voteCount: item.voteCount,
        gameSnapshot: {
          title: game.title,
          platforms: game.platforms,
          maxPlayers: game.maxPlayers ?? null,
          coverUrl: game.coverUrl ?? null,
        },
      },
    ],
    { session },
  );
  return created;
}

export async function createLegacySession({ groupId, userId, queueItemId }) {
  const { group, membership } = await getActiveGroupContext(groupId, userId);
  requireAdmin(membership);
  const created = await mongoose.connection.transaction(async (session) => {
    const item = await QueueItem.findOne({ _id: queueItemId, group: group._id }).session(session);
    if (!item) throw new AppError("QUEUE_ITEM_NOT_FOUND", "Sugestão não encontrada.", 404);
    if (item.status !== "VOTING" || item.votingRound)
      throw new AppError(
        "INVALID_SESSION_ORIGIN",
        "Finalize a votação pela rodada correspondente.",
        409,
      );
    return createSessionFromDecision({ item, userId, session });
  });
  return serializeSessionForViewer(created);
}

export async function listGameSessions({ groupId, userId, status, page = 1, limit = 20 }) {
  const { group } = await getActiveGroupContext(groupId, userId);
  const filter = { group: group._id, status: { $in: status ?? ["DRAFT", "READY", "PLAYING"] } };
  const [total, items] = await Promise.all([
    GameSession.countDocuments(filter),
    GameSession.find(filter)
      .sort({ createdAt: 1, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit),
  ]);
  return {
    gameSessions: await Promise.all(items.map(serializeSessionForViewer)),
    meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

export async function getGameSession({ groupId, userId, sessionId }) {
  const { group } = await getActiveGroupContext(groupId, userId);
  return serializeSessionForViewer(await findGameSession(group._id, sessionId));
}

export async function selectSessionParticipants({ groupId, userId, sessionId, participantIds }) {
  const { group, membership } = await getActiveGroupContext(groupId, userId);
  requireAdmin(membership);
  const item = await findGameSession(group._id, sessionId);
  if (!participationStatuses.includes(item.status)) throw participantsNotEditableError();
  if (item.selfEnrollmentEnabled)
    throw new AppError(
      "QUEUE_SELF_ENROLLMENT_ACTIVE",
      "Use a edição individual enquanto as inscrições estiverem abertas.",
      409,
    );
  if (item.gameSnapshot.maxPlayers !== null && participantIds.length > item.gameSnapshot.maxPlayers)
    throw new AppError("MAX_PLAYERS_EXCEEDED", "O limite de participantes foi excedido.", 422);
  const activeCount = await GroupMember.countDocuments({
    group: group._id,
    user: { $in: participantIds },
    status: "ACTIVE",
  });
  if (activeCount !== participantIds.length)
    throw new AppError(
      "INVALID_QUEUE_PARTICIPANTS",
      "Todos os participantes devem ser membros ativos do grupo.",
      422,
    );
  const ids = participantIds.map((value) => new mongoose.Types.ObjectId(value));
  const updated = await GameSession.findOneAndUpdate(
    {
      _id: item._id,
      group: group._id,
      status: { $in: participationStatuses },
      selfEnrollmentEnabled: false,
    },
    [
      { $set: { participants: ids, readyUsers: { $setIntersection: ["$readyUsers", ids] } } },
      readinessStatusUpdate(),
    ],
    { returnDocument: "after", updatePipeline: true },
  );
  if (!updated) throw participantsNotEditableError();
  return serializeSessionForViewer(updated);
}

export async function startGameSession({ groupId, userId, sessionId }) {
  const { group, membership } = await getActiveGroupContext(groupId, userId);
  requireAdmin(membership);
  const started = await mongoose.connection.transaction(async (session) => {
    const item = await GameSession.findOne({
      _id: sessionId,
      group: group._id,
      status: "READY",
    }).session(session);
    if (!item)
      throw new AppError(
        "INVALID_SESSION_TRANSITION",
        "A partida não está pronta para começar.",
        409,
      );
    const people = await User.find({ _id: { $in: item.participants }, isActive: true })
      .select("name avatarUrl sticker")
      .session(session);
    const members = await GroupMember.countDocuments({
      group: group._id,
      user: { $in: item.participants },
      status: "ACTIVE",
    }).session(session);
    if (
      !item.participants.length ||
      members !== item.participants.length ||
      people.length !== item.participants.length ||
      item.readyUsers.length !== item.participants.length ||
      !item.participants.every((person) =>
        item.readyUsers.some((ready) => id(ready) === id(person)),
      )
    )
      throw new AppError(
        "INVALID_SESSION_TRANSITION",
        "Os participantes ou a prontidão mudaram. Atualize a partida.",
        409,
      );
    item.status = "PLAYING";
    item.startedAt = new Date();
    item.startedBy = userId;
    item.participantsFrozen = true;
    item.participantSnapshot = people.map((person) => ({
      id: person._id,
      name: person.name,
      avatarUrl: person.avatarUrl ?? null,
      sticker: resolveSticker(person.sticker, person._id),
    }));
    await item.save({ session });
    return item;
  });
  return serializeSessionForViewer(started);
}

export async function finishGameSession({ groupId, userId, sessionId, cancel }) {
  const { group, membership } = await getActiveGroupContext(groupId, userId);
  requireAdmin(membership);
  const finished = await mongoose.connection.transaction(async (session) => {
    const item = await GameSession.findOne({ _id: sessionId, group: group._id }).session(session);
    if (!item) throw new AppError("GAME_SESSION_NOT_FOUND", "Partida não encontrada.", 404);
    if (["COMPLETED", "CANCELLED"].includes(item.status) || (!cancel && item.status !== "PLAYING"))
      throw new AppError(
        "INVALID_SESSION_TRANSITION",
        "A partida não pode ser encerrada neste estado.",
        409,
      );
    const now = new Date();
    const wasPlaying = item.status === "PLAYING";
    if (!item.participantsFrozen) {
      const people = await User.find({ _id: { $in: item.participants } })
        .select("name avatarUrl sticker")
        .session(session);
      item.participantSnapshot = people.map((person) => ({
        id: person._id,
        name: person.name,
        avatarUrl: person.avatarUrl ?? null,
        sticker: resolveSticker(person.sticker, person._id),
      }));
      item.participantsFrozen = true;
    }
    item.status = cancel ? "CANCELLED" : "COMPLETED";
    if (cancel) item.cancelledAt = now;
    if (!cancel || wasPlaying) item.endedAt = now;
    item.endedBy = userId;
    await item.save({ session });
    const archived = await QueueItem.updateOne(
      { _id: item.sourceQueueItem, group: group._id, status: "SELECTED" },
      { $set: { status: "ARCHIVED" } },
      { session },
    );
    if (archived.modifiedCount !== 1)
      throw new AppError(
        "SESSION_ORIGIN_CHANGED",
        "A origem da partida mudou. Atualize a página.",
        409,
      );
    return item;
  });
  return serializeSessionForViewer(finished);
}
export async function setSessionSelfEnrollment({ groupId, userId, sessionId, enabled }) {
  const { group, membership } = await getActiveGroupContext(groupId, userId);
  requireAdmin(membership);
  const item = await findGameSession(group._id, sessionId);
  if (!participationStatuses.includes(item.status)) throw participantsNotEditableError();
  const updated = await GameSession.findOneAndUpdate(
    { _id: item._id, group: group._id, status: { $in: participationStatuses } },
    { $set: { selfEnrollmentEnabled: enabled } },
    { returnDocument: "after" },
  );
  if (!updated) throw participantsNotEditableError();
  return serializeSessionForViewer(updated, userId);
}

export async function adjustSessionParticipants({ groupId, userId, sessionId, addIds, removeIds }) {
  const { group, membership } = await getActiveGroupContext(groupId, userId);
  requireAdmin(membership);
  const item = await findGameSession(group._id, sessionId);
  if (!participationStatuses.includes(item.status)) throw participantsNotEditableError();
  const activeCount = await GroupMember.countDocuments({
    group: group._id,
    user: { $in: addIds },
    status: "ACTIVE",
  });
  if (activeCount !== addIds.length)
    throw new AppError(
      "INVALID_QUEUE_PARTICIPANTS",
      "Todos os participantes devem ser membros ativos do grupo.",
      422,
    );
  const game = item.gameSnapshot;
  const additions = addIds.map((value) => new mongoose.Types.ObjectId(value));
  const removals = removeIds.map((value) => new mongoose.Types.ObjectId(value));
  const updated = await GameSession.findOneAndUpdate(
    {
      _id: item._id,
      group: group._id,
      status: { $in: participationStatuses },
      ...capacityFilter(additions, removals, game?.maxPlayers),
    },
    participationUpdate(additions, removals),
    { returnDocument: "after", updatePipeline: true },
  );
  if (!updated) {
    const current = await findGameSession(group._id, sessionId);
    if (!participationStatuses.includes(current.status)) throw participantsNotEditableError();
    throw new AppError("MAX_PLAYERS_EXCEEDED", "Nao ha vagas suficientes neste jogo.", 422);
  }
  return serializeSessionForViewer(updated, userId);
}

export async function changeOwnSessionParticipation({ groupId, userId, sessionId, join }) {
  const { group } = await getActiveGroupContext(groupId, userId);
  const item = await findGameSession(group._id, sessionId);
  if (!participationStatuses.includes(item.status)) throw participantsNotEditableError();
  if (join && !item.selfEnrollmentEnabled)
    throw new AppError(
      "QUEUE_SELF_ENROLLMENT_DISABLED",
      "A inscricao neste jogo nao esta aberta.",
      409,
    );
  const userObjectId = new mongoose.Types.ObjectId(id(userId));
  const game = item.gameSnapshot;
  const additions = join ? [userObjectId] : [];
  const removals = join ? [] : [userObjectId];
  const updated = await GameSession.findOneAndUpdate(
    {
      _id: item._id,
      group: group._id,
      status: { $in: participationStatuses },
      ...(join
        ? { selfEnrollmentEnabled: true, ...capacityFilter(additions, removals, game?.maxPlayers) }
        : {}),
    },
    participationUpdate(additions, removals),
    { returnDocument: "after", updatePipeline: true },
  );
  if (!updated) {
    const current = await findGameSession(group._id, sessionId);
    if (!participationStatuses.includes(current.status)) throw participantsNotEditableError();
    if (join && !current.selfEnrollmentEnabled)
      throw new AppError(
        "QUEUE_SELF_ENROLLMENT_DISABLED",
        "A inscricao neste jogo nao esta aberta.",
        409,
      );
    throw new AppError(
      "QUEUE_CAPACITY_REACHED",
      "Este jogo ja atingiu o limite de participantes.",
      409,
    );
  }
  return serializeSessionForViewer(updated, userId);
}

export async function setSessionReadiness({ groupId, userId, sessionId, isReady }) {
  const { group } = await getActiveGroupContext(groupId, userId);
  const item = await findGameSession(group._id, sessionId);
  const readinessStatuses = [SESSION_STATUS.DRAFT, SESSION_STATUS.READY];

  if (!readinessStatuses.includes(item.status)) {
    throw readinessNotEditableError();
  }
  if (!item.participants.some((participantId) => id(participantId) === id(userId))) {
    throw new AppError(
      "NOT_QUEUE_PARTICIPANT",
      "Somente participantes podem alterar a propria prontidao.",
      403,
    );
  }

  const userObjectId = new mongoose.Types.ObjectId(id(userId));
  const readinessUpdate = isReady
    ? { $setUnion: ["$readyUsers", [userObjectId]] }
    : { $setDifference: ["$readyUsers", [userObjectId]] };
  const updatedItem = await GameSession.findOneAndUpdate(
    {
      _id: item._id,
      group: group._id,
      status: { $in: readinessStatuses },
      participants: userObjectId,
    },
    [{ $set: { readyUsers: readinessUpdate } }, readinessStatusUpdate()],
    { returnDocument: "after", updatePipeline: true },
  );

  if (!updatedItem) {
    const currentItem = await findGameSession(group._id, sessionId);
    if (!readinessStatuses.includes(currentItem.status)) {
      throw readinessNotEditableError();
    }
    throw new AppError(
      "NOT_QUEUE_PARTICIPANT",
      "Somente participantes podem alterar a propria prontidao.",
      403,
    );
  }

  return serializeSessionForViewer(updatedItem, userId);
}
