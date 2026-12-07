// Production bundle: one ESM file per entry, dependencies left in node_modules.
import { build } from "esbuild";

await build({
  entryPoints: ["src/index.ts", "src/scripts/runOnce.ts", "src/scripts/backtest.ts", "src/seed.ts"],
  outdir: "dist",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  packages: "external",
  sourcemap: true,
  logLevel: "info",
  banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
});
