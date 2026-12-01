/**
 * Notification templates and outbox delivery (Epic 15).
 *
 * Builds user-facing notification messages from run summaries and qualified
 * job digests. Supports grouped daily/tri-daily/weekly digests and single
 * qualified-job notifications. All templates are deterministic, no LLM.
 */

import type { QualificationAssessment } from "../contracts/assessment";
import type { SearchRun } from "../contracts/discovery";

export type NotificationKind =
  | "qualified-job"
  | "run-summary"
  | "daily-digest"
  | "weekly-digest"
  | "cost-alert"
  | "backlog-alert";

export type NotificationTemplate = {
  kind: NotificationKind;
  subject: string;
  body: string;
  /** Which run this belongs to, if any. */
  runCorrelationId?: string;
  /** Minimum threshold for run-summary to be worth sending. */
  minQualified: number;
};

/** Render a qualified-job notification. */
export function renderQualifiedJobNotification(input: {
  candidateName: string;
  jobTitle: string;
  company: string;
  fitScore: number;
  sourceUrl: string;
}): NotificationTemplate {
  return {
    kind: "qualified-job",
    subject: `Qualified opportunity: ${input.jobTitle} @ ${input.company}`,
    body: [
      `Hi ${input.candidateName},`,
      ``,
      `You have a qualified opportunity (${input.fitScore}% fit):`,
      `${input.jobTitle} at ${input.company}`,
      ``,
      `Source: ${input.sourceUrl}`,
      ``,
      `Open the opportunity in CareerGroove to view full requirements and import.`,
    ].join("\n"),
    runCorrelationId: undefined,
    minQualified: 1,
  };
}

/** Render a run summary notification. */
export function renderRunSummaryNotification(input: {
  candidateName: string;
  run: Pick<SearchRun, "label" | "status" | "candidatesDiscovered" | "candidatesQualified" | "candidatesImported" | "estimatedCostUsd" | "failureReason">;
}): NotificationTemplate {
  const { run } = input;
  const isError = run.status === "failed";
  const subject = isError
    ? `Job search run ${run.status}: ${run.label ?? "default"}`
    : `Job search run ${run.status}: ${run.label ?? "default"}`;
  const body = [
    `Hi ${input.candidateName},`,
    ``,
    `Job search run "${run.label ?? "default"}" finished with status ${run.status}.`,
    `Discovered: ${run.candidatesDiscovered}, Qualified: ${run.candidatesQualified}, Imported: ${run.candidatesImported}.`,
    `Estimated cost: $${run.estimatedCostUsd}.`,
    ...(run.failureReason ? [ `Failure: ${run.failureReason}` ] : []),
  ].join("\n");
  return {
    kind: "run-summary",
    subject,
    body,
    runCorrelationId: undefined,
    minQualified: run.candidatesQualified > 0 ? 1 : 0,
  };
}

/** Render a cost alert. */
export function renderCostAlert(input: {
  candidateName: string;
  runId: string;
  estimatedCostUsd: number;
  budgetUsd: number;
}): NotificationTemplate {
  return {
    kind: "cost-alert",
    subject: `Job search budget alert: $${input.estimatedCostUsd.toFixed(2)} of $${input.budgetUsd} budget used`,
    body: [
      `Hi ${input.candidateName},`,
      ``,
      `Job search run ${input.runId} estimated cost $${input.estimatedCostUsd.toFixed(2)} is approaching the monthly budget of $${input.budgetUsd}.`,
    ].join("\n"),
    runCorrelationId: input.runId,
    minQualified: 0,
  };
}

/** Outbox record for a pending notification. */
export type OutboxNotification = {
  notificationId: string;
  userId: string;
  kind: NotificationKind;
  template: NotificationTemplate;
  createdAt: string;
};

/** Notification outbox store (in-process). */
export class NotificationOutbox {
  private readonly queue: OutboxNotification[] = [];

  enqueue(notification: OutboxNotification): OutboxNotification {
    this.queue.push(notification);
    return notification;
  }

  pending(): OutboxNotification[] {
    return [...this.queue];
  }

  pendingCount(): number {
    return this.queue.length;
  }

  markSent(notificationId: string): void {
    const idx = this.queue.findIndex((n) => n.notificationId === notificationId);
    if (idx >= 0) {
      this.queue.splice(idx, 1);
    }
  }

  clear(): void {
    this.queue.length = 0;
  }
}

export function createNotificationOutbox(): NotificationOutbox {
  return new NotificationOutbox();
}

/** Render and enqueue a qualified-job notification for delivery. */
export function enqueueQualifiedJobNotification(
  outbox: NotificationOutbox,
  input: { userId: string; candidateName: string; jobTitle: string; company: string; fitScore: number; sourceUrl: string }
): OutboxNotification {
  const template = renderQualifiedJobNotification(input);
  const notification: OutboxNotification = {
    notificationId: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    userId: input.userId,
    kind: template.kind,
    template,
    createdAt: new Date().toISOString(),
  };
  return outbox.enqueue(notification);
}
