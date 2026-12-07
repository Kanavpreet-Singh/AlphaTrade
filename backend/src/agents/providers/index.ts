import { config } from "../../config";
import { ClaudeProvider } from "./anthropic";
import { OpenRouterProvider } from "./openrouter";
import { ProviderRegistry } from "./registry";
import { RuleBasedProvider } from "./rule-based";

export * from "./types";
export { ProviderRegistry, UnknownProviderError } from "./registry";
export { ToolCallingProvider } from "./tool-calling";

/** The process-wide registry, wired from configuration (composition root for agents). */
export const providers = new ProviderRegistry()
  .register(new ClaudeProvider(config.anthropicKey))
  .register(new OpenRouterProvider(config.openrouterKey))
  .register(new RuleBasedProvider());
