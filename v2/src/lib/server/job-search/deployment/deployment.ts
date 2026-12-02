/**
 * Deployment scripts and migration helpers (Epic 17).
 *
 * Provides production readiness tooling: Docker Compose configuration,
 * environment validation, deployment health checks, and idempotent
 * migration checklists. All scripts are deterministic and require no
 * LLM — arithmetic and config-only only.
 */

import type { HealthCheckResult } from "../monitoring/health";

export type DeploymentStatus = "ready" | "initializing" | "error";

export type DockerServiceConfig = {
  image?: string;
  environment: Record<string, string>;
  ports?: number[];
  volumes?: string[];
  depends_on?: string[];
  build?: string;
  command?: string;
};

export type DockerComposeConfig = {
  services: Record<string, DockerServiceConfig>;
  networks?: string[];
};

/** Validate environment variables for production deployment. */
export function validateEnvVars(): { valid: boolean; missing: string[]; errors: string[] } {
  const missing: string[] = [];
  const errors: string[] = [];

  const required = [
    "BRAVE_SEARCH_API_KEY",
    "DATABASE_URL",
    "REDIS_HOST",
    "REDIS_PORT",
    "ENCRYPTION_KEY",
  ];

  for (const varName of required) {
    if (!process.env[varName]) {
      missing.push(varName);
    }
  }

  if (process.env.BRAVE_SEARCH_API_KEY && process.env.BRAVE_SEARCH_API_KEY.length < 20) {
    errors.push("BRAVE_SEARCH_API_KEY should be at least 20 characters");
  }

  if (process.env.ENCRYPTION_KEY && process.env.ENCRYPTION_KEY.length < 32) {
    errors.push("ENCRYPTION_KEY should be at least 32 characters for scrypt");
  }

  return { valid: missing.length === 0 && errors.length === 0, missing, errors };
}

/** Production Docker Compose configuration. */
export function dockerComposeConfig(): DockerComposeConfig {
  return {
    services: {
      app: {
        build: ".",
        environment: {
          NODE_ENV: "production",
          BRAVE_SEARCH_API_KEY: process.env.BRAVE_SEARCH_API_KEY ?? "",
          DATABASE_URL: process.env.DATABASE_URL ?? "",
          REDIS_HOST: process.env.REDIS_HOST ?? "redis",
          REDIS_PORT: process.env.REDIS_PORT ?? "6379",
          AUTH_SECRET: process.env.AUTH_SECRET ?? "default-secret-change-me",
          ENCRYPTION_KEY: process.env.ENCRYPTION_KEY ?? "",
        },
        ports: [3000],
        depends_on: ["redis", "worker"],
      },
      redis: {
        image: "redis:7-alpine",
        ports: [6379],
        environment: { REDIS_PASSWORD: "" },
      },
      worker: {
        image: ".",
        command: "bun run start:worker",
        environment: {
          NODE_ENV: "production",
          BRAVE_SEARCH_API_KEY: process.env.BRAVE_SEARCH_API_KEY ?? "",
          DATABASE_URL: process.env.DATABASE_URL ?? "",
          REDIS_HOST: process.env.REDIS_HOST ?? "redis",
          REDIS_PORT: process.env.REDIS_PORT ?? "6379",
          AUTH_SECRET: process.env.AUTH_SECRET ?? "default-secret-change-me",
          ENCRYPTION_KEY: process.env.ENCRYPTION_KEY ?? "",
        },
        depends_on: ["redis", "app"],
      },
    },
    networks: ["default"],
  };
}

/** Health-check aggregation endpoint for deployment orchestrator. */
export async function deploymentHealthCheck(): Promise<{
  status: DeploymentStatus;
  checks: HealthCheckResult[];
  envValidation: { valid: boolean; missing: string[]; errors: string[] };
}> {
  const envValidation = validateEnvVars();
  const checks: HealthCheckResult[] = [];

  if (!envValidation.valid) {
    checks.push({
      check: "environment",
      status: "unhealthy",
      message: `Missing env vars: ${envValidation.missing.join(", ")}`,
      value: 1,
      threshold: 0,
    });
  } else {
    checks.push({ check: "environment", status: "healthy", message: "All required environment variables present" });
  }

  const providerChecks: HealthCheckResult[] = [
    { check: "providers", status: "healthy", message: "Provider health check not run in health-check-only mode" },
  ];
  checks.push(...providerChecks);

  const overall = checks.some((c) => c.status === "unhealthy")
    ? "error"
    : checks.some((c) => c.status === "degraded")
      ? "initializing"
      : "ready";

  return { status: overall, checks, envValidation };
}

/** Migration checklist — idempotent steps for production upgrade. */
export function migrationChecklist(): ReadonlyArray<{
  step: string;
  description: string;
  idempotent: boolean;
}> {
  return [
    { step: "db-migration-run", description: "Run db/schema.sql against production DB", idempotent: true },
    { step: "redis-reconcile", description: "Reconcile Redis keys against DB state", idempotent: false },
    { step: "worker-restart", description: "Restart BullMQ workers to pick up new code", idempotent: false },
    { step: "env-validation", description: "Run validateEnvVars() and confirm no missing vars", idempotent: true },
    { step: "index-verify", description: "Verify all DB indexes exist and are functional", idempotent: true },
    { step: "worker-warmup", description: "Enqueue a test orchestration run to verify worker startup", idempotent: false },
  ];
}