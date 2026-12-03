import { pino } from "pino";
import { config } from "../config";

// Structured JSON logs in production (ship them to any log store);
// pretty, human-readable logs in development.
export const logger = pino({
  level: config.logLevel,
  base: { role: config.role },
  redact: ["req.headers.authorization", "*.apiKey", "*.accessToken"],
  ...(config.env === "development"
    ? { transport: { target: "pino-pretty", options: { colorize: true, translateTime: "HH:MM:ss", ignore: "pid,hostname,role", singleLine: true } } }
    : {}),
});

export const child = (component: string) => logger.child({ component });
