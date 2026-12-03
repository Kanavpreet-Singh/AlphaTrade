// Seeds instruments, the five competitors and default settings. Safe to re-run:
// existing rows keep their state (cash, enabled flags, watchlist choices).

import { config } from "./config";
import { db, getSettings } from "./db";
import { UNIVERSE } from "./market/universe";
import { NSE_HOLIDAYS } from "./market/holidays";

export const COMPETITORS = [
  { id: "claude", name: "Claude Opus 5.5", provider: "anthropic", providerLabel: "Anthropic", modelId: "claude-opus-5-5", color: "#338ced", kind: "llm" },
  { id: "deepseek", name: "DeepSeek", provider: "openrouter", providerLabel: "DeepSeek", modelId: config.openrouterModels.deepseek, color: "#e76624", kind: "llm" },
  { id: "qwen", name: "Qwen", provider: "openrouter", providerLabel: "Alibaba Cloud", modelId: config.openrouterModels.qwen, color: "#00a888", kind: "llm" },
  { id: "gemini", name: "Gemini", provider: "openrouter", providerLabel: "Google", modelId: config.openrouterModels.gemini, color: "#9887ef", kind: "llm" },
  { id: "baseline", name: "EMA crossover", provider: "baseline", providerLabel: "Rule-based", modelId: "ema-20-50", color: "#aab4c8", kind: "baseline" },
] as const;

export async function seed() {
  for (const u of UNIVERSE) {
    const data = {
      name: u.name,
      assetClass: u.assetClass,
      exchange: u.exchange,
      sector: u.sector ?? null,
      lotSize: u.lotSize ?? 1,
      marginRate: u.marginRate ?? 1,
      yahooSymbol: u.yahooSymbol,
      dataSource: "yahoo",
    };
    await db.instrument.upsert({
      where: { symbol: u.symbol },
      update: data,
      create: { symbol: u.symbol, ...data, onWatchlist: u.watch ?? false },
    });
  }
  for (const c of COMPETITORS) {
    await db.agentModel.upsert({
      where: { id: c.id },
      update: { name: c.name, providerLabel: c.providerLabel, modelId: c.modelId, color: c.color },
      create: {
        ...c,
        cycleMinutes: c.kind === "baseline" ? 15 : 5,
        startingCapital: config.startingCapital,
        cash: config.startingCapital,
      },
    });
  }
  for (const h of NSE_HOLIDAYS) {
    await db.marketHoliday.upsert({ where: { date: new Date(h.date) }, update: { description: h.description }, create: { date: new Date(h.date), description: h.description } });
  }
  await getSettings();
}

// Run directly: `npm run seed`
if (/seed\.(ts|js)$/.test(process.argv[1] ?? "")) {
  seed()
    .then(async () => {
      console.log(`Seeded ${UNIVERSE.length} instruments and ${COMPETITORS.length} models.`);
      await db.$disconnect();
    })
    .catch(async (e) => {
      console.error(e);
      await db.$disconnect();
      process.exit(1);
    });
}
