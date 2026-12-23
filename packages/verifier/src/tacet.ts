// A claim about a Crovia TACET silence proof: "this proof file verifies under this trust root, for
// this model and this range of epochs". The check itself lives in the image
// (examples/partners/crovia-tacet): it compares both files with their pinned SHA-256, reads the
// query, compares the Seal's issuer with the trust root and runs Crovia's own offline verifier.
// Like the other claims (claim.ts), a passing run writes one fixed line, so the expected result is
// known before anyone runs it and validators approve only when their own run produces it.
//
// One check has one id: the SHA-256 of six fields in canonical JSON. Where the two files are hosted
// is not part of it, so the same proof checked from another address is the same check.

import { createHash } from "node:crypto";

import type { Hex } from "viem";

import { canonicalize } from "./canonical.ts";
import { RESULT_VERSION, resultHash } from "./result.ts";
import { SpecError, parseSpec, specHash, type ReexecSpec } from "./spec.ts";

/**
 * The template a check is run under. It names one image and one command, so a result always says
 * which verifier produced it; a new release of Crovia's verifier is a new template version.
 */
export const TACET_TEMPLATE = "arl-crovia-tacet/1";
/** The check with crovia-tacet-operator 0.5.1 inside, pinned by digest. */
export const TACET_IMAGE =
  "ghcr.io/armanalabsai/arl-crovia-tacet@sha256:b48441e2ed29545dc2b23f69c62de1d205f1705aa2a478efb3139d6b6422f8ec";
/** The verifier build of template 1. Pinned here, so the template stays the same byte for byte. */
const TACET_VERIFIER = "sha256:02119efebb69c51cd27855462ab8618d4d6f8cc0ebbc2e6943b41f9ca99efc02";
/** The least `strength_verified` Crovia's verifier must report. */
export const TACET_MIN_STRENGTH = 2;

/** The file a passing run writes, and its content. */
export const TACET_OUTPUT = "result.txt";
export const TACET_TEXT = "tacet-pass\n";
/** SHA-256 of TACET_TEXT (checked against node:crypto in the tests). */
export const TACET_SHA256 = "e466b843f690fbd3c7c42a26b7e193f2821119116ee3d7136f34782f909d1df8";

const SHA256 = /^[0-9a-f]{64}$/;
/** A model or dataset id as registries write it: printable ASCII without spaces. */
const TARGET = /^[\x21-\x7e]{1,200}$/;

/** What a check is about. */
export interface TacetCheck {
  /** SHA-256 of the proof file's bytes (64 lowercase hex): the artifact's id. */
  artifactId: string;
  /** SHA-256 of the trust root copy the proof is checked against. */
  trustRootSha256: string;
  /** The model the proof is about, as the proof's query names it. */
  targetId: string;
  fromEpoch: number;
  toEpoch: number;
}

/** A check and the permanent addresses its two files are fetched from. */
export interface TacetInput extends TacetCheck {
  proofUrl: string;
  trustRootUrl: string;
}

function checked(c: TacetCheck): TacetCheck {
  if (typeof c.artifactId !== "string" || !SHA256.test(c.artifactId)) {
    throw new SpecError("artifactId must be the proof's SHA-256 (64 lowercase hex characters)");
  }
  if (typeof c.trustRootSha256 !== "string" || !SHA256.test(c.trustRootSha256)) {
    throw new SpecError("trustRootSha256 must be 64 lowercase hex characters");
  }
  if (typeof c.targetId !== "string" || !TARGET.test(c.targetId)) {
    throw new SpecError("targetId must be 1 to 200 printable characters without spaces");
  }
  for (const [name, v] of [
    ["fromEpoch", c.fromEpoch],
    ["toEpoch", c.toEpoch],
  ] as const) {
    if (!Number.isSafeInteger(v) || v < 0) {
      throw new SpecError(`${name} must be a whole number, 0 or more`);
    }
  }
  if (c.fromEpoch > c.toEpoch) throw new SpecError("fromEpoch must not be after toEpoch");
  return c;
}

/** The text a check id is the hash of: six fields, keys sorted, no whitespace, epochs as numbers. */
export function tacetCheckText(check: TacetCheck): string {
  const c = checked(check);
  return canonicalize({
    artifact_id: c.artifactId,
    from_epoch: c.fromEpoch,
    target_id: c.targetId,
    template: TACET_TEMPLATE,
    to_epoch: c.toEpoch,
    trust_root_sha256: c.trustRootSha256,
  });
}

/** The check's id: SHA-256 of `tacetCheckText`, 64 lowercase hex characters. */
export function tacetCheckId(check: TacetCheck): string {
  return createHash("sha256").update(tacetCheckText(check)).digest("hex");
}

/** The pinned spec validators run for a check. */
export function tacetSpec(input: TacetInput): ReexecSpec {
  const c = checked(input);
  return parseSpec({
    version: "arl-reexec/1",
    container_digest: TACET_IMAGE,
    inputs: [
      { kind: "file", path: "proof.json", url: input.proofUrl, sha256: c.artifactId },
      {
        kind: "file",
        path: "trust_root.json",
        url: input.trustRootUrl,
        sha256: c.trustRootSha256,
      },
    ],
    command: [
      "sh",
      "-c",
      `python /app/check.py proof.json trust_root.json /tmp/result.json && echo tacet-pass > /out/${TACET_OUTPUT}`,
    ],
    workdir: ".",
    env: {
      PROOF_SHA256: c.artifactId,
      ROOT_SHA256: c.trustRootSha256,
      TARGET_ID: c.targetId,
      FROM_EPOCH: String(c.fromEpoch),
      TO_EPOCH: String(c.toEpoch),
      MIN_STRENGTH: String(TACET_MIN_STRENGTH),
      TZ: "UTC",
    },
    outputs: [TACET_OUTPUT],
    limits: { seconds: 300, memory_mb: 1024, cpus: 1 },
    expected_exit_code: 0,
    verifier_digest: TACET_VERIFIER,
  });
}

/** The result hash of a run in which the proof verified: what the request names as deliverable. */
export function tacetDeliverable(spec: ReexecSpec): Hex {
  return resultHash({
    version: RESULT_VERSION,
    spec_hash: specHash(spec),
    exit_code: 0,
    timed_out: false,
    outputs: [{ path: TACET_OUTPUT, sha256: TACET_SHA256 }],
  });
}
