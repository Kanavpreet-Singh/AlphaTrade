import "dotenv/config";

const bool = (v: string | undefined) => v === "true" || v === "1";

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? "",
  anthropicKey: process.env.ANTHROPIC_API_KEY?.trim() || "",
  openrouterKey: process.env.OPENROUTER_API_KEY?.trim() || "",
  openrouterModels: {
    deepseek: process.env.DEEPSEEK_MODEL || "deepseek/deepseek-chat",
    qwen: process.env.QWEN_MODEL || "qwen/qwen-max",
    gemini: process.env.GEMINI_MODEL || "google/gemini-2.5-pro",
  },
  ignoreMarketHours: bool(process.env.IGNORE_MARKET_HOURS),
  startingCapital: 10_00_000,
  /** Fallback USD→INR rate when the live USDINR quote is unavailable. */
  usdInrFallback: 88,
};

if (!config.databaseUrl) {
  throw new Error("DATABASE_URL is not set. Copy backend/.env.example to backend/.env.");
}
