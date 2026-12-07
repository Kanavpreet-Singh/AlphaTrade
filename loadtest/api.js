// k6 load test for the public API.
//
//   k6 run loadtest/api.js                               # against http://localhost:4000
//   BASE_URL=https://api.example.com k6 run loadtest/api.js
//
// Three scenarios run together:
//   dashboards  ramping virtual users browsing the read-heavy, cached endpoints
//   screener    a steady arrival rate of screener queries (compute-bound)
//   live        long-lived SSE connections, like open dashboards
// Thresholds are the service-level objectives; k6 exits non-zero if one fails.

import http from "k6/http";
import { check, group, sleep } from "k6";
import { Trend } from "k6/metrics";

const BASE = __ENV.BASE_URL || "http://localhost:4000";
const screenerLatency = new Trend("screener_latency", true);

export const options = {
  scenarios: {
    dashboards: {
      executor: "ramping-vus",
      exec: "dashboards",
      startVUs: 0,
      stages: [
        { duration: "30s", target: 50 },
        { duration: "2m", target: 200 },
        { duration: "30s", target: 0 },
      ],
    },
    screener: {
      executor: "constant-arrival-rate",
      exec: "screener",
      rate: 20,
      timeUnit: "1s",
      duration: "3m",
      preAllocatedVUs: 20,
      maxVUs: 100,
    },
    live: {
      executor: "constant-vus",
      exec: "live",
      vus: 100,
      duration: "3m",
    },
  },
  thresholds: {
    "http_req_failed{scenario:dashboards}": ["rate<0.01"],
    "http_req_duration{scenario:dashboards}": ["p(95)<300", "p(99)<800"],
    "http_req_duration{endpoint:leaderboard}": ["p(95)<200"],
    screener_latency: ["p(95)<500"],
    checks: ["rate>0.99"],
  },
};

const get = (path, endpoint) => http.get(`${BASE}${path}`, { tags: { endpoint } });

export function dashboards() {
  group("leaderboard page", () => {
    const res = http.batch([
      ["GET", `${BASE}/api/leaderboard`, null, { tags: { endpoint: "leaderboard" } }],
      ["GET", `${BASE}/api/equity-curves`, null, { tags: { endpoint: "equity-curves" } }],
      ["GET", `${BASE}/api/decisions?limit=25`, null, { tags: { endpoint: "decisions" } }],
      ["GET", `${BASE}/api/positions`, null, { tags: { endpoint: "positions" } }],
    ]);
    check(res[0], { "leaderboard 200": (r) => r.status === 200 });
  });
  sleep(Math.random() * 2 + 1);
  group("markets page", () => {
    check(get("/api/instruments", "instruments"), { "instruments 200": (r) => r.status === 200 });
    check(get("/api/indices", "indices"), { "indices 200": (r) => r.status === 200 });
    check(get("/api/instruments/RELIANCE/candles?interval=1d", "candles"), { "candles 200": (r) => r.status === 200 });
  });
  sleep(Math.random() * 3 + 2);
}

const SCREENS = [
  "rsi(14) < 50 and close > sma(100)",
  "close > highest(20) and volume > 1.5 * avg_volume(20)",
  "ret(20) > 5 and macd_hist() > 0",
  'sector = "Banking" and volatility(20) < 20',
];

export function screener() {
  const query = SCREENS[Math.floor(Math.random() * SCREENS.length)];
  const res = http.post(`${BASE}/api/screener`, JSON.stringify({ query }), { headers: { "Content-Type": "application/json" }, tags: { endpoint: "screener" } });
  screenerLatency.add(res.timings.duration);
  check(res, { "screener 200": (r) => r.status === 200 });
}

export function live() {
  // Hold an SSE connection open for a while, as an open dashboard does.
  const res = http.get(`${BASE}/api/events`, { timeout: "30s", tags: { endpoint: "events" }, responseCallback: http.expectedStatuses(200, 0) });
  check(res, { "events stream opened or timed out cleanly": (r) => r.status === 200 || r.error_code === 1050 });
}
