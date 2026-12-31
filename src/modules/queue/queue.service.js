import Game from "../../models/Game.js";
import QueueItem from "../../models/QueueItem.js";
import AppError from "../../shared/errors/AppError.js";
import { getActiveGroupContext } from "../groups/groups.service.js";
import {
  ACTIVE_QUEUE_STATUSES,
  ALLOWED_QUEUE_TRANSITIONS,
  QUEUE_STATUS,
} from "./queue.constants.js";
import { serializeQueueItem } from "./queue.serializer.js";
import { findViewerVoteItemIds } from "./queue.viewer.js";

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function id(value) {
  return value?.toString();
}

async function populateItem(item) {
  await item.populate([
    { path: "game", select: "title platforms maxPlayers coverUrl isActive" },
    { path: "suggestedBy", select: "name avatarUrl sticker" },
  ]);
  return item;
}

async function serializeItemForViewer(item, userId) {
  const populatedItem = await populateItem(item);
  const votedItemIds = await findViewerVoteItemIds([populatedItem], userId);

  return serializeQueueItem(populatedItem, {
    viewerHasVoted: votedItemIds.has(id(populatedItem._id)),
  });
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

function duplicateQueueItemError() {
  return new AppError(
    "QUEUE_ITEM_ALREADY_EXISTS",
    "Este jogo ja possui um item ativo na fila.",
    409,
  );
}

async function findQueueItem(groupId, itemId, activeOnly = true) {
  const filter = { _id: itemId, group: groupId };
  if (activeOnly) filter.status = { $in: ACTIVE_QUEUE_STATUSES };
  const item = await QueueItem.findOne(filter);
  if (!item) throw new AppError("QUEUE_ITEM_NOT_FOUND", "Item da fila nao encontrado.", 404);
  return item;
}

export async function createQueueItem({ groupId, userId, gameId }) {
  const { group } = await getActiveGroupContext(groupId, userId);
  const game = await Game.findOne({ _id: gameId, isActive: true });
  if (!game) throw new AppError("GAME_NOT_FOUND", "Jogo nao encontrado.", 404);
  if (
    await QueueItem.exists({
      group: group._id,
      game: game._id,
      status: { $in: ACTIVE_QUEUE_STATUSES },
    })
  )
    throw duplicateQueueItemError();

  try {
    const item = await QueueItem.create({
      group: group._id,
      game: game._id,
      suggestedBy: userId,
      status: QUEUE_STATUS.SUGGESTED,
    });
    return serializeItemForViewer(item, userId);
  } catch (error) {
    if (error?.code === 11000) throw duplicateQueueItemError();
    throw error;
  }
}

export async function listQueueItems({
  groupId,
  userId,
  status,
  search,
  platform,
  page,
  limit,
  sort,
}) {
  const { group } = await getActiveGroupContext(groupId, userId);
  const filter = {
    group: group._id,
    status: { $in: status ?? [QUEUE_STATUS.SUGGESTED, QUEUE_STATUS.VOTING] },
  };

  if (search || platform) {
    const gameFilter = {};
    if (search) gameFilter.title = { $regex: escapeRegex(search), $options: "i" };
    if (platform) gameFilter.platforms = platform;
    const gameIds = await Game.find(gameFilter).distinct("_id");
    filter.game = { $in: gameIds };
  }

  const sortOptions = {
    votes_desc: { voteCount: -1, createdAt: 1, _id: 1 },
    created_asc: { createdAt: 1, _id: 1 },
    updated_desc: { updatedAt: -1, _id: 1 },
  };
  const [total, items] = await Promise.all([
    QueueItem.countDocuments(filter),
    QueueItem.find(filter)
      .populate("game", "title platforms maxPlayers coverUrl isActive")
      .populate("suggestedBy", "name avatarUrl sticker")
      .sort(sortOptions[sort])
      .skip((page - 1) * limit)
      .limit(limit),
  ]);
  const votedItemIds = await findViewerVoteItemIds(items, userId);

  return {
    queueItems: items.map((item) =>
      serializeQueueItem(item, {
        viewerHasVoted: votedItemIds.has(id(item._id)),
      }),
    ),
    meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

export async function getQueueItem({ groupId, userId, itemId }) {
  const { group } = await getActiveGroupContext(groupId, userId);
  return serializeItemForViewer(await findQueueItem(group._id, itemId), userId);
}

export async function cancelQueueItem({ groupId, userId, itemId }) {
  const { group, membership } = await getActiveGroupContext(groupId, userId);
  requireAdmin(membership);
  const item = await findQueueItem(group._id, itemId, false);
  if (item.status === QUEUE_STATUS.VOTING && item.votingRound)
    throw new AppError("VOTING_ROUND_ITEM_LOCKED", "Cancele a rodada para liberar este jogo.", 409);
  if (!ALLOWED_QUEUE_TRANSITIONS[item.status]?.includes(QUEUE_STATUS.CANCELLED))
    throw new AppError("QUEUE_ITEM_IMMUTABLE", "Este item da fila e somente leitura.", 409);
  const updated = await QueueItem.findOneAndUpdate(
    { _id: item._id, group: group._id, status: item.status, votingRound: item.votingRound ?? null },
    { $set: { status: QUEUE_STATUS.CANCELLED } },
    { returnDocument: "after" },
  );
  if (!updated)
    throw new AppError("QUEUE_ITEM_IMMUTABLE", "A sugestão mudou. Atualize a fila.", 409);
  return serializeItemForViewer(updated, userId);
}
