"use client";
const KEY = "jewelcrm-offline-queue";
export const QUEUE_EVENT = "jewelcrm-queue-change";

export type QueuedRequest = { url: string; method: string; body?: unknown; queuedAt: string };

function read(): QueuedRequest[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "[]");
  } catch {
    return [];
  }
}

function write(queue: QueuedRequest[]) {
  localStorage.setItem(KEY, JSON.stringify(queue));
  window.dispatchEvent(new CustomEvent(QUEUE_EVENT, { detail: queue.length }));
}

export function queuedRequests() {
  return typeof window === "undefined" ? [] : read();
}

export function enqueueOffline(request: Omit<QueuedRequest, "queuedAt">) {
  write([...read(), { ...request, queuedAt: new Date().toISOString() }]);
}

let flushing: Promise<{ synced: number; dropped: number; remaining: number }> | null = null;

/**
 * Replays queued requests in order. A network failure stops the run so later actions keep
 * their order; a 4xx answer (for example a visit that was already synced) is dropped.
 */
export function flushOfflineQueue() {
  if (flushing) return flushing;
  flushing = (async () => {
    const queue = read();
    let synced = 0;
    let dropped = 0;
    let i = 0;
    for (; i < queue.length; i++) {
      const item = queue[i];
      let res: Response;
      try {
        res = await fetch(item.url, {
          method: item.method,
          headers: { "Content-Type": "application/json" },
          body: item.body !== undefined ? JSON.stringify(item.body) : undefined,
        });
      } catch {
        break;
      }
      if (res.ok) synced += 1;
      else if (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 408 && res.status !== 429) dropped += 1;
      else break;
    }
    write(queue.slice(i));
    return { synced, dropped, remaining: queue.length - i };
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}
