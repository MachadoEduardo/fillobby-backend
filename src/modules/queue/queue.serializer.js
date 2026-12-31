import { resolveSticker } from "../../shared/stickers.js";

function id(value) {
  return value?.toString();
}

function referenceId(value) {
  return id(value?._id ?? value);
}

function serializeUserSummary(user) {
  return {
    id: referenceId(user),
    name: user?.name,
    avatarUrl: user?.avatarUrl ?? null,
    sticker: resolveSticker(user?.sticker, referenceId(user)),
  };
}

export function serializeQueueItem(item, { viewerHasVoted = false } = {}) {
  const game = item.game;
  const suggestedBy = item.suggestedBy;

  return {
    id: id(item._id),
    groupId: referenceId(item.group),
    game: {
      id: referenceId(game),
      title: game?.title,
      platforms: game?.platforms,
      maxPlayers: game?.maxPlayers ?? null,
      coverUrl: game?.coverUrl ?? null,
    },
    suggestedBy: serializeUserSummary(suggestedBy),
    status: item.status,
    voteCount: item.voteCount,
    votingRoundId: item.votingRound?.toString() ?? null,
    viewerHasVoted,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}
