export const STICKERS = [
  "streamer",
  "nerd",
  "dj",
  "hoodie",
  "cap",
  "kpop",
  "wizard",
  "grandma",
  "support",
  "punk",
  "mustache",
  "anime",
];

// Quem ainda nao escolheu recebe sempre a mesma figurinha, derivada do proprio id.
export function resolveSticker(sticker, userId) {
  if (sticker) return sticker;
  if (!userId) return STICKERS[0];
  return STICKERS[Number.parseInt(userId.toString().slice(-6), 16) % STICKERS.length];
}
