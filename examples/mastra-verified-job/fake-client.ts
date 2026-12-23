import type { ArlClient, JobView, VerdictView } from "./client.ts";

/** Deterministic in-memory client for the offline demo and tests. */
export class FakeArlClient implements ArlClient {
  readonly providerAddress = "0x1111111111111111111111111111111111111111";
  readonly calls: Array<[string, ...unknown[]]> = [];
  readonly jobs = new Map<string, JobView>();
  readonly verdicts: string[] = [];
  readonly releasedJobs = new Set<string>();
  readonly receipt: Record<string, unknown> = {
    receipt: { jobId: "701", approved: true, voteHash: `0x${"ab".repeat(32)}` },
    schemaUid: `0x${"cd".repeat(32)}`,
    block: "123456",
  };
  nextJobId = 701;
  createCalls = 0;
  fundCalls = 0;
  submitCalls = 0;
  releaseCalls = 0;

  createJob(specUri: string, providerAgentId: string): Promise<string> {
    this.calls.push(["createJob", specUri, providerAgentId]);
    this.createCalls += 1;
    const id = String(this.nextJobId++);
    this.jobs.set(id, { jobId: id, status: "Open", budget: "0" });
    return Promise.resolve(id);
  }

  getJob(jobId: string): Promise<JobView> {
    this.calls.push(["getJob", jobId]);
    const job = this.jobs.get(jobId) ?? { jobId, status: "Open", budget: "0" };
    this.jobs.set(jobId, job);
    return Promise.resolve({ ...job });
  }

  setBudget(jobId: string, budget: string): Promise<void> {
    this.calls.push(["setBudget", jobId, budget]);
    const job = this.jobs.get(jobId);
    if (!job) throw new Error(`unknown job ${jobId}`);
    job.budget = budget;
    return Promise.resolve();
  }

  fund(jobId: string): Promise<void> {
    this.calls.push(["fund", jobId]);
    this.fundCalls += 1;
    const job = this.jobs.get(jobId);
    if (!job) throw new Error(`unknown job ${jobId}`);
    job.status = "Funded";
    return Promise.resolve();
  }

  submit(jobId: string, deliverable: string): Promise<void> {
    this.calls.push(["submit", jobId, deliverable]);
    this.submitCalls += 1;
    const job = this.jobs.get(jobId);
    if (!job) throw new Error(`unknown job ${jobId}`);
    job.status = "Submitted";
    return Promise.resolve();
  }

  readVerdict(jobId: string): Promise<VerdictView> {
    this.calls.push(["readVerdict", jobId]);
    const status = this.verdicts.shift() ?? this.jobs.get(jobId)?.status ?? "Submitted";
    const job = this.jobs.get(jobId);
    if (job && ["Completed", "Rejected", "Expired"].includes(status)) job.status = status;
    const verdict =
      { Completed: "approved", Rejected: "rejected", Expired: "expired" }[status] ?? "pending";
    return Promise.resolve({ jobId, status, verdict });
  }

  releasePayment(jobId: string): Promise<void> {
    this.calls.push(["releasePayment", jobId]);
    this.releaseCalls += 1;
    const job = this.jobs.get(jobId);
    if (!job) throw new Error(`unknown job ${jobId}`);
    if (job.status !== "Completed") {
      throw new Error(`Job ${jobId} payment can be released only after an approved verdict`);
    }
    this.releasedJobs.add(jobId);
    return Promise.resolve();
  }

  readJobReceipt(jobId: string): Promise<Record<string, unknown>> {
    this.calls.push(["readJobReceipt", jobId]);
    return Promise.resolve(this.receipt);
  }
}

export function fakeAgentApi(): typeof fetch {
  return (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    if (url.endsWith("/agents/1221687")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            agentId: "1221687",
            registered: true,
            record: { approved: 3, rejected: 0, expired: 0 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    }
    return Promise.resolve(new Response(JSON.stringify({ error: "not found" }), { status: 404 }));
  };
}
