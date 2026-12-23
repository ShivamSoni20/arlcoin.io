// The validator's side of the verification request queue (arl-attestation/1, packages/mcp/src/
// queue.ts): read the open requests, re-run each new one's spec, sign the verdict and post it back.
// A request is tried once per validator (kept in `done`), so a failing spec is not re-run forever.
// A failure of the validator's own connection or of the queue is not the request's: the request
// is kept and the pass ends, so nothing is given up on, or re-run in vain, during an outage.
// In observe mode (no stake, no key) the spec is re-run the same way, but nothing is signed or
// posted: the result is only logged, so a lab or a newcomer can watch real requests risk-free.

import type { Address, Hex, LocalAccount } from "viem";

import {
  ATTESTATION_VERSION,
  VERDICT_TYPES,
  pqSignDigest,
  verdictDigest,
  verdictDomain,
} from "@arl/protocol";

import type { ValidatorPqKey } from "./pqKey.ts";

import { parseSpec, specHash, type ReexecSpec } from "./spec.ts";

export interface OpenRequest {
  requestId: Hex;
  spec: unknown;
  deliverable: Hex;
  evaluator: Address;
  chainId: number;
}

export interface Decision {
  approve: boolean;
  evidence: Hex;
  reason: string;
}

export type Decide = (spec: ReexecSpec, specHash: Hex, deliverable: Hex) => Promise<Decision>;

export interface QueueStepResult {
  /**
   * Request ids handled in this pass (signed, refused as malformed, or refused by the queue for
   * good), to add to the state.
   */
  handled: Hex[];
  /** One line per request, for the log. */
  log: string[];
}

/**
 * Signs one verdict as arl-attestation/1 JSON (issuedAt as a decimal string); with `pq`, also with
 * the validator's ML-DSA-87 key (arl-pq/1) over the same digest.
 */
export async function signVerdict(
  account: LocalAccount,
  chainId: number,
  evaluator: Address,
  verdict: {
    requestId: Hex;
    specHash: Hex;
    deliverable: Hex;
    approve: boolean;
    evidence: Hex;
    issuedAt: bigint;
  },
  pq?: ValidatorPqKey,
) {
  const signature = await account.signTypedData({
    domain: verdictDomain(chainId, evaluator),
    types: VERDICT_TYPES,
    primaryType: "Verdict",
    message: verdict,
  });
  return {
    version: ATTESTATION_VERSION,
    chainId,
    evaluator,
    verdict: { ...verdict, issuedAt: verdict.issuedAt.toString() },
    signer: account.address,
    signature,
    ...(pq
      ? {
          pq: {
            publicKey: pq.key.publicKey,
            signature: pqSignDigest(pq.key.secretKey, verdictDigest(chainId, evaluator, verdict)),
            binding: pq.binding,
          },
        }
      : {}),
  };
}

/** True when the queue answers, which also shows that this validator is online. */
async function reachable(f: typeof fetch, api: string): Promise<boolean> {
  try {
    const res = await f(`${api}/requests`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** The refusals of a posted verdict that a later pass can get past. */
const HEALS: ReadonlySet<number> = new Set([403, 429]);

/** One pass over the queue at `api` (e.g. https://arlcoin.io/api/v1). */
export async function queueStep(opts: {
  api: string;
  /** Signs the verdicts; not needed in observe mode. */
  account?: LocalAccount | undefined;
  /** The validator's arl-pq/1 key: each verdict is then also signed post-quantum. */
  pq?: ValidatorPqKey | undefined;
  /** Only requests for these evaluators are taken (the ones this validator stakes on); null takes all. */
  evaluators: readonly Address[] | null;
  /** Re-run and log only: sign nothing, post nothing. */
  observe?: boolean;
  done: ReadonlySet<string>;
  decide: Decide;
  fetch?: typeof fetch;
  now?: () => bigint;
}): Promise<QueueStepResult> {
  const f = opts.fetch ?? fetch;
  const now = opts.now ?? (() => BigInt(Math.floor(Date.now() / 1000)));
  const res = await f(`${opts.api}/requests`, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`the queue answered ${String(res.status)}`);
  const { requests } = (await res.json()) as { requests: OpenRequest[] };
  if (opts.observe !== true && opts.account === undefined)
    throw new Error("a validator key is needed outside observe mode");
  const mine =
    opts.evaluators === null ? null : new Set(opts.evaluators.map((e) => e.toLowerCase()));
  const handled: Hex[] = [];
  const log: string[] = [];
  for (const r of requests) {
    if (opts.done.has(r.requestId.toLowerCase())) continue;
    if (r.chainId !== 8453 || (mine !== null && !mine.has(r.evaluator.toLowerCase()))) continue;
    let spec: ReexecSpec;
    try {
      spec = parseSpec(r.spec);
    } catch (e) {
      handled.push(r.requestId);
      log.push(`${r.requestId} refused: ${(e as Error).message}`);
      continue;
    }
    const hash = specHash(spec);
    let decision: Decision;
    try {
      decision = await opts.decide(spec, hash, r.deliverable);
    } catch (e) {
      // A spec whose inputs cannot be fetched or whose run fails is given up on like a malformed
      // one: retrying it every pass would let one free request make every validator hit its URLs
      // for the request's whole life, and would hold up the requests behind it (security report
      // 2026-12-10). That holds while this validator is online. When the queue cannot be reached
      // either, the failure is most likely the validator's own connection, so the request is kept
      // and the pass ends: a connection that drops for minutes must not cost every open request.
      if (!(await reachable(f, opts.api))) {
        log.push(
          `${r.requestId} kept: ${(e as Error).message}; the queue cannot be reached either, so this pass ends`,
        );
        break;
      }
      handled.push(r.requestId);
      log.push(`${r.requestId} refused: ${(e as Error).message}`);
      continue;
    }
    if (opts.observe === true || opts.account === undefined) {
      handled.push(r.requestId);
      log.push(
        `${r.requestId} observed, would ${decision.approve ? "approve" : "reject"}: ${decision.reason}`,
      );
      continue;
    }
    const signed = await signVerdict(
      opts.account,
      8453,
      r.evaluator,
      {
        requestId: r.requestId,
        specHash: hash,
        deliverable: r.deliverable,
        approve: decision.approve,
        evidence: decision.evidence,
        issuedAt: now(),
      },
      opts.pq,
    );
    let posted: Response;
    try {
      posted = await f(`${opts.api}/requests/${r.requestId}/signatures`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(signed),
      });
    } catch {
      // What this pass handled so far is still returned, so it is not re-run.
      log.push(`${r.requestId} not posted: no answer, so this pass ends`);
      break;
    }
    if (!posted.ok) {
      const answer = `${String(posted.status)} ${await posted.text()}`;
      // A fault of the queue itself (5xx) would meet the next verdict too, and each verdict costs
      // a full re-run: the pass ends. A refusal of this verdict (4xx) says nothing about the next.
      if (posted.status >= 500) {
        log.push(`${r.requestId} not posted: ${answer}`);
        break;
      }
      // A refusal that can heal is tried again on the next pass: stake below the minimum (403)
      // and a rate limit (429). Any other refusal stands for as long as the request is listed,
      // for example a request that already holds all the signatures it takes (409, security
      // report 2026-12-22), so the request is given up on once, like a spec that cannot be run.
      if (HEALS.has(posted.status)) {
        log.push(`${r.requestId} not posted: ${answer}`);
        continue;
      }
      handled.push(r.requestId);
      log.push(`${r.requestId} refused by the queue for good: ${answer}`);
      continue;
    }
    handled.push(r.requestId);
    log.push(`${r.requestId} ${decision.approve ? "approved" : "rejected"}: ${decision.reason}`);
  }
  return { handled, log };
}
