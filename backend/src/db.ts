import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";
import { config } from "./config";

// One client (and one connection pool) per process.
export const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) });

export async function getSettings() {
  return db.settings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
}
