import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";
import { config } from "./config";

// One client (and one connection pool) per process. Size the pool so that
// (api replicas + worker replicas) x DATABASE_POOL_SIZE stays under Postgres
// max_connections, or put PgBouncer in front (see README, "Scaling").
export const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: config.databaseUrl, max: config.databasePoolSize }),
});

export async function getSettings() {
  return db.settings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
}
