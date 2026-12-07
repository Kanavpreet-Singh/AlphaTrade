// Screener query language: lexer -> recursive-descent parser -> AST -> evaluator.
// Shared verbatim with the frontend (frontend/src/lib/screener.ts); CI checks the copies match.
//
//   query      := or
//   or         := and ("or" and)*
//   and        := not ("and" not)*
//   not        := "not" not | comparison
//   comparison := additive (("<" | "<=" | ">" | ">=" | "=" | "!=") additive)?
//   additive   := term (("+" | "-") term)*
//   term       := unary (("*" | "/") unary)*
//   unary      := "-" unary | primary
//   primary    := NUMBER | STRING | IDENT | IDENT "(" args? ")" | "(" or ")"
//
// Example: rsi(14) < 35 and close > sma(200) and volume > 1.5 * avg_volume(20)

import { ema, macd, rsi } from "./indicators";

// ---------------------------------------------------------------- lexer

type TokenType = "num" | "str" | "ident" | "op" | "lparen" | "rparen" | "comma" | "eof";
interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

export class QueryError extends Error {
  constructor(message: string, readonly pos: number) {
    super(`${message} (at column ${pos + 1})`);
    this.name = "QueryError";
  }
}

const OPERATORS = ["<=", ">=", "!=", "==", "<", ">", "=", "+", "-", "*", "/"];

export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
    } else if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?%?/i.exec(src.slice(i))!;
      out.push({ type: "num", value: m[0], pos: i });
      i += m[0].length;
    } else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ type: "ident", value: m[0].toLowerCase(), pos: i });
      i += m[0].length;
    } else if (c === '"' || c === "'") {
      const end = src.indexOf(c, i + 1);
      if (end < 0) throw new QueryError("Unterminated string", i);
      out.push({ type: "str", value: src.slice(i + 1, end), pos: i });
      i = end + 1;
    } else if (c === "(" || c === ")" || c === ",") {
      out.push({ type: c === "(" ? "lparen" : c === ")" ? "rparen" : "comma", value: c, pos: i });
      i++;
    } else {
      const op = OPERATORS.find((o) => src.startsWith(o, i));
      if (!op) throw new QueryError(`Unexpected character "${c}"`, i);
      out.push({ type: "op", value: op === "==" ? "=" : op, pos: i });
      i += op.length;
    }
  }
  out.push({ type: "eof", value: "", pos: src.length });
  return out;
}

// ---------------------------------------------------------------- AST and parser

export type Node =
  | { kind: "num"; value: number; pos: number }
  | { kind: "str"; value: string; pos: number }
  | { kind: "field"; name: string; pos: number }
  | { kind: "call"; name: string; args: Node[]; pos: number }
  | { kind: "unary"; op: "-" | "not"; arg: Node; pos: number }
  | { kind: "binary"; op: string; left: Node; right: Node; pos: number };

type ValueType = "number" | "string" | "boolean";

export interface FieldSpec {
  type: ValueType;
  description: string;
}

export interface FunctionSpec {
  /** Default for each parameter; the arity is the number of params. */
  params: { name: string; default?: number }[];
  description: string;
}

/** Fields of each instrument row. */
export const FIELDS: Record<string, FieldSpec> = {
  symbol: { type: "string", description: "Trading symbol" },
  sector: { type: "string", description: "Sector, e.g. \"Banking\"" },
  asset_class: { type: "string", description: "equity, etf, currency, fno, commodity" },
  close: { type: "number", description: "Last price" },
  open: { type: "number", description: "Today's open" },
  high: { type: "number", description: "Today's high" },
  low: { type: "number", description: "Today's low" },
  prev_close: { type: "number", description: "Previous session's close" },
  change_pct: { type: "number", description: "Change today, %" },
  volume: { type: "number", description: "Volume today" },
  gap_pct: { type: "number", description: "Open vs previous close, %" },
};

/** Functions over daily bars. */
export const FUNCTIONS: Record<string, FunctionSpec> = {
  sma: { params: [{ name: "period" }], description: "Simple moving average of closes" },
  ema: { params: [{ name: "period" }], description: "Exponential moving average of closes" },
  rsi: { params: [{ name: "period", default: 14 }], description: "Relative strength index (Wilder)" },
  macd_hist: { params: [], description: "MACD(12, 26, 9) histogram" },
  highest: { params: [{ name: "bars" }], description: "Highest high of the last N bars (excluding today)" },
  lowest: { params: [{ name: "bars" }], description: "Lowest low of the last N bars (excluding today)" },
  ret: { params: [{ name: "bars" }], description: "Return over N bars, %" },
  volatility: { params: [{ name: "bars", default: 20 }], description: "Annualised volatility of daily returns over N bars, %" },
  avg_volume: { params: [{ name: "bars", default: 20 }], description: "Average volume over N bars" },
  atr: { params: [{ name: "period", default: 14 }], description: "Average true range" },
  abs: { params: [{ name: "x" }], description: "Absolute value" },
};

class Parser {
  private i = 0;
  constructor(private readonly tokens: Token[]) {}

  parse(): Node {
    const node = this.or();
    if (this.peek().type !== "eof") throw new QueryError(`Unexpected "${this.peek().value}"`, this.peek().pos);
    return node;
  }

  private peek() {
    return this.tokens[this.i];
  }
  private next() {
    return this.tokens[this.i++];
  }
  private keyword(word: string) {
    const t = this.peek();
    if (t.type === "ident" && t.value === word) return this.next();
    return null;
  }
  private expect(type: TokenType, what: string) {
    const t = this.peek();
    if (t.type !== type) throw new QueryError(`Expected ${what}${t.type === "eof" ? " before the end of the query" : `, found "${t.value}"`}`, t.pos);
    return this.next();
  }

  private or(): Node {
    let left = this.and();
    for (let t; (t = this.keyword("or")); ) left = { kind: "binary", op: "or", left, right: this.and(), pos: t.pos };
    return left;
  }
  private and(): Node {
    let left = this.not();
    for (let t; (t = this.keyword("and")); ) left = { kind: "binary", op: "and", left, right: this.not(), pos: t.pos };
    return left;
  }
  private not(): Node {
    const t = this.keyword("not");
    return t ? { kind: "unary", op: "not", arg: this.not(), pos: t.pos } : this.comparison();
  }
  private comparison(): Node {
    const left = this.additive();
    const t = this.peek();
    if (t.type === "op" && ["<", "<=", ">", ">=", "=", "!="].includes(t.value)) {
      this.next();
      return { kind: "binary", op: t.value, left, right: this.additive(), pos: t.pos };
    }
    return left;
  }
  private additive(): Node {
    let left = this.term();
    while (this.peek().type === "op" && (this.peek().value === "+" || this.peek().value === "-")) {
      const t = this.next();
      left = { kind: "binary", op: t.value, left, right: this.term(), pos: t.pos };
    }
    return left;
  }
  private term(): Node {
    let left = this.unary();
    while (this.peek().type === "op" && (this.peek().value === "*" || this.peek().value === "/")) {
      const t = this.next();
      left = { kind: "binary", op: t.value, left, right: this.unary(), pos: t.pos };
    }
    return left;
  }
  private unary(): Node {
    const t = this.peek();
    if (t.type === "op" && t.value === "-") {
      this.next();
      return { kind: "unary", op: "-", arg: this.unary(), pos: t.pos };
    }
    return this.primary();
  }
  private primary(): Node {
    const t = this.next();
    switch (t.type) {
      case "num": {
        const pctSuffix = t.value.endsWith("%");
        return { kind: "num", value: Number(pctSuffix ? t.value.slice(0, -1) : t.value), pos: t.pos };
      }
      case "str":
        return { kind: "str", value: t.value, pos: t.pos };
      case "lparen": {
        const inner = this.or();
        this.expect("rparen", '")"');
        return inner;
      }
      case "ident": {
        if (this.peek().type !== "lparen") return { kind: "field", name: t.value, pos: t.pos };
        this.next();
        const args: Node[] = [];
        if (this.peek().type !== "rparen") {
          do args.push(this.or());
          while (this.peek().type === "comma" && this.next());
        }
        this.expect("rparen", '")"');
        return { kind: "call", name: t.value, args, pos: t.pos };
      }
      default:
        throw new QueryError(t.type === "eof" ? "The query ended unexpectedly" : `Unexpected "${t.value}"`, t.pos);
    }
  }
}

// ---------------------------------------------------------------- type checking

/** Resolve the type of every node and reject unknown names, wrong arities and type errors before running. */
function check(n: Node): ValueType {
  switch (n.kind) {
    case "num":
      return "number";
    case "str":
      return "string";
    case "field": {
      const f = FIELDS[n.name];
      if (!f) throw new QueryError(`Unknown field "${n.name}"${FUNCTIONS[n.name] ? `. Did you mean ${n.name}(…)?` : ""}`, n.pos);
      return f.type;
    }
    case "call": {
      const f = FUNCTIONS[n.name];
      if (!f) throw new QueryError(`Unknown function "${n.name}"`, n.pos);
      const required = f.params.filter((p) => p.default === undefined).length;
      if (n.args.length < required || n.args.length > f.params.length) {
        throw new QueryError(`${n.name}() takes ${required === f.params.length ? required : `${required} to ${f.params.length}`} argument(s)`, n.pos);
      }
      for (const a of n.args) if (check(a) !== "number") throw new QueryError(`Arguments to ${n.name}() must be numbers`, a.pos);
      if (n.name !== "abs") {
        for (const a of n.args) {
          if (a.kind !== "num" || !Number.isInteger(a.value) || a.value < 1 || a.value > 500) throw new QueryError(`${n.name}() needs a whole number of bars between 1 and 500`, a.pos);
        }
      }
      return "number";
    }
    case "unary": {
      const t = check(n.arg);
      if (n.op === "not" && t !== "boolean") throw new QueryError(`"not" needs a condition`, n.pos);
      if (n.op === "-" && t !== "number") throw new QueryError(`"-" needs a number`, n.pos);
      return t;
    }
    case "binary": {
      const l = check(n.left);
      const r = check(n.right);
      if (n.op === "and" || n.op === "or") {
        if (l !== "boolean" || r !== "boolean") throw new QueryError(`"${n.op}" joins conditions, e.g. rsi(14) < 30 ${n.op} close > sma(50)`, n.pos);
        return "boolean";
      }
      if (["+", "-", "*", "/"].includes(n.op)) {
        if (l !== "number" || r !== "number") throw new QueryError(`"${n.op}" needs numbers on both sides`, n.pos);
        return "number";
      }
      if (l !== r) throw new QueryError(`Can't compare a ${l} with a ${r}`, n.pos);
      if (l === "string" && n.op !== "=" && n.op !== "!=") throw new QueryError(`Text can only be compared with = or !=`, n.pos);
      if (l === "boolean") throw new QueryError(`Conditions can't be compared; join them with and / or`, n.pos);
      return "boolean";
    }
  }
}

// ---------------------------------------------------------------- evaluation

export interface ScreenerBar {
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ScreenerRow {
  symbol: string;
  sector?: string | null;
  assetClass: string;
  ltp: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  volume: number;
  /** Completed daily bars, oldest first, excluding today. */
  bars: ScreenerBar[];
}

type Value = number | string | boolean | null;

/** Evaluates expressions for one instrument; function results are memoised per row. */
class RowEvaluator {
  private readonly memo = new Map<string, number | null>();
  private closesCache?: number[];
  constructor(private readonly row: ScreenerRow) {}

  private get closes() {
    return (this.closesCache ??= [...this.row.bars.map((b) => b.close), this.row.ltp]);
  }

  eval(n: Node): Value {
    switch (n.kind) {
      case "num":
      case "str":
        return n.value;
      case "field":
        return this.field(n.name);
      case "call": {
        const spec = FUNCTIONS[n.name];
        const args = spec.params.map((p, i) => (n.args[i] ? (this.eval(n.args[i]) as number) : p.default!));
        if (args.some((a) => a == null)) return null;
        const key = `${n.name}(${args.join(",")})`;
        if (!this.memo.has(key)) this.memo.set(key, this.call(n.name, args));
        return this.memo.get(key)!;
      }
      case "unary": {
        const v = this.eval(n.arg);
        if (n.op === "not") return v === null ? null : !v;
        return v === null ? null : -(v as number);
      }
      case "binary": {
        if (n.op === "and") return this.eval(n.left) === true && this.eval(n.right) === true;
        if (n.op === "or") return this.eval(n.left) === true || this.eval(n.right) === true;
        const l = this.eval(n.left);
        const r = this.eval(n.right);
        if (l === null || r === null) return n.op === "!=" ? false : null;
        switch (n.op) {
          case "+": return (l as number) + (r as number);
          case "-": return (l as number) - (r as number);
          case "*": return (l as number) * (r as number);
          case "/": return (r as number) === 0 ? null : (l as number) / (r as number);
          case "<": return l < r;
          case "<=": return l <= r;
          case ">": return l > r;
          case ">=": return l >= r;
          case "=": return typeof l === "string" ? l.toLowerCase() === (r as string).toLowerCase() : l === r;
          case "!=": return typeof l === "string" ? l.toLowerCase() !== (r as string).toLowerCase() : l !== r;
        }
        return null;
      }
    }
  }

  private field(name: string): Value {
    const r = this.row;
    switch (name) {
      case "symbol": return r.symbol;
      case "sector": return r.sector ?? "";
      case "asset_class": return r.assetClass;
      case "close": return r.ltp;
      case "open": return r.open;
      case "high": return r.high;
      case "low": return r.low;
      case "prev_close": return r.prevClose;
      case "volume": return r.volume;
      case "change_pct": return r.prevClose ? (r.ltp / r.prevClose - 1) * 100 : null;
      case "gap_pct": return r.prevClose ? (r.open / r.prevClose - 1) * 100 : null;
    }
    return null;
  }

  private call(name: string, [n]: number[]): number | null {
    const c = this.closes;
    const bars = this.row.bars;
    const lastOf = (xs: (number | null)[]) => xs.at(-1) ?? null;
    switch (name) {
      case "abs": return Math.abs(n);
      case "sma": return c.length >= n ? c.slice(-n).reduce((a, b) => a + b, 0) / n : null;
      case "ema": return c.length >= n ? lastOf(ema(c, n)) : null;
      case "rsi": return lastOf(rsi(c, n));
      case "macd_hist": return lastOf(macd(c).hist);
      case "highest": return bars.length >= n ? Math.max(...bars.slice(-n).map((b) => b.high)) : null;
      case "lowest": return bars.length >= n ? Math.min(...bars.slice(-n).map((b) => b.low)) : null;
      case "ret": return c.length > n ? (c.at(-1)! / c[c.length - 1 - n] - 1) * 100 : null;
      case "avg_volume": return bars.length >= n ? bars.slice(-n).reduce((a, b) => a + b.volume, 0) / n : null;
      case "volatility": {
        if (c.length <= n) return null;
        const rets = c.slice(-n - 1).slice(1).map((v, i) => Math.log(v / c[c.length - n - 1 + i]));
        const m = rets.reduce((a, b) => a + b, 0) / rets.length;
        return Math.sqrt(rets.reduce((a, b) => a + (b - m) ** 2, 0) / (rets.length - 1)) * Math.sqrt(252) * 100;
      }
      case "atr": {
        if (bars.length <= n) return null;
        const tr = bars.slice(1).map((b, i) => Math.max(b.high - b.low, Math.abs(b.high - bars[i].close), Math.abs(b.low - bars[i].close)));
        let atr = tr.slice(0, n).reduce((a, b) => a + b, 0) / n;
        for (let i = n; i < tr.length; i++) atr = (atr * (n - 1) + tr[i]) / n; // Wilder smoothing
        return atr;
      }
    }
    return null;
  }
}

// ---------------------------------------------------------------- public API

export interface ScreenerMatch {
  symbol: string;
  /** Values of every function and numeric comparison operand in the query, for display. */
  values: Record<string, number | null>;
}

/** Source text of a node, for column headings. */
function label(n: Node): string {
  switch (n.kind) {
    case "num": return String(n.value);
    case "str": return JSON.stringify(n.value);
    case "field": return n.name;
    case "call": return `${n.name}(${n.args.map(label).join(", ")})`;
    case "unary": return n.op === "not" ? `not ${label(n.arg)}` : `-${label(n.arg)}`;
    case "binary": return `${label(n.left)} ${n.op} ${label(n.right)}`;
  }
}

/** A parsed and type-checked query, ready to run against many rows. */
export class CompiledQuery {
  readonly columns: { label: string; node: Node }[];

  private constructor(readonly source: string, readonly ast: Node) {
    // Show the numeric sides of every comparison (e.g. rsi(14), sma(200)), deduplicated.
    const cols = new Map<string, Node>();
    const visit = (n: Node) => {
      if (n.kind === "binary" && ["<", "<=", ">", ">=", "=", "!="].includes(n.op)) {
        for (const side of [n.left, n.right]) if (side.kind !== "num" && side.kind !== "str" && check(side) === "number") cols.set(label(side), side);
      } else if (n.kind === "binary") {
        visit(n.left);
        visit(n.right);
      } else if (n.kind === "unary") visit(n.arg);
    };
    visit(ast);
    this.columns = [...cols].map(([l, node]) => ({ label: l, node }));
  }

  static compile(source: string): CompiledQuery {
    if (!source.trim()) throw new QueryError("The query is empty", 0);
    if (source.length > 1_000) throw new QueryError("The query is too long", 1_000);
    const ast = new Parser(tokenize(source)).parse();
    if (check(ast) !== "boolean") throw new QueryError("A screen must be a condition, e.g. rsi(14) < 30", 0);
    return new CompiledQuery(source, ast);
  }

  matches(row: ScreenerRow): ScreenerMatch | null {
    const ev = new RowEvaluator(row);
    if (ev.eval(this.ast) !== true) return null;
    const values: Record<string, number | null> = {};
    for (const c of this.columns) values[c.label] = ev.eval(c.node) as number | null;
    return { symbol: row.symbol, values };
  }

  run(rows: readonly ScreenerRow[]): ScreenerMatch[] {
    const out: ScreenerMatch[] = [];
    for (const r of rows) {
      const m = this.matches(r);
      if (m) out.push(m);
    }
    return out;
  }
}

/** Ready-made screens shown as examples. */
export const EXAMPLE_SCREENS: { name: string; query: string }[] = [
  { name: "Pullback in an uptrend", query: "rsi(14) < 50 and close > sma(100)" },
  { name: "20-day breakout on volume", query: "close > highest(20) and volume > 1.5 * avg_volume(20)" },
  { name: "Above rising averages", query: "ema(20) > sma(50) and close > ema(20)" },
  { name: "Momentum leaders", query: "ret(20) > 5 and macd_hist() > 0" },
  { name: "Quiet banks", query: "sector = \"Banking\" and volatility(20) < 20" },
  { name: "Gap up today", query: "gap_pct > 1 and change_pct > 0" },
];
