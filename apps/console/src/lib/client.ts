// Client-side fetch helper: typed end to end (response types come from
// @speedai/console-kit's derived API types), and every failure surfaces — no
// silent error swallowing in the UI.
import type { ApiError } from "@speedai/console-kit";

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as ApiError | null;
    throw new Error(body?.error ?? `request failed: ${String(response.status)} ${response.statusText}`);
  }
  return (await response.json()) as T;
}

export async function postJson<T>(url: string, body: unknown): Promise<T> {
  return fetchJson<T>(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
