import { main } from "./main";
import { logger } from "./lib/logger";

main().catch((e) => {
  logger.fatal({ err: e }, "failed to start");
  process.exit(1);
});
