/**
 * ARL payment guard for agent payments: x402 (Cloudflare Agents SDK) and MPP (mppx).
 *
 * `withX402Client(client, { account, confirmationCallback })` asks a callback before it pays an
 * x402 seller. `arlPaymentGuard()` is that callback: it looks up each seller (`payTo`) on ARL
 * Protocol, where staked validators re-ran the seller's past work on Base and signed public proofs,
 * and approves the payment only when the seller's verified score is high enough. A seller with no
 * ARL record can still be paid up to a small amount you choose. When the record cannot be read
 * (no answer in time, an error, an answer that is not the record) the payment is refused: a seller
 * is never paid on a failed lookup. Read-only: no key, no transaction.
 *
 * Optional: `proofRail` adds a Proof Rail payee check (https://proofrail.me) next to the ARL record.
 * Off by default. The caller supplies the receipt (bought from Proof Rail over x402); the guard
 * checks its signature, wallet, status and age and refuses the payment when it does not pass.
 */

import { checkPayeeReceipt, type PayeeCheck } from "../../mcp/src/payee.ts";

export type { PayeeCheck };

/** The fields of an x402 payment requirement this guard reads (x402 v2, as `@x402/core` types it). */
export interface PaymentRequirementLike {
  network: string;
  payTo: string;
  amount?: string;
  maxAmountRequired?: string;
  asset?: string;
}

export interface ArlGuardOptions {
  /** Lowest verified score to pay, in basis points (10000 = every finished job approved). Default 7000. */
  minScoreBps?: number;
  /**
   * Largest amount paid to a seller with no ARL record, in atomic units of whatever token the
   * seller asks for. Default 10000, which is 0.01 of a 6-decimal token such as USDC and more of a
   * token with fewer decimals. Set 0 to pay only sellers with a record.
   */
  maxUnknownAmount?: bigint;
  /** Longest one decision may wait for the Agent API, all its calls together, in ms. Default 10000. */
  lookupTimeoutMs?: number;
  /** Agent API base. Default https://arlcoin.io/api/v1 */
  apiBase?: string;
  fetch?: typeof fetch;
  /** Called with every decision, for logs or a UI. */
  onDecision?: (d: ArlDecision) => void;
  /**
   * Also look sellers up when they are paid on another EVM chain (any `eip155:` network), by the
   * same address. Right for ordinary wallets; a smart-contract wallet can differ per chain.
   * Default false: only Base.
   */
  anyEvmChain?: boolean;
  /**
   * Also require a Proof Rail payee check for the seller's wallet. Off when not set. Proof Rail
   * checks the payee only: whether a current public record proves control of the address.
   */
  proofRail?: ProofRailOptions;
}

export interface ProofRailOptions {
  /**
   * The Proof Rail payee-check receipt for this wallet (schema proof_rail.payee_check.v1), or
   * undefined when there is none. Buy it from Proof Rail (POST
   * https://proofrail.me/api/v1/agent/payee-check, x402); this package never pays for it.
   */
  receipt: (wallet: string) => Promise<unknown>;
  /** Oldest receipt to accept, in hours. Default 24. */
  maxAgeHours?: number;
  /** For tests. */
  now?: () => number;
}

export interface ArlDecision {
  payTo: string;
  network: string;
  amount: bigint;
  approve: boolean;
  /** Best verified score among the agents this wallet stands behind; null when none has one. */
  scoreBps: number | null;
  agentId: string | null;
  reason: string;
  /** Where anyone can open the seller's public record. */
  proof: string | null;
  /** Set when the seller's record could not be read; such a payment is always refused. */
  lookupFailed?: true;
  /** The Proof Rail payee check, when `proofRail` is set and the ARL record passed. */
  proofRail?: PayeeCheck | null;
}

/** Runs the Proof Rail payee check for `wallet`; null when no receipt was supplied. */
export async function proofRailCheck(
  wallet: string,
  opts: ProofRailOptions,
): Promise<PayeeCheck | null> {
  const receipt = await opts.receipt(wallet);
  if (receipt === undefined || receipt === null) return null;
  return checkPayeeReceipt(receipt, wallet, opts.maxAgeHours ?? 24, (opts.now ?? Date.now)());
}

async function withProofRail(d: ArlDecision, opts: ArlGuardOptions): Promise<ArlDecision> {
  if (!opts.proofRail || !d.approve) return d;
  if (!/^0x[0-9a-fA-F]{40}$/.test(d.payTo)) {
    return {
      ...d,
      approve: false,
      proofRail: null,
      reason: `${d.reason}; Proof Rail check needs an EVM address`,
    };
  }
  const pr = await proofRailCheck(d.payTo, opts.proofRail);
  if (pr === null) {
    return {
      ...d,
      approve: false,
      proofRail: null,
      reason: `${d.reason}; no Proof Rail payee check receipt`,
    };
  }
  return pr.accepted
    ? {
        ...d,
        proofRail: pr,
        reason: `${d.reason}; Proof Rail payee check passed (${String(pr.checkedAt)})`,
      }
    : {
        ...d,
        approve: false,
        proofRail: pr,
        reason: `${d.reason}; Proof Rail payee check: ${pr.problems.join("; ")}`,
      };
}

const BASE = "eip155:8453";

// Security report 2026-12-13: an amount that is not plain decimal digits (hex, padding, signs)
// was read as 0 and so passed the unknown-seller limit, while settlement reads it with BigInt.
// Such an amount is refused outright instead of guessed. So is an offer that names no amount
// (report 2026-12-22: it was read as 0). An offer that names both `amount` and `maxAmountRequired`
// is judged by the larger, since the guard cannot know which one the payment will use.
function amountOf(r: PaymentRequirementLike): bigint | string {
  const named = [r.amount, r.maxAmountRequired].filter((a) => a !== undefined);
  if (named.length === 0) return "the offer names no amount, so it is refused";
  let amount = 0n;
  for (const raw of named) {
    if (typeof raw !== "string" || !/^[0-9]{1,78}$/.test(raw)) {
      return "the amount is not plain decimal digits, so it is refused";
    }
    if (BigInt(raw) > amount) amount = BigInt(raw);
  }
  return amount;
}

/** The Agent API gave no usable answer. A seller is never paid on one. */
class LookupFailed extends Error {}

/** The time one lookup may take: `signal` stops its calls, `up` rejects when the time is over. */
interface TimeLimit {
  signal: AbortSignal;
  up: Promise<never>;
  clear: () => void;
}

function timeLimit(ms: number): TimeLimit {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const up = new Promise<never>((_resolve, reject) => {
    // A timer of its own, not AbortSignal.timeout: that one does not keep a Node process alive,
    // and a `fetch` that holds nothing open would then end the process with the answer pending.
    timer = setTimeout(() => {
      stop.abort();
      reject(new LookupFailed("no answer in time"));
    }, ms);
  });
  up.catch(() => undefined);
  return {
    signal: stop.signal,
    up,
    clear: () => {
      clearTimeout(timer);
    },
  };
}

/** One Agent API call. Racing `limit.up` holds the limit even for a `fetch` that ignores its signal. */
async function read(f: typeof fetch, url: string, limit: TimeLimit): Promise<unknown> {
  let res: Response;
  try {
    res = await Promise.race([f(url, { signal: limit.signal }), limit.up]);
  } catch (e) {
    if (e instanceof LookupFailed) throw e;
    throw new LookupFailed(limit.signal.aborted ? "no answer in time" : "no answer");
  }
  if (!res.ok) throw new LookupFailed(`status ${String(res.status)}`);
  try {
    return await Promise.race([res.json(), limit.up]);
  } catch (e) {
    if (e instanceof LookupFailed) throw e;
    throw new LookupFailed(
      limit.signal.aborted ? "no answer in time" : "an answer that is not JSON",
    );
  }
}

function covered(network: string, anyEvm: boolean): boolean {
  if (network === BASE || network === "base") return true;
  return anyEvm && /^eip155:[0-9]+$/.test(network);
}

/** The agent numbers in a by-wallet answer. */
function agentIds(answer: unknown): string[] {
  const agents = (answer as { agents?: unknown } | null)?.agents;
  if (!Array.isArray(agents)) throw new LookupFailed("an answer without an agent list");
  return agents.map((a) => {
    const id = (a as { agentId?: unknown } | null)?.agentId;
    if (typeof id !== "string" || !/^[0-9]{1,78}$/.test(id)) {
      throw new LookupFailed("an agent list that is not agent numbers");
    }
    return id;
  });
}

/** The score in a score answer: null when the agent has no finished verified job. */
function scoreOf(answer: unknown): number | null {
  if (typeof answer !== "object" || answer === null) {
    throw new LookupFailed("an answer that is not a score");
  }
  const bps = (answer as { score_bps?: unknown }).score_bps;
  if (bps === null || bps === undefined) return null;
  if (typeof bps !== "number" || !Number.isFinite(bps)) {
    throw new LookupFailed("an answer that is not a score");
  }
  return bps;
}

/** Checks one payment requirement against the seller's ARL record. */
export async function checkPayee(
  r: PaymentRequirementLike,
  opts: ArlGuardOptions = {},
): Promise<ArlDecision> {
  return withProofRail(await arlRecordDecision(r, opts), opts);
}

async function arlRecordDecision(
  r: PaymentRequirementLike,
  opts: ArlGuardOptions,
): Promise<ArlDecision> {
  const api = (opts.apiBase ?? "https://arlcoin.io/api/v1").replace(/\/$/, "");
  const f = opts.fetch ?? fetch;
  const min = opts.minScoreBps ?? 7000;
  const maxUnknown = opts.maxUnknownAmount ?? 10000n;
  const parsed = amountOf(r);
  if (typeof parsed === "string") {
    return {
      payTo: r.payTo,
      network: r.network,
      amount: 0n,
      approve: false,
      scoreBps: null,
      agentId: null,
      proof: null,
      reason: parsed,
    };
  }
  const amount = parsed;
  const base = { payTo: r.payTo, network: r.network, amount };
  const unknown = (reason: string): ArlDecision => ({
    ...base,
    approve: amount <= maxUnknown,
    scoreBps: null,
    agentId: null,
    proof: null,
    reason:
      amount <= maxUnknown ? `${reason}; small amount allowed` : `${reason}; amount above limit`,
  });

  if (!covered(r.network, opts.anyEvmChain ?? false) || !/^0x[0-9a-fA-F]{40}$/.test(r.payTo)) {
    return unknown("seller is not on a covered chain, so ARL has no record");
  }
  // One time limit for the whole lookup: the seller decides how many agents its wallet stands
  // behind, so a limit per call would not bound it.
  const limit = timeLimit(opts.lookupTimeoutMs ?? 10_000);
  let best: { id: string; bps: number } | null = null;
  try {
    const agents = agentIds(await read(f, `${api}/agents/by-wallet/${r.payTo}`, limit));
    if (agents.length === 0) return unknown("seller has no ARL record");
    for (const id of agents) {
      // A score that cannot be read may be the failing one, so it is never skipped.
      const bps = scoreOf(await read(f, `${api}/agents/${id}/score`, limit));
      if (bps !== null && (best === null || bps > best.bps)) best = { id, bps };
    }
  } catch (e) {
    if (!(e instanceof LookupFailed)) throw e;
    return {
      ...base,
      approve: false,
      scoreBps: null,
      agentId: null,
      proof: null,
      reason: `ARL lookup failed (${e.message}), so the payment is refused`,
      lookupFailed: true,
    };
  } finally {
    limit.clear();
  }
  if (best === null) return unknown("seller has no finished verified job yet");
  const approve = best.bps >= min;
  return {
    ...base,
    approve,
    scoreBps: best.bps,
    agentId: best.id,
    proof: `https://arlcoin.io/agent/?id=${best.id}`,
    reason: approve
      ? `verified score ${String(best.bps)} >= ${String(min)}`
      : `verified score ${String(best.bps)} < ${String(min)}`,
  };
}

/**
 * The confirmation callback for `withX402Client`. Approves only when every offered requirement
 * passes, since the client may pick any of them.
 */
export function arlPaymentGuard(
  opts: ArlGuardOptions = {},
): (requirements: PaymentRequirementLike[]) => Promise<boolean> {
  return async (requirements) => {
    if (requirements.length === 0) return false;
    for (const r of requirements) {
      const d = await checkPayee(r, opts);
      opts.onDecision?.(d);
      if (!d.approve) return false;
    }
    return true;
  };
}

/** The fields of an mppx `Spend.Plan` this guard reads (mppx 0.22, `mppx/client`). */
export interface MppPlanLike {
  requirement: { network: string; amount: bigint; recipient?: string | undefined };
}

/** Thrown by {@link arlMppAuthorize} to refuse a payment; mppx then signs nothing. */
export class ArlPaymentRefused extends Error {
  readonly decision: ArlDecision;
  constructor(decision: ArlDecision) {
    super(`ARL refused payment to ${decision.payTo}: ${decision.reason}`);
    this.decision = decision;
    this.name = "ArlPaymentRefused";
  }
}

/**
 * The `authorize` hook for mppx (`Mppx.create({ methods, authorize })`), which pays both MPP and
 * x402 challenges. It runs before mppx signs a credential and throws to refuse. Sellers paid on
 * Tempo or another EVM chain are looked up by the same address unless `anyEvmChain` is false.
 */
export function arlMppAuthorize(
  opts: ArlGuardOptions = {},
): (plan: MppPlanLike) => Promise<undefined> {
  const o = { anyEvmChain: true, ...opts };
  return async (plan) => {
    const q = plan.requirement;
    const d = await checkPayee(
      { network: q.network, payTo: q.recipient ?? "", amount: q.amount.toString() },
      o,
    );
    o.onDecision?.(d);
    if (!d.approve) throw new ArlPaymentRefused(d);
    return undefined;
  };
}
