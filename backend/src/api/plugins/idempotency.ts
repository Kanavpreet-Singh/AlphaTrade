import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Redis } from "ioredis";

// Idempotency keys for mutating requests (the pattern payment APIs use).
//
// A client sends `Idempotency-Key: <uuid>` with a POST. The first request with
// a key claims it in Redis (SET NX) and runs; its status and body are stored
// for 24 hours. A retry with the same key gets the stored response back, with
// `Idempotent-Replayed: true`, instead of acting twice. A retry that arrives
// while the first is still running gets 409. Keys are scoped by method and
// path, and a key reused with a different body is rejected with 422.

const TTL_SECONDS = 24 * 3600;
const IN_FLIGHT_SECONDS = 60;
const PREFIX = "alphatrade:idem:";

interface Stored {
  state: "done";
  fingerprint: string;
  status: number;
  body: string;
}
interface Pending {
  state: "pending";
  fingerprint: string;
}

declare module "fastify" {
  interface FastifyRequest {
    idempotencyKey?: string;
  }
}

const fingerprint = (req: FastifyRequest) => JSON.stringify(req.body ?? null);

export function idempotency(redis: () => Redis) {
  return async function plugin(app: FastifyInstance) {
    app.addHook("preHandler", async (req: FastifyRequest, reply: FastifyReply) => {
      const raw = req.headers["idempotency-key"];
      if (req.method !== "POST" || typeof raw !== "string" || !raw) return;
      if (raw.length > 255) return reply.status(400).send({ error: "Idempotency-Key must be at most 255 characters." });
      const key = `${PREFIX}${req.method}:${req.routeOptions.url}:${raw}`;
      const fp = fingerprint(req);
      const claimed = await redis().set(key, JSON.stringify({ state: "pending", fingerprint: fp } satisfies Pending), "EX", IN_FLIGHT_SECONDS, "NX");
      if (claimed === "OK") {
        req.idempotencyKey = key;
        return;
      }
      const existing = JSON.parse((await redis().get(key)) ?? "null") as Stored | Pending | null;
      if (!existing) return; // expired between the two calls: run normally
      if (existing.fingerprint !== fp) return reply.status(422).send({ error: "This Idempotency-Key was already used with a different request body." });
      if (existing.state === "pending") return reply.status(409).send({ error: "A request with this Idempotency-Key is still being processed." });
      return reply.status(existing.status).header("Idempotent-Replayed", "true").type("application/json").send(existing.body);
    });

    app.addHook("onSend", async (req, reply, payload) => {
      const key = req.idempotencyKey;
      if (!key) return payload;
      if (reply.statusCode >= 500) {
        await redis().del(key); // let the client retry a server failure
      } else {
        const stored: Stored = { state: "done", fingerprint: fingerprint(req), status: reply.statusCode, body: typeof payload === "string" ? payload : JSON.stringify(payload) };
        await redis().set(key, JSON.stringify(stored), "EX", TTL_SECONDS);
      }
      return payload;
    });
  };
}
