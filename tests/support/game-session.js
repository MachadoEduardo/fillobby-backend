import Game from "../../src/models/Game.js";
import User from "../../src/models/User.js";
import QueueItem from "../../src/models/QueueItem.js";
import GameSession from "../../src/models/GameSession.js";

export async function createTestGameSession(input) {
  const game = await Game.findById(input.game);
  const terminal = ["COMPLETED", "CANCELLED"].includes(input.status);
  const source = await QueueItem.create({
    group: input.group,
    game: input.game,
    suggestedBy: input.suggestedBy ?? game.createdBy,
    status: terminal ? "ARCHIVED" : "SELECTED",
  });
  const frozen = terminal || input.status === "PLAYING";
  const people = frozen ? await User.find({ _id: { $in: input.participants ?? [] } }) : [];
  return GameSession.create({
    ...input,
    sourceQueueItem: source._id,
    gameSnapshot: {
      title: game.title,
      platforms: game.platforms,
      maxPlayers: game.maxPlayers ?? null,
      coverUrl: game.coverUrl ?? null,
    },
    participantsFrozen: frozen,
    participantSnapshot: people.map((person) => ({
      id: person._id,
      name: person.name,
      avatarUrl: person.avatarUrl ?? null,
      sticker: person.sticker ?? null,
    })),
  });
}
