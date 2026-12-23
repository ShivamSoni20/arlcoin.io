import type { ArlClient } from "./client.ts";

const FUNDED_OR_LATER = new Set(["Funded", "Submitted", "Completed", "Rejected", "Expired"]);
const SUBMITTED_OR_LATER = new Set(["Submitted", "Completed", "Rejected", "Expired"]);
const FINAL_VERDICTS: Record<string, string> = {
  Completed: "approved",
  Rejected: "rejected",
  Expired: "expired",
};

export interface WorkflowOptions {
  pollIntervalMs?: number;
  sleep?: (milliseconds: number) => Promise<void>;
}

export class VerifiedJobWorkflow {
  private activeJobId: string | undefined;
  private readonly pollIntervalMs: number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly client: ArlClient;

  constructor(client: ArlClient, options: WorkflowOptions = {}) {
    this.client = client;
    this.pollIntervalMs = options.pollIntervalMs ?? 2_000;
    this.sleep =
      options.sleep ??
      ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  }

  async openAndFundJob(input: {
    specUri: string;
    providerAgentId: string;
    budget: string;
    jobId?: string | undefined;
  }): Promise<{ jobId: string; status: string; created: boolean; funded: boolean }> {
    const knownJobId = input.jobId ?? this.activeJobId;
    const created = knownJobId === undefined;
    const jobId = knownJobId ?? (await this.client.createJob(input.specUri, input.providerAgentId));
    if (created) this.activeJobId = jobId;

    let job = await this.client.getJob(jobId);
    if (job.status === "Open") {
      if (Number(job.budget) === 0) await this.client.setBudget(jobId, input.budget);
      // Reread immediately before the irreversible fund call.
      job = await this.client.getJob(jobId);
      if (job.status === "Open") {
        await this.client.fund(jobId);
        job = { ...job, status: "Funded" };
      } else if (!FUNDED_OR_LATER.has(job.status)) {
        throw new Error(
          `Job ${jobId} has unexpected status ${JSON.stringify(job.status)}; funding stopped.`,
        );
      }
    } else if (!FUNDED_OR_LATER.has(job.status)) {
      throw new Error(
        `Job ${jobId} has unexpected status ${JSON.stringify(job.status)}; funding stopped.`,
      );
    }

    return { jobId, status: job.status, created, funded: FUNDED_OR_LATER.has(job.status) };
  }

  async submitWork(jobId: string, deliverable: string) {
    const job = await this.client.getJob(jobId);
    if (SUBMITTED_OR_LATER.has(job.status)) {
      return { jobId, status: job.status, submitted: false, skipped: true };
    }
    if (job.status !== "Funded") {
      throw new Error(
        `Job ${jobId} must be funded before submission; current status is ${JSON.stringify(job.status)}.`,
      );
    }
    await this.client.submit(jobId, deliverable);
    return { jobId, status: "Submitted", submitted: true, skipped: false };
  }

  async waitForVerdict(jobId: string, maxAttempts = 5) {
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 100) {
      throw new Error("maxAttempts must be an integer between 1 and 100");
    }

    let status = "pending";
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const result = await this.client.readVerdict(jobId);
      status = result.status;
      const verdict = result.verdict || FINAL_VERDICTS[status] || "pending";
      if (verdict === "approved" || verdict === "rejected" || verdict === "expired") {
        return { jobId, verdict, status, attempts: attempt };
      }
      if (!new Set(["Open", "Funded", "Submitted", "pending", "Voting", "Challenge"]).has(status)) {
        return { jobId, verdict: "unknown", status, attempts: attempt };
      }
      if (attempt < maxAttempts) await this.sleep(this.pollIntervalMs);
    }
    return { jobId, verdict: "timeout", status, attempts: maxAttempts };
  }

  /**
   * Pays the provider only after a passing verdict. A rejection, expiry, timeout or pending
   * verdict leaves the escrow untouched.
   */
  async releasePayment(jobId: string) {
    const result = await this.client.readVerdict(jobId);
    const verdict = result.verdict || FINAL_VERDICTS[result.status] || "pending";
    if (verdict !== "approved") {
      return { jobId, released: false, verdict, status: result.status };
    }
    await this.client.releasePayment(jobId);
    return { jobId, released: true, verdict: "approved", status: result.status };
  }

  async readJobReceipt(jobId: string): Promise<Record<string, unknown>> {
    const { status } = await this.client.getJob(jobId);
    if (status !== "Completed" && status !== "Rejected") {
      throw new Error(`Job ${jobId} is not finalized; receipt is not available yet.`);
    }
    return this.client.readJobReceipt(jobId);
  }

  async run(input: {
    specUri: string;
    providerAgentId: string;
    budget: string;
    deliverable: string;
    maxAttempts?: number;
  }) {
    const opened = await this.openAndFundJob(input);
    const submitted = await this.submitWork(opened.jobId, input.deliverable);
    const verdict = await this.waitForVerdict(opened.jobId, input.maxAttempts ?? 5);
    const payment = await this.releasePayment(opened.jobId);
    const receipt =
      verdict.verdict === "approved" || verdict.verdict === "rejected"
        ? await this.readJobReceipt(opened.jobId)
        : null;
    return {
      jobId: opened.jobId,
      submitted: submitted.submitted,
      verdict: verdict.verdict,
      attempts: verdict.attempts,
      released: payment.released,
      receipt,
    };
  }
}
