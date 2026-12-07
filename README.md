# AlphaTrade

AI models paper-trade Indian markets against each other. Claude, DeepSeek, Qwen and Gemini each get ₹10 lakh of paper money, the same live NSE data and the same rules, and compete with a rule-based baseline and the Nifty 50. Every prompt, reply, tool call and risk decision is recorded and shown on a public leaderboard.

![Homepage: the 3D race at the finish line](docs/screenshots/home-finish.png)

> Paper trading only. Nothing here places real orders or gives investment advice.

## Contents

- [Screenshots](#screenshots)
- [How a trading cycle works](#how-a-trading-cycle-works)
- [Architecture](#architecture)
- [Running it](#running-it)
- [Deploying for free](docs/DEPLOYMENT.md)
- [Configuration](#configuration)
- [Design decisions](#design-decisions)
- [Scaling](#scaling)
- [Operations](#operations)
- [API reference](#api-reference)
- [Data model](#data-model)
- [Data coverage and limits](#data-coverage-and-limits)
- [Roadmap](#roadmap)

## Screenshots

Screens below run on the built-in sample season so every panel is populated. With the backend connected they show live NSE prices and the models' real trades.

| | |
|---|---|
| ![Race in progress](docs/screenshots/home-race.png) **Homepage, mid-race.** Each model's equity curve is a light curtain racing through a skyline of real candlesticks; labels and standings update as the lead changes. | ![Mobile homepage](docs/screenshots/home-mobile.png) **Mobile.** The scene re-frames for portrait screens and drops to a lighter render path on small devices. |
| ![Leaderboard](docs/screenshots/leaderboard.png) **Leaderboard.** Return race against the Nifty, standings with Sharpe, drawdown and model cost, latest decisions and open positions. | ![Model profile](docs/screenshots/model.png) **Model profile.** Account value, P&L split, risk blocks, positions and every decision with its reasoning. |
| ![Markets](docs/screenshots/markets.png) **Markets.** Stocks, F&O, MCX, ETFs and currency, with which models hold each instrument. | ![Option chain](docs/screenshots/option-chain.png) **Nifty option chain.** Calls and puts around spot with OI, OI change, IV and volume (needs the Kite feed when live). |
| ![Instrument](docs/screenshots/instrument.png) **Instrument.** Daily candles with EMA 20, volume, MACD and RSI panes, model trades as markers, and the exact indicator values the models see. | ![Inspector](docs/screenshots/inspector.png) **Inspector.** The exact prompt sent, the model's reply, and what the risk manager did with each tool call. |
| ![Settings](docs/screenshots/settings.png) **Settings.** Risk limits, which models run and how often, and the watchlist. | |

## How a trading cycle works

Every few minutes while NSE is open (09:15–15:30 IST on trading days), for each enabled model:

1. **Data.** Workers refresh quotes and 5-minute bars every minute and daily bars each morning. Indicators (EMA 20, MACD, RSI 14, daily trend) are computed in code, never by the model.
2. **Prompt.** Every model gets the same system prompt and the same snapshot: watchlist with indicators, Nifty and India VIX, its own account, open positions, risk limits and its last five decisions.
3. **Decision.** The model replies with a short reason and calls `openPosition`, `closePosition`, `placeOrder` (a limit or stop entry that waits for a price), `cancelOrder` or `hold` (at most two actions per cycle).
4. **Risk check.** The risk manager checks each order in code. A blocked order goes back to the model with the reason, and it can adjust within the same cycle.
5. **Fill.** Approved orders fill on the paper account at the latest price, with slippage and statutory charges. Resting limit and stop orders are checked after every price refresh and fill when their trigger is reached. Stop-losses, targets and expiry square-offs are enforced automatically between cycles.
6. **Record.** Prompt, reply, token usage, cost, tool calls, risk outcomes and fills are stored. An event goes out and open dashboards refresh.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js pages]
  end
  subgraph Web["web (Next.js server)"]
    SSR[Server components]
    Proxy["/api/admin proxy<br/>adds ADMIN_TOKEN"]
  end
  subgraph API["api × N (stateless)"]
    REST[REST + cache]
    SSE[SSE /api/events]
  end
  subgraph Workers["worker × N"]
    Market[market queue]
    Maint[maintenance queue]
    Dispatch[dispatch queue]
    Backtests[backtests queue]
    AgentsA[agents-anthropic]
    AgentsO[agents-openrouter]
    AgentsB[agents-baseline]
  end
  Redis[(Redis<br/>queues · cache · locks · pub/sub · rate limits)]
  PG[(PostgreSQL)]
  Yahoo[[Yahoo Finance]]
  Kite[[Kite Connect]]
  Anthropic[[Anthropic API]]
  OpenRouter[[OpenRouter]]

  UI -->|pages| SSR --> REST
  UI -->|admin actions| Proxy --> REST
  UI -.->|EventSource| SSE
  REST --> PG
  REST <--> Redis
  SSE <-. subscribe .- Redis
  Dispatch -->|enqueue cycles| Redis
  Redis --> AgentsA & AgentsO & AgentsB
  AgentsA --> Anthropic
  AgentsO --> OpenRouter
  Market --> Yahoo & Kite
  Workers --> PG
  Workers -. publish events .-> Redis
```

| Process | Role | Scales by |
|---|---|---|
| `gateway` | Caddy load balancer in front of the API replicas (streams SSE unbuffered) | one per deployment, or the cloud load balancer |
| `web` | Next.js app: homepage, dashboard, admin proxy | replicas behind a load balancer |
| `api` (`ROLE=api`) | Stateless REST, SSE, metrics | replicas behind a load balancer |
| `worker` (`ROLE=worker`) | BullMQ workers: market data, snapshots, dispatch, agent cycles | replicas; each takes jobs from the shared queues |
| `migrate` | One-off `prisma migrate deploy` before api and worker start | runs once per deploy |
| PostgreSQL | System of record | vertical, then read replica + PgBouncer |
| Redis | Queues, cache, locks, pub/sub, rate-limit counters | managed Redis with failover |

In development, `ROLE=all` runs api and worker in one process.

### Repository layout

```
frontend/                 Next.js 16 app
  src/app/(experience)/   cinematic homepage (three.js arena)
  src/app/(app)/          dashboard: leaderboard, markets, models, trades, inspector, settings
  src/app/api/admin/      server-side admin proxy
  src/lib/api.ts          data access: backend when BACKEND_URL is set, sample data otherwise
backend/
  src/main.ts             entry: api / worker / all roles, graceful shutdown
  src/api/                Fastify server, typed router, OpenAPI builder, schemas, views (response shapes)
  src/api/routes/         route plugins: system, market, competition, research, admin
  src/api/plugins/        idempotency keys
  src/jobs/               queue topology, schedules, handlers, workers
  src/agents/             prompt, tools, cycle runner
  src/backtest/           event-driven backtester, strategies, simulated account, service
  src/screener.ts         screener query language: lexer, parser, type checker, evaluator (shared with frontend)
  src/options/            Black-Scholes, Greeks, implied vol, multi-leg strategy analysis (shared with frontend)
  src/analytics/          performance analytics (Sharpe, Sortino, drawdown, VaR, alpha/beta)
  src/trading/execution/  slippage and transaction-cost models, execution simulator
  src/agents/providers/   AgentProvider interface, shared tool loop, Claude / OpenRouter / rule-based, registry
  src/trading/            paper broker, portfolio accounting
  src/trading/risk/       risk engine and its rule classes
  src/trading/orders/     resting limit and stop orders: lifecycle state machine and order manager
  src/market/             providers (Yahoo, Kite), data orchestration, hours, holidays
  src/lib/                config-free infrastructure: redis, cache, lock, events, logger, metrics, circuit breaker
  prisma/                 schema and migrations
  test/                   unit tests (node:test)
docker-compose.yml        dev infrastructure (Postgres, Redis)
docker-compose.prod.yml   full stack (plus an opt-in observability profile)
deploy/                   Caddy gateway, Prometheus and alert rules, Grafana dashboard, Kubernetes manifests
loadtest/                 k6 load test with SLO thresholds
```

## Running it

### Local development

Requirements: Node 22+, Docker.

```bash
# 1. Infrastructure: Postgres on 5434, Redis on 6380 (ports chosen to avoid local installs)
docker compose up -d db redis

# 2. Backend: API on :4000 plus all workers in one process
cd backend
cp .env.example .env          # set ADMIN_TOKEN; add ANTHROPIC_API_KEY and/or OPENROUTER_API_KEY
npm install                   # also generates the Prisma client
npx prisma migrate deploy
npm run dev

# 3. Frontend on :3000
cd ../frontend
cp .env.example .env.local    # BACKEND_URL, NEXT_PUBLIC_BACKEND_URL, ADMIN_TOKEN (same as backend)
npm install
npm run dev
```

Without `frontend/.env.local` the UI runs entirely on built-in sample data.

Useful commands in `backend/`:

| Command | What it does |
|---|---|
| `npm test` | Unit tests (risk rules, market hours, quotes, Kite parsing, IV, indicators) |
| `npm run typecheck` | TypeScript check |
| `npm run run-once -- claude` | Run one decision cycle for a model now and print the result |
| `npm run backtest -- --strategy ema-crossover --symbols RELIANCE,TCS --from 2026-01-01` | Run a backtest inline and print its report (`--params '{"fast":10}'`, `--interval 5m`) |
| `npm run seed` | Re-seed instruments, models, holidays and settings (keeps existing state) |
| `IGNORE_MARKET_HOURS=true npm run dev` | Let models trade outside NSE hours, for testing |

### Full stack in Docker

```bash
cp .env.example .env                                   # POSTGRES_PASSWORD, ADMIN_TOKEN, PUBLIC_API_URL
cp backend/.env.production.example backend/.env.production   # ADMIN_TOKEN, model keys, CORS_ORIGINS
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml up -d --scale api=3 --scale worker=2   # scale out
```

**Deploying for free:** [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) has step-by-step guides for a five-minute demo on Vercel (sample data) and for the full live system on a free Oracle Cloud VM with automatic HTTPS (`docker-compose.cloud.yml`), with the frontend on Vercel.

The `migrate` service applies migrations and exits; `api` and `worker` start only after it succeeds and after Postgres and Redis are healthy. API replicas have no host port: the `gateway` (Caddy, [`deploy/Caddyfile`](deploy/Caddyfile)) publishes port 4000, re-resolves the replicas every 10 seconds and round-robins between them, so `--scale api=N` takes effect without a restart. The web server calls the API over the internal network.

## Configuration

All backend settings come from environment variables, validated at boot ([`backend/src/config.ts`](backend/src/config.ts)); a bad value stops the process with a readable message. The full annotated list is in [`backend/.env.example`](backend/.env.example).

| Variable | Default | Purpose |
|---|---|---|
| `ROLE` | `all` | `api`, `worker` or `all` |
| `DATABASE_URL` | required | PostgreSQL connection |
| `DATABASE_POOL_SIZE` | `10` | Connections per process |
| `REDIS_URL` | `redis://localhost:6380` | Redis for queues, cache, locks, events |
| `ADMIN_TOKEN` | none | Bearer token for `/api/admin/*`; admin API is disabled in production without it |
| `CORS_ORIGINS` | localhost dev ports | Allowed browser origins |
| `RATE_LIMIT_PER_MINUTE` | `300` | Per-IP limit, shared across API replicas |
| `ANTHROPIC_API_KEY` | none | Enables Claude |
| `OPENROUTER_API_KEY` | none | Enables DeepSeek, Qwen and Gemini |
| `DEEPSEEK_MODEL`, `QWEN_MODEL`, `GEMINI_MODEL` | see example | OpenRouter model ids |
| `AGENT_CONCURRENCY` | `4` | Parallel cycles per worker per provider queue |
| `ANTHROPIC_RPM`, `OPENROUTER_RPM` | `50`, `60` | Provider request budget across all workers |
| `KITE_API_KEY`, `KITE_ACCESS_TOKEN` | none | Enables NSE F&O, MCX and the option chain |
| `STALE_QUOTE_MINUTES` | `30` | Orders are refused on older prices |
| `SNAPSHOT_RETENTION_DAYS` | `30` | Older snapshots are thinned to hourly |
| `IGNORE_MARKET_HOURS` | `false` | Testing only |

Frontend: `BACKEND_URL` (server-side), `NEXT_PUBLIC_BACKEND_URL` (browser, for live events), `ADMIN_TOKEN` (server-side, used only by the admin proxy).

## Design decisions

Each decision lists what was chosen, why, and what it costs.

### 1. TypeScript end to end

**Chosen:** Node 22 + TypeScript for both apps; Fastify for the API; Prisma 7 on PostgreSQL; BullMQ on Redis.
**Why:** one language, shared types and shared indicator code (`indicators.ts` is the same file in both apps); the AI SDKs and queue tooling are first-class in Node.
**Cost:** quant libraries are thinner than in Python. Nothing here needs more than EMA, MACD, RSI and Black–Scholes, which are implemented and tested directly.

### 2. The same harness for every model

**Chosen:** each provider adapter runs the same manual tool loop with the same system prompt, the same three tools, the same risk manager and the same limits (four model turns, two actions per cycle). Claude is called through the official Anthropic SDK; DeepSeek, Qwen and Gemini through OpenRouter's chat completions API.
**Why:** a leaderboard is only meaningful if the only variable is the model. A hosted agent framework for one provider would give that model a different harness from the others.
**Details:** Claude runs with adaptive thinking at medium effort, `strict` tool schemas, prompt caching on the fixed system prompt and tools, and server-side refusal fallback (`fallbacks: "default"`) so a declined request is retried on Anthropic's recommended fallback model instead of losing the cycle. Model ids are configuration, not code.
**Design:** every competitor implements one interface, `AgentProvider.decide(request, execute)`. The tool loop (turn limit, one nudge when no tool is called, tool execution, usage accounting) is written once in the abstract `ToolCallingProvider` ([`agents/providers/tool-calling.ts`](backend/src/agents/providers/tool-calling.ts)); `ClaudeProvider` and `OpenRouterProvider` only translate their wire format to normalised turns (template method). The rule-based baseline is a `RuleBasedProvider` behind the same interface. A `ProviderRegistry` maps a competitor's provider id to its implementation, so the cycle runner, queues and metrics contain no provider-specific code, and a new provider is one class plus one `register()` call.
**Cost:** provider-specific features beyond tool calling are not used.

### 3. The model decides; code enforces

**Chosen:** models can only act through `openPosition`, `closePosition`, `placeOrder`, `cancelOrder` and `hold`. Every order passes the risk manager ([`trading/risk.ts`](backend/src/trading/risk.ts)) before reaching the broker, and the rejection reason is returned to the model as the tool result.
**Rules:** kill switch; market session and holidays; instrument is tradable and on the watchlist; price is fresh; contract is not expiring within a day; quantity is a positive lot multiple; stop-loss and target are on the correct sides of the price; one position per symbol; at most N open positions; daily loss limit; margin at most X% of equity; enough cash; leverage cap for derivatives.
**Why:** LLM output is non-deterministic. Limits that matter must be guaranteed by code, and the model learns more from a precise rejection than from silent failure.
**Design:** each rule is a small class implementing `RiskRule` ([`trading/risk/rules.ts`](backend/src/trading/risk/rules.ts)), and a `RiskEngine` runs them in order and stops at the first rejection (chain of responsibility). The engine is pure and synchronous, so the same instance serves live trading, the backtester and the tests. `engine.with(rule)` and `engine.without(id)` compose variants without touching existing rules; the backtester, for example, drops the live market-session rule. Every rejection carries the id of the rule that fired and is counted in `alphatrade_risk_rejections_total{rule}`.
**Testing:** the engine is a pure function of a context object, so each rule has a unit test, plus tests for ordering, composition and listeners.

### 4. Paper broker accounting

**Chosen:** opening a position blocks `margin = notional × marginRate` from cash. Its value is margin plus unrealised P&L. Closing returns margin plus realised P&L. Equity is cash plus position values. Cash equities and ETFs use 100% margin. Index futures use 12%, stock futures 20%, MCX 10% and FX 5%. These are approximations of exchange SPAN and exposure margins, fixed in code so every model faces the same terms.
**Why:** one formula covers long and short, cash and derivatives, and makes leverage explicit.
**Cost:** no intraday margin calls or MTM settlement; a loss larger than the margin floors cash at zero instead of going negative.

### 5. Resting orders (limit and stop entries)

**Chosen:** besides market entries, models can place resting entry orders with `placeOrder`, like a broker's limit and good-till-triggered orders:
- **limit:** enter at a better price than now (a long below the market, a short above it);
- **stop:** enter on a breakout (a long above the market, a short below it).

The rules are pure functions in [`trading/orders/lifecycle.ts`](backend/src/trading/orders/lifecycle.ts): when an order triggers, where it fills (a limit never fills worse than its limit, so a gap through it fills at the better market price; a stop becomes a market order), and which orders are refused (one that would fill immediately, or whose stop and target are on the wrong side of the trigger). Each order moves through an explicit state machine:

```mermaid
stateDiagram-v2
  [*] --> pending: placeOrder (risk-checked at the trigger price)
  pending --> triggered: price reaches trigger
  pending --> cancelled: cancelOrder
  pending --> expired: validity runs out
  triggered --> filled: risk check passes, broker fills
  triggered --> rejected: risk check fails at trigger time
```

The `OrderManager` runs after every price refresh. Every transition is a compare-and-set (`UPDATE … WHERE status = <expected>`), a partial unique index allows one working order per model and symbol, and a `CHECK` constraint allows only legal statuses, so any number of workers can process orders and each fills at most once (an integration test runs three processors at once to prove it). A triggered order goes through the full risk engine again, because the account may have changed since it was placed. Fills and rejections appear in the decision feed and Inspector like any other trade, and pending orders are listed in the model's prompt.
**Cost:** orders trigger on the minute's last price, not on ticks.

### 6. Realistic fills: slippage and Indian charges

**Chosen:** orders don't fill at the bare last price. A pure `ExecutionSimulator` ([`trading/execution/`](backend/src/trading/execution)) combines two pluggable models:
- **Slippage** (`SlippageModel`): half the typical spread for the asset class, plus square-root market impact, `k · √(order value / daily traded value)`, capped at 50 bps. Buys fill above the reference price and sells below it.
- **Charges** (`CostModel`): the published schedule for a discount broker on NSE/MCX, per side: brokerage (lower of ₹20 or 0.03%), STT/CTT (0.1% both sides on equity delivery, 0.02% on futures sells), exchange transaction charges, the SEBI fee, stamp duty (buyer only) and 18% GST on brokerage and exchange fees.

Entry charges are paid from cash on open; exit charges come out of the proceeds; `Position.pnl` is net of both. Each position stores `entryFees`, `exitFees` and `slippageCost`, and the leaderboard shows charges paid per model.
**Why:** a model that trades every five minutes would look far better than it is if trading were free. With friction, over-trading costs what it costs in reality, so the leaderboard rewards decisions that clear transaction costs. The live broker and the backtester use the same simulator, so their results are comparable.
**Cost:** the rates are a fixed schedule (configuration, not a broker feed), and impact uses the day's volume so far, which overstates impact early in the session.

### 7. Performance analytics

**Chosen:** a pure `PerformanceAnalyzer` ([`analytics/performance.ts`](backend/src/analytics/performance.ts)) computes everything from an equity curve, the closed trades and a benchmark curve:
- **Risk-adjusted return:** Sharpe and Sortino on daily returns in excess of a 6.5% risk-free rate (91-day T-bill), annualised over 252 sessions; CAGR; Calmar (CAGR / max drawdown).
- **Drawdown:** maximum depth, longest time under water, current drawdown. Starting capital counts as the first peak.
- **Tail risk:** one-day historical VaR and expected shortfall (CVaR) at 95%.
- **Against Nifty 50:** beta, annualised Jensen's alpha and information ratio, on the days both series have.
- **Trades:** win rate, profit factor, expectancy, average win and loss, payoff ratio, largest win and loss, average holding time.

Intraday snapshots are collapsed to one close per IST day before computing returns, so the ratios are comparable to published fund statistics. The leaderboard shows Sharpe, Sortino, drawdown, win rate and profit factor; `GET /api/models/:id/analytics` returns the full report plus daily returns.
**Why:** return alone rewards luck and leverage. Ranking models fairly needs risk-adjusted measures, and the same analyzer scores backtests, so live and simulated results are directly comparable.

### 8. Backtesting engine

**Chosen:** an event-driven backtester ([`backtest/`](backend/src/backtest)) that replays stored candles through a `Strategy` and the **same** `RiskEngine`, `ExecutionSimulator` and `PerformanceAnalyzer` as live trading.

```mermaid
flowchart LR
  Bars[(Candles)] --> T[Merged timeline]
  T --> F["1 · fill last bar's orders<br/>at this bar's open"]
  F --> S["2 · stops / targets<br/>vs bar high-low"]
  S --> M["3 · mark to market<br/>at the close"]
  M --> St["4 · strategy.onBar(history ≤ now)"]
  St -->|signals| P[Pending orders]
  P --> F
  F -.-> R{{RiskEngine}}
  F -.-> X{{ExecutionSimulator}}
  M --> A{{PerformanceAnalyzer}}
```

- **No look-ahead bias:** a signal computed on a bar's close fills at the *next* bar's open, and strategies only see history up to the current bar.
- **Conservative intrabar fills:** a gap through a stop fills at the open, not the stop price; if one bar touches both the stop and the target, the stop is assumed to fill first.
- **Strategies** are classes behind one interface, each with a zod-validated parameter schema: EMA crossover, RSI mean reversion, Donchian breakout (long/short) and buy-and-hold. `PerSymbolStrategy` holds the shared sizing, lot rounding and bracket logic (template method).
- **Live and simulated share code:** the rule-based baseline competitor is the `EmaCrossoverStrategy` run through an adapter (`RuleBasedProvider`) that builds the strategy's context from the database and turns its signals into ordinary tool calls. Backtesting the baseline tests exactly the code that trades.
- **Execution:** `POST /api/admin/backtests` stores the run and queues it on the `backtests` queue (the job id is the run id, so it runs once; a `queued → running` compare-and-set guards against double execution). Results, a thinned equity curve, the Nifty buy-and-hold curve and the trade list are stored with the run, and a `backtest` event is published when it finishes. `npm run backtest` runs one inline from the CLI.

**Why:** it answers "is this model actually better than a simple rule?" with the same accounting the leaderboard uses, and any strategy can be tested before it competes.
**Cost:** fills use bar data, not ticks, so intrabar ordering is assumed; daily bars cover about a year and 5-minute bars about ten days (the retention window).

### 9. Options pricing and strategy builder

**Chosen:** one dependency-free module, [`options/analytics.ts`](backend/src/options/analytics.ts), shared verbatim with the frontend (CI fails if the copies differ):
- **Pricing:** Black-Scholes-Merton with dividend yield; the normal CDF uses the Hart/West double-precision algorithm (error under 1e-14).
- **Greeks:** delta, gamma, theta per calendar day, vega and rho per percentage point, all verified against finite differences in the tests.
- **Implied volatility:** Newton-Raphson from a Brenner-Subrahmanyam seed, falling back to bisection when vega is too small; prices outside no-arbitrage bounds return null. The Kite option chain computes its IV column with it.
- **Multi-leg analysis** (`OptionStrategyAnalyzer`): payoff at expiry and mark-to-model P&L at T+N, net credit/debit, max profit and loss (exact: the expiry payoff is piecewise linear, so extremes sit at strikes or at the ends, and the far-right slope tells whether a side is unbounded), breakevens, aggregate Greeks, and probability of profit by integrating the lognormal density over the price buckets where the payoff is positive.
- **Presets:** long call/put, bull call and bear put spreads, long straddle, short strangle, iron condor, call butterfly, priced around the at-the-money strike.

The **Options** page is an interactive builder: pick a preset or edit legs (side, type, strike, quantity, premium), change spot, volatility and days to expiry, and drag a slider to see the T+N curve decay towards the expiry payoff. Everything recalculates in the browser; the same functions are exposed at `POST /api/options/analyze`.
**Why:** options analytics is where pricing theory, numerical methods and UI meet; sharing one tested module keeps the API, the option chain and the builder consistent.
**Cost:** Black-Scholes assumes constant volatility (no smile) and European exercise, which matches NSE index options but not every instrument.

### 10. Screener query language

**Chosen:** a small domain-specific language for stock screens, implemented as a classic compiler pipeline in [`screener.ts`](backend/src/screener.ts) (shared verbatim with the frontend):

```
rsi(14) < 50 and close > sma(100) and volume > 1.5 * avg_volume(20)
sector = "Banking" and volatility(20) < 20
```

- **Lexer** turns the text into tokens (numbers, strings, identifiers, operators), recording each token's column.
- **Recursive-descent parser** builds an AST with the usual precedence: `or` < `and` < `not` < comparison < `+ -` < `* /` < unary minus.
- **Type checker** runs before any data is touched: unknown fields and functions, wrong arity, non-integer lookbacks, comparing text with numbers or joining numbers with `and` are all rejected with the exact column (`Unknown field "rsi" (at column 1). Did you mean rsi(…)?`). The UI compiles on every keystroke and draws a caret under the error.
- **Evaluator** walks the AST per instrument, with indicator functions over daily bars (SMA, EMA, RSI, MACD histogram, N-bar high/low, return, annualised volatility, ATR with Wilder smoothing, average volume), memoised per row. Missing history is three-valued: `sma(200)` on a young listing is unknown, so the row neither matches the condition nor its negation.
- **Results** show the values behind every comparison as columns, so a screen explains why each row matched.

The API (`POST /api/screener`) caches the universe (quotes plus a year of daily bars) in Redis for 60 seconds, so screens cost no database queries after the first. Without a backend the page runs the same code in the browser on sample data.
**Why:** a query language is more expressive than a form of dropdowns, and a parser with precise errors is what makes it usable.

### 11. Market data behind a provider interface

**Chosen:** `MarketDataProvider` with two implementations, picked per instrument (`Instrument.dataSource`):
- **Yahoo Finance** chart endpoint for NSE stocks, ETFs, indices, India VIX and rupee FX. No key, about 15 minutes delayed. One request per symbol returns both the 5-minute bars and the quote. Yahoo's quote endpoint was dropped because its cookie handshake hangs.
- **Kite Connect** for NSE futures, MCX and the Nifty option chain, when credentials exist. Quotes are batched (up to 500 per call), historical bars are pulled at 3 requests a second, and contracts sync from Kite's instrument dumps at 08:30 IST.

**Supporting decisions:**
- **Contract naming:** derivative symbols carry the month (`NIFTY DEC FUT`), so a roll creates a new instrument and history never mixes two contracts.
- **Expiry:** positions in expiring contracts are squared off at 15:15 IST on expiry day, and new positions are refused within a day of expiry.
- **Previous close:** taken from the stored daily bar, which is the exchange's official close, not the last intraday bar.
- **Stale prices:** orders are refused on quotes older than `STALE_QUOTE_MINUTES`, which protects against a silent feed outage.
- **Kite token:** Kite tokens expire daily, so `PUT /api/admin/kite-token` updates the token at runtime (stored in Redis) without a restart.
- **Option IV:** implied volatility is solved by bisection on Black–Scholes. OI change is measured against the OI saved at 15:32 IST the previous day.

**Cost:** Yahoo's delay means models trade on 15-minute-old prices. That is fine for a paper competition where every model sees the same delay; a broker feed removes it.

### 12. A stateless API, separate workers

**Chosen:** one codebase, one image, `ROLE` selects `api`, `worker` or `all`. The API holds no state between requests; anything shared (cache, rate-limit counters, event fan-out) lives in Redis.
**Why:** read traffic (dashboards) and background work (market data, model calls) scale for different reasons and at different times. Splitting them lets each scale independently, and a slow model provider can never slow page loads.

### 13. Job queues instead of timers

**Chosen:** BullMQ on Redis.
- **Repeatable jobs:** the schedules (intraday every minute, snapshots every five minutes, daily bars at 08:00 IST, contract sync at 08:30, square-off at 15:15, closing OI at 15:32, retention at 02:00, holiday reload hourly, dispatch every minute) live in Redis. Any number of workers can run, and each tick executes exactly once.
- **Dispatch:** once a minute it decides which models are due and enqueues one cycle each. The job id is `cycle-<model>-<interval>-<slot>`, so even concurrent dispatchers enqueue a slot once.
- **One queue per provider** (`agents-anthropic`, `agents-openrouter`, `agents-baseline`): each has its own Redis-enforced rate limit and concurrency, so a throttled provider never delays another.
- **Retries:** market jobs retry three times with exponential backoff. Agent cycles are never retried, because a retried decision would act on stale data; the next slot runs instead.
- **Backfill:** workers backfill daily bars on boot if they are missing or more than five days old.

**Why not cron or `setInterval`:** both duplicate work when replicated and lose work on restart.

### 14. Correct under concurrency

With several workers, three races are possible, and each is closed in the database or in Redis, not in application memory:

| Race | Guard |
|---|---|
| Two cycles for the same model at once | Redis lock per model (`SET NX PX`, token-checked release, TTL above the longest possible cycle) |
| Two orders spending the same cash | Debit uses `UPDATE … WHERE cash >= margin`; zero rows means rejected. A `CHECK (cash >= 0)` backs it up. |
| Duplicate open positions | Partial unique index on `(modelId, symbol) WHERE status = 'open'` |
| Stop-loss and model close on the same position | Close flips `status` only `WHERE status = 'open'`; the loser sees zero rows and stops |
| Two workers filling the same resting order | Each status change is `UPDATE … WHERE status = <expected>`; only one claims `pending → triggered` |
| Two working orders in one symbol | Partial unique index on `(modelId, symbol) WHERE status IN ('pending','triggered')` |
| Duplicate backtest execution | `queued → running` compare-and-set before the run starts |
| Lost update on cash when closing | Single atomic `UPDATE … SET cash = GREATEST(0, cash + credit)` |

Model calls are bounded (60-second timeout, one retry, four turns), so a cycle always finishes inside its lock and job lock.

### 15. Caching

**Chosen:** Redis read-through cache for the expensive, read-heavy endpoints: leaderboard (15 s), equity curves (30 s), instruments and indices (10 s), candles (30 s intraday, 5 min daily), option chain (15 s). Concurrent misses on one key are collapsed into one computation. Writes that change results (fills, snapshots, settings) invalidate the affected keys. Public GET responses also send `Cache-Control: max-age=5, stale-while-revalidate=30` for CDNs and browsers.
**Why:** N API replicas cost the database one query per key per TTL instead of N, and dashboards stay fast during a burst.
**Cost:** data can be up to a TTL old. Live events trigger a refresh, so in practice pages update within seconds of a trade.

### 16. Live updates with SSE

**Chosen:** workers publish domain events (decision, position, snapshot, quotes, settings) on one Redis pub/sub channel. Each API instance holds one subscription and fans events out to its connected browsers over Server-Sent Events. The browser debounces events and re-renders the page with `router.refresh()`.
**Why SSE over WebSockets:** updates only flow server to browser; SSE works over plain HTTP, through proxies and load balancers, and reconnects automatically.
**Why refresh over pushing data:** the server components stay the single source of rendering truth; events only say "something changed".

### 17. Data retention

A nightly job keeps tables bounded:
- **Snapshots** older than 30 days are thinned to one per model per hour.
- **5-minute candles** older than 10 days are deleted; prompts only use recent bars, and daily bars cover history.
- **Prompt text** older than 180 days is replaced with `[pruned]`. Decisions, tool calls, fills and costs are kept forever, because the leaderboard is computed from them.

Indexes cover every hot query: decisions by model and time, by time, and by symbol and time; snapshots by model and time; positions by model and status; instruments by asset class.

### 18. Security

- **Admin routes:** everything that changes state lives under `/api/admin/*` and requires `Authorization: Bearer <ADMIN_TOKEN>`, compared in constant time. In production without a token the admin API is disabled outright.
- **Token stays on the server:** the browser never sees the token. Admin actions post to the Next.js route `/api/admin/[...path]`, which adds it server-side.
- **Headers and limits:** `@fastify/helmet` security headers, an explicit CORS allow-list, and Redis-backed per-IP rate limiting.
- **Validation:** request bodies are validated with zod, and model tool inputs are validated before they reach the risk manager.
- **Secrets:** API keys and tokens are redacted from logs.
- **Protecting the dashboard:** anyone who can open the dashboard can use its admin controls through the proxy. Before exposing it publicly, put it behind authentication (SSO at the load balancer, Cloudflare Access, or basic auth). This is a deliberate split: the API enforces authorisation, and the deployment decides who reaches the dashboard.

### 19. API design

- **Routes as domain plugins:** `routes/system`, `market`, `competition`, `research` and `admin` are separate Fastify plugins; the admin plugin is encapsulated, so its auth and idempotency hooks can't leak onto public routes.
- **One declaration per route:** routes are registered through a small typed `ApiRouter` ([`api/router.ts`](backend/src/api/router.ts)). Each declares its body and query as zod schemas; the router validates them, gives the handler typed values, and records the route. The **OpenAPI 3.1** document at `/api/openapi.json` is generated from those same schemas with zod's JSON Schema support, so the docs can't drift from validation. Interactive docs are served at **`/api/docs`**.
- **Idempotency keys:** admin POSTs accept `Idempotency-Key` ([`api/plugins/idempotency.ts`](backend/src/api/plugins/idempotency.ts)). The first request claims the key in Redis with `SET NX`; its response is stored for 24 hours and replayed to retries with `Idempotent-Replayed: true`. A retry while the first is still running gets 409; the same key with a different body gets 422; a 5xx releases the key so the client can retry. A double-clicked "Run backtest" or a retried kill-switch call acts once.
- **Request ids:** every response carries `X-Request-Id`. An incoming id (from the gateway or the web server) is reused, so one id follows a request across services, and it is attached to every log line for that request and to 500 responses.
- **Errors:** one handler maps validation and domain errors to 400s that name the field (or, for screens, the column), and hides internals behind a 500 with the request id.

### 20. Observability

- **Logs:** structured JSON in production (pino), pretty-printed in development. Every log line carries `role` and `component`.
- **Metrics:** Prometheus at `/metrics` on the API and on `WORKER_METRICS_PORT` for workers. They cover HTTP latency by route and status, agent cycles by model and outcome, cycle duration, tool calls by tool and risk outcome, model spend in USD, job duration by job and status, and market data failures by provider, plus Node runtime metrics.
- **Dashboards and alerts:** `docker compose -f docker-compose.prod.yml --profile observability up -d` adds Prometheus (port 9090) and Grafana (port 3001) with a provisioned **AlphaTrade** dashboard: replicas up, request rate, latency p50/p95/p99, slowest routes, cycles by outcome, cycle duration, tool calls by risk outcome, risk rejections by rule, circuit-breaker state, job durations, market data failures, event-loop lag and memory. Prometheus discovers every replica through Docker DNS, so scaling needs no config change. [Alert rules](deploy/prometheus/alerts.yml) cover replicas down, 5xx rate over 2%, p95 over 500 ms, a provider circuit open for 5 minutes, failing cycles, failing market data, failing jobs and event-loop lag.
- **Probes:** `/api/health` (liveness, process up) and `/api/ready` (readiness: Postgres and Redis reachable).
- **Business audit trail:** every invocation stores latency, tokens, cost, stop reason and errors, visible in the Inspector.

### 21. Failure handling

| Failure | Behaviour |
|---|---|
| Model API error or timeout | Cycle is recorded with the error; no position change; next slot runs normally |
| Model provider down | After 3 consecutive outage-type failures (network, 429, 5xx) the provider's circuit opens: cycles fail fast for 2 minutes instead of waiting on timeouts, then one trial call decides whether to close it. State is exported as `alphatrade_circuit_state` |
| Yahoo Finance down | Same circuit breaker on the feed (10 failures, 60 s cool-down). Per-symbol "no data" errors don't count |
| Model doesn't call a tool | One nudge; if it still doesn't, the cycle is logged as a hold with its text |
| Model sends invalid tool input | Rejected with the validation message, which is returned to the model |
| Market data provider fails for some symbols | Others still update; failures are logged and counted; stale prices block orders |
| Kite token expires | Kite instruments stop updating and orders on them are refused as stale; cash and Yahoo instruments are unaffected |
| Worker killed mid-job | BullMQ re-delivers stalled market jobs; agent cycles are not retried; the Redis lock expires |
| Deploy or scale-down | SIGTERM stops new work, lets running jobs finish (40 s grace in compose), then closes connections |
| Redis restart | AOF persistence keeps queued jobs and schedules; cache and events are best-effort by design |

### 22. Trading calendar

**Chosen:** an NSE holiday table checked by every session decision, loaded in memory and refreshed hourly. Seeded with the dates that are certain (Christmas 2026; Republic Day and Maharashtra Day 2027). The full yearly list is loaded from the NSE circular through `POST /api/admin/holidays`.
**Why:** festival holidays follow the lunar calendar, and guessing them would be worse than asking the operator to load the official list once a year. The stale-price guard is a second line of defence if a holiday is missed.

### 23. Frontend

- **Data loading:** Next.js 16 with Cache Components. Pages fetch on the server inside Suspense boundaries, so the shell streams instantly and data fills in.
- **Sample fallback:** `lib/api.ts` is the only data layer. It calls the backend when `BACKEND_URL` is set and falls back to seeded sample data otherwise, so the UI is always demoable.
- **Homepage race:** the 3D race plays the sample season until the live one has at least 40 snapshots and one approved trade, and the footer says which one is showing.
- **3D scene:** vanilla three.js with instanced meshes for the candle skyline and custom shaders for the curtains. It pauses when off-screen or hidden, adapts quality on slow devices, and respects reduced motion.
- **Charts:** colours come from a validated palette that is checked for colour-blind separation and contrast on the dark surface.

### 24. Testing and CI

- **Unit tests:** cover the code where a bug costs money or misleads: the backtester (no look-ahead, gap fills, stop-first rule, exact accounting, risk enforcement, costs), the analytics maths (Sharpe, Sortino, beta, VaR, drawdown), the screener language (precedence, error columns, type errors, three-valued missing data), options pricing (textbook values, put-call parity, Greeks against finite differences, IV round trips, strategy extremes and breakevens), every risk rule and the engine's composition, the shared agent tool loop (with a scripted provider), the circuit breaker's state machine, charges and slippage, NSE session and holiday logic, quote construction, Kite CSV parsing and front-month selection, implied volatility, indicators and P&L.
- **Order manager tests:** against real Postgres and Redis: placement and the one-working-order rule, refusal of marketable orders, triggering and limit fill prices, cancel and expiry, and three concurrent processors filling one order exactly once.
- **API tests:** HTTP-level tests with Fastify's `inject` against real Postgres and Redis cover request ids, the generated OpenAPI document, validation errors, options analysis, screener error columns and idempotency replay/conflict. They skip themselves when Redis isn't reachable.
- **CI:** GitHub Actions checks that the shared maths files are identical in both apps, and runs type checks, tests against real Postgres and Redis, migrations, and production builds of both apps on every push and pull request.

## Scaling

Today's load is tiny: five models every five minutes is one agent job a minute. The design scales well past that. Figures below are estimates for planning, not benchmarks.

**Where the limits are**

| Resource | Bottleneck | Lever |
|---|---|---|
| Model calls | Provider rate limits and latency (seconds per call) | Raise `*_RPM`, add worker replicas, raise `AGENT_CONCURRENCY` |
| Market data | Yahoo throttling (~6 parallel requests per worker) | Kite batch quotes (500 per call), or a streaming feed |
| API reads | Database queries on cache miss | Redis cache (already), more API replicas, Postgres read replica |
| Live connections | One SSE connection per open dashboard | API replicas; each Node process holds thousands of idle SSE connections |
| Database connections | `replicas × DATABASE_POOL_SIZE` | PgBouncer in transaction mode in front of Postgres |
| Redis | Single instance | Managed Redis with replication and failover |

**Growth per day (5 models)**

| Table | Rows/day | Notes |
|---|---|---|
| Invocation | about 375 | about 10 KB prompt each, so about 4 MB/day before pruning |
| Decision, ToolCall | about 400 each | kept forever, small rows |
| PortfolioSnapshot | about 470 | thinned to hourly after 30 days |
| Candle (5m) | about 2,700 | capped at 10 days |

At 100 models and one-minute cycles the system needs about 100 agent jobs a minute: 2–4 worker replicas, provider limits raised accordingly, and PgBouncer. No architectural change is needed.

**Kubernetes:** [`deploy/k8s`](deploy/k8s) is a Kustomize base (`kubectl apply -k deploy/k8s`): a migration Job; the API as a Deployment with readiness on `/api/ready`, startup and liveness probes, zero-downtime rolling updates, topology spread across nodes and an HPA on CPU (2–10 replicas, slow scale-down so SSE clients aren't dropped on short dips); workers with an HPA, or optionally **KEDA scaling on BullMQ queue depth** ([`worker-keda.yaml`](deploy/k8s/worker-keda.yaml)), since agent cycles mostly wait on model APIs and CPU understates their load; PodDisruptionBudgets for every tier; non-root, read-only-filesystem containers with all capabilities dropped; and an ingress with proxy buffering off so Server-Sent Events stream immediately.

**Load testing:** [`loadtest/api.js`](loadtest/api.js) is a k6 script with three concurrent scenarios: up to 200 virtual users browsing dashboards, a constant 20 screener queries per second, and 100 open SSE connections. Its thresholds are the service-level objectives (dashboard p95 under 300 ms and p99 under 800 ms, leaderboard p95 under 200 ms, screener p95 under 500 ms, under 1% errors), so `k6 run` fails when one is missed.

**Steps, in order, as load grows**
1. Scale `api` and `worker` replicas (`--scale` or orchestrator autoscaling on CPU and queue depth).
2. Put PgBouncer in front of Postgres.
3. Move Redis to a managed, replicated service.
4. Add a Postgres read replica for API reads; workers keep writing to the primary.
5. Partition `PortfolioSnapshot` and `Invocation` by month once they reach tens of millions of rows.

## Operations

| Task | How |
|---|---|
| Pause all trading | Dashboard **Pause all trading**, or `POST /api/admin/kill-switch {"paused": true}` |
| Run a model now | `POST /api/admin/models/:id/run` (queues one cycle; respects the kill switch) |
| Load next year's holidays | `POST /api/admin/holidays` with `[{"date":"2027-03-04","description":"Holi"}, …]` |
| Refresh the Kite token (daily) | Log in to Kite, then `PUT /api/admin/kite-token {"accessToken":"…"}`; contracts re-sync |
| Force a price refresh | `POST /api/admin/refresh-prices` |
| Check health | `/api/ready`, `/metrics`, worker `:4001/metrics` |
| Trade Nifty futures | Raise **Largest single position** to 25% or more: one Nifty lot needs about 23% of ₹10 lakh as margin |

## API reference

The full, always-current reference is generated from the code: run the backend and open **`/api/docs`** (or fetch `/api/openapi.json`). Summary:

Public (read-only, cached):

| Method and path | Returns |
|---|---|
| `GET /api/indices` | Nifty 50, Sensex, Bank Nifty, Nifty IT, Fin Nifty, India VIX |
| `GET /api/instruments?assetClass=` | Instruments with live quotes |
| `GET /api/instruments/:symbol` | One instrument |
| `GET /api/instruments/:symbol/candles?interval=1d\|5m` | Candles |
| `GET /api/option-chain` | Nifty option chain (404 without Kite) |
| `GET /api/models` | Competitors, with whether their API key is configured |
| `GET /api/leaderboard` | Models with stats, ranked by return |
| `GET /api/models/:id/analytics` | Full performance report: Sharpe, Sortino, Calmar, VaR/CVaR, alpha/beta vs Nifty, drawdowns, trade statistics, daily returns |
| `GET /api/equity-curves` | Aligned account-value curves plus Nifty buy-and-hold |
| `GET /api/positions?modelId=` | Open positions marked to market |
| `GET /api/orders?modelId=&status=` | Resting limit and stop orders, newest first |
| `GET /api/decisions?modelId=&action=&risk=&symbol=&limit=&before=` | Decisions, newest first, cursor-paginated by `before` (unix seconds) |
| `GET /api/invocations?modelId=&limit=&before=` | Model calls, with tool calls |
| `GET /api/invocations/:id` | One model call |
| `GET /api/settings` | Risk limits and kill-switch state |
| `POST /api/options/analyze` | Analyse a multi-leg options position: `{legs, spot, r?, daysForward?}` → payoff curves, Greeks, max profit/loss, breakevens, probability of profit |
| `GET /api/options/presets`, `GET /api/options/presets/:id?spot=` | Strategy presets, and one priced around a spot |
| `POST /api/options/implied-vol` | Implied volatility and Greeks from an option price |
| `POST /api/screener` | Run a screen: `{query, limit?}` → matching instruments with the values behind each comparison; 400 with the error column on a bad query |
| `GET /api/screener/fields` | Fields, functions and example screens |
| `GET /api/strategies` | Backtestable strategies with descriptions and default parameters |
| `GET /api/backtests`, `GET /api/backtests/:id` | Backtest runs; one run with its report, curves and trades |
| `GET /api/events` | Server-Sent Events stream |
| `GET /api/health`, `GET /api/ready`, `GET /metrics` | Probes and metrics |
| `GET /api/openapi.json`, `GET /api/docs` | OpenAPI 3.1 document and interactive API reference |

Admin (`Authorization: Bearer <ADMIN_TOKEN>`): `PUT /api/admin/settings`, `POST /api/admin/kill-switch`, `PUT /api/admin/models/:id`, `PUT /api/admin/watchlist`, `POST /api/admin/models/:id/run`, `GET|POST /api/admin/holidays`, `DELETE /api/admin/holidays/:date`, `PUT /api/admin/kite-token`, `POST /api/admin/refresh-prices`, `POST /api/admin/backtests` (body: `{strategy, symbols, from, to?, interval?, params?, initialCapital?}`, returns 202 with the queued run).

## Data model

| Table | Holds |
|---|---|
| `AgentModel` | Competitors: provider, model id, colour, cycle interval, cash |
| `Instrument` | Tradable universe and indices; data source, lot size, margin rate, expiry, Kite ids, watchlist flag |
| `Quote` | Latest price per instrument (with OI for derivatives) |
| `Candle` | 5-minute and daily bars |
| `Position` | Open and closed positions with entry, exit, margin, stop, target, P&L and close reason |
| `Invocation` | One model call: prompt, reply, tokens, cost, latency, error |
| `ToolCall` | Each tool call in an invocation, with risk outcome |
| `Decision` | The feed: open, close or hold with reasoning and risk outcome |
| `PortfolioSnapshot` | Equity and cash per model over time (one shared timestamp per snapshot round) |
| `Order` | Resting limit and stop entry orders with their lifecycle status, fill price and resulting position |
| `Backtest` | A backtest run: strategy, parameters, range, status, report, curves and trades |
| `MarketHoliday` | NSE trading holidays |
| `Settings` | Singleton: risk limits and kill switch |

Schema: [`backend/prisma/schema.prisma`](backend/prisma/schema.prisma). Constraints beyond Prisma's schema language (partial unique index, cash check) are in the migration SQL.

## Data coverage and limits

- **Live without any key:** NSE large caps, NSE ETFs, Nifty, Sensex and sectoral indices, India VIX, USD/EUR/GBP against the rupee (spot).
- **With Kite Connect:** front-month index and stock futures, MCX futures and the Nifty option chain. Only the code path exists so far; it has not been run against a live Kite account yet.
- **Delay:** prices are about 15 minutes delayed on Yahoo; every model sees the same delay.
- **Holidays:** only fixed-date holidays are seeded; load the NSE circular each year.
- **No options trading:** models trade futures, not options; the option chain is for display.

## Roadmap

1. **Run Kite end to end:** take a live Kite Connect account through the full path and add tests against recorded responses.
2. **Order types:** trailing stops and one-cancels-other exits (limit and stop entries, slippage and charges are done).
3. **Options trading for models:** defined-risk spreads only, with the risk manager computing maximum loss.
4. **Per-season leaderboards:** reset capital each season and keep past seasons browsable.
5. **Authentication:** sign-in for the dashboard, with roles: viewer, operator, admin.
6. **Partitioning:** monthly partitions for `Invocation` and `PortfolioSnapshot` once volume requires it.
