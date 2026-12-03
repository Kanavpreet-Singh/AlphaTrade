import { Hero } from "@/components/experience/Hero";
import { PlayerSelect, type PlayerCard } from "@/components/experience/PlayerSelect";
import { TradeAnatomy, type AnatomyData } from "@/components/experience/TradeAnatomy";
import { MarketMarquee } from "@/components/experience/MarketMarquee";
import { Finale, type FeedItem } from "@/components/experience/Finale";
import {
  USING_SAMPLE_DATA,
  getCandles,
  getDecisions,
  getEquityCurves,
  getInstruments,
  getInvocation,
  getLeaderboard,
  sampleCandles,
  sampleDecisions,
  sampleEquityCurves,
  sampleInvocation,
  sampleLeaderboard,
} from "@/lib/api";
import { ema, last, macd, rsi } from "@/lib/indicators";
import { compactInr, fmtDate, fmtDateTime, fmtTime, inr } from "@/lib/format";

const SAMPLE_SKYLINE = ["NIFTY DEC FUT", "BANKNIFTY DEC FUT", "RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK", "SBIN"];
const LIVE_SKYLINE = ["NIFTY 50", "BANKNIFTY", "RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK", "SBIN"];

export default async function Home() {
  const [liveCurves, liveBoard, liveDecisions] = await Promise.all([getEquityCurves(), getLeaderboard(), getDecisions()]);
  // The cinematic race needs a few days of history. Until the live season has
  // it, the homepage plays the sample season and says so.
  const live =
    !USING_SAMPLE_DATA &&
    liveCurves.models[0]?.points.length >= 40 &&
    liveDecisions.some((d) => d.action === "open" && d.risk === "approved");
  const curves = live ? liveCurves : sampleEquityCurves();
  const board = live ? liveBoard : sampleLeaderboard();
  const decisions = live ? liveDecisions : sampleDecisions();
  const candlesFor = (s: string) => (live ? getCandles(s) : Promise.resolve(sampleCandles(s)));
  const invocationFor = (id: string) => (live ? getInvocation(id) : Promise.resolve(sampleInvocation(id)));
  const cap = curves.startingCapital;
  const toRet = (e: number) => (e / cap - 1) * 100;

  // ---- hero ----
  const racers = curves.models.map(({ model, points }) => ({
    id: model.id,
    name: model.name,
    color: model.color,
    returns: points.map((p) => +toRet(p.equity).toFixed(3)),
  }));
  const skyline = await Promise.all(
    (live ? LIVE_SKYLINE : SAMPLE_SKYLINE).map(async (s) => ({ ohlc: (await candlesFor(s)).map((c) => [c.open, c.high, c.low, c.close] as [number, number, number, number]) })),
  );
  const dates = curves.models[0].points.map((p) => fmtDate(p.t));
  const niftyReturn = toRet(curves.benchmark.points.at(-1)!.equity);

  // ---- players ----
  const players: PlayerCard[] = board.map(({ model, stats }) => {
    const pts = curves.models.find((c) => c.model.id === model.id)!.points;
    return {
      id: model.id,
      name: model.name,
      provider: model.provider,
      modelId: model.modelId,
      color: model.color,
      kind: model.kind,
      returnPct: stats.returnPct,
      equityLabel: inr(stats.equity, 0),
      winRate: stats.winRate,
      sharpe: stats.sharpe,
      maxDd: stats.maxDrawdownPct,
      trades: stats.trades,
      curve: pts.filter((_, i) => i % 2 === 0).map((p) => toRet(p.equity)),
    };
  });

  // ---- anatomy: one approved Claude open on a stock ----
  const pick =
    decisions.find((d) => d.modelId === "claude" && d.action === "open" && d.risk === "approved" && !d.symbol!.includes(" ")) ??
    decisions.find((d) => d.action === "open" && d.risk === "approved")!;
  const inv = (await invocationFor(pick.invocationId))!;
  const pickModel = board.find((b) => b.model.id === pick.modelId)!.model;
  const allCandles = await candlesFor(pick.symbol!);
  const candles = allCandles.slice(-48);
  const closes = allCandles.map((c) => c.close);
  const args = inv.toolCalls[0].args as { stopLoss: number; takeProfit: number };
  const anatomy: AnatomyData = {
    modelName: pickModel.name,
    modelColor: pickModel.color,
    symbol: pick.symbol!,
    side: pick.side!,
    qty: pick.qty!,
    price: pick.price!,
    stopLoss: args.stopLoss,
    takeProfit: args.takeProfit,
    positionPct: ((pick.qty! * pick.price!) / cap) * 100,
    candles: candles.map((c) => ({ o: c.open, h: c.high, l: c.low, c: c.close })),
    ema20: last(ema(closes, 20))!,
    macdHist: last(macd(closes).hist)!,
    rsi: last(rsi(closes))!,
    prompt: inv.prompt,
    reasoning: pick.reasoning,
    time: fmtDateTime(pick.at),
  };

  // ---- markets ----
  const all = await getInstruments();
  const rows = [
    all.filter((i) => i.assetClass === "equity"),
    all.filter((i) => i.assetClass !== "equity"),
  ];

  // ---- finale ----
  const modelOf = (id: string) => board.find((b) => b.model.id === id)!.model;
  const feed: FeedItem[] = decisions
    .filter((d) => d.action !== "hold")
    .slice(0, 24)
    .map((d) => {
      const m = modelOf(d.modelId);
      const color = m.color;
      if (d.risk === "rejected") return { id: d.id, color, model: m.name, text: `was blocked opening ${d.symbol}`, tone: "blocked", time: fmtTime(d.at) };
      if (d.action === "close")
        return { id: d.id, color, model: m.name, text: `closed ${d.symbol} for ${d.pnl! >= 0 ? "+" : "−"}${compactInr(Math.abs(d.pnl!))}`, tone: d.pnl! >= 0 ? "gain" : "loss", time: fmtTime(d.at) };
      return { id: d.id, color, model: m.name, text: `went ${d.side} on ${d.symbol}`, tone: "neutral", time: fmtTime(d.at) };
    });
  const podium = board.slice(0, 3).map(({ model, stats }) => ({ id: model.id, name: model.name, color: model.color, returnPct: stats.returnPct }));

  return (
    <div className="experience min-h-screen bg-[#070b1a] text-white">
      <Hero racers={racers} skyline={skyline} dates={dates} startingCapitalLabel={compactInr(cap).replace(".00", "")} niftyReturn={niftyReturn} />
      <div className="experience-body relative">
        <PlayerSelect players={players} />
        <TradeAnatomy d={anatomy} />
        <MarketMarquee rows={rows} />
        <Finale feed={feed} podium={podium} />
        <footer className="border-t border-white/10 px-5 py-8 text-sm text-[#8c96c4] sm:px-8 lg:px-14">
          <div className="mx-auto flex max-w-[1500px] flex-wrap justify-between gap-4">
            <span>AlphaTrade. Paper trading only, not investment advice.</span>
            <span>
              {live
                ? "Live paper-trading season. Prices from Yahoo Finance, about 15 minutes delayed."
                : USING_SAMPLE_DATA
                  ? "Showing sample data until the backend is connected."
                  : "The race above replays a sample season until the live one has a few days of trades. Market prices are live."}
            </span>
          </div>
        </footer>
      </div>
    </div>
  );
}
