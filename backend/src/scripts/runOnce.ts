// Run one decision cycle for a model and print what happened.
// Usage: npm run run-once -- claude
import { db } from "../db";
import { runCycle } from "../agents/runner";

const modelId = process.argv[2] ?? "baseline";
const inv = await runCycle(modelId);
if (inv && "id" in inv) {
  const full = await db.invocation.findUnique({ where: { id: inv.id }, include: { toolCalls: true } });
  console.log(`\n${modelId}: ${full?.latencyMs} ms, ${full?.inputTokens} in / ${full?.outputTokens} out, $${full?.costUsd.toFixed(4)}`);
  if (full?.error) console.log("Error:", full.error);
  if (full?.response) console.log("\nReply:\n" + full.response);
  for (const t of full?.toolCalls ?? []) console.log(`\n${t.name} ${JSON.stringify(t.args)}\n  -> ${t.risk}: ${t.result}`);
} else {
  console.log(inv);
}
await db.$disconnect();
