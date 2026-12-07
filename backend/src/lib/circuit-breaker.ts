// Circuit breaker for calls to external services (model providers, market data).
//
//   closed     calls pass through; consecutive failures are counted
//   open       after `failureThreshold` failures in a row, calls fail fast with
//              CircuitOpenError for `resetTimeoutMs` instead of waiting on timeouts
//   half-open  after the cool-down, one trial call is let through: success closes
//              the circuit, failure opens it again
//
// State is per process on purpose: each worker discovers an outage on its own
// within a few calls, and there is no shared state to go wrong during the outage.

export type BreakerState = "closed" | "open" | "half-open";

export class CircuitOpenError extends Error {
  constructor(readonly breaker: string, readonly retryInMs: number) {
    super(`${breaker} is unavailable (circuit open after repeated failures); retrying in ${Math.ceil(retryInMs / 1000)} s.`);
    this.name = "CircuitOpenError";
  }
}

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  resetTimeoutMs?: number;
  /** Errors for which this returns false do not count as failures (e.g. a 400 caused by our input). */
  isFailure?: (err: unknown) => boolean;
  onStateChange?: (name: string, state: BreakerState) => void;
  now?: () => number;
}

export class CircuitBreaker {
  private _state: BreakerState = "closed";
  private failures = 0;
  private openedAt = 0;
  private trialInFlight = false;
  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;
  private readonly isFailure: (err: unknown) => boolean;
  private readonly onStateChange?: (name: string, state: BreakerState) => void;
  private readonly now: () => number;

  constructor(readonly name: string, opts: CircuitBreakerOptions = {}) {
    this.failureThreshold = opts.failureThreshold ?? 5;
    this.resetTimeoutMs = opts.resetTimeoutMs ?? 60_000;
    this.isFailure = opts.isFailure ?? (() => true);
    this.onStateChange = opts.onStateChange;
    this.now = opts.now ?? Date.now;
  }

  get state(): BreakerState {
    if (this._state === "open" && this.now() - this.openedAt >= this.resetTimeoutMs) this.transition("half-open");
    return this._state;
  }

  async exec<T>(fn: () => Promise<T>): Promise<T> {
    const state = this.state;
    if (state === "open" || (state === "half-open" && this.trialInFlight)) {
      throw new CircuitOpenError(this.name, Math.max(0, this.resetTimeoutMs - (this.now() - this.openedAt)));
    }
    const trial = state === "half-open";
    if (trial) this.trialInFlight = true;
    try {
      const out = await fn();
      this.failures = 0;
      if (this._state !== "closed") this.transition("closed");
      return out;
    } catch (e) {
      if (this.isFailure(e)) this.recordFailure(trial);
      throw e;
    } finally {
      if (trial) this.trialInFlight = false;
    }
  }

  private recordFailure(trial: boolean) {
    this.failures++;
    if (trial || this.failures >= this.failureThreshold) {
      this.openedAt = this.now();
      this.transition("open");
    }
  }

  private transition(next: BreakerState) {
    if (next === this._state) return;
    this._state = next;
    this.onStateChange?.(this.name, next);
  }
}
