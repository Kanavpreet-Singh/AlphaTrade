import { config } from "./config";
import { db } from "./db";
import { buildServer } from "./api/server";
import { startScheduler } from "./jobs/scheduler";
import { providerAvailable } from "./agents/runner";
import { seed } from "./seed";

async function main() {
  await seed();
  const models = await db.agentModel.findMany();
  for (const m of models) {
    console.log(`  ${m.name.padEnd(16)} ${providerAvailable(m.provider) ? (m.enabled ? "ready" : "disabled") : "no API key, will not trade"}`);
  }

  const app = await buildServer();
  await app.listen({ port: config.port, host: "127.0.0.1" });
  console.log(`AlphaTrade API on http://localhost:${config.port}`);
  if (config.ignoreMarketHours) console.log("IGNORE_MARKET_HOURS is on: models will trade outside NSE hours.");

  const timer = startScheduler();
  const shutdown = async () => {
    clearInterval(timer);
    await app.close();
    await db.$disconnect();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch(async (e) => {
  console.error(e);
  await db.$disconnect();
  process.exit(1);
});
