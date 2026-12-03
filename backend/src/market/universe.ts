// Everything AlphaTrade can quote. Prices come from Yahoo Finance, which covers
// NSE cash equities, ETFs, indices and rupee FX. NSE F&O and MCX contracts need
// a broker data feed (e.g. Kite Connect) and are not listed until one is added.

export type AssetClass = "equity" | "fno" | "commodity" | "etf" | "currency" | "index";

export interface UniverseEntry {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  exchange: string;
  sector?: string;
  lotSize?: number;
  marginRate?: number;
  yahooSymbol: string;
  watch?: boolean; // on the default watchlist
}

const eq = (symbol: string, name: string, sector: string, watch = false): UniverseEntry => ({
  symbol,
  name,
  sector,
  assetClass: "equity",
  exchange: "NSE",
  yahooSymbol: `${symbol}.NS`,
  watch,
});

export const UNIVERSE: UniverseEntry[] = [
  eq("RELIANCE", "Reliance Industries", "Energy", true),
  eq("TCS", "Tata Consultancy Services", "IT", true),
  eq("HDFCBANK", "HDFC Bank", "Banking", true),
  eq("INFY", "Infosys", "IT", true),
  eq("ICICIBANK", "ICICI Bank", "Banking", true),
  eq("SBIN", "State Bank of India", "Banking", true),
  eq("BHARTIARTL", "Bharti Airtel", "Telecom", true),
  eq("ITC", "ITC", "FMCG"),
  eq("LT", "Larsen & Toubro", "Infrastructure", true),
  eq("KOTAKBANK", "Kotak Mahindra Bank", "Banking"),
  eq("AXISBANK", "Axis Bank", "Banking", true),
  eq("HINDUNILVR", "Hindustan Unilever", "FMCG"),
  eq("BAJFINANCE", "Bajaj Finance", "Financials", true),
  eq("MARUTI", "Maruti Suzuki", "Auto"),
  eq("SUNPHARMA", "Sun Pharmaceutical", "Pharma", true),
  eq("TATASTEEL", "Tata Steel", "Metals", true),
  eq("TITAN", "Titan Company", "Consumer"),
  eq("ASIANPAINT", "Asian Paints", "Consumer"),
  eq("WIPRO", "Wipro", "IT"),
  eq("ADANIENT", "Adani Enterprises", "Conglomerate"),
  eq("NTPC", "NTPC", "Power"),
  eq("ETERNAL", "Eternal", "Consumer Tech"),

  { symbol: "NIFTYBEES", name: "Nifty 50 ETF", assetClass: "etf", exchange: "NSE", yahooSymbol: "NIFTYBEES.NS", watch: true },
  { symbol: "BANKBEES", name: "Bank Nifty ETF", assetClass: "etf", exchange: "NSE", yahooSymbol: "BANKBEES.NS" },
  { symbol: "GOLDBEES", name: "Gold ETF", assetClass: "etf", exchange: "NSE", yahooSymbol: "GOLDBEES.NS", watch: true },
  { symbol: "ITBEES", name: "Nifty IT ETF", assetClass: "etf", exchange: "NSE", yahooSymbol: "ITBEES.NS" },
  { symbol: "JUNIORBEES", name: "Nifty Next 50 ETF", assetClass: "etf", exchange: "NSE", yahooSymbol: "JUNIORBEES.NS" },

  // Spot rates, traded on paper with currency-futures style margin.
  { symbol: "USDINR", name: "US dollar / rupee", assetClass: "currency", exchange: "FX", yahooSymbol: "INR=X", lotSize: 1000, marginRate: 0.05, watch: true },
  { symbol: "EURINR", name: "Euro / rupee", assetClass: "currency", exchange: "FX", yahooSymbol: "EURINR=X", lotSize: 1000, marginRate: 0.05 },
  { symbol: "GBPINR", name: "Pound / rupee", assetClass: "currency", exchange: "FX", yahooSymbol: "GBPINR=X", lotSize: 1000, marginRate: 0.05 },

  { symbol: "NIFTY 50", name: "Nifty 50", assetClass: "index", exchange: "NSE", yahooSymbol: "^NSEI" },
  { symbol: "SENSEX", name: "BSE Sensex", assetClass: "index", exchange: "BSE", yahooSymbol: "^BSESN" },
  { symbol: "BANKNIFTY", name: "Nifty Bank", assetClass: "index", exchange: "NSE", yahooSymbol: "^NSEBANK" },
  { symbol: "NIFTY IT", name: "Nifty IT", assetClass: "index", exchange: "NSE", yahooSymbol: "^CNXIT" },
  { symbol: "FINNIFTY", name: "Nifty Financial Services", assetClass: "index", exchange: "NSE", yahooSymbol: "NIFTY_FIN_SERVICE.NS" },
  { symbol: "INDIA VIX", name: "India VIX", assetClass: "index", exchange: "NSE", yahooSymbol: "^INDIAVIX" },
];

export const BENCHMARK = "NIFTY 50";
