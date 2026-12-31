import mongoose from "mongoose";
import { STICKERS } from "../shared/stickers.js";

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Nome e obrigatorio"],
      trim: true,
      minLength: [2, "Nome deve ter no minimo 2 caracteres"],
      maxLength: [80, "Nome deve ter no maximo 80 caracteres"],
    },
    email: {
      type: String,
      required: [true, "Email e obrigatorio"],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, "Email invalido"],
    },
    passwordHash: { type: String, required: true, select: false },
    avatarUrl: { type: String, trim: true, default: null },
    sticker: { type: String, enum: [...STICKERS, null], default: null },
    preferredPlatforms: {
      type: [{ type: String, enum: ["PC", "PlayStation", "Xbox", "Switch"] }],
      default: [],
    },
    isActive: { type: Boolean, default: true },
    emailVerifiedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

const User = mongoose.model("User", userSchema);

export default User;
