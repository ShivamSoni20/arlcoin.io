export interface JobView {
  jobId: string;
  status: string;
  budget: string;
}

export interface VerdictView {
  jobId: string;
  status: string;
  verdict: string;
}

/** Operations used by the workflow; the live adapter signs, while the fake never leaves memory. */
export interface ArlClient {
  createJob(specUri: string, providerAgentId: string): Promise<string>;
  getJob(jobId: string): Promise<JobView>;
  setBudget(jobId: string, budget: string): Promise<void>;
  fund(jobId: string): Promise<void>;
  submit(jobId: string, deliverable: string): Promise<void>;
  readVerdict(jobId: string): Promise<VerdictView>;
  releasePayment(jobId: string): Promise<void>;
  readJobReceipt(jobId: string): Promise<Record<string, unknown>>;
}
