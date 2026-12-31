import mongoose from "mongoose";

const personSnapshot = new mongoose.Schema(
  {
    id: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    name: { type: String, required: true },
    avatarUrl: { type: String, default: null },
    sticker: { type: String, default: null },
  },
  { _id: false },
);

const gameSessionSchema = new mongoose.Schema(
  {
    group: { type: mongoose.Schema.Types.ObjectId, ref: "Group", required: true },
    game: { type: mongoose.Schema.Types.ObjectId, ref: "Game", required: true },
    sourceQueueItem: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "QueueItem",
      required: true,
      unique: true,
    },
    votingRound: { type: mongoose.Schema.Types.ObjectId, ref: "VotingRound", default: null },
    gameSnapshot: {
      title: { type: String, required: true },
      platforms: { type: [String], required: true },
      maxPlayers: { type: Number, default: null, min: 1 },
      coverUrl: { type: String, default: null },
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    startedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    endedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    status: {
      type: String,
      enum: ["DRAFT", "READY", "PLAYING", "COMPLETED", "CANCELLED"],
      default: "DRAFT",
    },
    participants: { type: [mongoose.Schema.Types.ObjectId], ref: "User", default: [] },
    participantSnapshot: { type: [personSnapshot], default: [] },
    participantsFrozen: { type: Boolean, default: false },
    readyUsers: { type: [mongoose.Schema.Types.ObjectId], ref: "User", default: [] },
    selfEnrollmentEnabled: { type: Boolean, default: false },
    voteCount: { type: Number, default: 0, min: 0 },
    startedAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
  },
  { timestamps: true },
);

gameSessionSchema.index({ group: 1, status: 1, createdAt: 1 });
gameSessionSchema.index({ group: 1, endedAt: -1 });

export default mongoose.model("GameSession", gameSessionSchema);
