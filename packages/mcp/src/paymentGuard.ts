// Before an agent pays an x402 or MPP seller with its own tools, ask @arl/payment-guard. The score,
// unknown-seller amount, chain lookup and optional Proof Rail receipt check all run in
// checkPayee (packages/payment-guard/src/index.ts). This tool adds the agent's own limits and
// returns allow or deny with a reason code for each. It does not pay, sign or hold a key.

import {
  arlMppAuthorize,
  ArlPaymentRefused,
  checkPayee,
  type ArlDecision,
  type ArlGuardOptions,
} from "../../payment-guard/src/index.ts";
import { BASE_MAINNET_TASK_DEPLOYMENTS } from "../../protocol/src/deployments.ts";

import type { PayeeCheck } from "./payee.ts";
import type { Tool } from "./server.ts";

/**
 * USDC on Base Mainnet. x402 payments on Base are in this token, and it is the USDC address the
 * protocol records for USDC jobs. An accepts entry with any other asset is `unknown_asset` unless
 * the agent lists it in `limits.assets`. The payment guard does not look at the asset.
 */
export const BASE_USDC = BASE_MAINNET_TASK_DEPLOYMENTS.USDC.token;

const BASE_NETWORK = "eip155:8453";

export interface PaymentReason {
  code: string;
  message: string;
}

export interface PaymentDecision {
  decision: "allow" | "deny";
  reasons: PaymentReason[];
  payTo: string;
  network: string;
  /** Atomic units of the asset, from `amount` or `maxAmountRequired`: the larger when both are sent. */
  amount: string;
  asset: string | null;
  scoreBps: number | null;
  agentId: string | null;
  proof: string | null;
  /** The payment guard's own approval, before the agent's limits. */
  guardApproved: boolean;
  guardReason: string;
  /** Present when `limits.proofRail` was set. */
  proofRail?: PayeeCheck | null;
}

export type X402PaymentToolOptions = PaymentToolOptions;

interface PaymentToolOptions {
  /** Defaults to global fetch. Tests pass a fake so the live API is never called. */
  fetch?: typeof fetch;
  /** Agent API base. Default https://arlcoin.io/api/v1, inside the payment guard. */
  apiBase?: string;
  /** Clock for the optional Proof Rail receipt age check. */
  now?: () => number;
}

interface Limits {
  maxAmount: string;
  networks?: string[];
  assets?: string[];
  minScoreBps?: number;
  maxUnknownAmount?: string;
  anyEvmChain?: boolean;
  proofRail?: { receipt: unknown; maxAgeHours?: number };
}

interface Payment {
  network: string;
  payTo: string;
  amount: string;
  asset: string | null;
}

export class PaymentInputError extends Error {
  override name = "ToolInputError";
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function decimal(v: unknown, what: string): string {
  if (typeof v !== "string" || !/^[0-9]{1,78}$/.test(v)) {
    throw new PaymentInputError(`${what} must be a whole number of atomic units`);
  }
  return v;
}

function text(v: unknown, what: string, max: number): string {
  if (typeof v !== "string" || v === "" || v.length > max) {
    throw new PaymentInputError(`${what} must be a string`);
  }
  return v;
}

function stringList(v: unknown, what: string): string[] {
  if (!Array.isArray(v) || v.length > 32) {
    throw new PaymentInputError(`${what} must be an array of at most 32 strings`);
  }
  return v.map((item, i) => text(item, `${what}[${String(i)}]`, 128));
}

function parseAccepts(v: unknown): Payment {
  if (!isRecord(v)) throw new PaymentInputError("accepts must be an object");
  const network = text(v.network, "accepts.network", 64);
  const payTo = text(v.payTo, "accepts.payTo", 128);
  const amount = v.amount === undefined ? undefined : decimal(v.amount, "accepts.amount");
  const legacy =
    v.maxAmountRequired === undefined
      ? undefined
      : decimal(v.maxAmountRequired, "accepts.maxAmountRequired");
  // x402 v2 sends `amount`; v1 sent `maxAmountRequired`. When both are sent the larger is judged,
  // as the guard does: nothing here knows which one the payment will use.
  const resolved =
    amount !== undefined && legacy !== undefined && BigInt(legacy) > BigInt(amount)
      ? legacy
      : (amount ?? legacy);
  if (resolved === undefined) {
    throw new PaymentInputError(
      "accepts.amount or accepts.maxAmountRequired must be a whole number of atomic units",
    );
  }
  let asset: string | null = null;
  if (v.asset !== undefined) asset = text(v.asset, "accepts.asset", 128);
  return { network, payTo, amount: resolved, asset };
}

function parseLimits(v: unknown): Limits {
  if (!isRecord(v)) throw new PaymentInputError("limits must be an object");
  const limits: Limits = { maxAmount: decimal(v.maxAmount, "limits.maxAmount") };
  if (v.networks !== undefined) limits.networks = stringList(v.networks, "limits.networks");
  if (v.assets !== undefined) limits.assets = stringList(v.assets, "limits.assets");
  if (v.minScoreBps !== undefined) {
    const n = v.minScoreBps;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 10000) {
      throw new PaymentInputError("limits.minScoreBps must be an integer from 0 to 10000");
    }
    limits.minScoreBps = n;
  }
  if (v.maxUnknownAmount !== undefined) {
    limits.maxUnknownAmount = decimal(v.maxUnknownAmount, "limits.maxUnknownAmount");
  }
  if (v.anyEvmChain !== undefined) {
    if (typeof v.anyEvmChain !== "boolean") {
      throw new PaymentInputError("limits.anyEvmChain must be a boolean");
    }
    limits.anyEvmChain = v.anyEvmChain;
  }
  if (v.proofRail !== undefined) {
    if (!isRecord(v.proofRail) || !("receipt" in v.proofRail)) {
      throw new PaymentInputError("limits.proofRail.receipt is required when proofRail is set");
    }
    const proofRail: { receipt: unknown; maxAgeHours?: number } = {
      receipt: v.proofRail.receipt,
    };
    if (v.proofRail.maxAgeHours !== undefined) {
      const max = v.proofRail.maxAgeHours;
      if (typeof max !== "number" || !Number.isFinite(max) || max < 0 || max > 720) {
        throw new PaymentInputError("limits.proofRail.maxAgeHours must be between 0 and 720");
      }
      proofRail.maxAgeHours = max;
    }
    limits.proofRail = proofRail;
  }
  return limits;
}

/**
 * Default networks are the chains checkPayee covers: Base, plus any other `eip155:` chain when
 * `anyEvmChain` is set. An explicit `limits.networks` replaces that default. A network outside the
 * list is refused here even when the amount is small enough that the guard would allow it.
 */
function networkAllowed(network: string, limits: Limits): boolean {
  if (limits.networks !== undefined) return limits.networks.includes(network);
  if (network === BASE_NETWORK || network === "base") return true;
  return limits.anyEvmChain === true && /^eip155:[0-9]+$/.test(network);
}

function assetAllowed(asset: string | null, limits: Limits): boolean {
  if (asset === null) return false;
  const allowed = limits.assets ?? [BASE_USDC];
  const want = asset.toLowerCase();
  return allowed.some((a) => a.toLowerCase() === want);
}

/** A denial from checkPayee. Approvals return null; the message is the guard's own reason. */
function guardDenial(d: ArlDecision): PaymentReason | null {
  if (d.approve) return null;
  // withProofRail runs only after the record passed, then may refuse. The score is still set.
  if (d.proofRail !== undefined || d.reason.includes("Proof Rail")) {
    return { code: "proof_rail", message: d.reason };
  }
  if (d.lookupFailed === true) return { code: "lookup_failed", message: d.reason };
  if (d.scoreBps !== null) return { code: "low_score", message: d.reason };
  return { code: "unknown_seller", message: d.reason };
}

function guardOptions(opts: PaymentToolOptions, limits: Limits): ArlGuardOptions {
  const o: ArlGuardOptions = {};
  if (opts.fetch !== undefined) o.fetch = opts.fetch;
  if (opts.apiBase !== undefined) o.apiBase = opts.apiBase;
  if (limits.minScoreBps !== undefined) o.minScoreBps = limits.minScoreBps;
  if (limits.maxUnknownAmount !== undefined) o.maxUnknownAmount = BigInt(limits.maxUnknownAmount);
  if (limits.anyEvmChain !== undefined) o.anyEvmChain = limits.anyEvmChain;
  if (limits.proofRail !== undefined) {
    const pr = limits.proofRail;
    o.proofRail = {
      receipt: () => Promise.resolve(pr.receipt),
      ...(pr.maxAgeHours !== undefined ? { maxAgeHours: pr.maxAgeHours } : {}),
      ...(opts.now !== undefined ? { now: opts.now } : {}),
    };
  }
  return o;
}

const limitsSchema = {
  type: "object",
  description: "What this agent is willing to pay, on top of the payment guard.",
  properties: {
    maxAmount: {
      type: "string",
      description: "Most this agent pays in one payment, in atomic units",
    },
    networks: {
      type: "array",
      items: { type: "string" },
      description:
        "Networks this agent pays on. Default: Base (eip155:8453). With anyEvmChain, any eip155 network.",
    },
    assets: {
      type: "array",
      items: { type: "string" },
      description: "Token addresses this agent pays. Default: USDC on Base.",
    },
    minScoreBps: {
      type: "integer",
      minimum: 0,
      maximum: 10000,
      description: "Lowest verified ARL score to pay. Default 7000.",
    },
    maxUnknownAmount: {
      type: "string",
      description:
        "Most this agent pays a seller with no ARL record, in atomic units. Default 10000.",
    },
    anyEvmChain: {
      type: "boolean",
      description:
        "Also look the seller up on other eip155 networks, by the same address. Default false.",
    },
    proofRail: {
      type: "object",
      description:
        "A Proof Rail payee-check receipt this agent already holds. Off when omitted. The tool never buys or fetches one.",
      properties: {
        receipt: { description: "The receipt object, or null when there is none." },
        maxAgeHours: { type: "number", minimum: 0, maximum: 720 },
      },
      required: ["receipt"],
      additionalProperties: false,
    },
  },
  required: ["maxAmount"],
  additionalProperties: false,
};

function paymentDecision(payment: Payment, limits: Limits, guard: ArlDecision): PaymentDecision {
  const reasons: PaymentReason[] = [];
  if (!assetAllowed(payment.asset, limits)) {
    const shown = payment.asset ?? "none";
    reasons.push({
      code: "unknown_asset",
      message: `asset ${shown} is not an asset this agent pays`,
    });
  }
  if (!networkAllowed(payment.network, limits)) {
    reasons.push({
      code: "wrong_network",
      message: `network ${payment.network} is not one this agent pays on`,
    });
  }
  if (BigInt(payment.amount) > BigInt(limits.maxAmount)) {
    reasons.push({
      code: "over_limit",
      message: `amount ${payment.amount} exceeds maxAmount ${limits.maxAmount}`,
    });
  }
  const denial = guardDenial(guard);
  if (denial) reasons.push(denial);
  const decision: PaymentDecision = {
    decision: reasons.length === 0 ? "allow" : "deny",
    reasons: reasons.length === 0 ? [{ code: "allowed", message: guard.reason }] : reasons,
    payTo: payment.payTo,
    network: payment.network,
    amount: payment.amount,
    asset: payment.asset,
    scoreBps: guard.scoreBps,
    agentId: guard.agentId,
    proof: guard.proof,
    guardApproved: guard.approve,
    guardReason: guard.reason,
    ...(guard.proofRail !== undefined ? { proofRail: guard.proofRail } : {}),
  };
  return decision;
}

/** The MCP tool. `fetch` and `now` are for tests; nothing here calls the live API on its own. */
export function x402PaymentTool(opts: PaymentToolOptions = {}): Tool {
  return {
    name: "arl_check_x402_payment",
    description:
      "Before paying an x402 seller, decide whether this payment is allowed. Pass one accepts entry and this agent's limits. The seller's verified ARL score, a small allowance for a seller with no record, the chain lookup and an optional Proof Rail receipt are checked by @arl/payment-guard (the same rules as its x402 callback). The limits also refuse an amount above maxAmount, a network the agent did not allow (Base by default), and an asset other than the ones it allows (USDC on Base by default). Returns allow or deny, with a reason code and a message for each. This tool does not pay, sign or hold a key.",
    inputSchema: {
      type: "object",
      properties: {
        accepts: {
          type: "object",
          description:
            "One entry of the seller's x402 accepts array. Extra fields (scheme, extra, maxTimeoutSeconds) are ignored.",
          properties: {
            network: { type: "string", description: "CAIP-2 network, for example eip155:8453" },
            payTo: { type: "string", description: "Seller wallet that receives the payment" },
            amount: {
              type: "string",
              description: "Amount in the asset's atomic units (x402 v2)",
            },
            maxAmountRequired: {
              type: "string",
              description:
                "Amount in atomic units (x402 v1). When amount is sent too, the larger is judged.",
            },
            asset: { type: "string", description: "Token contract the payment is in" },
          },
          required: ["network", "payTo"],
          additionalProperties: true,
        },
        limits: limitsSchema,
      },
      required: ["accepts", "limits"],
      additionalProperties: false,
    },
    async run(args): Promise<PaymentDecision> {
      const accepts = parseAccepts(args.accepts);
      const limits = parseLimits(args.limits);
      const guard = await checkPayee(
        { network: accepts.network, payTo: accepts.payTo, amount: accepts.amount },
        guardOptions(opts, limits),
      );
      return paymentDecision(accepts, limits, guard);
    },
  };
}

export function mppPaymentTool(opts: PaymentToolOptions = {}): Tool {
  return {
    name: "arl_check_mpp_payment",
    description:
      "Check an MPP payment before signing. Pass the resolved challenge (network, recipient, atomic amount and token address) and caller limits. Uses arlMppAuthorize to check the seller's Base record. Returns allow or deny, reasons and a proof link when available. Never pays or signs.",
    inputSchema: {
      type: "object",
      properties: {
        challenge: {
          type: "object",
          description: "Resolved MPP charge from the selected mppx payment plan.",
          properties: {
            network: { type: "string", description: "CAIP-2 network, for example eip155:8453" },
            recipient: { type: "string", description: "Seller wallet" },
            amount: { type: "string", description: "Atomic units as a decimal string" },
            asset: { type: "string", description: "Token contract address" },
          },
          required: ["network", "recipient", "amount", "asset"],
          additionalProperties: false,
        },
        limits: limitsSchema,
      },
      required: ["challenge", "limits"],
      additionalProperties: false,
    },
    async run(args): Promise<PaymentDecision> {
      const q = args.challenge;
      if (!isRecord(q)) throw new PaymentInputError("challenge must be an object");
      const network = text(q.network, "challenge.network", 64);
      const recipient = text(q.recipient, "challenge.recipient", 128);
      if (!/^0x[0-9a-fA-F]{40}$/.test(recipient)) {
        throw new PaymentInputError("challenge.recipient must be an EVM address");
      }
      const amount = decimal(q.amount, "challenge.amount");
      const asset = text(q.asset, "challenge.asset", 128);
      const limits = parseLimits(args.limits);
      // mppx allows cross-chain lookup by default. Keep the MCP network policy Base-only unless opted in.
      let guard: ArlDecision | undefined;
      const authorize = arlMppAuthorize({
        ...guardOptions(opts, limits),
        anyEvmChain: limits.anyEvmChain ?? false,
        onDecision: (d) => {
          guard = d;
        },
      });
      try {
        await authorize({ requirement: { network, recipient, amount: BigInt(amount) } });
      } catch (error) {
        if (!(error instanceof ArlPaymentRefused)) throw error;
        guard = error.decision;
      }
      if (!guard) throw new Error("Missing MPP payment decision");
      return paymentDecision({ network, payTo: recipient, amount, asset }, limits, guard);
    },
  };
}
