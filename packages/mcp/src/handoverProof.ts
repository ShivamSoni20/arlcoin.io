// Handover proof: check a signed chain of custody (air cargo, a rented machine, an insured item;
// record format, adapters for Cargo-IMP FSU, IATA ONE Record and GS1 EPCIS 2.0, and a demo in
// examples/handover-proof). At each step the party that holds the thing signs what it sees
// (reference, pieces, weight, serial, meter, condition) with its own key (EIP-191 over canonical
// JSON). This tool answers what a dispute or a conditional payment turns on: did every step come
// from the registered party in order, between which two parties did the state change, is a
// loss, shortage or damage claim supported, and, given agreed terms, release, hold or wait.
// The same rules as examples/handover-proof/check.mjs and settle.mjs. Offline: it calls nobody,
// pays nothing and holds no key.

import { recoverMessageAddress } from "viem";

import { canonicalJson } from "./orderProof.ts";
import type { Tool } from "./server.ts";

type Json = Record<string, unknown>;
type Step = [string, string];
interface Profile {
  steps: Step[];
  claimants: string[];
  weight_permille: number;
}
interface Party {
  party_id: string;
  role: string;
  signer: string;
}
export interface Finding {
  code: string;
  reason: string;
  step?: string;
  between?: [string, string];
}
export interface RecordResult {
  record_id: string;
  profile: string;
  events_sha256: string;
  last_step: string | null;
  complete: boolean;
  claim: "none" | "supported" | "contradicted";
  findings: Finding[];
  rejected_events: { index: number; step: string | null; reason: string }[];
  ok: boolean;
  settlement?: Decision;
}
export interface Decision {
  action: "release" | "hold" | "wait";
  reasons: string[];
  liable_between?: [string, string];
}

export const MAX_RECORDS = 50;
export const MAX_EVENTS = 30;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/;
const NAME = /^[a-z][a-z0-9_]{0,39}$/;

export class HandoverInputError extends Error {
  override name = "ToolInputError";
}
const bad = (m: string): never => {
  throw new HandoverInputError(m);
};

export const PROFILES: Readonly<Record<string, Profile>> = {
  air_cargo: {
    steps: [
      ["tendered", "shipper"],
      ["accepted", "handler_origin"],
      ["uplifted", "carrier"],
      ["arrived", "handler_destination"],
      ["received", "consignee"],
    ],
    claimants: ["shipper", "consignee"],
    weight_permille: 10,
  },
  rental: {
    steps: [
      ["handed_out", "owner"],
      ["taken", "renter"],
      ["returned", "renter"],
      ["taken_back", "owner"],
    ],
    claimants: ["owner", "renter"],
    weight_permille: 30,
  },
  insured_item: {
    steps: [
      ["declared", "policyholder"],
      ["inspected", "assessor"],
    ],
    claimants: ["policyholder"],
    weight_permille: 30,
  },
};

const isObject = (v: unknown): v is Json =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const isText = (s: unknown): s is string => typeof s === "string" && s !== "";
const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;
const enc = new TextEncoder();
async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Weights agree within weight_permille of the first, never less than 20 g. */
export const sameWeight = (a: number, b: number, permille: number): boolean =>
  Math.abs(a - b) <= Math.max(20, Math.round((a * permille) / 1000));

/** The exact message a party signs for one event. */
export const eventMessage = (e: Json): string =>
  canonicalJson({
    data: e.data,
    party_id: e.party_id,
    record_id: e.record_id,
    step: e.step,
    ts: e.ts,
  });

async function signerOf(e: Json): Promise<string | null> {
  if (typeof e.signature !== "string" || !SIGNATURE.test(e.signature)) return null;
  try {
    return await recoverMessageAddress({
      message: eventMessage(e),
      signature: e.signature as `0x${string}`,
    });
  } catch {
    return null;
  }
}

function readProfile(name: string, p: unknown): Profile {
  const no = () => bad(`bad profile ${name}`);
  if (!NAME.test(name) || !isObject(p) || !Array.isArray(p.steps) || p.steps.length < 2) no();
  const prof = p as Profile;
  const steps = new Set<string>();
  for (const raw of (p as Json).steps as unknown[]) {
    const ok =
      Array.isArray(raw) &&
      raw.length === 2 &&
      raw.every((x) => typeof x === "string" && NAME.test(x));
    if (!ok) no();
    const first = (raw as string[])[0] as string;
    if (first === "claim" || steps.has(first)) no();
    steps.add(first);
  }
  const roles = new Set(prof.steps.map((s) => s[1]));
  if (!Array.isArray(prof.claimants) || !prof.claimants.every((r) => roles.has(r))) no();
  const w = prof.weight_permille;
  if (!Number.isInteger(w) || w < 0 || w > 200) no();
  return prof;
}

function readRegistry(reg: unknown): Map<string, Party> {
  if (!isObject(reg) || reg.version !== "arl-handover-registry/1") bad("unknown registry");
  const parties = (reg as Json).parties;
  if (!Array.isArray(parties) || parties.length === 0) bad("registry lists no parties");
  const out = new Map<string, Party>();
  for (const p of parties as unknown[]) {
    if (!isObject(p) || !isText(p.party_id) || out.has(p.party_id)) {
      bad("party ids must be unique strings");
    }
    const party = p as Party;
    const raw = p as Json;
    if (typeof raw.signer !== "string" || !ADDRESS.test(raw.signer)) {
      bad(`bad signer for ${party.party_id}`);
    }
    if (typeof raw.role !== "string" || !NAME.test(raw.role)) bad(`bad role for ${party.party_id}`);
    out.set(party.party_id, party);
  }
  return out;
}

function stateProblem(d: unknown): string | null {
  if (!isObject(d)) return "data is not an object";
  if (!isText(d.ref)) return "a step needs ref";
  if (!isCount(d.pieces)) return "a step needs pieces";
  if (d.condition !== "ok" && d.condition !== "damaged") return "condition is ok or damaged";
  if (d.weight_g !== undefined && !isCount(d.weight_g)) return "bad weight_g";
  if (d.serial !== undefined && !isText(d.serial)) return "bad serial";
  if (d.meter !== undefined && !(Number.isInteger(d.meter) && (d.meter as number) >= 0)) {
    return "bad meter";
  }
  if (
    d.photo_sha256 !== undefined &&
    (typeof d.photo_sha256 !== "string" || !SHA256.test(d.photo_sha256))
  ) {
    return "bad photo_sha256";
  }
  return null;
}
const claimProblem = (d: unknown): string | null =>
  isObject(d) && ["loss", "shortage", "damage"].includes(String(d.kind))
    ? null
    : "a claim is loss, shortage or damage";

async function checkRecord(
  parties: Map<string, Party>,
  profiles: Record<string, Profile>,
  record: Json,
): Promise<RecordResult> {
  const profile = profiles[String(record.profile)] as Profile;
  const order = profile.steps.map((s) => s[0]);
  const roleOf = Object.fromEntries(profile.steps) as Record<string, string>;
  const findings: Finding[] = [];
  const rejected: RecordResult["rejected_events"] = [];
  const find = (code: string, reason: string, extra: Partial<Finding> = {}) =>
    findings.push({ code, reason, ...extra });
  const seen = new Map<string, Json>();
  let lastTs = -Infinity;
  let next = 0;
  const events = record.events as unknown[];

  for (const [i, raw] of events.entries()) {
    const e = raw as Json;
    const drop = (reason: string) =>
      rejected.push({
        index: i,
        step: isObject(raw) && typeof e.step === "string" ? e.step : null,
        reason,
      });
    if (!isObject(raw)) drop("not an object");
    else if (e.record_id !== record.record_id) drop("event belongs to another record");
    else if (e.step !== "claim" && !Object.hasOwn(roleOf, String(e.step))) drop("unknown step");
    else if (!Number.isInteger(e.ts)) drop("bad ts");
    else {
      const step = String(e.step);
      const ts = e.ts as number;
      const p = parties.get(String(e.party_id));
      const isClaim = step === "claim";
      const problem = isClaim ? claimProblem(e.data) : stateProblem(e.data);
      const allowed = p && (isClaim ? profile.claimants.includes(p.role) : p.role === roleOf[step]);
      if (!p) drop("party not in the registry");
      else if (!allowed) drop(`a ${p.role} cannot write ${step}`);
      else if (problem) drop(problem);
      else {
        const signer = await signerOf(e);
        if (!signer || signer.toLowerCase() !== p.signer.toLowerCase()) {
          drop("signature is not from the registered party key");
        } else if (ts < lastTs) drop("event is older than the one before it");
        else if (seen.has(step)) drop("a second event of this step");
        else if (!isClaim && order.indexOf(step) !== next) drop("step out of order");
        else {
          seen.set(step, e);
          lastTs = ts;
          if (!isClaim) next += 1;
        }
      }
    }
  }
  if (rejected.length > 0) {
    find("bad_event", `${String(rejected.length)} event(s) did not pass their own check`);
  }

  const chain = order.slice(0, next).map((s) => seen.get(s) as Json);
  const complete = next === order.length;
  const changes: string[] = [];
  for (let i = 1; i < chain.length; i += 1) {
    const a = (chain[i - 1] as Json).data as Json;
    const b = (chain[i] as Json).data as Json;
    const between: [string, string] = [
      roleOf[String((chain[i - 1] as Json).step)] as string,
      roleOf[String((chain[i] as Json).step)] as string,
    ];
    const change = (code: string, reason: string) => {
      changes.push(code);
      find(code, reason, { step: String((chain[i] as Json).step), between });
    };
    if (b.ref !== a.ref) change("ref_changed", "another reference was signed at this step");
    if (b.pieces !== a.pieces) {
      change("pieces_changed", `${String(a.pieces)} piece(s) became ${String(b.pieces)}`);
    }
    if (
      typeof a.weight_g === "number" &&
      typeof b.weight_g === "number" &&
      !sameWeight(a.weight_g, b.weight_g, profile.weight_permille)
    ) {
      change("weight_changed", `${String(a.weight_g)} g became ${String(b.weight_g)} g`);
    }
    if (a.serial !== undefined && b.serial !== undefined && a.serial !== b.serial) {
      change("serial_changed", "a different item was signed at this step");
    }
    if (typeof a.meter === "number" && typeof b.meter === "number" && b.meter < a.meter) {
      change("meter_went_back", "the meter reads less than at the step before");
    }
    if (a.condition === "ok" && b.condition === "damaged") {
      change("damage_noted", "signed as damaged for the first time at this step");
    }
  }
  if (chain.length === 0) find("no_first_step", `no ${String(order[0])} signed`);

  let claim: RecordResult["claim"] = "none";
  const made = seen.get("claim")?.data as Json | undefined;
  if (made) {
    const has = (...codes: string[]) => changes.some((c) => codes.includes(c));
    const supported =
      made.kind === "loss"
        ? !complete
        : made.kind === "shortage"
          ? has("pieces_changed", "weight_changed") || !complete
          : has("damage_noted") && !has("serial_changed", "ref_changed");
    claim = supported ? "supported" : "contradicted";
    find(
      supported ? "claim_supported" : "claim_contradicted",
      supported
        ? `${String(made.kind)} claim, and the signed chain agrees`
        : `${String(made.kind)} claim, but the signed chain does not support it`,
    );
  }

  return {
    record_id: String(record.record_id),
    profile: String(record.profile),
    events_sha256: await sha256Hex(canonicalJson(events)),
    last_step: next > 0 ? (order[next - 1] as string) : null,
    complete,
    claim,
    findings,
    rejected_events: rejected,
    ok: findings.length === 0,
  };
}

export const DEFAULT_HOLD = [
  "pieces_changed",
  "weight_changed",
  "serial_changed",
  "ref_changed",
  "damage_noted",
  "claim_supported",
];

/**
 * Release, hold or wait for a payment that waits on delivery (examples/handover-proof/settle.mjs).
 * `events` are the events `result` was read from. Only the signed chain decides: an event the
 * check refused (`result.rejected_events`) reaches no step and moves no time (security report
 * 2026-12-22), and a claim is not a step of the delivery.
 */
export function decide(result: RecordResult, terms: Json, events: Json[]): Decision {
  const hold = Array.isArray(terms.hold_on) ? (terms.hold_on as string[]) : DEFAULT_HOLD;
  const held = result.findings.filter((f) => hold.includes(f.code));
  const reasons = held.map((f) => f.code);
  const between = held.find((f) => f.between)?.between;
  const releaseStep = typeof terms.release_on === "string" ? terms.release_on : null;
  const refused = new Set(result.rejected_events.map((r) => r.index));
  const chain = events.filter((e, i) => !refused.has(i) && e.step !== "claim");
  const reached = releaseStep
    ? chain.find((e) => e.step === releaseStep)
    : result.complete
      ? chain.at(-1)
      : undefined;
  const done = releaseStep ? Boolean(reached) : result.complete;
  if (done && Number.isInteger(terms.deliver_by) && reached) {
    const grace = (Number(terms.late_after_hours) || 0) * 3600;
    if ((reached.ts as number) > (terms.deliver_by as number) + grace) reasons.push("late");
  }
  if (reasons.length)
    return { action: "hold", reasons, ...(between ? { liable_between: between } : {}) };
  return done ? { action: "release", reasons: [] } : { action: "wait", reasons: [] };
}

export async function checkHandover(registry: unknown, file: unknown, terms?: unknown) {
  const parties = readRegistry(registry);
  if (!isObject(file) || file.version !== "arl-handover-proof/1" || !Array.isArray(file.records)) {
    bad("unknown records file");
  }
  const f = file as Json;
  const records = f.records as unknown[];
  if (records.length === 0 || records.length > MAX_RECORDS) {
    bad(`between 1 and ${String(MAX_RECORDS)} records`);
  }
  const own = f.profiles ?? {};
  if (!isObject(own)) bad("profiles must be an object");
  const profiles: Record<string, Profile> = { ...PROFILES };
  for (const [name, p] of Object.entries(own as Json)) {
    if (Object.hasOwn(PROFILES, name)) bad(`profile ${name} is built in`);
    profiles[name] = readProfile(name, p);
  }
  if (terms !== undefined && !isObject(terms)) bad("terms must be an object keyed by record_id");
  const ids = new Set<string>();
  const results: RecordResult[] = [];
  for (const r of records) {
    if (!isObject(r) || !isText(r.record_id) || ids.has(r.record_id)) {
      bad("record ids must be unique strings");
    }
    const rec = r as Json;
    if (!Object.hasOwn(profiles, String(rec.profile)))
      bad(`unknown profile for ${String(rec.record_id)}`);
    if (!Array.isArray(rec.events) || rec.events.length === 0 || rec.events.length > MAX_EVENTS) {
      bad(`between 1 and ${String(MAX_EVENTS)} events for ${String(rec.record_id)}`);
    }
    ids.add(String(rec.record_id));
    const result = await checkRecord(parties, profiles, rec);
    const t = terms === undefined ? undefined : (terms as Json)[String(rec.record_id)];
    if (isObject(t)) result.settlement = decide(result, t, rec.events as Json[]);
    results.push(result);
  }
  return {
    version: "arl-handover-proof-result/1",
    registry_sha256: await sha256Hex(canonicalJson(registry)),
    records_sha256: await sha256Hex(canonicalJson(file)),
    records: results,
    all_ok: results.every((r) => r.ok),
  };
}

export function handoverProofTool(): Tool {
  return {
    name: "arl_check_handover",
    description:
      "Check a signed chain of custody (arl-handover-proof/1) before a claim answer or a payment that waits on delivery: air cargo (tendered, accepted, uplifted, arrived, received), rentals, insured items, or a profile the file defines. Each party signs its own step (reference, pieces, weight, serial, meter, condition); pass the registry of their keys and the records, and optionally terms per record_id ({ release_on, deliver_by, late_after_hours, hold_on }). For each record it checks every signature against the registered key and the order of the steps, and returns the last step reached, where the pieces, weight, serial, reference or condition changed and between which two roles, whether a loss, shortage or damage claim is supported or contradicted, and with terms a settlement decision: release, hold (with the two roles liable) or wait. Records can be built from Cargo-IMP FSU, IATA ONE Record or GS1 EPCIS 2.0 events with the adapters in the repository. Offline: it calls nobody, pays nothing and holds no key. Format, adapters and a demo: https://github.com/armanalabsai/arlcoin.io/tree/main/examples/handover-proof",
    inputSchema: {
      type: "object",
      properties: {
        registry: {
          type: "object",
          description:
            'The parties and their signing keys: { "version": "arl-handover-registry/1", "parties": [{ "party_id", "role", "signer": 0x address }] }',
        },
        records: {
          type: "object",
          description: `The records: { "version": "arl-handover-proof/1", "profiles"?: {...}, "records": [{ "record_id", "profile", "events": [{ "step", "record_id", "party_id", "ts", "data", "signature" }] }] }, at most ${String(MAX_RECORDS)} records of ${String(MAX_EVENTS)} events`,
        },
        terms: {
          type: "object",
          description:
            'Optional settlement terms keyed by record_id: { "C-5001": { "release_on": "received", "deliver_by": unix seconds, "late_after_hours": 2 } }',
        },
      },
      required: ["registry", "records"],
      additionalProperties: false,
    },
    async run(args) {
      return checkHandover(args.registry, args.records, args.terms);
    },
  };
}
