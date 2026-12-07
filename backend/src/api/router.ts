import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

// A thin typed layer over Fastify routes. Each route declares its body and
// query as zod schemas: the router validates them (a ZodError becomes a 400 in
// the error handler), hands the handler typed values, and records the route
// for the OpenAPI document. One declaration drives validation, types and docs.

type Method = "GET" | "POST" | "PUT" | "DELETE";
type Schema = z.ZodType | undefined;
type Parsed<S extends Schema> = S extends z.ZodType ? z.output<S> : undefined;

export interface RouteSpec<B extends Schema = Schema, Q extends Schema = Schema> {
  method: Method;
  url: string;
  summary: string;
  tag: string;
  description?: string;
  body?: B;
  query?: Q;
  /** Adds `Cache-Control: public, max-age=5, stale-while-revalidate=30`. */
  publicCache?: boolean;
  /** Documents the admin bearer token (enforcement is the admin plugin's hook). */
  admin?: boolean;
  /** Documents an `Idempotency-Key` header. */
  idempotent?: boolean;
  /** Status codes other than 200 the route can return, for the docs. */
  responses?: Record<number, string>;
}

export interface RouteContext<B extends Schema, Q extends Schema> {
  req: FastifyRequest;
  reply: FastifyReply;
  body: Parsed<B>;
  query: Parsed<Q>;
  params: Record<string, string>;
}

/** Every route registered through any ApiRouter, in registration order. */
export const routeRegistry: RouteSpec[] = [];

const PUBLIC_CACHE = "public, max-age=5, stale-while-revalidate=30";

export class ApiRouter {
  constructor(private readonly app: FastifyInstance) {}

  route<B extends Schema = undefined, Q extends Schema = undefined>(spec: RouteSpec<B, Q>, handler: (ctx: RouteContext<B, Q>) => unknown) {
    routeRegistry.push(spec as RouteSpec);
    this.app.route({
      method: spec.method,
      url: spec.url,
      ...(spec.publicCache ? { onSend: async (_r: FastifyRequest, reply: FastifyReply, payload: unknown) => (reply.header("Cache-Control", PUBLIC_CACHE), payload) } : {}),
      handler: async (req, reply) =>
        handler({
          req,
          reply,
          body: (spec.body ? spec.body.parse(req.body ?? {}) : undefined) as Parsed<B>,
          query: (spec.query ? spec.query.parse(req.query ?? {}) : undefined) as Parsed<Q>,
          params: (req.params ?? {}) as Record<string, string>,
        }),
    });
    return this;
  }

  get = <Q extends Schema = undefined>(spec: Omit<RouteSpec<undefined, Q>, "method" | "body">, h: (ctx: RouteContext<undefined, Q>) => unknown) => this.route({ ...spec, method: "GET" }, h);
  post = <B extends Schema = undefined>(spec: Omit<RouteSpec<B, undefined>, "method" | "query">, h: (ctx: RouteContext<B, undefined>) => unknown) => this.route({ ...spec, method: "POST" }, h);
  put = <B extends Schema = undefined>(spec: Omit<RouteSpec<B, undefined>, "method" | "query">, h: (ctx: RouteContext<B, undefined>) => unknown) => this.route({ ...spec, method: "PUT" }, h);
  delete = (spec: Omit<RouteSpec, "method" | "body" | "query">, h: (ctx: RouteContext<undefined, undefined>) => unknown) => this.route({ ...spec, method: "DELETE" }, h);
}
