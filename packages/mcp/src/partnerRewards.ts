// The partners' share of fee income (owner, 21 Dec 2026): 20% of what the paid checks made with a
// partner's keys bring in each calendar month (UTC) goes to that partner, paid once a month in the
// currency the income came in: the part from fees paid in USDC in USDC, the part from fees paid in
// ARL in ARL at the ARL/USDC pool price. The split starts with the first fee income.
//
//   GET /api/v1/partners/rewards?month=2026-12
//
// Attribution: a key is issued to a partner (check_accounts.partner, scripts/issue-check-key.mjs);
// a partner can hold several keys. A paid check is counted for the partner of the key it was made
// with, fixed when its payment is claimed, and each payment transaction pays for one check only,
// so no check can be counted twice. Records billed to a partner's invoice accounts count too.
// Free checks (the monthly free records, pilot keys) bring in nothing and count for nothing.
//
// The report is public and lists, per partner with income that month, every payment transaction
// it counts: each line can be checked on Base Mainnet before the payout.

import type { Address } from "viem";

import { usdPerArl } from "./arlPrice.ts";
import type { D1Like } from "./queue.ts";
import { monthBounds } from "./validatorRewards.ts";

export const PARTNER_SHARE_PERCENT = 20n;
export const PARTNER_REWARDS_PATH = /^\/api\/v1\/partners\/rewards\/?$/;

export interface PartnerPaidCheck {
  partner: string;
  paymentTx: string;
  records: number;
  /** USDC base units the check brought in, whichever token paid. */
  valueUsdc: bigint;
  /** The token that paid; invoices and older rows without one count as USDC. */
  token?: "USDC" | "ARL" | null;
}

/** What the report reads for one month, between `from` (inclusive) and `to` (exclusive). */
export interface PartnerRewardSources {
  /** Partners and their payout addresses. */
  partners(): Promise<{ id: string; payoutAddress: string | null }[]>;
  /** Paid checks counted for a partner. */
  paidChecks(from: number, to: number): Promise<PartnerPaidCheck[]>;
  /** Records billed to each partner's invoice accounts in `month` (YYYY-MM). */
  invoicedRecords(month: string): Promise<{ partner: string; records: number }[]>;
}

export interface PartnerRewardOptions {
  /** USDC base units an invoiced record is billed at (one cent: 10000). */
  usdcPerRecord: bigint;
  /** The pool tick for the ARL amounts; omitted, the report gives USDC values only. */
  tick?: number;
}

export interface PartnerShare {
  partner: string;
  payoutAddress: Address | null;
  paidChecks: number;
  invoicedRecords: number;
  /** All income, in USDC value. */
  incomeUsdc: string;
  /** Paid in USDC: 20% of the income that came in USDC. */
  shareUsdc: string;
  /** The USDC value of 20% of the income that came in ARL. */
  shareArlValueUsdc: string;
  /** Paid in ARL: that share at the pool price. */
  shareArl?: string;
  /** The payment transactions counted, oldest first. */
  payments: string[];
}

export interface MonthPartnerRewards {
  month: string;
  sharePercent: number;
  /** All partner income, in USDC value. */
  incomeUsdc: string;
  /** All partner shares, in USDC value. */
  shareUsdc: string;
  usdPerArl?: number;
  partners: PartnerShare[];
}

/** Six decimals as text: 1234567 -> "1.234567". */
const units = (v: bigint, decimals: number): string => {
  const s = v.toString().padStart(decimals + 1, "0");
  return `${s.slice(0, -decimals)}.${s.slice(-decimals)}`;
};

export async function monthPartnerRewards(
  month: string,
  sources: PartnerRewardSources,
  o: PartnerRewardOptions,
): Promise<MonthPartnerRewards> {
  const b = monthBounds(month);
  if (!b) throw new RangeError("month must be YYYY-MM");
  const [partners, checks, invoiced] = await Promise.all([
    sources.partners(),
    sources.paidChecks(b.from, b.to),
    sources.invoicedRecords(month),
  ]);
  const address = new Map(partners.map((p) => [p.id, p.payoutAddress]));
  const rows = new Map<string, { checks: PartnerPaidCheck[]; invoiced: number }>();
  const row = (id: string) => {
    let r = rows.get(id);
    if (!r) rows.set(id, (r = { checks: [], invoiced: 0 }));
    return r;
  };
  for (const c of checks) row(c.partner).checks.push(c);
  for (const i of invoiced) if (i.records > 0) row(i.partner).invoiced += i.records;

  let totalIncome = 0n;
  let totalShare = 0n;
  const shares: PartnerShare[] = [];
  for (const [id, r] of rows) {
    const inArl = r.checks.filter((c) => c.token === "ARL").reduce((n, c) => n + c.valueUsdc, 0n);
    const inUsdc =
      r.checks.filter((c) => c.token !== "ARL").reduce((n, c) => n + c.valueUsdc, 0n) +
      BigInt(r.invoiced) * o.usdcPerRecord;
    const income = inUsdc + inArl;
    if (income === 0n) continue;
    // Rounded down; what rounding leaves stays in the Treasury.
    const shareInUsdc = (inUsdc * PARTNER_SHARE_PERCENT) / 100n;
    const shareInArl = (inArl * PARTNER_SHARE_PERCENT) / 100n;
    totalIncome += income;
    totalShare += shareInUsdc + shareInArl;
    const line: PartnerShare = {
      partner: id,
      payoutAddress: (address.get(id) ?? null) as Address | null,
      paidChecks: r.checks.length,
      invoicedRecords: r.invoiced,
      incomeUsdc: units(income, 6),
      shareUsdc: units(shareInUsdc, 6),
      shareArlValueUsdc: units(shareInArl, 6),
      payments: r.checks.map((c) => c.paymentTx),
    };
    if (o.tick !== undefined) {
      // ARL base units worth `shareInArl` at the pool price, rounded down.
      line.shareArl = units(BigInt(Math.floor(Number(shareInArl) * Math.pow(1.0001, o.tick))), 18);
    }
    shares.push(line);
  }
  shares.sort((a, b) => a.partner.localeCompare(b.partner));
  return {
    month,
    sharePercent: Number(PARTNER_SHARE_PERCENT),
    incomeUsdc: units(totalIncome, 6),
    shareUsdc: units(totalShare, 6),
    ...(o.tick !== undefined ? { usdPerArl: Number(usdPerArl(o.tick).toFixed(6)) } : {}),
    partners: shares,
  };
}

export function d1PartnerRewardSources(db: D1Like): PartnerRewardSources {
  return {
    async partners() {
      const { results } = await db
        .prepare("SELECT id, payout_address AS payoutAddress FROM partners")
        .bind()
        .all();
      return results as { id: string; payoutAddress: string | null }[];
    },
    async paidChecks(from, to) {
      const { results } = await db
        .prepare(
          "SELECT partner, payment_tx AS paymentTx, records, value_usdc AS valueUsdc, token FROM paid_checks WHERE partner IS NOT NULL AND paid_at >= ? AND paid_at < ? ORDER BY paid_at, payment_tx",
        )
        .bind(from, to)
        .all();
      return (
        results as {
          partner: string;
          paymentTx: string;
          records: number;
          valueUsdc: number;
          token: "USDC" | "ARL" | null;
        }[]
      ).map((r) => ({ ...r, valueUsdc: BigInt(r.valueUsdc) }));
    },
    async invoicedRecords(month) {
      const { results } = await db
        .prepare(
          "SELECT a.partner AS partner, SUM(u.billable) AS records FROM check_usage u JOIN check_accounts a ON a.key_hash = u.key_hash WHERE u.month = ? AND a.partner IS NOT NULL GROUP BY a.partner",
        )
        .bind(month)
        .all();
      return results as { partner: string; records: number }[];
    },
  };
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "cache-control": "public, max-age=300",
    },
  });

/** GET /api/v1/partners/rewards?month=YYYY-MM (default: the current month, UTC). */
export async function handlePartnerRewards(
  request: Request,
  sources: PartnerRewardSources,
  o: Omit<PartnerRewardOptions, "tick"> & { tick?: () => Promise<number> },
  now = Date.now(),
): Promise<Response> {
  if (request.method !== "GET") return reply(405, { error: "use GET" });
  const month =
    new URL(request.url).searchParams.get("month") ?? new Date(now).toISOString().slice(0, 7);
  if (!monthBounds(month)) return reply(400, { error: "month must be YYYY-MM" });
  const tick = o.tick ? await o.tick().catch(() => undefined) : undefined;
  try {
    return reply(
      200,
      await monthPartnerRewards(month, sources, {
        usdcPerRecord: o.usdcPerRecord,
        ...(tick !== undefined ? { tick } : {}),
      }),
    );
  } catch {
    // The tables are not there yet (migration 0011) or the database is unreachable.
    return reply(503, { error: "the report is not available right now" });
  }
}
