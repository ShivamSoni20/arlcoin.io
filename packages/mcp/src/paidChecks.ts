// Paid record checks: POST /api/v1/checks/order-proof and /api/v1/checks/handover run the same
// checks as the arl_check_order_proof and arl_check_handover tools, for production volume.
//
// Tariff (owner, 13 Dec 2026): one cent per verified record (an order or a shipment), paid in USDC
// (or ARL, when an ARL price is set) by a plain ERC-20 transfer to the fee recipient on Base
// Mainnet. The caller sends the transfer's hash as paymentTx; each transfer pays once. Without it
// the endpoint answers 402 with the amount due. With no recipient or price configured, every check
// is free. The MCP tools and the demo stay free either way.
//
// Handover checks (owner, 19 Dec 2026) are priced per piece when a piece price is set: five cents
// for each piece of each shipment checked, the pieces being the most any signed step of the record
// states. Order checks stay one cent per record. Everything below then counts "units": records for
// orders, pieces for handovers.
//
// Accounts (owner, 17 Dec 2026) send their key in the x-arl-key header:
// - the first 1,000 records of every calendar month (UTC) are free;
// - the first two partners and the first two pilots check free until their free_until date
//   (six months);
// - an "invoice" account is billed once a month for the records above the free 1,000, instead of
//   paying per check; GET /api/v1/checks/usage shows the month so far.
// A caller without a key pays for every record.
//
// Partners (owner, 21 Dec 2026): an account can belong to a partner. Every paid check made with
// that account's key is recorded for the partner, who receives 20% of what it brought in
// (partnerRewards.ts).

import type { Address, Hex } from "viem";

import { BASE_MAINNET_TASK_DEPLOYMENTS } from "../../protocol/src/index.ts";
import { checkHandover, HandoverInputError } from "./handoverProof.ts";
import { checkOrders, OrderProofInputError } from "./orderProof.ts";
import type { D1Like, TransferReader } from "./queue.ts";

export const PAID_CHECK_PATH = /^\/api\/v1\/checks\/(order-proof|handover|usage)\/?$/;
/** Records an account checks free in each calendar month. */
export const MONTHLY_FREE_RECORDS = 1000;
/** One cent in USDC base units (6 decimals). */
export const USDC_CENT = 10_000n;
export const MAX_CHECK_BODY = 512 * 1024;

export type CheckKind = "order-proof" | "handover";

export interface CheckAccount {
  readonly name: string;
  /** "pay": records above the free ones are paid per check; "invoice": billed monthly. */
  readonly plan: "pay" | "invoice";
  /** Unix seconds until which every check is free (pilots and partners); 0 for none. */
  readonly freeUntil: number;
  /** The partner the account's checks are counted for (partnerRewards.ts); none when unset. */
  readonly partner?: string;
}

export interface MonthUsage {
  readonly records: number;
  readonly billable: number;
}

export interface CheckFee {
  readonly recipient: Address;
  /** USDC base units per record. */
  readonly usdcPerRecord: bigint;
  /** ARL base units per record; ARL is not accepted when unset. */
  readonly arlPerRecord?: bigint;
  /** What a record paid in ARL is worth, in USDC base units (the ARL price, e.g. 0.008 USDC). */
  readonly arlUsdcPerRecord?: bigint;
  /** USDC base units per piece of a handover record; unset, a handover is priced per record. */
  readonly usdcPerPiece?: bigint;
}

/** The pieces a handover file is billed for: per record, the most any step states. */
export function handoverPieces(file: unknown): number {
  const records = (file as { records?: unknown } | null)?.records;
  if (!Array.isArray(records)) return 0;
  let total = 0;
  for (const r of records) {
    const events = (r as { events?: unknown } | null)?.events;
    let most = 1;
    if (Array.isArray(events)) {
      for (const e of events) {
        const pieces = (e as { data?: { pieces?: unknown } } | null)?.data?.pieces;
        if (typeof pieces === "number" && Number.isSafeInteger(pieces) && pieces > most) {
          most = pieces;
        }
      }
    }
    total += most;
  }
  return total;
}

/** The fee as it applies to one kind of check: per piece for handovers when a piece price is set. */
export function feeFor(
  fee: CheckFee,
  kind: CheckKind,
): { fee: CheckFee; unit: "record" | "piece" } {
  const perPiece = fee.usdcPerPiece;
  if (kind !== "handover" || !perPiece) return { fee, unit: "record" };
  const scale = (v: bigint | undefined) =>
    v === undefined ? undefined : (v * perPiece) / fee.usdcPerRecord;
  const arlPerRecord = scale(fee.arlPerRecord);
  const arlUsdcPerRecord = scale(fee.arlUsdcPerRecord);
  return {
    unit: "piece",
    fee: {
      recipient: fee.recipient,
      usdcPerRecord: perPiece,
      ...(arlPerRecord ? { arlPerRecord } : {}),
      ...(arlUsdcPerRecord ? { arlUsdcPerRecord } : {}),
    },
  };
}

/** What one paid check brought in: the token and its value in USDC base units. */
export interface CheckIncome {
  readonly token: "USDC" | "ARL";
  readonly valueUsdc: bigint;
}

export interface PaidCheckStore {
  /** Records the payment; false when this transaction already paid for a check. */
  claim(
    tx: Hex,
    kind: CheckKind,
    records: number,
    at: number,
    income: CheckIncome,
    partner?: string,
  ): Promise<boolean>;
  account(keyHash: string): Promise<CheckAccount | undefined>;
  usage(keyHash: string, month: string): Promise<MonthUsage>;
  addUsage(keyHash: string, month: string, records: number, billable: number): Promise<void>;
}

/** The calendar month (UTC) of a Unix time, as YYYY-MM. */
export const monthOf = (unix: number): string => new Date(unix * 1000).toISOString().slice(0, 7);

export interface PaidCheckOptions {
  fee?: CheckFee;
  /** SHA-256 hex of the keys that check free (pilots, partners). */
  freeKeyHashes?: ReadonlySet<string>;
  readTransfers?: TransferReader;
  /** ARL base units per record at this moment (live pool price); overrides fee.arlPerRecord. */
  arlPerRecordNow?: () => Promise<bigint | undefined>;
  store?: PaidCheckStore;
  now?: () => number;
}

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;

const reply = (status: number, body: unknown) =>
  new Response(
    JSON.stringify(body, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v), 2),
    {
      status,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    },
  );

/** What a check of `records` records costs, as sent in a 402 answer and with each result. */
export function checkFeeTerms(fee: CheckFee, records: number, unit: "record" | "piece" = "record") {
  const n = BigInt(records);
  const accepted = [
    {
      token: "USDC",
      address: BASE_MAINNET_TASK_DEPLOYMENTS.USDC.token,
      per_record: fee.usdcPerRecord.toString(),
      amount: (fee.usdcPerRecord * n).toString(),
    },
  ];
  if (fee.arlPerRecord) {
    accepted.push({
      token: "ARL",
      address: BASE_MAINNET_TASK_DEPLOYMENTS.ARL.token,
      per_record: fee.arlPerRecord.toString(),
      amount: (fee.arlPerRecord * n).toString(),
    });
  }
  return {
    chain: "base",
    chain_id: 8453,
    recipient: fee.recipient,
    unit,
    records,
    accepted,
    how: "Transfer the amount to the recipient on Base Mainnet, then send the same request again with paymentTx set to the transaction hash. Each transfer pays for one check.",
  };
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The token that paid the fee, or null when the transaction does not pay it. */
async function paid(
  tx: Hex,
  fee: CheckFee,
  records: number,
  read: TransferReader,
): Promise<"USDC" | "ARL" | null> {
  const n = BigInt(records);
  const to = fee.recipient.toLowerCase();
  const usdc = BASE_MAINNET_TASK_DEPLOYMENTS.USDC.token.toLowerCase();
  const arl = BASE_MAINNET_TASK_DEPLOYMENTS.ARL.token.toLowerCase();
  const transfers = await read(tx);
  for (const t of transfers) {
    if (t.to.toLowerCase() !== to) continue;
    const token = t.token.toLowerCase();
    if (token === usdc && t.amount >= fee.usdcPerRecord * n) return "USDC";
    // The ARL price moves between the quote and the transfer: 5% less is still accepted.
    if (token === arl && fee.arlPerRecord && t.amount * 100n >= fee.arlPerRecord * n * 95n)
      return "ARL";
  }
  return null;
}

export async function handlePaidCheck(
  request: Request,
  options: PaidCheckOptions = {},
): Promise<Response> {
  const match = PAID_CHECK_PATH.exec(new URL(request.url).pathname);
  if (!match) return reply(404, { error: "not found" });
  if (match[1] === "usage") {
    if (request.method !== "GET") return reply(405, { error: "use GET" });
    return usageReply(request, options);
  }
  const kind = match[1] as CheckKind;
  if (request.method !== "POST") return reply(405, { error: "use POST" });

  const text = await request.text();
  if (text.length > MAX_CHECK_BODY) return reply(413, { error: "the request is too large" });
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return reply(400, { error: "send a JSON object" });
  }

  // Run the check first: a malformed file is answered before anything is due.
  let result: { records?: unknown[]; orders?: unknown[] };
  try {
    result =
      kind === "order-proof"
        ? await checkOrders(body.registry, body.orders)
        : await checkHandover(body.registry, body.records, body.terms);
  } catch (e) {
    if (e instanceof OrderProofInputError || e instanceof HandoverInputError) {
      return reply(400, { error: e.message });
    }
    throw e;
  }
  const checked = (kind === "order-proof" ? result.orders : result.records)?.length ?? 0;

  const configured = options.fee;
  if (!configured) return reply(200, { ...result, billing: { charged: false, reason: "free" } });
  const now = options.now?.() ?? Math.floor(Date.now() / 1000);
  const month = monthOf(now);
  let base: CheckFee = configured;
  if (options.arlPerRecordNow) {
    const live = await options.arlPerRecordNow().catch(() => undefined);
    base = live ? { ...configured, arlPerRecord: live } : configured;
  }
  // Units: records for orders; pieces for handovers when a piece price is set.
  const { fee, unit } = feeFor(base, kind);
  const records = unit === "piece" ? handoverPieces(body.records) : checked;
  // An invoice is priced per record, so a piece counts for as many records as it costs.
  const weight =
    unit === "piece"
      ? Number((fee.usdcPerRecord + base.usdcPerRecord - 1n) / base.usdcPerRecord)
      : 1;

  const key = request.headers.get("x-arl-key");
  const keyHash = key ? await sha256Hex(key) : undefined;
  if (keyHash && options.freeKeyHashes?.has(keyHash)) {
    return reply(200, { ...result, billing: { charged: false, reason: "pilot key" } });
  }
  const account = keyHash && options.store ? await options.store.account(keyHash) : undefined;
  if (key && !account) return reply(401, { error: "unknown key" });

  // How many of these records are due: all of them without an account; with one, those above the
  // month's free records, and none while the account is free.
  let due = records;
  if (account && keyHash && options.store) {
    if (account.freeUntil > now) {
      await options.store.addUsage(keyHash, month, records, 0);
      return reply(200, {
        ...result,
        billing: {
          charged: false,
          reason: "pilot or partner",
          free_until: new Date(account.freeUntil * 1000).toISOString().slice(0, 10),
        },
      });
    }
    const used = await options.store.usage(keyHash, month);
    const freeLeft = Math.max(0, MONTHLY_FREE_RECORDS - used.records);
    due = Math.max(0, records - freeLeft);
    if (due === 0) {
      await options.store.addUsage(keyHash, month, records, 0);
      return reply(200, {
        ...result,
        billing: {
          charged: false,
          reason: "monthly free records",
          free_left: freeLeft - records,
        },
      });
    }
    if (account.plan === "invoice") {
      await options.store.addUsage(keyHash, month, records, due * weight);
      return reply(200, {
        ...result,
        billing: { charged: "monthly invoice", month, unit, records: due },
      });
    }
  }

  const tx = body.paymentTx;
  if (tx === undefined) {
    return reply(402, { error: "a fee is due", fee: checkFeeTerms(fee, due, unit) });
  }
  if (typeof tx !== "string" || !BYTES32.test(tx)) {
    return reply(400, { error: "paymentTx must be a transaction hash (0x + 64 characters)" });
  }
  if (!options.readTransfers || !options.store) {
    return reply(503, { error: "payments cannot be checked right now" });
  }
  const hash = tx.toLowerCase() as Hex;
  const token = await paid(hash, fee, due, options.readTransfers);
  if (token === null) {
    return reply(402, {
      error: "the transaction does not pay the fee",
      fee: checkFeeTerms(fee, due, unit),
    });
  }
  const perRecord =
    token === "USDC" ? fee.usdcPerRecord : (fee.arlUsdcPerRecord ?? fee.usdcPerRecord);
  const income = { token, valueUsdc: perRecord * BigInt(due) };
  if (!(await options.store.claim(hash, kind, due, now, income, account?.partner))) {
    return reply(409, { error: "this payment was already used" });
  }
  if (account && keyHash) await options.store.addUsage(keyHash, month, records, 0);
  return reply(200, {
    ...result,
    billing: { charged: true, unit, records: due, payment_tx: hash },
  });
}

/** GET /api/v1/checks/usage: an account's month so far, and what an invoice would say. */
async function usageReply(request: Request, options: PaidCheckOptions): Promise<Response> {
  const key = request.headers.get("x-arl-key");
  if (!key || !options.store) return reply(401, { error: "send your key in x-arl-key" });
  const keyHash = await sha256Hex(key);
  const account = await options.store.account(keyHash);
  if (!account) return reply(401, { error: "unknown key" });
  const now = options.now?.() ?? Math.floor(Date.now() / 1000);
  const month = monthOf(now);
  const used = await options.store.usage(keyHash, month);
  const perRecord = options.fee?.usdcPerRecord ?? 0n;
  return reply(200, {
    account: account.name,
    plan: account.plan,
    month,
    records: used.records,
    free_records: MONTHLY_FREE_RECORDS,
    billable_records: used.billable,
    amount_usdc: (perRecord * BigInt(used.billable)).toString(),
    ...(account.freeUntil > now
      ? { free_until: new Date(account.freeUntil * 1000).toISOString().slice(0, 10) }
      : {}),
  });
}

/** Reads the fee from the Pages variables; undefined (free) unless both are set. */
export function checkFeeFromEnv(env: Record<string, unknown>): CheckFee | undefined {
  const recipient = env.FEE_RECIPIENT;
  if (typeof recipient !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(recipient)) return undefined;
  const amount = (v: unknown) =>
    typeof v === "string" && /^[0-9]{1,30}$/.test(v) && BigInt(v) > 0n ? BigInt(v) : undefined;
  const usdcPerRecord = amount(env.CHECK_FEE_USDC_PER_RECORD);
  if (!usdcPerRecord) return undefined;
  const arlPerRecord = amount(env.CHECK_FEE_ARL_PER_RECORD);
  const arlUsdcPerRecord = amount(env.CHECK_FEE_ARL_USDC_PER_RECORD);
  const usdcPerPiece = amount(env.CHECK_FEE_USDC_PER_PIECE);
  return {
    recipient: recipient as Address,
    usdcPerRecord,
    ...(arlPerRecord ? { arlPerRecord } : {}),
    ...(arlUsdcPerRecord ? { arlUsdcPerRecord } : {}),
    ...(usdcPerPiece ? { usdcPerPiece } : {}),
  };
}

/** The pilot keys, as SHA-256 hex, from a comma-separated Pages variable. */
export function freeKeysFromEnv(value: unknown): Set<string> {
  if (typeof value !== "string") return new Set();
  return new Set(
    value
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => /^[0-9a-f]{64}$/.test(s)),
  );
}

export function d1PaidCheckStore(db: D1Like): PaidCheckStore {
  return {
    async claim(tx, kind, records, at, income, partner) {
      const res = await db
        .prepare(
          "INSERT OR IGNORE INTO paid_checks (payment_tx, kind, records, paid_at, token, value_usdc, partner) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(tx, kind, records, at, income.token, Number(income.valueUsdc), partner ?? null)
        .run();
      return res.meta.changes > 0;
    },
    async account(keyHash) {
      const row = (await db
        .prepare("SELECT name, plan, free_until, partner FROM check_accounts WHERE key_hash = ?")
        .bind(keyHash)
        .first()) as {
        name: string;
        plan: "pay" | "invoice";
        free_until: number;
        partner: string | null;
      } | null;
      if (!row) return undefined;
      return {
        name: row.name,
        plan: row.plan,
        freeUntil: row.free_until,
        ...(row.partner ? { partner: row.partner } : {}),
      };
    },
    async usage(keyHash, month) {
      const row = (await db
        .prepare("SELECT records, billable FROM check_usage WHERE key_hash = ? AND month = ?")
        .bind(keyHash, month)
        .first()) as MonthUsage | null;
      return row ?? { records: 0, billable: 0 };
    },
    async addUsage(keyHash, month, records, billable) {
      await db
        .prepare(
          "INSERT INTO check_usage (key_hash, month, records, billable) VALUES (?, ?, ?, ?) ON CONFLICT (key_hash, month) DO UPDATE SET records = records + excluded.records, billable = billable + excluded.billable",
        )
        .bind(keyHash, month, records, billable)
        .run();
    },
  };
}

export function memoryPaidCheckStore(accounts: Record<string, CheckAccount> = {}): PaidCheckStore {
  const used = new Set<string>();
  const months = new Map<string, MonthUsage>();
  return {
    account: (keyHash) => Promise.resolve(accounts[keyHash]),
    usage: (keyHash, month) =>
      Promise.resolve(months.get(`${keyHash} ${month}`) ?? { records: 0, billable: 0 }),
    addUsage(keyHash, month, records, billable) {
      const k = `${keyHash} ${month}`;
      const u = months.get(k) ?? { records: 0, billable: 0 };
      months.set(k, { records: u.records + records, billable: u.billable + billable });
      return Promise.resolve();
    },
    claim(tx) {
      if (used.has(tx)) return Promise.resolve(false);
      used.add(tx);
      return Promise.resolve(true);
    },
  };
}
