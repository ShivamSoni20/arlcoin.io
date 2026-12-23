// The ARL tools an agent can call. Checks are pure (@arl/protocol); reads go to a Base RPC at one
// block, which every answer names so it can be re-checked; transactions are prepared unsigned for
// the user's own wallet. No tool signs, sends or asks for a key.

import {
  createPublicClient,
  fallback,
  getAddress,
  http,
  isAddress,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { arbitrum, bsc, celo, mainnet, optimism, polygon } from "viem/chains";

import {
  BASE_MAINNET_TASK_DEPLOYMENTS,
  OTHER_CHAIN_TASK_DEPLOYMENTS,
  BUILTIN_POLICIES,
  checkEvidence,
  checkTaskAgainstPolicy,
  decideVerdict,
  builtinPolicy,
  committedSpecHash,
  fundingTransactions,
  parsePolicy,
  parseTask,
  policyHash,
  prepareTask,
  taskHash,
  type EvidenceV2,
  type Policy,
  type TaskDeployment,
  type Token,
} from "../../protocol/src/index.ts";
import { getAgentScore, getAgentsByWallet, getTrustGraph } from "../../sdk/src/agentScore.ts";
import { FIRST_PARTY_CLIENTS, markFirstParty } from "../../sdk/src/firstParty.ts";
import { getJobAudit } from "../../sdk/src/audit.ts";
import { getAgentPassport, readAgentIdentity } from "../../sdk/src/passport.ts";
import { getJobReceipt } from "../../sdk/src/receipt.ts";
import { getValidators } from "../../sdk/src/validators.ts";
import { handoverProofTool } from "./handoverProof.ts";
import { orderProofTool } from "./orderProof.ts";
import { partnerTools } from "./partnerChecks.ts";
import { payeeTool } from "./payee.ts";
import { mppPaymentTool, x402PaymentTool } from "./paymentGuard.ts";
import type { Tool } from "./server.ts";
import type { RefsCall } from "./gitRef.ts";
import { verificationTools, type QueueCall } from "./verify.ts";

/** The chain reads the tools need (a viem PublicClient satisfies it). */
export interface ChainReader {
  getChainId(): Promise<number>;
  /** The block at `blockNumber`, or the latest block when called without arguments. */
  getBlock(args?: { blockNumber: bigint }): Promise<{ number: bigint; timestamp: bigint }>;
  readContract(args: {
    address: Address;
    abi: readonly unknown[];
    functionName: string;
    args?: readonly unknown[];
    blockNumber?: bigint;
  }): Promise<unknown>;
}

export interface ToolOptions {
  chain: ChainReader;
  /** Escrow and evaluator per token; Base Mainnet by default. */
  deployments?: Record<Token, TaskDeployment>;
  /** Earlier evaluators per token, whose verdicts the verification tools still read. */
  retired?: Record<Token, readonly Address[]>;
  /**
   * A client for wide log reads (the agent score). Defaults to `chain`; a server whose `chain`
   * falls back across endpoints with small getLogs limits passes one endpoint that accepts
   * 50,000-block ranges, so a score stays within a few requests.
   */
  logReader?: PublicClient;
  /**
   * True when `logReader` stores finished log scans and splits wide ranges itself
   * (`cachedLogsProvider`): the history is then asked for in one request.
   */
  wholeRangeLogs?: boolean;
  /**
   * How the verification tools reach the request queue (verify.ts). Over https at
   * arlcoin.io/api/v1 by default; the hosted server passes the queue it runs itself.
   */
  queue?: QueueCall;
  /** How a repository's branches and tags are read; over https by default. */
  refs?: RefsCall;
  /**
   * Readers for the other chains the ERC-8004 IdentityRegistry lives on, by name. Public RPCs
   * by default; tests pass their own.
   */
  otherChains?: Partial<Record<OtherChain, PublicClient>>;
  /** Readers for the chains with a USDC escrow besides Base, by name. Public RPCs by default. */
  jobChains?: Partial<Record<JobChain, PublicClient>>;
  /**
   * Fetch and API base for both pre-payment tools. Default: global fetch and
   * https://arlcoin.io/api/v1. Tests pass their own so the tool never calls the live API.
   */
  fetch?: typeof fetch;
  apiBase?: string;
}

/** Chains besides Base whose ERC-8004 agents the API can look up. */
export const OTHER_CHAINS = {
  ethereum: {
    chainId: 1,
    chain: mainnet,
    rpcs: [
      "https://ethereum-rpc.publicnode.com",
      "https://eth.drpc.org",
      "https://cloudflare-eth.com",
    ],
  },
  bnb: {
    chainId: 56,
    chain: bsc,
    rpcs: [
      "https://bsc-dataseed.bnbchain.org",
      "https://bsc-rpc.publicnode.com",
      "https://bsc.drpc.org",
    ],
  },
} as const;
export type OtherChain = keyof typeof OTHER_CHAINS;

/** Chains besides Base with an ARL escrow paid in USDC (docs/celo-bnb.md). */
export const JOB_CHAINS = {
  celo: { chain: celo, rpcs: ["https://forno.celo.org", "https://celo-rpc.publicnode.com"] },
  bnb: {
    chain: bsc,
    rpcs: ["https://bsc-dataseed.bnbchain.org", "https://bsc-rpc.publicnode.com"],
  },
  arbitrum: {
    chain: arbitrum,
    rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum-one-rpc.publicnode.com"],
  },
  optimism: {
    chain: optimism,
    rpcs: ["https://mainnet.optimism.io", "https://optimism-rpc.publicnode.com"],
  },
  polygon: {
    chain: polygon,
    rpcs: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org"],
  },
  ethereum: {
    chain: mainnet,
    rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"],
  },
} as const;
export type JobChain = keyof typeof JOB_CHAINS;

function jobChainReader(opts: ToolOptions, name: JobChain): PublicClient {
  const given = opts.jobChains?.[name];
  if (given) return given;
  const c = JOB_CHAINS[name];
  // Celo brings its own transaction formatters; only reads are made, so the plain type is enough.
  return createPublicClient({
    chain: c.chain,
    transport: fallback(c.rpcs.map((url) => http(url, { timeout: 4000, retryCount: 0 }))),
  }) as unknown as PublicClient;
}

function otherChainReader(opts: ToolOptions, name: OtherChain): PublicClient {
  const given = opts.otherChains?.[name];
  if (given) return given;
  const c = OTHER_CHAINS[name];
  return createPublicClient({
    chain: c.chain,
    transport: fallback(c.rpcs.map((url) => http(url, { timeout: 4000, retryCount: 0 }))),
  });
}

const stakeAbi = parseAbi([
  "function stakeOf(address) view returns (uint256)",
  "function lockedOf(address) view returns (uint256)",
]);

const readAbi = parseAbi([
  "struct Job { uint256 id; address client; address provider; address evaluator; string description; uint256 budget; uint256 expiredAt; uint8 status; address hook; }",
  "function getJob(uint256 jobId) view returns (Job)",
  "struct Config { uint8 tier; uint8 threshold; uint64 voteWindow; uint64 challengeWindow; uint96 bond; uint256 providerAgentId; bytes32 specHash; address[] committee; }",
  "function getConfig(uint256 jobId) view returns (Config)",
  "struct Verdict { uint8 phase; bool providerApproved; uint8 approvals; uint8 rejections; uint8 topApprovals; uint64 voteEnds; uint64 challengeEnds; address challenger; uint256 bond; bytes32 deliverable; bytes32 voteHash; }",
  "function getVerdict(uint256 jobId) view returns (Verdict)",
  "function outcomesOf(uint256 agentId) view returns (uint64 approved, uint64 rejected)",
]);

const JOB_STATUS = ["Open", "Funded", "Submitted", "Completed", "Rejected", "Expired"] as const;
const PHASES = [
  "None",
  "Configured",
  "Approved",
  "Rejected",
  "Disputed",
  "Finalized",
  "Released",
  "Failed",
] as const;

export class ToolInputError extends Error {
  override name = "ToolInputError";
}

function address(v: unknown, what: string): Address {
  if (typeof v !== "string" || !isAddress(v, { strict: false })) {
    throw new ToolInputError(`${what} must be an address`);
  }
  return getAddress(v);
}

function addresses(v: unknown, what: string): Address[] {
  if (!Array.isArray(v)) throw new ToolInputError(`${what} must be an array of addresses`);
  return v.map((a, i) => address(a, `${what}[${String(i)}]`));
}

const MAX_UINT256 = (1n << 256n) - 1n;

function jobId(v: unknown): bigint {
  const s = typeof v === "number" && Number.isSafeInteger(v) ? String(v) : v;
  if (typeof s !== "string" || !/^[0-9]{1,78}$/.test(s)) {
    throw new ToolInputError("jobId must be a non-negative integer (a decimal string is safest)");
  }
  const n = BigInt(s);
  if (n > MAX_UINT256) throw new ToolInputError("jobId exceeds uint256");
  return n;
}

function agentId(v: unknown): bigint {
  const s = typeof v === "number" && Number.isSafeInteger(v) ? String(v) : v;
  if (typeof s !== "string" || !/^[0-9]{1,78}$/.test(s)) {
    throw new ToolInputError("agentId must be a non-negative integer (a decimal string is safest)");
  }
  const n = BigInt(s);
  if (n > MAX_UINT256) throw new ToolInputError("agentId exceeds uint256");
  return n;
}

function token(v: unknown): Token {
  if (v !== "ARL" && v !== "USDC") throw new ToolInputError('token must be "ARL" or "USDC"');
  return v;
}

function text(v: unknown, what: string): string {
  if (typeof v !== "string" || v === "") throw new ToolInputError(`${what} must be a string`);
  return v;
}

function optionalPolicy(v: unknown): Policy | undefined {
  return v === undefined ? undefined : parsePolicy(v);
}

const TASK = {
  type: "object",
  description:
    "An arl-task/1 document (spec/arl-task/v0.1.0 in github.com/armanalabsai/arlcoin.io)",
};
const POLICY = {
  type: "object",
  description: "The arl-policy/1 document the task names; omit for a built-in policy",
};
const ADDRESS = { type: "string", pattern: "^0x[0-9a-fA-F]{40}$" };
const JOB_ID = { type: "string", pattern: "^[0-9]+$", description: "Job id, decimal" };
const AGENT_ID = {
  type: "string",
  pattern: "^[0-9]+$",
  description: "ERC-8004 agent id, decimal",
};
const TOKEN = { type: "string", enum: ["ARL", "USDC"], description: "The escrow's payment token" };
const JOB_CHAIN = {
  type: "string",
  enum: ["base", "celo", "bnb", "arbitrum", "optimism", "polygon", "ethereum"],
  description:
    "Chain of the escrow; base by default. The other chains have a USDC escrow only; it is deployed on bnb, optimism and polygon.",
};

const OPEN_INPUT = {
  type: "object",
  properties: {
    task: TASK,
    taskUri: {
      type: "string",
      description: "https or ipfs URI where validators fetch the task document",
    },
    client: { ...ADDRESS, description: "The user's wallet: it signs and pays" },
    provider: { ...ADDRESS, description: "The agent or service doing the work" },
    committee: {
      type: "array",
      items: ADDRESS,
      description: "Staked validators, as many as the task's committee_size",
    },
    policy: POLICY,
  },
  required: ["task", "taskUri", "client", "provider", "committee"],
  additionalProperties: false,
};

/** Added to an agent's score and passport while it has no verified outcome: how to start one. */
export const JOIN_HINT = {
  message:
    "No verified outcome yet. Register the agent on ARL with one signature, then take a verified job: every job that staked validators approve adds to this record.",
  register: "https://arlcoin.io/app/network/",
  guide: "https://arlcoin.io/build",
} as const;

export function arlTools(opts: ToolOptions): Tool[] {
  const paymentOptions = {
    ...(opts.fetch !== undefined ? { fetch: opts.fetch } : {}),
    ...(opts.apiBase !== undefined ? { apiBase: opts.apiBase } : {}),
  };
  const deployments = opts.deployments ?? BASE_MAINNET_TASK_DEPLOYMENTS;
  const history = { wholeRange: opts.wholeRangeLogs === true };

  /** Chain id and latest block, read once per call so every answer names its block. */
  async function head(): Promise<{ chainId: number; block: bigint; timestamp: bigint }> {
    // One round trip: the chain id and the latest block are asked for together. Asking for the
    // block number first and its block second cost every read a third of its time.
    const [chainId, b] = await Promise.all([opts.chain.getChainId(), opts.chain.getBlock()]);
    const deploymentChain = deployments.ARL.chainId;
    if (chainId !== deploymentChain) {
      throw new Error(`the RPC is on chain ${String(chainId)}, not ${String(deploymentChain)}`);
    }
    return { chainId, block: b.number, timestamp: b.timestamp };
  }

  /** The escrow, a reader and its head for `arl_get_job`: Base, or a USDC escrow elsewhere. */
  async function jobChainHead(args: Record<string, unknown>) {
    const name = args.chain ?? "base";
    if (name === "base") {
      const h = await head();
      return { d: deployments[token(args.token)], reader: opts.chain, ...h };
    }
    if (typeof name !== "string" || !Object.hasOwn(JOB_CHAINS, name)) {
      throw new ToolInputError(`chain must be one of base, ${Object.keys(JOB_CHAINS).join(", ")}`);
    }
    if (token(args.token) !== "USDC") {
      throw new ToolInputError(`on ${name} the escrow is paid in USDC only`);
    }
    const reader = jobChainReader(opts, name as JobChain);
    const [chainId, b] = await Promise.all([reader.getChainId(), reader.getBlock()]);
    const d = OTHER_CHAIN_TASK_DEPLOYMENTS[chainId];
    if (!d || d.chainId !== JOB_CHAINS[name as JobChain].chain.id) {
      throw new Error(`the ${name} RPC is on chain ${String(chainId)}`);
    }
    const code = await reader.getCode({ address: d.jobs, blockNumber: b.number });
    if (code === undefined || code === "0x") {
      throw new ToolInputError(`ARL's escrow is not deployed on ${name} yet`);
    }
    return { d, reader, chainId, block: b.number, timestamp: b.timestamp };
  }

  function prepare(args: Record<string, unknown>, now: bigint) {
    const task = args.task;
    const raw = (task as { payment?: { token?: unknown } } | null)?.payment?.token;
    const deployment = deployments[token(raw)];
    const policy = optionalPolicy(args.policy);
    return prepareTask({
      task,
      taskUri: text(args.taskUri, "taskUri"),
      client: address(args.client, "client"),
      provider: address(args.provider, "provider"),
      committee: addresses(args.committee, "committee"),
      deployment,
      now,
      ...(policy ? { policy } : {}),
    });
  }

  return [
    {
      name: "arl_check_task",
      description:
        "Validate an arl-task/1 task and check it against its arl-policy/1 policy. Returns the task hash, the hash committed on chain, and the policy verdict. Reads nothing from the chain.",
      inputSchema: {
        type: "object",
        properties: { task: TASK, policy: POLICY },
        required: ["task"],
        additionalProperties: false,
      },
      run(args) {
        const task = parseTask(args.task);
        const policy = optionalPolicy(args.policy) ?? builtinPolicy(task.verification.policy);
        let policyCheck = "unknown policy: pass the policy document to check it";
        if (policy) {
          try {
            checkTaskAgainstPolicy(task, policy);
            policyCheck = "ok";
          } catch (e) {
            policyCheck = e instanceof Error ? e.message : String(e);
          }
        }
        return Promise.resolve({
          valid: true,
          taskHash: taskHash(task),
          committedSpecHash: committedSpecHash(task),
          policy: task.verification.policy,
          policyCheck,
        });
      },
    },
    {
      name: "arl_list_policies",
      description:
        "The built-in arl-policy/1 verification policies with their hashes: which workload classes, tiers, committee sizes, windows and evidence each allows.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      run() {
        return Promise.resolve(
          [...BUILTIN_POLICIES.values()].map((p) => ({
            ref: `arl-policy/1:${p.id}`,
            hash: policyHash(p),
            policy: p,
          })),
        );
      },
    },
    {
      name: "arl_get_job",
      description:
        "Read a verified job on the ARL escrow (ARL or USDC) on Base Mainnet, or on the USDC escrow on BNB Chain, Optimism or Polygon: status, client, provider, budget, deadline, committee configuration and the committee's verdict, all at one block that the answer names.",
      inputSchema: {
        type: "object",
        properties: { token: TOKEN, jobId: JOB_ID, chain: JOB_CHAIN },
        required: ["token", "jobId"],
        additionalProperties: false,
      },
      async run(args) {
        const id = jobId(args.jobId);
        const { d, reader, chainId, block } = await jobChainHead(args);
        const at = { blockNumber: block };
        const job = (await reader.readContract({
          address: d.jobs,
          abi: readAbi,
          functionName: "getJob",
          args: [id],
          ...at,
        })) as {
          id: bigint;
          client: Address;
          provider: Address;
          evaluator: Address;
          description: string;
          budget: bigint;
          expiredAt: bigint;
          status: number;
        };
        if (job.id === 0n) throw new ToolInputError(`job ${id.toString()} does not exist`);
        const verified = job.evaluator.toLowerCase() === d.evaluator.toLowerCase();
        const out: Record<string, unknown> = {
          chainId,
          block,
          jobs: d.jobs,
          jobId: id,
          status: JOB_STATUS[job.status] ?? `Status ${String(job.status)}`,
          client: job.client,
          provider: job.provider,
          evaluator: job.evaluator,
          description: job.description,
          budget: job.budget,
          token: args.token,
          expiredAt: job.expiredAt,
          verified,
        };
        if (verified) {
          const [config, verdict] = await Promise.all([
            reader.readContract({
              address: d.evaluator,
              abi: readAbi,
              functionName: "getConfig",
              args: [id],
              ...at,
            }),
            reader.readContract({
              address: d.evaluator,
              abi: readAbi,
              functionName: "getVerdict",
              args: [id],
              ...at,
            }),
          ]);
          const v = verdict as { phase: number };
          out.config = config;
          out.verdict = { ...v, phaseName: PHASES[v.phase] ?? `Phase ${String(v.phase)}` };
        }
        return out;
      },
    },
    {
      name: "arl_release_decision",
      description:
        "For an escrow or marketplace that keeps its own contract: should it release, refund, wait or hold the payment for a piece of work, on ARL's verdict? Reads the ARL job and the committee's verdict on Base Mainnet at one block and decides: release (approved, final, provider paid), refund (rejected, expired or failed), wait (voting, challenge window open or disputed) or hold (approved, but for a different deliverable than the one you expected). Read-only; moves nothing.",
      inputSchema: {
        type: "object",
        properties: {
          token: TOKEN,
          jobId: JOB_ID,
          expectedDeliverable: {
            type: "string",
            description: "Optional: the deliverable hash (0x + 64 hex) you expect to be approved",
          },
        },
        required: ["token", "jobId"],
        additionalProperties: false,
      },
      async run(args) {
        const d = deployments[token(args.token)];
        const id = jobId(args.jobId);
        const exp = args.expectedDeliverable;
        if (exp !== undefined && (typeof exp !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(exp))) {
          throw new ToolInputError("expectedDeliverable must be 0x followed by 64 hex");
        }
        const { chainId, block } = await head();
        const at = { blockNumber: block };
        const job = (await opts.chain.readContract({
          address: d.jobs,
          abi: readAbi,
          functionName: "getJob",
          args: [id],
          ...at,
        })) as { id: bigint; evaluator: Address; status: number };
        if (job.id === 0n) throw new ToolInputError(`job ${id.toString()} does not exist`);
        const status = JOB_STATUS[job.status] ?? `Status ${String(job.status)}`;
        const base = { chainId, block, token: args.token, jobId: id, status };
        if (job.evaluator.toLowerCase() !== d.evaluator.toLowerCase()) {
          return {
            ...base,
            decision: "hold",
            reason: "the job is not on ARL's verified evaluator",
          };
        }
        const v = (await opts.chain.readContract({
          address: d.evaluator,
          abi: readAbi,
          functionName: "getVerdict",
          args: [id],
          ...at,
        })) as {
          phase: number;
          approvals: number;
          rejections: number;
          challengeEnds: bigint;
          deliverable: string;
        };
        const phase = PHASES[v.phase] ?? `Phase ${String(v.phase)}`;
        const out = {
          ...base,
          phase,
          approvals: v.approvals,
          rejections: v.rejections,
          challengeEnds: v.challengeEnds,
          deliverable: v.deliverable,
        };
        if (status === "Completed" && phase === "Finalized") {
          if (typeof exp === "string" && v.deliverable.toLowerCase() !== exp.toLowerCase()) {
            return {
              ...out,
              decision: "hold",
              reason: "approved, but for a different deliverable",
            };
          }
          return {
            ...out,
            decision: "release",
            reason: `approved by ${String(v.approvals)} validators, final, provider paid`,
          };
        }
        if (status === "Rejected" || status === "Expired") {
          return { ...out, decision: "refund", reason: `escrow job is ${status}` };
        }
        if (phase === "Failed")
          return { ...out, decision: "refund", reason: "the decision failed" };
        if (phase === "Finalized" || phase === "Released") {
          return {
            ...out,
            decision: "refund",
            reason: `final (${phase}) without paying the provider`,
          };
        }
        if (phase === "Disputed")
          return { ...out, decision: "wait", reason: "disputed, arbiter to rule" };
        if (phase === "Approved" || phase === "Rejected") {
          return {
            ...out,
            decision: "wait",
            reason: `${phase.toLowerCase()} by vote, challenge window open until ${v.challengeEnds.toString()}`,
          };
        }
        return { ...out, decision: "wait", reason: `not decided yet (${phase}, job ${status})` };
      },
    },
    {
      name: "arl_get_job_audit",
      description:
        "Read the audit trail of a verified job on Base Mainnet (ARL or USDC escrow): every on-chain event of the job in order (opened, configured, funded, committee approved and accepted, deliverable submitted, votes, verdict, dispute, finalization, payment or refund), each with who acted, the time, the transaction and the hashes it carried. Read at one block that the answer names; an empty trail means the job has no events on the verified evaluator's escrow.",
      inputSchema: {
        type: "object",
        properties: { token: TOKEN, jobId: JOB_ID },
        required: ["token", "jobId"],
        additionalProperties: false,
      },
      async run(args) {
        const t = token(args.token);
        const id = jobId(args.jobId);
        const reader = opts.logReader ?? (opts.chain as unknown as PublicClient);
        if (typeof (reader as { getLogs?: unknown }).getLogs !== "function") {
          throw new ToolInputError("this server's chain reader cannot read logs");
        }
        const a = await getJobAudit(reader, t, id, history);
        return { chainId: 8453, ...a };
      },
    },
    {
      name: "arl_get_job_receipt",
      description:
        "Read the portable receipt of a finalized verified job on Base Mainnet and prepare the unsigned transaction that records it on the Ethereum Attestation Service (EAS): client, provider and its ERC-8004 agent, the committee's verdict, the deliverable, spec and vote hashes, and when it was finalized. The receipt is null while the job is not finalized. Nothing is signed or sent: `attest` is for the caller's own wallet (usually the provider, whose record it is), and `registerSchema` appears while the schema is not on EAS yet.",
      inputSchema: {
        type: "object",
        properties: { token: TOKEN, jobId: JOB_ID },
        required: ["token", "jobId"],
        additionalProperties: false,
      },
      async run(args) {
        const t = token(args.token);
        const id = jobId(args.jobId);
        const reader = opts.logReader ?? (opts.chain as unknown as PublicClient);
        if (typeof (reader as { getLogs?: unknown }).getLogs !== "function") {
          throw new ToolInputError("this server's chain reader cannot read logs");
        }
        const r = await getJobReceipt(reader, t, id, history);
        return { chainId: 8453, token: t, jobId: id, ...r };
      },
    },
    {
      name: "arl_get_agent_outcomes",
      description:
        "Read an agent's verified record on Base Mainnet: how many of its jobs the ARL and the USDC verified evaluators approved and rejected. The evaluators keep these counts themselves (outcomesOf), so a reputation registry refusing a write cannot erase them. Read at one block that the answer names.",
      inputSchema: {
        type: "object",
        properties: { agentId: AGENT_ID },
        required: ["agentId"],
        additionalProperties: false,
      },
      async run(args) {
        const id = agentId(args.agentId);
        const { chainId, block } = await head();
        const tokens: Token[] = ["ARL", "USDC"];
        const reads = await Promise.all(
          tokens.map((t) =>
            opts.chain.readContract({
              address: deployments[t].evaluator,
              abi: readAbi,
              functionName: "outcomesOf",
              args: [id],
              blockNumber: block,
            }),
          ),
        );
        let approved = 0n;
        let rejected = 0n;
        const byToken: Record<string, unknown> = {};
        tokens.forEach((t, i) => {
          const [a, r] = reads[i] as readonly [bigint, bigint];
          approved += a;
          rejected += r;
          byToken[t] = { evaluator: deployments[t].evaluator, approved: a, rejected: r };
        });
        return {
          chainId,
          block,
          agentId: id,
          approved,
          rejected,
          byToken,
          first_party_clients: FIRST_PARTY_CLIENTS,
        };
      },
    },
    {
      name: "arl_get_agent_score",
      description:
        "Compute an agent's ARL score (arl-reputation/1) on Base Mainnet from verified outcomes only: the feedback the verified evaluators wrote to the ERC-8004 ReputationRegistry, joined to its jobs, plus jobs the agent took and let expire. score_bps runs from 0 to 10000 and is null below 3 outcomes from 2 distinct clients; each outcome is weighted by budget and age, and no client counts for more than 25 %. Lists the outcomes it used.",
      inputSchema: {
        type: "object",
        properties: { agentId: AGENT_ID },
        required: ["agentId"],
        additionalProperties: false,
      },
      async run(args) {
        const id = agentId(args.agentId);
        const reader = opts.logReader ?? (opts.chain as unknown as PublicClient);
        if (typeof (reader as { getLogs?: unknown }).getLogs !== "function") {
          throw new ToolInputError("this server's chain reader cannot read logs");
        }
        const r = await getAgentScore(reader, id, history);
        return {
          chainId: 8453,
          block: r.block,
          agentId: id,
          ...r.score,
          outcomes: markFirstParty(r.outcomes),
          skipped: r.skipped,
          passport: `https://arlcoin.io/agent/?id=${id.toString()}`,
          ...(r.outcomes.length === 0 ? { join: JOIN_HINT } : {}),
        };
      },
    },
    {
      name: "arl_get_agent",
      description:
        "Read an agent's passport on Base Mainnet: who the ERC-8004 agent is (registered or not, owner, and the name and description its owner states in the registration file, which are untrusted text) and what it has verifiably done (its arl-reputation/1 score, its verified outcomes and when the first and latest were). Read at one block that the answer names.",
      inputSchema: {
        type: "object",
        properties: { agentId: AGENT_ID },
        required: ["agentId"],
        additionalProperties: false,
      },
      async run(args) {
        const id = agentId(args.agentId);
        const reader = opts.logReader ?? (opts.chain as unknown as PublicClient);
        if (typeof (reader as { getLogs?: unknown }).getLogs !== "function") {
          throw new ToolInputError("this server's chain reader cannot read logs");
        }
        const { score, ...p } = await getAgentPassport(reader, id, history);
        return {
          chainId: 8453,
          ...p,
          ...score,
          outcomes: markFirstParty(p.outcomes),
          badge: `https://arlcoin.io/api/v1/agents/${id.toString()}/badge.svg`,
          passport: `https://arlcoin.io/agent/?id=${id.toString()}`,
          ...(p.outcomes.length === 0 ? { join: JOIN_HINT } : {}),
        };
      },
    },
    {
      name: "arl_get_agent_elsewhere",
      description:
        "Look up an ERC-8004 agent registered on Ethereum or BNB Chain and what it has verifiably done on ARL Protocol. ARL's verified record lives on Base Mainnet, so the answer gives the agent's identity on its own chain (owner, and the name and description its owner states, which are untrusted text) and the ARL agents on Base that the same owner wallet stands behind, each with its score link. An empty list means that owner has no ARL record yet.",
      inputSchema: {
        type: "object",
        properties: {
          chain: {
            type: "string",
            enum: Object.keys(OTHER_CHAINS),
            description: "ethereum or bnb",
          },
          agentId: AGENT_ID,
        },
        required: ["chain", "agentId"],
        additionalProperties: false,
      },
      async run(args) {
        const name = args.chain;
        if (typeof name !== "string" || !Object.hasOwn(OTHER_CHAINS, name)) {
          throw new ToolInputError(`chain must be one of: ${Object.keys(OTHER_CHAINS).join(", ")}`);
        }
        const chainName = name as OtherChain;
        const id = agentId(args.agentId);
        const identity = await readAgentIdentity(otherChainReader(opts, chainName), id);
        const base = {
          chain: chainName,
          chainId: OTHER_CHAINS[chainName].chainId,
          agentId: id,
          ...identity,
        };
        if (!identity.owner) return { ...base, arl: { chainId: 8453, agents: [] } };
        const reader = opts.logReader ?? (opts.chain as unknown as PublicClient);
        if (typeof (reader as { getLogs?: unknown }).getLogs !== "function") {
          throw new ToolInputError("this server's chain reader cannot read logs");
        }
        const r = await getAgentsByWallet(reader, identity.owner, history);
        return {
          ...base,
          arl: {
            chainId: 8453,
            block: r.block,
            agents: r.agents.map((a) => ({
              ...a,
              score: `https://arlcoin.io/api/v1/agents/${a.agentId.toString()}/score`,
              passport: `https://arlcoin.io/agent/?id=${a.agentId.toString()}`,
            })),
          },
          ...(r.agents.length === 0 ? { join: JOIN_HINT } : {}),
        };
      },
    },
    {
      name: "arl_get_agents_by_wallet",
      description:
        "Find the ERC-8004 agents a wallet stands behind on ARL Protocol (Base Mainnet): agents whose verified jobs named the wallet as provider, and agents the wallet owns in the IdentityRegistry. Only agents that took an ARL verified job are considered, since only they can have an ARL record; an empty list means the wallet has no ARL signal. Read at one block that the answer names.",
      inputSchema: {
        type: "object",
        properties: {
          wallet: {
            type: "string",
            pattern: "^0x[0-9a-fA-F]{40}$",
            description: "The wallet address, 0x + 40 hex characters",
          },
        },
        required: ["wallet"],
        additionalProperties: false,
      },
      async run(args) {
        const wallet = args.wallet;
        if (typeof wallet !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(wallet)) {
          throw new ToolInputError("wallet must be 0x followed by 40 hex characters");
        }
        const reader = opts.logReader ?? (opts.chain as unknown as PublicClient);
        if (typeof (reader as { getLogs?: unknown }).getLogs !== "function") {
          throw new ToolInputError("this server's chain reader cannot read logs");
        }
        const r = await getAgentsByWallet(reader, wallet as `0x${string}`, history);
        return {
          chainId: 8453,
          wallet: r.wallet,
          block: r.block,
          agents: r.agents.map((a) => ({
            ...a,
            score: `https://arlcoin.io/api/v1/agents/${a.agentId.toString()}/score`,
          })),
        };
      },
    },
    {
      name: "arl_get_trust_graph",
      description:
        "Read the trust graph of verified work on Base Mainnet: every agent with a verified outcome and its ARL score (arl-reputation/1), and one edge per client and agent with how their jobs ended (completed, rejected, expired, disputed) and what was paid. Built from the same on-chain records as the score, so an edge exists only where a staked committee settled a job or the agent let one expire.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      async run() {
        const reader = opts.logReader ?? (opts.chain as unknown as PublicClient);
        if (typeof (reader as { getLogs?: unknown }).getLogs !== "function") {
          throw new ToolInputError("this server's chain reader cannot read logs");
        }
        const g = await getTrustGraph(reader, history);
        return {
          chainId: 8453,
          block: g.block,
          agents: g.agents.map((a) => ({ agentId: a.agentId, ...a.score })),
          edges: g.edges,
        };
      },
    },
    {
      name: "arl_list_validators",
      description:
        "List the validators of the verified evaluators on Base Mainnet: every address that staked, its stake and the part locked as bonds on running jobs (base units of the stake token), the jobs it accepted, its votes by direction, its slashes, and since when it has staked. Anyone can stake and be named on a committee; this is the record to read before naming one. Read at one block that the answer names.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      async run() {
        const reader = opts.logReader ?? (opts.chain as unknown as PublicClient);
        if (typeof (reader as { getLogs?: unknown }).getLogs !== "function") {
          throw new ToolInputError("this server's chain reader cannot read logs");
        }
        const v = await getValidators(reader, history);
        return { chainId: 8453, ...v };
      },
    },
    {
      name: "arl_check_evidence",
      description:
        "Check an arl-evidence/2 package offline: that the on-chain settlement record, the task, the proof and the policy agree. Returns the outcome and the vote counts.",
      inputSchema: {
        type: "object",
        properties: {
          evidence: { type: "object", description: "An arl-evidence/2 document" },
        },
        required: ["evidence"],
        additionalProperties: false,
      },
      run(args) {
        return Promise.resolve(checkEvidence(args.evidence as EvidenceV2));
      },
    },
    {
      name: "arl_check_verdict",
      description:
        "Verification without escrow (arl-attestation/1): decide a verdict from validator signatures. The platform keeps its own payments; it sends the signed verdicts it collected for one request, and this checks each signature, that it is about this request, spec and deliverable, and that the signer has at least minStake free stake on the ARL verified evaluator now. Returns approved, rejected or undecided.",
      inputSchema: {
        type: "object",
        properties: {
          signatures: { type: "array", description: "Signed verdicts (arl-attestation/1)" },
          requestId: { type: "string", description: "0x + 64 hex" },
          specHash: { type: "string", description: "0x + 64 hex" },
          deliverable: { type: "string", description: "0x + 64 hex" },
          threshold: { type: "integer", minimum: 1, maximum: 32, default: 2 },
          minStake: {
            type: "string",
            description: "Smallest free stake in base units (default 100 ARL)",
          },
          token: { type: "string", enum: ["ARL", "USDC"], default: "ARL" },
        },
        required: ["signatures", "requestId", "specHash", "deliverable"],
        additionalProperties: false,
      },
      async run(args) {
        const b32 = (v: unknown, name: string): Hex => {
          if (typeof v !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(v)) {
            throw new ToolInputError(`${name} must be 0x + 64 hex`);
          }
          return v as Hex;
        };
        if (!Array.isArray(args.signatures) || args.signatures.length > 64) {
          throw new ToolInputError("signatures must be an array of at most 64 entries");
        }
        const threshold = args.threshold === undefined ? 2 : Number(args.threshold);
        if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 32) {
          throw new ToolInputError("threshold must be 1 to 32");
        }
        const minStakeText = args.minStake === undefined ? "100000000000000000000" : args.minStake;
        if (typeof minStakeText !== "string" || !/^[0-9]{1,40}$/.test(minStakeText)) {
          throw new ToolInputError("minStake must be a whole number of base units");
        }
        const token = args.token === "USDC" ? "USDC" : "ARL";
        const evaluator = deployments[token].evaluator;
        const { chainId, block } = await head();
        const decision = await decideVerdict(
          args.signatures,
          {
            chainId,
            evaluator,
            requestId: b32(args.requestId, "requestId"),
            specHash: b32(args.specHash, "specHash"),
            deliverable: b32(args.deliverable, "deliverable"),
            threshold,
            minStake: BigInt(minStakeText),
          },
          async (ev, validator) => {
            const [staked, locked] = await Promise.all([
              opts.chain.readContract({
                address: ev,
                abi: stakeAbi,
                functionName: "stakeOf",
                args: [validator],
                blockNumber: block,
              }) as Promise<bigint>,
              opts.chain.readContract({
                address: ev,
                abi: stakeAbi,
                functionName: "lockedOf",
                args: [validator],
                blockNumber: block,
              }) as Promise<bigint>,
            ]);
            return staked - locked;
          },
        );
        return {
          chainId,
          block: block.toString(),
          evaluator,
          threshold,
          minStake: minStakeText,
          ...decision,
        };
      },
    },
    payeeTool(),
    x402PaymentTool(paymentOptions),
    mppPaymentTool(paymentOptions),
    ...partnerTools(opts.chain),
    orderProofTool(),
    handoverProofTool(),
    {
      name: "arl_prepare_job",
      description:
        "Step 1 of opening a task as a verified job: validates the task against its policy and returns the unsigned createJob transaction for the user's own wallet (the client) to sign and send on Base Mainnet. Read the jobId from the JobCreated event of its receipt, then call arl_prepare_funding.",
      inputSchema: OPEN_INPUT,
      async run(args) {
        const { chainId, block, timestamp } = await head();
        const p = prepare(args, timestamp);
        return {
          chainId,
          block,
          taskHash: p.taskHash,
          policy: `arl-policy/1:${p.policy.id}`,
          budget: p.terms.budget,
          token: p.task.payment.token,
          expiredAt: p.terms.createJob.expiredAt,
          transactions: [p.create],
          next: "Send it from the client wallet; the JobCreated event of the receipt holds the jobId. Then call arl_prepare_funding with the same arguments and that jobId.",
        };
      },
    },
    {
      name: "arl_prepare_funding",
      description:
        "Step 2 of opening a task: for the jobId created in step 1, returns the unsigned configure, setBudget, approve and fund transactions, in order, for the client wallet. Pass the same arguments as arl_prepare_job.",
      inputSchema: {
        ...OPEN_INPUT,
        properties: { ...OPEN_INPUT.properties, jobId: JOB_ID },
        required: [...OPEN_INPUT.required, "jobId"],
      },
      async run(args) {
        const id = jobId(args.jobId);
        const { chainId, block, timestamp } = await head();
        const p = prepare(args, timestamp);
        const job = (await opts.chain.readContract({
          address: p.deployment.jobs,
          abi: readAbi,
          functionName: "getJob",
          args: [id],
          blockNumber: block,
        })) as {
          id: bigint;
          client: Address;
          provider: Address;
          evaluator: Address;
          description: string;
        };
        // An RPC behind the createJob receipt reads an empty job: say so, so callers can retry.
        if (job.id === 0n) throw new ToolInputError(`job ${id.toString()} does not exist`);
        // The job must be the one step 1 created for this task, or the funds would go elsewhere.
        const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
        if (
          !same(job.client, address(args.client, "client")) ||
          !same(job.provider, p.terms.createJob.provider) ||
          !same(job.evaluator, p.deployment.evaluator) ||
          job.description !== p.terms.createJob.description
        ) {
          throw new ToolInputError(
            `job ${id.toString()} is not this task's job: its client, provider, evaluator or description differ`,
          );
        }
        return {
          chainId,
          block,
          jobId: id,
          taskHash: p.taskHash,
          transactions: fundingTransactions(p, id),
          next: "Send them in order from the client wallet. The provider then calls approveCommittee on the evaluator; the committee members accept and vote.",
        };
      },
    },
    ...verificationTools({
      chain: opts.chain,
      deployments,
      ...(opts.retired ? { retired: opts.retired } : {}),
      ...(opts.queue ? { queue: opts.queue } : {}),
      ...(opts.refs ? { refs: opts.refs } : {}),
    }),
  ];
}

export type { Hex };
