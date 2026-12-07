import { test } from "node:test";
import assert from "node:assert/strict";
import { CompiledQuery, EXAMPLE_SCREENS, QueryError, tokenize, type ScreenerRow } from "../src/screener";

const row = (o: Partial<ScreenerRow> & { closes?: number[] } = {}): ScreenerRow => {
  const closes = o.closes ?? Array.from({ length: 250 }, (_, i) => 100 + i * 0.2);
  return {
    symbol: "ABC",
    sector: "Banking",
    assetClass: "equity",
    ltp: closes.at(-1)! + 3,
    open: closes.at(-1)!,
    high: closes.at(-1)! + 2,
    low: closes.at(-1)! - 1,
    prevClose: closes.at(-1)!,
    volume: 2_000_000,
    bars: closes.map((c) => ({ close: c, high: c + 1, low: c - 1, volume: 1_000_000 })),
    ...o,
  };
};
const q = (s: string) => CompiledQuery.compile(s);
const matches = (s: string, r = row()) => q(s).matches(r) !== null;

test("tokenizer handles numbers, strings, operators and case", () => {
  assert.deepEqual(
    tokenize('RSI(14) <= 30.5 and Sector = "IT"').map((t) => `${t.type}:${t.value}`),
    ["ident:rsi", "lparen:(", "num:14", "rparen:)", "op:<=", "num:30.5", "ident:and", "ident:sector", "op:=", "str:IT", "eof:"],
  );
});

test("operator precedence: and binds tighter than or, * tighter than +", () => {
  assert.equal(q("close > 1 or close < 0 and close < 0").ast.kind === "binary" && (q("close > 1 or close < 0 and close < 0").ast as { op: string }).op, "or");
  assert.equal(matches("2 + 3 * 4 = 14"), true);
  assert.equal(matches("(2 + 3) * 4 = 20"), true);
  assert.equal(matches("-2 * -3 = 6"), true);
  assert.equal(matches("not close < 0 and not (volume < 1)"), true);
});

test("fields, functions and string comparison evaluate on the row", () => {
  assert.equal(matches('sector = "banking"'), true); // case-insensitive text
  assert.equal(matches("close > sma(50) and ema(20) > ema(50)"), true); // steady uptrend
  assert.equal(matches("volume > 1.5 * avg_volume(20)"), true);
  assert.equal(matches("close > highest(20)"), true);
  assert.equal(matches("rsi(14) > 70"), true);
  assert.equal(matches("change_pct > 0 and abs(-2) = 2"), true);
});

test("insufficient history makes a condition false instead of failing", () => {
  const short = row({ closes: [100, 101, 102] });
  assert.equal(matches("sma(200) > 0", short), false);
  assert.equal(matches("not (sma(200) > 0)", short), false); // unknown stays unknown
});

test("results include the values behind each comparison", () => {
  const m = q("rsi(14) > 50 and close > sma(10)").matches(row())!;
  assert.deepEqual(Object.keys(m.values), ["rsi(14)", "close", "sma(10)"]);
  assert.ok(m.values["rsi(14)"]! > 50);
});

test("errors point at the offending column", () => {
  const err = (s: string) => {
    try {
      q(s);
    } catch (e) {
      assert.ok(e instanceof QueryError);
      return e.message;
    }
    assert.fail(`no error for ${s}`);
  };
  assert.match(err("rsi(14) < "), /ended unexpectedly \(at column 11\)/);
  assert.match(err("foo > 1"), /Unknown field "foo" \(at column 1\)/);
  assert.match(err("rsi > 30"), /Did you mean rsi\(…\)\?/);
  assert.match(err("sma() > 1"), /takes 1 argument/);
  assert.match(err("sma(2.5) > 1"), /whole number/);
  assert.match(err('close > "IT"'), /Can't compare a number with a string/);
  assert.match(err("close + 1"), /must be a condition/);
  assert.match(err("close > 1 and 5"), /"and" joins conditions/);
  assert.match(err("(close > 1"), /Expected "\)"/);
  assert.match(err("close # 1"), /Unexpected character "#" \(at column 7\)/);
});

test("every example screen compiles", () => {
  for (const s of EXAMPLE_SCREENS) assert.doesNotThrow(() => q(s.query), s.name);
});
