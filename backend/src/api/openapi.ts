import { z } from "zod";
import { routeRegistry, type RouteSpec } from "./router";

// OpenAPI 3.1 document built from the route registry. Request schemas are the
// same zod schemas that validate requests, converted with zod's own JSON
// Schema support, so the docs can't drift from the validation.

const toSchema = (s: z.ZodType, io: "input" | "output") => {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(s, { io, unrepresentable: "any" }) as Record<string, unknown>;
  return rest;
};

function queryParameters(q: z.ZodType) {
  const schema = toSchema(q, "input") as { properties?: Record<string, object>; required?: string[] };
  return Object.entries(schema.properties ?? {}).map(([name, s]) => ({ name, in: "query", required: schema.required?.includes(name) ?? false, schema: s }));
}

function operation(r: RouteSpec) {
  const pathParams = [...r.url.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } }));
  const responses: Record<string, object> = { 200: { description: "OK" } };
  for (const [code, description] of Object.entries(r.responses ?? {})) responses[code] = { description };
  if (r.body || r.query) responses[400] ??= { description: "Invalid request: the error names the field and the rule" };
  if (r.admin) responses[401] = { description: "Missing or invalid admin token" };
  responses[429] = { description: "Rate limited" };
  return {
    tags: [r.tag],
    summary: r.summary,
    ...(r.description ? { description: r.description } : {}),
    operationId: `${r.method.toLowerCase()}${r.url.replace(/[/:-](\w)/g, (_m, c: string) => c.toUpperCase()).replace(/\W/g, "")}`,
    parameters: [
      ...pathParams,
      ...(r.query ? queryParameters(r.query) : []),
      ...(r.idempotent ? [{ name: "Idempotency-Key", in: "header", required: false, description: "Retries with the same key return the first response instead of acting twice.", schema: { type: "string", maxLength: 255 } }] : []),
    ],
    ...(r.body ? { requestBody: { required: true, content: { "application/json": { schema: toSchema(r.body, "input") } } } } : {}),
    ...(r.admin ? { security: [{ adminToken: [] }] } : {}),
    responses,
  };
}

export function buildOpenApiDocument(version: string) {
  const paths: Record<string, Record<string, object>> = {};
  for (const r of routeRegistry) {
    const path = r.url.replace(/:(\w+)/g, "{$1}");
    (paths[path] ??= {})[r.method.toLowerCase()] = operation(r);
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "AlphaTrade API",
      version,
      description:
        "AI models paper-trading Indian markets. Public endpoints are read-only and cached; `/api/admin/*` needs `Authorization: Bearer <ADMIN_TOKEN>`. Live updates stream from `GET /api/events` (Server-Sent Events).",
    },
    servers: [{ url: "/" }],
    tags: [...new Set(routeRegistry.map((r) => r.tag))].map((name) => ({ name })),
    components: { securitySchemes: { adminToken: { type: "http", scheme: "bearer" } } },
    paths,
  };
}

/** Interactive reference (Scalar) loading the spec above. */
export const DOCS_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>AlphaTrade API</title><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><script id="api-reference" data-url="/api/openapi.json" data-configuration='{"theme":"deepSpace"}'></script>
<script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script></body></html>`;
