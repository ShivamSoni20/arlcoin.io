import {
  approveCommittee,
  buildEscrowOffer,
  ESCROWS,
  finalizeJob,
  fundJob,
  getJob,
  openVerifiedJob,
  parseEscrowOffer,
  setBudget,
  submitDeliverable,
  toBytes32,
  waitForAcceptance,
  type JobClients,
} from "arl-protocol-sdk";
import {
  createPublicClient,
  createWalletClient,
  http,
  parseUnits,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base } from "viem/chains";

import type { ArlClient, JobView, VerdictView } from "./client.ts";

const VOTE_WINDOW = 3_600n;
const CHALLENGE_WINDOW = 86_400n;
const EXPIRES_IN = VOTE_WINDOW + 2n * CHALLENGE_WINDOW + 86_400n + 900n;

async function getJson(url: string): Promise<Record<string, unknown>> {
  const response = await fetch(url);
  const body: unknown = await response.json();
  if (!response.ok) {
    const message =
      typeof body === "object" && body && "error" in body ? body.error : response.statusText;
    throw new Error(`ARL API ${response.status}: ${String(message)}`);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new Error("ARL API returned an invalid JSON object");
  }
  return body as Record<string, unknown>;
}

function verdictFromApi(result: Record<string, unknown>): { status: string; verdict: string } {
  const committeeVerdict = result.verdict;
  const phaseName =
    typeof committeeVerdict === "object" &&
    committeeVerdict !== null &&
    "phaseName" in committeeVerdict &&
    typeof committeeVerdict.phaseName === "string"
      ? committeeVerdict.phaseName
      : undefined;
  const providerApproved =
    typeof committeeVerdict === "object" &&
    committeeVerdict !== null &&
    "providerApproved" in committeeVerdict &&
    typeof committeeVerdict.providerApproved === "boolean"
      ? committeeVerdict.providerApproved
      : undefined;
  const status = typeof result.status === "string" ? result.status : "unknown";
  if (phaseName === "Approved" || status === "Completed") {
    return { status, verdict: "approved" };
  }
  if (phaseName === "Rejected" || status === "Rejected") {
    return { status, verdict: "rejected" };
  }
  if (phaseName === "Failed" || status === "Expired") {
    return { status, verdict: "expired" };
  }
  if ((phaseName === "Finalized" || phaseName === "Released") && providerApproved !== undefined) {
    return { status, verdict: providerApproved ? "approved" : "rejected" };
  }
  return { status, verdict: "pending" };
}

/** Live Base adapter for committee-verified jobs with separate client and provider wallets. */
export class SdkArlClient implements ArlClient {
  private readonly clients: JobClients;
  private readonly providerClients: JobClients;
  private readonly publicClient: JobClients["publicClient"];
  private readonly provider: Address;
  private readonly api: string;

  constructor({
    clientPrivateKey,
    providerPrivateKey,
    specHash,
    committee,
    threshold,
    rpcUrl = "https://mainnet.base.org",
    api = "https://arlcoin.io/api/v1",
    acceptanceTimeoutMs = 30 * 60_000,
  }: {
    clientPrivateKey: Hex;
    providerPrivateKey: Hex;
    specHash: Hex;
    committee: readonly Address[];
    threshold: number;
    rpcUrl?: string;
    api?: string;
    acceptanceTimeoutMs?: number;
  }) {
    const clientAccount = privateKeyToAccount(clientPrivateKey);
    const providerAccount = privateKeyToAccount(providerPrivateKey);
    if (clientAccount.address.toLowerCase() === providerAccount.address.toLowerCase()) {
      throw new Error("The client and provider must use different wallets.");
    }

    const transport = http(rpcUrl);
    // npm can install a second copy of the pinned viem under arl-protocol-sdk; bridge its client type here.
    this.publicClient = createPublicClient({
      chain: base,
      transport,
    }) as unknown as JobClients["publicClient"];
    this.clients = {
      publicClient: this.publicClient,
      walletClient: createWalletClient({ account: clientAccount, chain: base, transport }),
    };
    this.providerClients = {
      publicClient: this.publicClient,
      walletClient: createWalletClient({ account: providerAccount, chain: base, transport }),
    };
    this.provider = providerAccount.address;
    this.api = api.replace(/\/$/, "");
    this.specHash = specHash;
    this.committee = committee;
    this.threshold = threshold;
    this.acceptanceTimeoutMs = acceptanceTimeoutMs;
  }

  private readonly specHash: Hex;
  private readonly committee: readonly Address[];
  private readonly threshold: number;
  private readonly acceptanceTimeoutMs: number;

  async createJob(specUri: string, providerAgentId: string): Promise<string> {
    const opened = await openVerifiedJob(this.clients, {
      provider: this.provider,
      specUri,
      specHash: this.specHash,
      committee: this.committee,
      threshold: this.threshold,
      providerAgentId: BigInt(providerAgentId),
      voteWindow: VOTE_WINDOW,
      challengeWindow: CHALLENGE_WINDOW,
      expiresIn: EXPIRES_IN,
    });
    return opened.jobId.toString();
  }

  async getJob(jobId: string): Promise<JobView> {
    const job = await getJob(this.publicClient, "ARL", BigInt(jobId));
    return { jobId: job.jobId, status: job.status, budget: job.budget };
  }

  async setBudget(jobId: string, budget: string): Promise<void> {
    await setBudget(this.clients, ESCROWS.ARL, BigInt(jobId), budget);
  }

  async fund(jobId: string): Promise<void> {
    await fundJob(this.clients, ESCROWS.ARL, BigInt(jobId));
  }

  async submit(jobId: string, deliverable: string): Promise<void> {
    const job = await getJob(this.publicClient, "ARL", BigInt(jobId));
    const offer = parseEscrowOffer(
      buildEscrowOffer({
        chainId: base.id,
        provider: this.provider,
        specUri: job.description,
        specHash: this.specHash,
        budget: parseUnits(job.budget, 18),
        committee: this.committee,
        threshold: this.threshold,
        voteWindow: VOTE_WINDOW,
        challengeWindow: CHALLENGE_WINDOW,
        expiresIn: EXPIRES_IN,
      }),
    );
    const clients = this.providerClients;
    await approveCommittee(clients, offer, BigInt(jobId));
    await waitForAcceptance(this.publicClient, offer, BigInt(jobId), {
      timeoutMs: this.acceptanceTimeoutMs,
      pollMs: 15_000,
    });
    await submitDeliverable(clients, offer, BigInt(jobId), toBytes32(deliverable));
  }

  async readVerdict(jobId: string): Promise<VerdictView> {
    const result = await getJson(`${this.api}/jobs/ARL/${encodeURIComponent(jobId)}`);
    const { status, verdict } = verdictFromApi(result);
    return { jobId, status, verdict };
  }

  async releasePayment(jobId: string): Promise<void> {
    const current = await this.readVerdict(jobId);
    if (current.verdict !== "approved") {
      throw new Error(`Job ${jobId} payment is released only after an approved verdict`);
    }
    const job = await this.getJob(jobId);
    if (job.status === "Completed") return;
    await finalizeJob(this.clients, BigInt(jobId));
  }

  async readJobReceipt(jobId: string): Promise<Record<string, unknown>> {
    const result = await getJson(`${this.api}/jobs/ARL/${encodeURIComponent(jobId)}/receipt`);
    if (typeof result.receipt !== "object" || result.receipt === null) {
      throw new Error(`Job ${jobId} has no finalized receipt yet`);
    }
    return result;
  }
}
