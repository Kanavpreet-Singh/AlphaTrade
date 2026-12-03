// Browser-side calls to the AlphaTrade API (settings, kill switch).
// Without NEXT_PUBLIC_BACKEND_URL these are no-ops so the UI still works on sample data.

const BASE = process.env.NEXT_PUBLIC_BACKEND_URL?.replace(/\/$/, "");
export const canSave = Boolean(BASE);

export async function send(path: string, method: "POST" | "PUT", body: unknown) {
  if (!BASE) return;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const msg = await res.json().catch(() => ({}));
    throw new Error((msg as { error?: string }).error ?? `Request failed (${res.status})`);
  }
  return res.json();
}
