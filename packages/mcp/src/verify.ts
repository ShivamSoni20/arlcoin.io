// Check a claim with one call: "the tests of this repository pass at this commit". Made for work
// an AI assistant says it finished. `arl_request_verification` builds the pinned spec
// (packages/verifier/src/claim.ts), knows the result a passing run must produce and opens a
// request on the verification queue (queue.ts); staked validators re-run the tests in an isolated
// container and sign what they got. `arl_get_verification` reads the signatures back and decides
// with the stake each signer holds at the block read. Nothing is signed or paid by these tools;
// when the queue charges a fee, the terms are returned for the user's own wallet to pay.

import type { Address, Hex } from "viem";

import {
  BASE_MAINNET_RETIRED_EVALUATORS,
  BASE_MAINNET_TASK_DEPLOYMENTS,
  decideVerdict,
  type TaskDeployment,
  type Token,
} from "../../protocol/src/index.ts";
import {
  CLAIM_RUNTIMES,
  passDeliverable,
  testsPassSpec,
  type ClaimRuntime,
} from "../../verifier/src/claim.ts";
import {
  MAX_NUMBER_CHECKS,
  NUMBER_OPS,
  matchDeliverable,
  numbersMatchSpec,
  numbersOf,
  type NumberCheck,
} from "../../verifier/src/numbers.ts";
import {
  MAX_CALC_CHECKS,
  calcDeliverable,
  calcMatchSpec,
  calcOf,
  type CalcCheck,
} from "../../verifier/src/calc.ts";
import {
  CODE_LANGUAGES,
  MAX_CODE_LENGTH,
  MAX_OUTPUT_LENGTH,
  MAX_CODE_LINE,
  codeDeliverable,
  codeOf,
  codeRunsSpec,
  type CodeClaim,
} from "../../verifier/src/code.ts";
import {
  MAX_SOURCE_FIGURES,
  MAX_SOURCE_LENGTH,
  sourceDeliverable,
  sourceMatchSpec,
  sourceOf,
  type SourceFigure,
} from "../../verifier/src/source.ts";
import { SpecError, parseSpec, specHash, type ReexecSpec } from "../../verifier/src/spec.ts";
import { resolveCommit, type RefsCall } from "./gitRef.ts";
import type { Tool } from "./server.ts";

/** Where the request queue answers, and the page that shows one request to a person. */
export const QUEUE_API = "https://arlcoin.io/api/v1";
export const PROOF_PAGE = "https://arlcoin.io/verify/";

/** Smallest free stake for a signature to count: 100 ARL, the queue's documented default. */
export const VERIFY_MIN_STAKE = 100n * 10n ** 18n;

/** Sends one request to the queue and returns its answer. */
export type QueueCall = (request: Request) => Promise<Response>;

export interface VerifyChain {
  getChainId(): Promise<number>;
  getBlock(args?: { blockNumber: bigint }): Promise<{ number: bigint; timestamp: bigint }>;
  readContract(args: {
    address: Address;
    abi: readonly unknown[];
    functionName: string;
    args?: readonly unknown[];
    blockNumber?: bigint;
  }): Promise<unknown>;
}

export interface VerifyOptions {
  chain: VerifyChain;
  deployments?: Record<Token, TaskDeployment>;
  /** Earlier evaluators per token; a verdict signed for one of them is still read. */
  retired?: Record<Token, readonly Address[]>;
  /** How the queue is reached; over https at QUEUE_API by default. */
  queue?: QueueCall;
  /** A fresh request id (32 random bytes by default). */
  newRequestId?: () => Hex;
  /** How a repository's branches and tags are read, to resolve a name to a commit id. */
  refs?: RefsCall;
}

/**
 * The evaluator a request's verdicts are read for: today's, unless none of them names it and
 * some name an earlier evaluator of the same token (the newest such one).
 */
function signedFor(signatures: unknown[], current: Address, retired: readonly Address[]): Address {
  const named = new Set<string>();
  for (const s of signatures) {
    const ev = (s as { evaluator?: unknown } | null)?.evaluator;
    if (typeof ev === "string") named.add(ev.toLowerCase());
  }
  if (named.has(current.toLowerCase())) return current;
  return retired.find((ev) => named.has(ev.toLowerCase())) ?? current;
}

/** Reported to the caller as its own mistake (the HTTP API answers 400 for this name). */
class VerifyInputError extends Error {
  override name = "ToolInputError";
}

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
const COMMIT = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
// A full id in any letter case: never looked up as a branch or tag name.
const FULL_ID = /^([0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/;

const stakeAbi = [
  {
    type: "function",
    name: "stakeOf",
    stateMutability: "view",
    inputs: [{ type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "lockedOf",
    stateMutability: "view",
    inputs: [{ type: "address" }],
    outputs: [{ type: "uint256" }],
  },
] as const;

function randomId(): Hex {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `0x${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** The queue's own error text, when it sent one. */
const detail = (v: unknown, fallback: string) => (typeof v === "string" ? v : fallback);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function runtimeOf(v: unknown): ClaimRuntime {
  if (v === undefined) return "node";
  if (!(CLAIM_RUNTIMES as readonly unknown[]).includes(v)) {
    throw new VerifyInputError(`runtime must be one of ${CLAIM_RUNTIMES.join(", ")}`);
  }
  return v as ClaimRuntime;
}

/** The spec and expected result of a tests-pass claim, from the tool's arguments. */
export function claimFromArgs(args: Record<string, unknown>): {
  spec: ReexecSpec;
  specHash: Hex;
  deliverable: Hex;
  claim: TestsPassClaim;
} {
  const repository = args.repository;
  if (typeof repository !== "string" || !repository.startsWith("https://")) {
    throw new VerifyInputError("repository must be an https:// URL that git can clone");
  }
  const commit = args.commit;
  if (typeof commit !== "string" || !COMMIT.test(commit)) {
    throw new VerifyInputError("commit must be the full commit id (40 lowercase hex characters)");
  }
  const directory = args.directory;
  if (directory !== undefined && typeof directory !== "string") {
    throw new VerifyInputError("directory must be a path inside the repository");
  }
  const runtime = runtimeOf(args.runtime);
  let spec: ReexecSpec;
  try {
    spec = testsPassSpec({
      repository,
      commit,
      runtime,
      ...(directory !== undefined ? { directory } : {}),
    });
  } catch (e) {
    if (e instanceof SpecError) throw new VerifyInputError(e.message);
    throw e;
  }
  return {
    spec,
    specHash: specHash(spec),
    deliverable: passDeliverable(spec),
    claim: { kind: "tests-pass", repository, commit, directory: directoryOf(spec), runtime },
  };
}

export interface TestsPassClaim {
  kind: "tests-pass";
  repository: string;
  commit: string;
  /** Directory inside the repository the tests ran in; "" for its root. */
  directory: string;
  runtime: ClaimRuntime;
}

function directoryOf(spec: ReexecSpec): string {
  return spec.workdir === "repo" ? "" : spec.workdir.replace(/^repo\//, "");
}

/**
 * Reads a queued request back as a tests-pass claim: only when its spec is exactly what
 * `testsPassSpec` builds for its own repository, commit, directory and runtime, and its
 * deliverable is that spec's passing result. Anything else is a custom request.
 */
export function claimOf(spec: ReexecSpec, deliverable: string): TestsPassClaim | undefined {
  const input = spec.inputs[0];
  if (spec.inputs.length !== 1 || input?.kind !== "git") return undefined;
  const hash = specHash(spec);
  for (const runtime of CLAIM_RUNTIMES) {
    const directory = directoryOf(spec);
    let built: ReexecSpec;
    try {
      built = testsPassSpec({
        repository: input.url,
        commit: input.commit,
        runtime,
        directory,
        seconds: spec.limits.seconds,
        memoryMb: spec.limits.memory_mb,
      });
    } catch {
      continue;
    }
    if (specHash(built) !== hash) continue;
    if (passDeliverable(built).toLowerCase() !== deliverable.toLowerCase()) return undefined;
    return { kind: "tests-pass", repository: input.url, commit: input.commit, directory, runtime };
  }
  return undefined;
}

export interface NumbersMatchClaim {
  kind: "numbers-match";
  /** Where the file is, and the SHA-256 it must have. */
  file: string;
  sha256: string;
  checks: NumberCheck[];
}

const SHA256 = /^[0-9a-f]{64}$/;

/** The spec and expected result of a numbers-match claim, from the tool's arguments. */
export function numbersFromArgs(args: Record<string, unknown>): {
  spec: ReexecSpec;
  specHash: Hex;
  deliverable: Hex;
  claim: NumbersMatchClaim;
} {
  const file = args.file;
  if (typeof file !== "string" || !file.startsWith("https://")) {
    throw new VerifyInputError("file must be an https:// URL the CSV file can be fetched from");
  }
  const sha256 = args.sha256;
  if (typeof sha256 !== "string" || !SHA256.test(sha256)) {
    throw new VerifyInputError(
      "sha256 must be the SHA-256 of the file (64 lowercase hex characters)",
    );
  }
  if (!Array.isArray(args.checks)) {
    throw new VerifyInputError(
      `checks must be a list of 1 to ${String(MAX_NUMBER_CHECKS)} figures: { column, is, equals }`,
    );
  }
  const checks = args.checks.map((c): NumberCheck => {
    const o = isRecord(c) ? c : {};
    return {
      column: o.column as string,
      is: o.is as NumberCheck["is"],
      equals: o.equals as string,
    };
  });
  let spec: ReexecSpec;
  try {
    spec = numbersMatchSpec({ file, sha256, checks });
  } catch (e) {
    if (e instanceof SpecError) throw new VerifyInputError(e.message);
    throw e;
  }
  const read = numbersOf(spec);
  if (!read) throw new VerifyInputError("the figures could not be read back from the spec");
  return {
    spec,
    specHash: specHash(spec),
    deliverable: matchDeliverable(spec),
    claim: { kind: "numbers-match", file, sha256, checks: [...read.checks] },
  };
}

/** Reads a queued request back as a numbers-match claim, as `claimOf` does for tests. */
export function numbersClaimOf(
  spec: ReexecSpec,
  deliverable: string,
): NumbersMatchClaim | undefined {
  const read = numbersOf(spec);
  if (!read) return undefined;
  if (matchDeliverable(spec).toLowerCase() !== deliverable.toLowerCase()) return undefined;
  return { kind: "numbers-match", file: read.file, sha256: read.sha256, checks: [...read.checks] };
}

export interface CalcMatchClaim {
  kind: "calc-match";
  checks: CalcCheck[];
}

/** The spec and expected result of a calc-match claim, from the tool's arguments. */
export function calcFromArgs(args: Record<string, unknown>): {
  spec: ReexecSpec;
  specHash: Hex;
  deliverable: Hex;
  claim: CalcMatchClaim;
} {
  if (!Array.isArray(args.checks)) {
    throw new VerifyInputError(
      `checks must be a list of 1 to ${String(MAX_CALC_CHECKS)} calculations: { expr, equals }`,
    );
  }
  const checks = args.checks.map((c): CalcCheck => {
    const o = isRecord(c) ? c : {};
    return { expr: o.expr as string, equals: o.equals as string };
  });
  let spec: ReexecSpec;
  try {
    spec = calcMatchSpec(checks);
  } catch (e) {
    if (e instanceof SpecError) throw new VerifyInputError(e.message);
    throw e;
  }
  const read = calcOf(spec);
  if (!read) throw new VerifyInputError("the calculations could not be read back from the spec");
  return {
    spec,
    specHash: specHash(spec),
    deliverable: calcDeliverable(spec),
    claim: { kind: "calc-match", checks: read },
  };
}

/** Reads a queued request back as a calc-match claim, as `claimOf` does for tests. */
export function calcClaimOf(spec: ReexecSpec, deliverable: string): CalcMatchClaim | undefined {
  const read = calcOf(spec);
  if (!read) return undefined;
  if (calcDeliverable(spec).toLowerCase() !== deliverable.toLowerCase()) return undefined;
  return { kind: "calc-match", checks: read };
}

export interface SourceMatchClaim {
  kind: "source-match";
  source: string;
  figures: SourceFigure[];
}

/** The spec and expected result of a source-match claim, from the tool's arguments. */
export function sourceFromArgs(args: Record<string, unknown>): {
  spec: ReexecSpec;
  specHash: Hex;
  deliverable: Hex;
  claim: SourceMatchClaim;
} {
  if (!Array.isArray(args.figures)) {
    throw new VerifyInputError(
      `figures must be a list of 1 to ${String(MAX_SOURCE_FIGURES)} figures: { label, equals }`,
    );
  }
  const figures = args.figures.map((f): SourceFigure => {
    const o = isRecord(f) ? f : {};
    return { label: (o.label as string | undefined) ?? "", equals: o.equals as string };
  });
  let spec: ReexecSpec;
  try {
    spec = sourceMatchSpec(args.source as string, figures);
  } catch (e) {
    if (e instanceof SpecError) throw new VerifyInputError(e.message);
    throw e;
  }
  const read = sourceOf(spec);
  if (!read) throw new VerifyInputError("the figures could not be read back from the spec");
  return {
    spec,
    specHash: specHash(spec),
    deliverable: sourceDeliverable(spec),
    claim: { kind: "source-match", ...read },
  };
}

/** Reads a queued request back as a source-match claim. */
export function sourceClaimOf(spec: ReexecSpec, deliverable: string): SourceMatchClaim | undefined {
  const read = sourceOf(spec);
  if (!read) return undefined;
  if (sourceDeliverable(spec).toLowerCase() !== deliverable.toLowerCase()) return undefined;
  return { kind: "source-match", ...read };
}

export interface CodeRunsClaim extends CodeClaim {
  kind: "code-runs";
}

/** The spec and expected result of a code-runs claim, from the tool's arguments. */
export function codeFromArgs(args: Record<string, unknown>): {
  spec: ReexecSpec;
  specHash: Hex;
  deliverable: Hex;
  claim: CodeRunsClaim;
} {
  let spec: ReexecSpec;
  try {
    spec = codeRunsSpec({
      language: (args.language ?? "python") as CodeClaim["language"],
      code: args.code as string,
      output: (args.output as string | undefined) ?? "",
      ...(args.line === undefined ? {} : { line: args.line as number }),
    });
  } catch (e) {
    if (e instanceof SpecError) throw new VerifyInputError(e.message);
    throw e;
  }
  const read = codeOf(spec);
  if (!read) throw new VerifyInputError("the code could not be read back from the spec");
  return {
    spec,
    specHash: specHash(spec),
    deliverable: codeDeliverable(spec),
    claim: { kind: "code-runs", ...read },
  };
}

/** Reads a queued request back as a code-runs claim. */
export function codeClaimOf(spec: ReexecSpec, deliverable: string): CodeRunsClaim | undefined {
  const read = codeOf(spec);
  if (!read) return undefined;
  if (codeDeliverable(spec).toLowerCase() !== deliverable.toLowerCase()) return undefined;
  return { kind: "code-runs", ...read };
}

const SOURCE_MEANING = {
  approved:
    "Staked validators each read every number in the document text in an isolated container without network, and every stated figure is in it.",
  rejected:
    "Staked validators read the document text in an isolated container without network and did not find every stated figure in it: the claim does not hold as stated.",
  pending:
    "Waiting for validators to read the document. Ask again shortly; a request stays open for 7 days.",
  undecided: "The request closed before enough staked validators agreed.",
} as const;

const CODE_MEANING = {
  approved:
    "Staked validators each ran the code in its pinned image in an isolated container without network: it finished without error and printed what was stated.",
  rejected:
    "Staked validators ran the code in an isolated container without network and it failed, did not finish in time or printed something else: the claim does not hold as stated.",
  pending:
    "Waiting for validators to run the code. Ask again shortly; a request stays open for 7 days.",
  undecided: "The request closed before enough staked validators agreed.",
} as const;

const CALC_MEANING = {
  approved:
    "Staked validators each recomputed every calculation exactly (decimal arithmetic) in an isolated container without network, and every stated result held.",
  rejected:
    "Staked validators recomputed the calculations exactly in an isolated container without network and did not get the stated results: the claim does not hold as stated.",
  pending:
    "Waiting for validators to recompute the calculations. Ask again shortly; a request stays open for 7 days.",
  undecided: "The request closed before enough staked validators agreed.",
} as const;

const NUMBERS_MEANING = {
  approved:
    "Staked validators each fetched this exact file (matched by its SHA-256), recomputed the figures in an isolated container without network, and every stated figure held.",
  rejected:
    "Staked validators fetched this exact file (matched by its SHA-256), recomputed the figures in an isolated container without network and did not get the stated figures: the claim does not hold as stated.",
  pending:
    "Waiting for validators to recompute the figures. Ask again shortly; a request stays open for 7 days.",
  undecided: "The request closed before enough staked validators agreed.",
} as const;

const MEANING = {
  approved:
    "Staked validators each re-ran the tests at this exact commit in an isolated container without network, and every test passed.",
  rejected:
    "Staked validators re-ran the tests at this exact commit in an isolated container without network and did not get a passing run: the claim does not hold as stated.",
  pending:
    "Waiting for validators to re-run the tests. Ask again shortly; a request stays open for 7 days.",
  undecided: "The request closed before enough staked validators agreed.",
} as const;

export function verificationTools(opts: VerifyOptions): Tool[] {
  const deployments = opts.deployments ?? BASE_MAINNET_TASK_DEPLOYMENTS;
  const retired = opts.retired ?? BASE_MAINNET_RETIRED_EVALUATORS;
  const queue: QueueCall = opts.queue ?? ((request) => fetch(request));
  const newRequestId = opts.newRequestId ?? randomId;

  async function answer(res: Response): Promise<Record<string, unknown>> {
    try {
      const v: unknown = await res.json();
      return isRecord(v) ? v : {};
    } catch {
      return {};
    }
  }

  /** Opens the request for a built claim on the queue; shared by the request tools. */
  async function open(
    built: { spec: ReexecSpec; specHash: Hex; deliverable: Hex; claim: object },
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const token = args.token === undefined ? "ARL" : args.token;
    if (token !== "ARL" && token !== "USDC") {
      throw new VerifyInputError('token must be "ARL" or "USDC"');
    }
    const requestId = newRequestId();
    const body = {
      requestId,
      spec: built.spec,
      deliverable: built.deliverable,
      token,
      ...(args.agentId !== undefined ? { agentId: args.agentId } : {}),
      ...(args.subject !== undefined ? { subject: args.subject } : {}),
      ...(args.assistant !== undefined ? { assistant: args.assistant } : {}),
      ...(args.paymentTx !== undefined ? { paymentTx: args.paymentTx } : {}),
    };
    const res = await queue(
      new Request(`${QUEUE_API}/requests`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
    const out = await answer(res);
    if (res.status === 402) {
      return {
        status: "payment_required",
        claim: built.claim,
        fee: out.fee,
        next: "Nothing was opened. Transfer one of the listed amounts to the recipient on Base from the user's own wallet, then call this tool again with the same arguments and paymentTx set to the transaction hash.",
      };
    }
    if (res.status === 400 || res.status === 409) {
      throw new VerifyInputError(detail(out.error, "the queue refused the request"));
    }
    if (res.status !== 201) {
      throw new Error(
        `the queue answered ${String(res.status)}: ${detail(out.error, "no detail")}`,
      );
    }
    return {
      status: "open",
      requestId,
      claim: built.claim,
      specHash: built.specHash,
      deliverable: built.deliverable,
      evaluator: deployments[token].evaluator,
      expiresAt: out.expiresAt,
      proof: `${PROOF_PAGE}?id=${requestId}`,
      next: "Validators pick the request up within about a minute. Call arl_get_verification with this requestId, or open the proof page.",
    };
  }

  return [
    {
      name: "arl_request_verification",
      description:
        'Have a claim checked instead of believed: "the tests of this repository pass at this commit". Use it for code an AI assistant (or anyone) says is finished. Opens a request on ARL\'s verification queue; staked validators re-run the tests in an isolated container without network and sign the result. Needs a public https repository and a commit: the full commit id, or a branch, tag or short id that is resolved to the full id before the request opens. Pick the runtime the project uses: "npm" installs the locked dependencies (package-lock.json) and runs npm test; "pytest" installs requirements.txt and runs pytest; "node" (node --test) and "python" (python -m unittest discover) run from the checkout alone, with no install. Returns a requestId and a proof page; read the outcome with arl_get_verification. Checks only what can be re-run, never opinions. If the queue charges a fee, the terms are returned instead: the user pays them from their own wallet and the call is repeated with paymentTx.',
      inputSchema: {
        type: "object",
        properties: {
          repository: { type: "string", description: "https URL of the public git repository" },
          commit: {
            type: "string",
            description:
              "Full commit id (40 hex characters). A branch, a tag or a short id is also taken: it is resolved once to the full id it names now, and the check is pinned to that id",
          },
          runtime: { type: "string", enum: [...CLAIM_RUNTIMES], default: "node" },
          directory: {
            type: "string",
            description: "Directory inside the repository to run the tests in (default: its root)",
          },
          agentId: {
            type: "string",
            description: "ERC-8004 id of the agent that did the work, to add it to its record",
          },
          subject: {
            type: "object",
            description:
              'The agent that did the work, by its account on the platform it works on, when it has no ERC-8004 id: { "platform": "virtuals-acp", "account": "0x…" }. Adds the check to its record on arlcoin.io/agent',
            properties: {
              platform: {
                type: "string",
                description: 'Short lowercase slug, like "virtuals-acp" or "fetch"',
              },
              account: {
                type: "string",
                description: "The agent's account there (up to 128 characters)",
              },
            },
            required: ["platform", "account"],
            additionalProperties: false,
          },
          assistant: {
            type: "string",
            description:
              'What wrote the work, as the requester states it: "chatgpt", "claude", "cursor", "copilot", "gemini", "human" or another short label. Optional; stored as stated, not checked',
          },
          token: { type: "string", enum: ["ARL", "USDC"], default: "ARL" },
          paymentTx: {
            type: "string",
            description: "Hash of the fee payment on Base, when the queue asked for one",
          },
        },
        required: ["repository", "commit"],
        additionalProperties: false,
      },
      async run(args) {
        const { repository, commit } = args;
        if (typeof repository !== "string" || typeof commit !== "string" || FULL_ID.test(commit)) {
          return await open(claimFromArgs(args), args);
        }
        // A branch, a tag or a short id: read which commit it names now and pin the check to it.
        const ref = commit.trim();
        const pinned = await resolveCommit(repository, ref, opts.refs);
        const out = await open(claimFromArgs({ ...args, commit: pinned }), args);
        return { ...out, resolved: { from: ref, commit: pinned } };
      },
    },
    {
      name: "arl_get_verification",
      description:
        "Read the outcome of a verification request: approved, rejected, pending or undecided, with the validators that signed. A signature counts only from a signer with enough free stake on the ARL verified evaluator at the block read (default: 2 signers, 100 ARL each). For a tests-pass claim it also returns the repository, commit and what the outcome means.",
      inputSchema: {
        type: "object",
        properties: {
          requestId: { type: "string", description: "0x + 64 hex, from arl_request_verification" },
          threshold: { type: "integer", minimum: 1, maximum: 32, default: 2 },
        },
        required: ["requestId"],
        additionalProperties: false,
      },
      async run(args) {
        const id = args.requestId;
        if (typeof id !== "string" || !BYTES32.test(id)) {
          throw new VerifyInputError("requestId must be 0x + 64 hex");
        }
        const threshold = args.threshold === undefined ? 2 : Number(args.threshold);
        if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 32) {
          throw new VerifyInputError("threshold must be 1 to 32");
        }
        const requestId = id.toLowerCase() as Hex;
        const res = await queue(new Request(`${QUEUE_API}/requests/${requestId}`));
        if (res.status === 404) throw new VerifyInputError("no such request");
        const r = await answer(res);
        if (res.status !== 200) {
          throw new Error(
            `the queue answered ${String(res.status)}: ${detail(r.error, "no detail")}`,
          );
        }
        const deliverable = r.deliverable;
        if (typeof deliverable !== "string" || !BYTES32.test(deliverable)) {
          throw new Error("the queue returned a request without a deliverable");
        }
        const token: Token = r.token === "USDC" ? "USDC" : "ARL";
        const current = deployments[token].evaluator;
        const signatures: unknown[] = Array.isArray(r.signatures) ? r.signatures : [];
        // A request decided before a redeploy carries verdicts signed for the evaluator of its
        // day. They are read for that evaluator; the signers' stake counts where it is now.
        const evaluator = signedFor(signatures, current, retired[token]);
        const open = r.open === true;
        const proof = `${PROOF_PAGE}?id=${requestId}`;
        let spec: ReexecSpec;
        try {
          spec = parseSpec(r.spec);
        } catch {
          return {
            requestId,
            status: open ? "pending" : "undecided",
            claim: { kind: "custom" },
            meaning: "The request's spec is not a valid arl-reexec/1 spec; validators refuse it.",
            approvals: [],
            rejections: [],
            threshold,
            proof,
          };
        }
        const hash = specHash(spec);
        const [chainId, head] = await Promise.all([opts.chain.getChainId(), opts.chain.getBlock()]);
        if (chainId !== deployments[token].chainId) {
          throw new Error(`the RPC is on chain ${String(chainId)}`);
        }
        const free = async (ev: Address, validator: Address) => {
          const read = (functionName: string) =>
            opts.chain.readContract({
              address: ev,
              abi: stakeAbi,
              functionName,
              args: [validator],
              blockNumber: head.number,
            }) as Promise<bigint>;
          const [staked, locked] = await Promise.all([read("stakeOf"), read("lockedOf")]);
          return staked - locked;
        };
        const stake = async (ev: Address, validator: Address) => {
          if (ev.toLowerCase() === current.toLowerCase()) return free(ev, validator);
          const [then, now] = await Promise.all([free(ev, validator), free(current, validator)]);
          return then > now ? then : now;
        };
        const decision = await decideVerdict(
          signatures,
          {
            chainId,
            evaluator,
            requestId,
            specHash: hash,
            deliverable: deliverable as Hex,
            threshold,
            minStake: VERIFY_MIN_STAKE,
          },
          stake,
        );
        const status =
          decision.outcome === "undecided" ? (open ? "pending" : "undecided") : decision.outcome;
        const claim = claimOf(spec, deliverable);
        const numbers = claim ? undefined : numbersClaimOf(spec, deliverable);
        const calc = claim || numbers ? undefined : calcClaimOf(spec, deliverable);
        const source = claim || numbers || calc ? undefined : sourceClaimOf(spec, deliverable);
        const code =
          claim || numbers || calc || source ? undefined : codeClaimOf(spec, deliverable);
        return {
          requestId,
          status,
          claim: claim ?? numbers ?? calc ?? source ?? code ?? { kind: "custom" },
          meaning: claim
            ? MEANING[status]
            : numbers
              ? NUMBERS_MEANING[status]
              : calc
                ? CALC_MEANING[status]
                : source
                  ? SOURCE_MEANING[status]
                  : code
                    ? CODE_MEANING[status]
                    : "A custom request: the outcome says whether the validators' re-run produced the stated deliverable.",
          approvals: decision.approvals,
          postQuantum: decision.postQuantum,
          rejections: decision.rejections,
          ignored: decision.ignored.length,
          threshold,
          minStake: VERIFY_MIN_STAKE.toString(),
          specHash: hash,
          deliverable,
          evaluator,
          chainId,
          block: head.number.toString(),
          createdAt: r.createdAt,
          expiresAt: r.expiresAt,
          ...(typeof r.agentId === "string" ? { agentId: r.agentId } : {}),
          ...(typeof r.subject === "object" && r.subject !== null ? { subject: r.subject } : {}),
          ...(typeof r.assistant === "string" ? { assistant: r.assistant } : {}),
          proof,
        };
      },
    },
    {
      name: "arl_request_numbers_check",
      description:
        'Have figures checked instead of believed: "column X of this CSV file sums to Y" (also count, mean, min, max). Use it for a total, an average or a row count that an AI assistant (or anyone) reports from a spreadsheet or a data export. Name the file by an https URL and its SHA-256; staked validators fetch that exact file, recompute each figure in an isolated container without network and sign the result. A computed value is rounded half up to the number of decimals the stated figure is written with. Returns the requestId and a proof page; read the outcome with arl_get_verification. Nothing is signed or paid by this tool',
      inputSchema: {
        type: "object",
        properties: {
          file: {
            type: "string",
            description: "https URL of the CSV file (UTF-8, first row holds the column names)",
          },
          sha256: {
            type: "string",
            description: "SHA-256 of the file (64 lowercase hex characters)",
          },
          checks: {
            type: "array",
            minItems: 1,
            maxItems: MAX_NUMBER_CHECKS,
            items: {
              type: "object",
              properties: {
                column: { type: "string", description: "Column name, as in the first row" },
                is: { type: "string", enum: [...NUMBER_OPS] },
                equals: {
                  type: "string",
                  description:
                    'The stated figure as text, like "5000.00" (plain digits, no separators)',
                },
              },
              required: ["column", "is", "equals"],
              additionalProperties: false,
            },
          },
          agentId: {
            type: "string",
            description: "ERC-8004 id of the agent that did the work, to add it to its record",
          },
          subject: {
            type: "object",
            description:
              'The agent that did the work, by its account on the platform it works on, when it has no ERC-8004 id: { "platform": "virtuals-acp", "account": "0x…" }. Adds the check to its record on arlcoin.io/agent',
            properties: {
              platform: {
                type: "string",
                description: 'Short lowercase slug, like "virtuals-acp" or "fetch"',
              },
              account: {
                type: "string",
                description: "The agent's account there (up to 128 characters)",
              },
            },
            required: ["platform", "account"],
            additionalProperties: false,
          },
          assistant: {
            type: "string",
            description:
              'What wrote the work, as the requester states it: "chatgpt", "claude", "cursor", "copilot", "gemini", "human" or another short label. Optional; stored as stated, not checked',
          },
          token: { type: "string", enum: ["ARL", "USDC"], default: "ARL" },
          paymentTx: {
            type: "string",
            description: "Hash of the fee payment on Base, when the queue asked for one",
          },
        },
        required: ["file", "sha256", "checks"],
        additionalProperties: false,
      },
      async run(args) {
        return await open(numbersFromArgs(args), args);
      },
    },
    {
      name: "arl_request_calc_check",
      description:
        'Have calculations checked instead of believed: "this calculation gives this result", such as a monthly payment, a percentage, a total or a unit conversion that an AI assistant (or anyone) worked out. Each calculation is written with digits, a decimal point, + - * / ** and parentheses (for 12% of 340 write 340*12/100). Staked validators recompute every one exactly, with decimal arithmetic, in an isolated container without network and sign the result. A computed value is rounded half up to the number of decimals the stated result is written with. Returns the requestId and a proof page; read the outcome with arl_get_verification. Nothing is signed or paid by this tool',
      inputSchema: {
        type: "object",
        properties: {
          checks: {
            type: "array",
            minItems: 1,
            maxItems: MAX_CALC_CHECKS,
            items: {
              type: "object",
              properties: {
                expr: {
                  type: "string",
                  description: 'The calculation, like "200000*(0.035/12)/(1-(1+0.035/12)**-360)"',
                },
                equals: {
                  type: "string",
                  description:
                    'The stated result as text, like "898.09" (plain digits, no separators)',
                },
              },
              required: ["expr", "equals"],
              additionalProperties: false,
            },
          },
          assistant: {
            type: "string",
            description:
              'What wrote the work, as the requester states it: "chatgpt", "claude", "cursor", "copilot", "gemini", "human" or another short label. Optional; stored as stated, not checked',
          },
          token: { type: "string", enum: ["ARL", "USDC"], default: "ARL" },
          paymentTx: {
            type: "string",
            description: "Hash of the fee payment on Base, when the queue asked for one",
          },
        },
        required: ["checks"],
        additionalProperties: false,
      },
      async run(args) {
        return await open(calcFromArgs(args), args);
      },
    },
    {
      name: "arl_request_source_check",
      description:
        'Have quoted figures checked against their source instead of believed: "these amounts, rates or totals appear in this document". Use it when an AI assistant (or anyone) reports numbers it read from an invoice, a contract, a statement or a report. Send the document text and the figures as plain numbers; staked validators read every number in the text the way people write them (1.234,56 and 1,234.56 are the same) in an isolated container without network and sign whether each figure is there. The document text becomes part of the public proof. Returns the requestId and a proof page; read the outcome with arl_get_verification. Nothing is signed or paid by this tool',
      inputSchema: {
        type: "object",
        properties: {
          source: {
            type: "string",
            description: `The document text, up to ${String(MAX_SOURCE_LENGTH)} bytes of UTF-8. It is published with the proof`,
          },
          figures: {
            type: "array",
            minItems: 1,
            maxItems: MAX_SOURCE_FIGURES,
            items: {
              type: "object",
              properties: {
                label: {
                  type: "string",
                  description: 'What the figure is, like "Total due" (shown, not checked)',
                },
                equals: {
                  type: "string",
                  description: 'The figure as text, like "1250.50" (plain digits, no separators)',
                },
              },
              required: ["equals"],
              additionalProperties: false,
            },
          },
          assistant: {
            type: "string",
            description:
              'What wrote the work, as the requester states it: "chatgpt", "claude", "cursor", "copilot", "gemini", "human" or another short label. Optional; stored as stated, not checked',
          },
          token: { type: "string", enum: ["ARL", "USDC"], default: "ARL" },
          paymentTx: {
            type: "string",
            description: "Hash of the fee payment on Base, when the queue asked for one",
          },
        },
        required: ["source", "figures"],
        additionalProperties: false,
      },
      async run(args) {
        return await open(sourceFromArgs(args), args);
      },
    },
    {
      name: "arl_request_code_check",
      description:
        'Have a piece of code checked instead of believed: "this program runs" and, when given, "and prints this". Use it for a script an AI assistant (or anyone) wrote and said works. Staked validators run it with Python 3.12 or Node in an isolated container without network and with a time limit, compare what it printed, and sign the result. Standard library only: nothing is installed. The code becomes part of the public proof. Returns the requestId and a proof page; read the outcome with arl_get_verification. Nothing is signed or paid by this tool',
      inputSchema: {
        type: "object",
        properties: {
          language: { type: "string", enum: [...CODE_LANGUAGES], default: "python" },
          code: {
            type: "string",
            description: `The program, up to ${String(MAX_CODE_LENGTH)} bytes of UTF-8. It is published with the proof`,
          },
          output: {
            type: "string",
            description: `What it prints, as stated (up to ${String(MAX_OUTPUT_LENGTH)} bytes). Leave out to check only that it runs without error`,
          },
          line: {
            type: "integer",
            minimum: 1,
            maximum: MAX_CODE_LINE,
            description:
              "Compare only this line of what it prints (counted from 1) with output, which is then one line, so a failing check says which line is wrong",
          },
          assistant: {
            type: "string",
            description:
              'What wrote the work, as the requester states it: "chatgpt", "claude", "cursor", "copilot", "gemini", "human" or another short label. Optional; stored as stated, not checked',
          },
          token: { type: "string", enum: ["ARL", "USDC"], default: "ARL" },
          paymentTx: {
            type: "string",
            description: "Hash of the fee payment on Base, when the queue asked for one",
          },
        },
        required: ["code"],
        additionalProperties: false,
      },
      async run(args) {
        return await open(codeFromArgs(args), args);
      },
    },
  ];
}
