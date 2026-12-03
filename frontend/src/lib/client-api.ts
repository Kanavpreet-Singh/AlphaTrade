// Browser-side admin calls (settings, kill switch). They go to the Next.js
// proxy at /api/admin/*, which adds the admin token on the server.
// Without a backend (sample data) they are no-ops.

export const LIVE_BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL?.replace(/\/$/, "");
export const canSave = Boolean(LIVE_BACKEND);

export async function send(path: string, method: "POST" | "PUT", body: unknown) {
  if (!canSave) return;
  const res = await fetch(`/api/admin${path}`, {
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
