"use client";
import { enqueueOffline } from "@/lib/offline-queue";

export type Queued = { queued: true };

/**
 * JSON fetch helper. With `offlineQueue: true`, a request made while offline (or that fails
 * at the network level) is saved on the device and `{ queued: true }` is returned instead.
 */
export async function apiFetch<T = unknown>(url: string, init?: RequestInit & { json?: unknown; offlineQueue?: boolean }): Promise<T> {
  const { json, offlineQueue, ...rest } = init || {};
  const queue = () => {
    enqueueOffline({ url, method: rest.method || "POST", body: json });
    return { queued: true } as T;
  };
  if (offlineQueue && typeof navigator !== "undefined" && navigator.onLine === false) return queue();

  let res: Response;
  try {
    res = await fetch(url, {
      ...rest,
      headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(rest.headers || {}) },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
  } catch (e) {
    if (offlineQueue) return queue();
    throw e;
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    const message = (data as { error?: string } | null)?.error || `Request failed (${res.status})`;
    throw new Error(message);
  }
  return data as T;
}

export const isQueued = (v: unknown): v is Queued => Boolean(v && typeof v === "object" && (v as Queued).queued === true);

export const inr = (n: number | null | undefined) => `₹${Math.round(n || 0).toLocaleString("en-IN")}`;

export const fmtDateTime = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";

export const fmtDate = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleDateString("en-IN", { dateStyle: "medium" }) : "—";

/** value for <input type="datetime-local"> */
export function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
