// Server-side proxy for admin calls. The browser talks to this route; the
// route adds ADMIN_TOKEN before forwarding, so the token never reaches the client.
// Protect the dashboard itself (SSO, basic auth, VPN) before exposing it publicly.

const BACKEND = process.env.BACKEND_URL?.replace(/\/$/, "");
const TOKEN = process.env.ADMIN_TOKEN;

async function forward(req: Request, path: string[]) {
  if (!BACKEND) return Response.json({ error: "No backend configured (BACKEND_URL)." }, { status: 503 });
  const url = `${BACKEND}/api/admin/${path.map(encodeURIComponent).join("/")}`;
  const res = await fetch(url, {
    method: req.method,
    headers: {
      "Content-Type": "application/json",
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
    },
    body: req.method === "GET" || req.method === "DELETE" ? undefined : await req.text(),
    cache: "no-store",
  });
  return new Response(await res.text(), { status: res.status, headers: { "Content-Type": "application/json" } });
}

type Ctx = { params: Promise<{ path: string[] }> };
export const GET = async (req: Request, ctx: Ctx) => forward(req, (await ctx.params).path);
export const POST = async (req: Request, ctx: Ctx) => forward(req, (await ctx.params).path);
export const PUT = async (req: Request, ctx: Ctx) => forward(req, (await ctx.params).path);
export const DELETE = async (req: Request, ctx: Ctx) => forward(req, (await ctx.params).path);
