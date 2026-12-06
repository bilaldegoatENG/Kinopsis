import { sessionsApi } from "../api/services";
import { createOfflineQueue } from "../core/sync/offlineQueue";
import { storage } from "./storage";

// Sessions on the shared kiosk must stay attached to the patient who recorded them.
const queues = new Map();
function activeUserId() {
  try { return JSON.parse(window.sessionStorage.getItem("physio.user") || "null")?.id ?? null; }
  catch { return null; }
}
function queueFor(userId = activeUserId()) {
  if (userId == null) return null;
  const key = `physio.pendingSessions.v1.user.${userId}`;
  if (!queues.has(key)) queues.set(key, createOfflineQueue(storage, key));
  return queues.get(key);
}

export const offlineQueue = {
  list: () => queueFor()?.list() ?? [],
  size: () => queueFor()?.size() ?? 0,
  enqueue: (entry) => queueFor()?.enqueue(entry) ?? false,
  remove: (clientSessionId) => queueFor()?.remove(clientSessionId),
};

const flushing = new Map();

/** Upload queued sessions (no-op when the queue is empty). Safe to call often. */
export function syncPendingSessions(userId = activeUserId()) {
  const queue = queueFor(userId);
  if (!queue || queue.size() === 0) return Promise.resolve({ synced: 0, failed: 0, remaining: 0 });
  const key = `user.${userId}`;
  if (!flushing.has(key)) {
    const pending = queue.flush((body) => {
      if (String(activeUserId()) !== String(userId)) throw new Error("The patient changed; paused this patient's pending uploads.");
      return sessionsApi.sync(body);
    }).finally(() => flushing.delete(key));
    flushing.set(key, pending);
  }
  return flushing.get(key);
}
