import { resolveSticker } from "../../shared/stickers.js";

function referenceId(value) {
  return (value?._id ?? value)?.toString() ?? null;
}

export function serializeGameSession(item) {
  const participants = item.participantsFrozen
    ? item.participantSnapshot.map((person) => ({
        id: referenceId(person.id),
        name: person.name,
        avatarUrl: person.avatarUrl ?? null,
        sticker: resolveSticker(person.sticker, person.id),
      }))
    : item.participants.map((person) => ({
        id: referenceId(person),
        name: person.name ?? "Participante indisponível",
        avatarUrl: person.avatarUrl ?? null,
        sticker: resolveSticker(person.sticker, referenceId(person)),
      }));
  return {
    id: referenceId(item),
    groupId: referenceId(item.group),
    sourceQueueItemId: referenceId(item.sourceQueueItem),
    votingRoundId: referenceId(item.votingRound),
    game: {
      id: referenceId(item.game),
      title: item.gameSnapshot.title,
      platforms: [...item.gameSnapshot.platforms],
      maxPlayers: item.gameSnapshot.maxPlayers ?? null,
      coverUrl: item.gameSnapshot.coverUrl ?? null,
    },
    createdById: referenceId(item.createdBy),
    startedById: referenceId(item.startedBy),
    endedById: referenceId(item.endedBy),
    status: item.status,
    voteCount: item.voteCount,
    participants,
    participantIds: participants.map((person) => person.id),
    readyUserIds: item.readyUsers.map(referenceId),
    selfEnrollmentEnabled: item.selfEnrollmentEnabled,
    startedAt: item.startedAt,
    endedAt: item.endedAt,
    cancelledAt: item.cancelledAt,
    durationSeconds:
      item.startedAt && item.endedAt
        ? Math.max(0, Math.floor((new Date(item.endedAt) - new Date(item.startedAt)) / 1000))
        : null,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}
