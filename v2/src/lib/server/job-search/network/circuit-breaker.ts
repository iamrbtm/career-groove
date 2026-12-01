/**
 * Circuit breaker per domain for the job-search network layer.
 *
 * Tracks failures and open/half-closed/closed states. On enough failures,
 * trips to OPEN (rejects all requests) after a cooldown, then half-open
 * probes, and on success resets to CLOSED.
 */

export interface CircuitBreakerOptions {
  /** Failure threshold — trips to OPEN after this many failures. */
  failureThreshold: number;
  /** Cooldown in ms before transitioning to half-open. */
  cooldownMs: number;
  /** Probe timeout in ms. */
  probeTimeoutMs: number;
}

/** Circuit states. */
export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

interface CircuitStateInternal {
  state: CircuitState;
  failures: number;
  lastFailureAt: number;
  lastSuccessAt: number;
  nextProbeAt: number;
}

export class CircuitBreaker {
  private readonly options: CircuitBreakerOptions;
  private readonly circuits = new Map<string, CircuitStateInternal>();

  constructor(options: CircuitBreakerOptions) {
    this.options = options;
    // Seed all domains to CLOSED
    this.circuits.set("default", { state: "CLOSED", failures: 0, lastFailureAt: 0, lastSuccessAt: 0, nextProbeAt: 0 });
  }

  /** Get (or create) the circuit state for a domain. */
  private getState(domain: string): CircuitStateInternal {
    if (!this.circuits.has(domain)) {
      this.circuits.set(domain, { state: "CLOSED", failures: 0, lastFailureAt: 0, lastSuccessAt: 0, nextProbeAt: 0 });
    }
    return this.circuits.get(domain)!;
  }

  /** Record a successful request. */
  recordSuccess(domain: string): void {
    const state = this.getState(domain);
    state.state = "CLOSED";
    state.failures = 0;
    state.lastSuccessAt = Date.now();
    state.nextProbeAt = 0;
  }

  /** Record a failure. */
  recordFailure(domain: string): void {
    const state = this.getState(domain);
    state.failures += 1;
    state.lastFailureAt = Date.now();

    if (state.failures >= this.options.failureThreshold && state.state !== "OPEN") {
      state.state = "OPEN";
      state.nextProbeAt = Date.now() + this.options.cooldownMs;
    }
  }

  /** Check whether a request is permitted and update state accordingly. */
  checkAndRecord(domain: string): { allowed: boolean; state: CircuitState; shouldDelay?: number } {
    const state = this.getState(domain);

    if (state.state === "CLOSED") {
      state.failures = 0; // already reset
      return { allowed: true, state: state.state };
    }

    if (state.state === "OPEN") {
      if (Date.now() < state.nextProbeAt) {
        return { allowed: false, state: state.state };
      }
      // transition to half-open
      state.state = "HALF_OPEN";
    }

    if (state.state === "HALF_OPEN") {
      // probe succeeded — close
      state.state = "CLOSED";
      state.failures = 0;
      state.lastSuccessAt = Date.now();
      return { allowed: true, state: state.state };
    }

    return { allowed: false, state: state.state };
  }

  /** Convenience: record success or failure based on boolean. */
  route(domain: string, success: boolean): { allowed: boolean; state: CircuitState } {
    if (success) {
      this.recordSuccess(domain);
      return { allowed: true, state: "CLOSED" };
    }
    this.recordFailure(domain);
    return { allowed: false, state: this.getState(domain).state };
  }
}

export function createCircuitBreaker(options: CircuitBreakerOptions): CircuitBreaker {
  return new CircuitBreaker(options);
}