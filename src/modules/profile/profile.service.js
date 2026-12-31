import bcrypt from "bcrypt";
import mongoose from "mongoose";
import User from "../../models/User.js";
import UserAvatar from "../../models/UserAvatar.js";
import Session from "../../models/Session.js";
import AccountToken from "../../models/AccountToken.js";
import GroupMember from "../../models/GroupMember.js";
import Game from "../../models/Game.js";
import QueueItem from "../../models/QueueItem.js";
import GameSession from "../../models/GameSession.js";
import Vote from "../../models/Vote.js";
import env from "../../config/env.js";
import { serializeUser } from "../auth/auth.service.js";
import { deactivateUserMemberships } from "../groups/groups.service.js";
import AppError from "../../shared/errors/AppError.js";

function detectContentType(data) {
  if (
    data.length >= 8 &&
    data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return "image/png";

  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff)
    return "image/jpeg";

  if (
    data.length >= 12 &&
    data.subarray(0, 4).toString("ascii") === "RIFF" &&
    data.subarray(8, 12).toString("ascii") === "WEBP"
  )
    return "image/webp";

  return null;
}

export async function updateProfile({ user, name }) {
  user.name = name;
  await user.save();
  return serializeUser(user);
}

export async function updatePreferences({ user, preferredPlatforms }) {
  user.preferredPlatforms = preferredPlatforms;
  await user.save();
  return serializeUser(user);
}

export async function updateSticker({ user, sticker }) {
  user.sticker = sticker;
  await user.save();
  return serializeUser(user);
}

export async function changePassword({ user, currentPassword, newPassword }) {
  const currentUser = await User.findById(user._id).select("+passwordHash");
  if (!currentUser || !currentUser.isActive)
    throw new AppError("USER_NOT_FOUND", "Usuario nao encontrado.", 404);

  const isCurrentPasswordValid = await bcrypt.compare(currentPassword, currentUser.passwordHash);
  if (!isCurrentPasswordValid)
    throw new AppError("INVALID_CURRENT_PASSWORD", "Senha atual incorreta.", 422, [
      { field: "body.currentPassword", message: "Senha atual incorreta." },
    ]);

  if (await bcrypt.compare(newPassword, currentUser.passwordHash))
    throw new AppError(
      "PASSWORD_REUSE_NOT_ALLOWED",
      "A nova senha deve ser diferente da senha atual.",
      422,
      [
        {
          field: "body.newPassword",
          message: "A nova senha deve ser diferente da senha atual.",
        },
      ],
    );

  currentUser.passwordHash = await bcrypt.hash(newPassword, env.bcryptRounds);
  await mongoose.connection.transaction(async (session) => {
    await currentUser.save({ session });
    await AccountToken.deleteMany({ user: user._id, purpose: "reset" }, { session });
    await Session.updateMany(
      { user: user._id, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { session },
    );
  });
  return serializeUser(currentUser);
}

async function requirePassword(userId, password) {
  const current = await User.findById(userId).select("+passwordHash");
  if (!current || !current.isActive || !(await bcrypt.compare(password, current.passwordHash)))
    throw new AppError("INVALID_CURRENT_PASSWORD", "Senha atual incorreta.", 422);
  return current;
}

export async function exportAccount({ user, password }) {
  const current = await requirePassword(user._id, password);
  const [memberships, games, suggestions, votes, avatar, gameSessions] = await Promise.all([
    GroupMember.find({ user: user._id }).select("group role status joinedAt").lean(),
    Game.find({ createdBy: user._id })
      .select("title platforms maxPlayers createdAt isActive")
      .lean(),
    QueueItem.find({ suggestedBy: user._id }).select("group game status createdAt").lean(),
    Vote.find({ user: user._id }).select("queueItem createdAt").lean(),
    UserAvatar.findOne({ user: user._id }).lean(),
    GameSession.find({
      $or: [
        { createdBy: user._id },
        { participants: user._id },
        { "participantSnapshot.id": user._id },
      ],
    })
      .select("group game gameSnapshot status startedAt endedAt cancelledAt createdAt")
      .lean(),
  ]);
  return {
    exportedAt: new Date().toISOString(),
    account: { ...serializeUser(current), createdAt: current.createdAt },
    memberships: memberships.map(({ group, role, status, joinedAt }) => ({
      groupId: group.toString(),
      role,
      status,
      joinedAt,
    })),
    games: games.map(({ _id, title, platforms, maxPlayers, createdAt, isActive }) => ({
      id: _id.toString(),
      title,
      platforms,
      maxPlayers,
      createdAt,
      isActive,
    })),
    suggestions: suggestions.map(({ _id, group, game, status, createdAt }) => ({
      id: _id.toString(),
      groupId: group.toString(),
      gameId: game.toString(),
      status,
      createdAt,
    })),
    gameSessions: gameSessions.map((item) => ({
      id: item._id.toString(),
      groupId: item.group.toString(),
      gameId: item.game.toString(),
      gameTitle: item.gameSnapshot.title,
      status: item.status,
      startedAt: item.startedAt,
      endedAt: item.endedAt,
      cancelledAt: item.cancelledAt,
    })),
    votes: votes.map(({ queueItem, createdAt }) => ({
      queueItemId: queueItem.toString(),
      createdAt,
    })),
    avatar: avatar
      ? { contentType: avatar.contentType, dataBase64: avatar.data.toString("base64") }
      : null,
  };
}

export async function deactivateAccount({ user, password }) {
  await requirePassword(user._id, password);
  await mongoose.connection.transaction(async (session) => {
    await deactivateUserMemberships({ userId: user._id, session });
    user.isActive = false;
    await user.save({ session });
    await Session.updateMany(
      { user: user._id, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { session },
    );
  });
  return { message: "Conta desativada. Para reativa-la, recupere sua senha." };
}

export async function uploadAvatar({ user, data, contentType }) {
  if (!Buffer.isBuffer(data) || data.length === 0)
    throw new AppError("AVATAR_REQUIRED", "Selecione uma imagem para enviar.", 422);

  const detectedContentType = detectContentType(data);
  if (!detectedContentType || detectedContentType !== contentType)
    throw new AppError("UNSUPPORTED_IMAGE_TYPE", "Envie uma imagem JPEG, PNG ou WebP valida.", 415);

  await UserAvatar.findOneAndUpdate(
    { user: user._id },
    {
      $set: {
        data,
        contentType: detectedContentType,
        size: data.length,
      },
    },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true },
  );

  user.avatarUrl = `/api/v1/profile/avatars/${user._id}?v=${Date.now()}`;
  await user.save();
  return serializeUser(user);
}

export async function getAvatar(userId) {
  if (!mongoose.isValidObjectId(userId))
    throw new AppError("AVATAR_NOT_FOUND", "Avatar nao encontrado.", 404);

  const avatar = await UserAvatar.findOne({ user: userId });
  if (!avatar) throw new AppError("AVATAR_NOT_FOUND", "Avatar nao encontrado.", 404);

  return avatar;
}

export async function removeAvatar(user) {
  await UserAvatar.deleteOne({ user: user._id });
  user.avatarUrl = null;
  await user.save();
  return serializeUser(user);
}
