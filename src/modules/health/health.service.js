import { setTimeout as delay } from "node:timers/promises";
import mongoose from "mongoose";
import AppError from "../../shared/errors/AppError.js";

// Render fails a health check after 5 seconds, while the driver may wait 30 for a lost server.
const DATABASE_TIMEOUT_MS = 3000;
const CONNECTED = 1;

async function isDatabaseAvailable() {
  if (mongoose.connection.readyState !== CONNECTED) return false;
  const timer = new AbortController();
  try {
    return await Promise.race([
      mongoose.connection.db.command({ ping: 1 }).then(() => true),
      delay(DATABASE_TIMEOUT_MS, false, { signal: timer.signal }),
    ]);
  } catch {
    return false;
  } finally {
    timer.abort();
  }
}

export async function checkHealth() {
  if (!(await isDatabaseAvailable()))
    throw new AppError("DATABASE_UNAVAILABLE", "Banco de dados indisponivel.", 503);
  return { status: "ok" };
}
