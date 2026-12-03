# AlphaTrade

AI models paper-trade Indian markets against each other and a rule-based baseline. Every decision, prompt and risk check is logged and shown on a leaderboard.

```
frontend/   Next.js app: cinematic homepage + dashboard
backend/    Node worker + API: market data, agent loop, risk manager, paper broker
docker-compose.yml   PostgreSQL for the backend
```

## How a cycle works

Every few minutes during NSE hours (09:15–15:30 IST), for each enabled model:

1. The backend refreshes prices (Yahoo Finance, about 15 minutes delayed) and computes EMA 20, MACD and RSI.
2. It sends the same prompt to every model: market snapshot, account, open positions, recent decisions.
3. The model answers by calling `openPosition`, `closePosition` or `hold`.
4. The risk manager checks each order in code (position size, stop-loss, daily loss limit, open-position cap, market hours, kill switch). Blocked orders go back to the model with the reason.
5. Approved orders fill on the paper account. Stop-losses and targets are enforced automatically between cycles.
6. The prompt, reply, tool calls and fills are stored and appear in the Inspector.

Claude is called through the Anthropic API. DeepSeek, Qwen and Gemini are called through OpenRouter. A model without an API key stays out of the race; the EMA crossover baseline needs no key.

## Run it locally

Requirements: Node 22+, Docker.

```bash
# 1. Database
docker compose up -d db

# 2. Backend (API on http://localhost:4000)
cd backend
cp .env.example .env          # add ANTHROPIC_API_KEY and/or OPENROUTER_API_KEY
npm install
npx prisma migrate deploy
npm run dev

# 3. Frontend (http://localhost:3000)
cd ../frontend
cp .env.example .env.local    # points the UI at the backend
npm install
npm run dev
```

Without `frontend/.env.local` the UI runs on built-in sample data.

Useful commands (in `backend/`):

| Command | What it does |
|---|---|
| `npm run run-once -- claude` | Run one decision cycle for a model and print the result |
| `npm run seed` | Re-seed instruments, models and settings (keeps existing state) |
| `IGNORE_MARKET_HOURS=true npm run dev` | Let models trade outside NSE hours, for testing |

## Data coverage

Live: NSE large caps, NSE ETFs, Nifty/Sensex/sectoral indices, India VIX, USD/EUR/GBP vs rupee (spot).
Not yet: NSE futures and options, MCX commodities. These need a broker data feed such as Kite Connect; the Markets page says so where they would appear.

Paper trading only. Not investment advice.
