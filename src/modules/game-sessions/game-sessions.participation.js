import { SESSION_STATUS } from "./game-sessions.constants.js";

export function readinessStatusUpdate() {
  return {
    $set: {
      status: {
        $cond: [
          {
            $and: [
              { $gt: [{ $size: "$participants" }, 0] },
              { $setEquals: ["$participants", "$readyUsers"] },
            ],
          },
          SESSION_STATUS.READY,
          SESSION_STATUS.DRAFT,
        ],
      },
    },
  };
}

export function participationUpdate(addIds, removeIds) {
  return [
    {
      $set: {
        participants: { $setUnion: [{ $setDifference: ["$participants", removeIds] }, addIds] },
        readyUsers: { $setDifference: ["$readyUsers", removeIds] },
      },
    },
    readinessStatusUpdate(),
  ];
}
