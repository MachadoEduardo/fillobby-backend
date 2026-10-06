import GameSession from "../../models/GameSession.js";
import { getActiveGroupContext } from "../groups/groups.service.js";
import { serializeGameSession } from "../game-sessions/game-sessions.serializer.js";

function startOfUtcDay(value) {
  return new Date(`${value}T00:00:00.000Z`);
}

function endOfUtcDay(value) {
  return new Date(`${value}T23:59:59.999Z`);
}

export async function listHistory({
  groupId,
  userId,
  from,
  to,
  gameId,
  participantId,
  page,
  limit,
}) {
  const { group } = await getActiveGroupContext(groupId, userId);
  const filter = {
    group: group._id,
    status: "COMPLETED",
  };

  if (gameId) filter.game = gameId;
  if (participantId) filter.participants = participantId;
  if (from || to) {
    filter.endedAt = {};
    if (from) filter.endedAt.$gte = startOfUtcDay(from);
    if (to) filter.endedAt.$lte = endOfUtcDay(to);
  }

  const [total, items] = await Promise.all([
    GameSession.countDocuments(filter),
    GameSession.find(filter)
      .sort({ endedAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
  ]);

  return {
    historyItems: items.map(serializeGameSession),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
}
