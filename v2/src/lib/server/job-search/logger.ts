/**
 * Structured logging + correlation IDs for the job-search pipeline.
 *
 * Every log line is JSON with a fixed schema: level, ts, msg, plus optional
 * fields (runId, correlationId, providerId, attempt, state, costMs). Workers
 * and route handlers create loggers bound to their correlation context so a
 * whole run can be traced across retries and providers.
 */

import type { JobState } from "./contracts/state";

export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogContext = {
  runId?: string | null;
  correlationId?: string | null;
  providerId?: string;
  /** Current pipeline phase. */
  phase?: string;
  /** Current posting identity if scoped. */
  providerJobId?: string;
  jobState?: JobState;
  /** Attempt number (1-based) when retried. */
  attempt?: number;
  /** Duration in ms of the operation being logged. */
  durationMs?: number;
  /** Estimated USD cost of this operation. */
  estimatedCostUsd?: number;
  /** Arbitrary additional structured fields. */
  [key: string]: unknown;
};

export interface Logger {
  debug(msg: string, context?: LogContext): void;
  info(msg: string, context?: LogContext): void;
  warn(msg: string, context?: LogContext): void;
  error(msg: string, context?: LogContext): void;
  /** Returns a child logger with merged context fields. */
  child(context: LogContext): Logger;
}

/** Minimal structured logger writing JSON to console. */
export class ConsoleLogger implements Logger {
  constructor(private readonly baseContext: LogContext = {}) {}

  private emit(level: LogLevel, msg: string, context: LogContext = {}): void {
    const entry: Record<string, unknown> = {
      level,
      ts: new Date().toISOString(),
      msg,
      ...this.baseContext,
      ...context,
    };
    // Remove undefined values so they don't pollute output.
    for (const key of Object.keys(entry)) {
      if (entry[key] === undefined) delete entry[key];
    }
    const line = JSON.stringify(entry);
    switch (level) {
      case "debug":
      case "info":
        console.log(line);
        break;
      case "warn":
        console.warn(line);
        break;
      case "error":
        console.error(line);
        break;
    }
  }

  debug(msg: string, context?: LogContext): void {
    this.emit("debug", msg, context);
  }
  info(msg: string, context?: LogContext): void {
    this.emit("info", msg, context);
  }
  warn(msg: string, context?: LogContext): void {
    this.emit("warn", msg, context);
  }
  error(msg: string, context?: LogContext): void {
    this.emit("error", msg, context);
  }
  child(context: LogContext): Logger {
    return new ConsoleLogger({ ...this.baseContext, ...context });
  }
}

/** A no-op logger for disabled runs / tests that don't care about output. */
export class NoOpLogger implements Logger {
  debug(msg: string, context?: LogContext): void {}
  info(msg: string, context?: LogContext): void {}
  warn(msg: string, context?: LogContext): void {}
  error(msg: string, context?: LogContext): void {}
  child(context: LogContext): Logger {
    return new NoOpLogger();
  }
}

import { randomUUID } from "node:crypto";

/** Generate a UUID-v4 correlation ID for tracing runs. */
export function generateCorrelationId(): string {
  return randomUUID();
}

/** The run-scoped logger bound to a correlation ID. */
export class RunLogger implements Logger {
  constructor(
    private readonly logger: Logger,
    public readonly correlationId: string,
    public readonly runId: string | null
  ) {}

  child(context: LogContext): Logger {
    return this.logger.child({
      ...context,
      correlationId: this.correlationId,
      runId: this.runId,
    });
  }

  private wrap(context?: LogContext): LogContext {
    return { correlationId: this.correlationId, runId: this.runId, ...context };
  }

  debug(msg: string, context?: LogContext): void {
    this.logger.debug(msg, this.wrap(context));
  }
  info(msg: string, context?: LogContext): void {
    this.logger.info(msg, this.wrap(context));
  }
  warn(msg: string, context?: LogContext): void {
    this.logger.warn(msg, this.wrap(context));
  }
  error(msg: string, context?: LogContext): void {
    this.logger.error(msg, this.wrap(context));
  }
}