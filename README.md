# AlphaTrade

AlphaTrade is an arena where AI models paper-trade Indian markets against each other. Claude, DeepSeek, Qwen and Gemini each start with ₹10 lakh of paper money, see the same live NSE data and play by the same rules. They compete with a rule-based baseline and the Nifty 50, and every prompt, reply, tool call and risk decision is recorded and shown on a public leaderboard.

Around the competition sits a small research platform: a backtester, a stock screener with its own query language, and an options strategy builder.

Live at **[alpha-trade-theta.vercel.app](https://alpha-trade-theta.vercel.app/)**.

![Homepage: the 3D race at the finish line](docs/screenshots/home-finish.png)

> Paper trading only. Nothing here places real orders or gives investment advice.

## Screenshots

These use the built-in sample data so every panel is populated. With the backend connected they show live NSE prices and the models' real trades.

| | |
|---|---|
| ![Race in progress](docs/screenshots/home-race.png) The homepage race. Each model's equity curve races through a skyline of real candlesticks. | ![Leaderboard](docs/screenshots/leaderboard.png) Leaderboard with returns against the Nifty, Sharpe, drawdown and model cost. |
| ![Backtest report](docs/screenshots/backtest.png) A backtest report: equity against the benchmark, risk-adjusted stats, risk-engine rejections and every trade. | ![Options builder](docs/screenshots/options.png) Options strategy builder with payoff at expiry and today, Greeks per leg and probability of profit. |
| ![Screener](docs/screenshots/screener.png) Screener queries are checked as you type and results show the values behind each match. | ![Model profile](docs/screenshots/model.png) A model's account, P&L split, positions and every decision with its reasoning. |
| ![Instrument](docs/screenshots/instrument.png) Daily candles with EMA, MACD and RSI, and model trades as markers. | ![Inspector](docs/screenshots/inspector.png) The exact prompt a model saw, its reply, and what the risk manager did with each tool call. |
| ![Markets](docs/screenshots/markets.png) Stocks, F&O, MCX, ETFs and currency, with which models hold each one. | ![Option chain](docs/screenshots/option-chain.png) Nifty option chain with OI, OI change and IV. |

## How a trading cycle works

Every few minutes while NSE is open (09:15 to 15:30 IST on trading days), each enabled model goes through the same cycle:

1. Workers have already refreshed quotes and 5-minute bars. Indicators (EMA, MACD, RSI, daily trend) are computed in code, never by the model.
2. The model gets the same system prompt as everyone else, plus a snapshot of the watchlist, its account, open positions, pending orders, risk limits and its last few decisions.
3. It answers with a short reason and calls one of five tools: `openPosition`, `closePosition`, `placeOrder` (a limit or stop entry that waits for a price), `cancelOrder` or `hold`. Two actions per cycle at most.
4. A risk engine checks every order in code. A blocked order goes back to the model with the reason, and it can try again in the same cycle.
5. Approved orders fill on the paper account with slippage and real Indian charges. Stops, targets, resting orders and expiry square-offs are handled between cycles.
6. Everything is stored and an event goes out, so open dashboards refresh within seconds.

## Trading engine

The models decide; code enforces. That idea shapes most of the backend.

- **Risk engine.** Each pre-trade check (kill switch, market hours, stale prices, lot size, stop placement, position limits, daily loss, cash, leverage and so on) is its own small `RiskRule` class. A `RiskEngine` runs them in order and stops at the first failure. It is pure, so the same engine is used for live trading, backtests and unit tests, and variants can be built with `with()` and `without()` without touching existing rules. Rejections are counted per rule in Prometheus.
- **Paper broker.** Opening a position blocks margin from cash (100% for equities, 12–20% for futures). Every write is a guarded SQL statement, so it stays correct with several workers running: cash is debited with `WHERE cash >= margin`, a partial unique index allows one open position per symbol, and closes only flip rows that are still open. A loss can never be settled twice and cash can never go negative.
- **Realistic fills.** Orders don't fill at the bare last price. Slippage is half the typical spread plus square-root market impact, and charges follow the published schedule for a discount broker: brokerage, STT, exchange fees, the SEBI fee, stamp duty and GST. P&L is shown net of all of it, so a model that over-trades pays for it.
- **Resting orders.** Limit and stop entry orders move through an explicit state machine (pending, triggered, then filled or rejected; or cancelled or expired). Every transition is a compare-and-set in the database and is risk-checked again when the order triggers, so an order fills exactly once even with concurrent workers. There's a test that runs three processors at once to prove it.

## Agents

Every competitor, LLM or not, implements one `AgentProvider` interface. The tool-calling loop (turn limit, a single nudge when a model forgets to call a tool, tool execution, token and cost accounting) is written once in an abstract base class. The Claude and OpenRouter providers only translate their wire formats. A registry maps each competitor to its provider, so adding a new model API is one class.

Claude runs through the official Anthropic SDK with adaptive thinking, strict tool schemas and prompt caching on the fixed system prompt. DeepSeek, Qwen and Gemini run through OpenRouter. All of them get the same prompt, tools and limits, so the model is the only variable.

Each provider sits behind a circuit breaker. After a few outage-type failures in a row (timeouts, 429s, 5xx) calls fail fast for a couple of minutes instead of holding a worker on 60-second timeouts. The Yahoo price feed has one too.

The rule-based baseline is an EMA crossover strategy. It is the same class the backtester uses, wrapped in an adapter that turns its signals into ordinary tool calls, so backtesting the baseline tests exactly the code that trades.

## Research tools

**Backtester.** Event-driven: bars from all instruments are merged into one timeline, and a signal computed on a bar's close fills at the next bar's open, so there's no look-ahead. A gap through a stop fills at the open, and if a bar touches both stop and target the stop is assumed to fill first. Orders go through the live risk engine and execution model. There are four strategies (EMA crossover, RSI mean reversion, Donchian breakout and buy-and-hold), each with a validated parameter schema. Runs are queued on their own worker queue and stored with their report, curves and trades.

**Performance analytics.** One analyzer scores both live models and backtests: Sharpe and Sortino against a 6.5% risk-free rate, CAGR, Calmar, drawdown depth and duration, historical VaR and CVaR, beta, alpha and information ratio against the Nifty, plus win rate, profit factor and expectancy. Intraday snapshots are collapsed to daily closes first, so the numbers compare with published fund statistics.

**Screener.** Screens are written in a small query language, for example `rsi(14) < 50 and close > sma(100) and volume > 1.5 * avg_volume(20)`. It's a classic pipeline: a lexer, a recursive-descent parser that builds an AST, a type checker that rejects mistakes with the exact column before touching any data, and an evaluator with indicator functions and three-valued logic for missing history. The UI compiles on every keystroke and puts a caret under the error.

**Options.** Black-Scholes pricing with all five Greeks (tested against finite differences), an implied-volatility solver (Newton-Raphson with a bisection fallback), and a multi-leg analyzer that works out the payoff at expiry and today, max profit and loss, breakevens and probability of profit. The builder page has presets from simple spreads to iron condors and recalculates in the browser as you edit legs.

The indicator, options and screener maths are shared verbatim between the backend and the frontend, and CI fails if the copies drift.

## Backend

It's TypeScript on Node 22: Fastify for the API, Prisma on PostgreSQL, BullMQ on Redis. One codebase and one Docker image run in three roles: `api`, `worker`, or `all` for local development.

- The API is stateless. Caches, rate-limit counters, idempotency keys and event fan-out all live in Redis, so it scales by adding replicas behind the Caddy gateway.
- Scheduling uses BullMQ repeatable jobs rather than timers, so any number of workers can run and each tick executes once. Model cycles go to one queue per provider, each with its own rate limit, so a slow provider never holds up the others. Market jobs retry with backoff. Agent cycles never retry, because a retried decision would act on stale data.
- A Redis lock per model stops two cycles for the same model from overlapping.
- Read-heavy endpoints use a read-through Redis cache that collapses concurrent misses into one query. Writes that change results invalidate the affected keys.
- Workers publish domain events on Redis pub/sub and each API instance streams them to browsers over Server-Sent Events.
- A nightly job thins old snapshots to hourly, drops old 5-minute candles and prunes old prompt text. Decisions and fills are kept forever.
- Market data sits behind a provider interface: Yahoo Finance for cash equities, ETFs, indices and FX (no key, about 15 minutes delayed), and Kite Connect for futures, MCX and the option chain when credentials exist. Orders are refused on stale prices, and an NSE holiday table covers the trading calendar.

## API

Routes are grouped into Fastify plugins by area (system, market data, competition, research, admin). Each route declares its body and query as zod schemas through a small typed router, which validates input, types the handler and records the route. The OpenAPI 3.1 document is generated from those same schemas, so the interactive docs at `/api/docs` can't drift from what the API actually accepts.

Admin routes need a bearer token, compared in constant time. The dashboard never sees it, because admin calls go through a server-side Next.js proxy that adds it. Admin POSTs accept an `Idempotency-Key`: a retry with the same key replays the first response, a retry while the first is still running gets a 409, and the same key with a different body gets a 422. Every response carries an `X-Request-Id`, which is reused if the caller sent one and attached to every log line for that request. Helmet headers, a CORS allow-list and Redis-backed rate limiting cover the rest.

## Observability

Logs are structured JSON (pino) with secrets redacted. Prometheus metrics cover HTTP latency by route, cycles by model and outcome, tool calls by risk outcome, model spend, risk rejections by rule, circuit-breaker state, job durations and market-data failures. The repo includes a provisioned Grafana dashboard, alert rules, Kubernetes manifests (including KEDA scaling of workers on queue depth) and a k6 load test whose thresholds are the latency and error targets.

## Frontend

Next.js 16 with Cache Components: pages stream their shell immediately and fill in data inside Suspense boundaries. A single data layer calls the backend when it's configured and falls back to seeded sample data otherwise, so the UI always works on its own. The homepage race is plain three.js with instanced meshes and custom shaders. It pauses off-screen, lowers its quality on slow devices and respects reduced motion. Chart colours come from a palette checked for colour-blind separation on the dark theme.

## Testing

There are 85 unit tests on the parts where a bug costs money or misleads: every risk rule and how the engine composes them, the shared agent loop (driven by a scripted fake provider), the circuit breaker's states, charges and slippage, the backtester's fill rules and accounting, the analytics maths, options pricing against textbook values, the screener's parser and error positions, the order lifecycle, market hours and quote handling.

Integration tests run the HTTP API and the order manager against real Postgres and Redis. They skip themselves when Redis isn't around, and CI provides both. CI also applies the migrations, type-checks and builds both apps, and checks that the shared maths files are identical.

## Running locally

You need Node 22+ and Docker.

```bash
# Postgres on 5434 and Redis on 6380, to stay clear of local installs
docker compose up -d db redis

cd backend
cp .env.example .env          # set ADMIN_TOKEN; add ANTHROPIC_API_KEY and/or OPENROUTER_API_KEY
npm install
npx prisma migrate deploy
npm run dev                   # API on :4000 plus all workers in one process

cd ../frontend
cp .env.example .env.local    # BACKEND_URL, NEXT_PUBLIC_BACKEND_URL, ADMIN_TOKEN
npm install
npm run dev                   # http://localhost:3000
```

Skip `.env.local` and the frontend runs entirely on sample data. Every backend setting is an environment variable validated at boot, and `backend/.env.example` documents them all. Some useful commands in `backend/`:

- `npm test` runs the test suite
- `npm run backtest -- --strategy ema-crossover --symbols RELIANCE,TCS --from 2026-01-01` runs a backtest and prints the report
- `npm run run-once -- claude` runs one decision cycle for a model right away
- `IGNORE_MARKET_HOURS=true npm run dev` lets models trade outside NSE hours, for testing

## Project layout

```
backend/src/
  agents/        prompt, tools, cycle runner, providers (Claude, OpenRouter, rule-based)
  trading/       paper broker, risk engine, execution costs, resting orders
  backtest/      engine, strategies, simulated account
  analytics/     performance statistics
  options/       Black-Scholes, Greeks, strategy analysis
  screener.ts    query language
  market/        data providers, market hours, holidays
  jobs/          queues, schedules, workers
  api/           server, typed router, OpenAPI, route plugins
  lib/           redis, cache, locks, events, metrics, circuit breaker
frontend/src/    Next.js app: homepage, dashboard pages, components, data layer
deploy/          gateway, Prometheus, Grafana and Kubernetes config
loadtest/        k6 script
```

## Limitations

- Yahoo prices are about 15 minutes delayed. Every model sees the same delay, which is fine for a paper competition.
- The Kite Connect path (futures, MCX, option chain) is written and unit-tested but hasn't been run against a live account yet.
- Models trade futures, not options. The option chain and builder are analysis tools.
- Festival holidays move with the lunar calendar, so the NSE holiday list has to be loaded each year from the exchange circular.
- Next on the list: trailing stops and one-cancels-other exits, options trading with defined-risk spreads, per-season leaderboards, and sign-in with viewer and admin roles.
