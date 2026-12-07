import client from "prom-client";

// Prometheus metrics. The API serves them at /metrics; the worker serves its
// own on WORKER_METRICS_PORT. Labels are kept low-cardinality (no symbols or ids
// beyond the handful of models).

export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry, prefix: "alphatrade_" });

export const httpDuration = new client.Histogram({
  name: "alphatrade_http_request_duration_seconds",
  help: "HTTP request duration",
  labelNames: ["method", "route", "status"],
  buckets: [0.005, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [registry],
});

export const agentCycles = new client.Counter({
  name: "alphatrade_agent_cycles_total",
  help: "Agent decision cycles",
  labelNames: ["model", "outcome"], // outcome: ok | error | skipped
  registers: [registry],
});

export const agentLatency = new client.Histogram({
  name: "alphatrade_agent_cycle_seconds",
  help: "Wall time of one agent cycle, including model calls",
  labelNames: ["model"],
  buckets: [0.1, 1, 3, 5, 10, 20, 40, 80],
  registers: [registry],
});

export const toolCalls = new client.Counter({
  name: "alphatrade_tool_calls_total",
  help: "Tool calls by outcome",
  labelNames: ["model", "tool", "risk"],
  registers: [registry],
});

export const llmCostUsd = new client.Counter({
  name: "alphatrade_llm_cost_usd_total",
  help: "Model spend in USD",
  labelNames: ["model"],
  registers: [registry],
});

export const jobDuration = new client.Histogram({
  name: "alphatrade_job_duration_seconds",
  help: "Background job duration",
  labelNames: ["job", "status"],
  buckets: [0.05, 0.25, 1, 5, 15, 60],
  registers: [registry],
});

export const marketDataFailures = new client.Counter({
  name: "alphatrade_market_data_failures_total",
  help: "Failed market data fetches",
  labelNames: ["provider"],
  registers: [registry],
});

export const riskRejections = new client.Counter({
  name: "alphatrade_risk_rejections_total",
  help: "Orders blocked by the risk engine, by rule",
  labelNames: ["rule"],
  registers: [registry],
});

export const circuitState = new client.Gauge({
  name: "alphatrade_circuit_state",
  help: "Circuit breaker state: 0 closed, 1 half-open, 2 open",
  labelNames: ["breaker"],
  registers: [registry],
});

const STATE_VALUE = { closed: 0, "half-open": 1, open: 2 } as const;
/** Pass as `onStateChange` to a CircuitBreaker to export its state. */
export const reportCircuitState = (name: string, state: keyof typeof STATE_VALUE) => circuitState.set({ breaker: name }, STATE_VALUE[state]);
