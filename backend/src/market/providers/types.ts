// A market data provider turns instruments into fresh quotes and candles.
// Providers are chosen per instrument (`Instrument.dataSource`), so cash
// equities can stay on a free feed while derivatives use a broker feed.

export interface ProviderInstrument {
  symbol: string;
  yahooSymbol: string | null;
  kiteSymbol: string | null;
  kiteToken: number | null;
}

export interface FetchedQuote {
  ltp: number;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  oi?: number;
  updatedAt: Date;
}

export interface FetchedCandle {
  time: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface IntradayResult {
  quote: FetchedQuote | null;
  candles: FetchedCandle[]; // 5-minute bars for recent sessions
}

export interface MarketDataProvider {
  name: "yahoo" | "kite";
  /** Latest quote and 5-minute bars. Providers batch however their API allows. */
  intraday(instruments: ProviderInstrument[]): Promise<{ results: Map<string, IntradayResult>; failures: string[] }>;
  /** About a year of daily bars for one instrument. */
  daily(instrument: ProviderInstrument): Promise<FetchedCandle[]>;
}
