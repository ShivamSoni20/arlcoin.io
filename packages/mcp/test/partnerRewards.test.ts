import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import {
  handlePartnerRewards,
  monthPartnerRewards,
  type PartnerRewardSources,
} from "../src/partnerRewards.ts";

const ADDR = "0x00000000000000000000000000000000000000aa";
const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

function sources(over: Partial<PartnerRewardSources> = {}): PartnerRewardSources {
  return {
    partners: () =>
      Promise.resolve([
        { id: "crovia", payoutAddress: ADDR },
        { id: "quiet", payoutAddress: null },
      ]),
    paidChecks: () =>
      Promise.resolve([
        // 300 records at one cent and 200 paid in ARL at 0.008: 4.6 USDC.
        { partner: "crovia", paymentTx: tx(1), records: 300, valueUsdc: 3_000_000n, token: "USDC" },
        { partner: "crovia", paymentTx: tx(2), records: 200, valueUsdc: 1_600_000n, token: "ARL" },
        // A partner with no payout address yet still gets its line.
        { partner: "macaroon", paymentTx: tx(3), records: 10, valueUsdc: 100_000n },
      ]),
    // 400 invoiced records at one cent: 4 USDC.
    invoicedRecords: () => Promise.resolve([{ partner: "crovia", records: 400 }]),
    ...over,
  };
}

const options = { usdcPerRecord: 10_000n };

describe("partners' share of fee income", () => {
  it("gives each partner 20% of what its keys brought in, in the currency it came in", async () => {
    const r = await monthPartnerRewards("2027-01", sources(), options);
    assert.equal(r.sharePercent, 20);
    assert.equal(r.incomeUsdc, "8.700000");
    assert.equal(r.shareUsdc, "1.740000");
    assert.deepEqual(r.partners, [
      {
        partner: "crovia",
        payoutAddress: ADDR,
        paidChecks: 2,
        invoicedRecords: 400,
        incomeUsdc: "8.600000",
        // 20% of the 7 USDC paid in USDC, and 20% of the 1.6 USDC worth paid in ARL.
        shareUsdc: "1.400000",
        shareArlValueUsdc: "0.320000",
        payments: [tx(1), tx(2)],
      },
      {
        partner: "macaroon",
        payoutAddress: null,
        paidChecks: 1,
        invoicedRecords: 0,
        incomeUsdc: "0.100000",
        shareUsdc: "0.020000",
        shareArlValueUsdc: "0.000000",
        payments: [tx(3)],
      },
    ]);
  });

  it("lists nobody while nothing was earned", async () => {
    const r = await monthPartnerRewards(
      "2027-01",
      sources({
        paidChecks: () => Promise.resolve([]),
        invoicedRecords: () => Promise.resolve([{ partner: "crovia", records: 0 }]),
      }),
      options,
    );
    assert.equal(r.incomeUsdc, "0.000000");
    assert.deepEqual(r.partners, []);
  });

  it("gives the ARL amount at the pool price when the tick is known", async () => {
    const r = await monthPartnerRewards("2027-01", sources(), { ...options, tick: 0 });
    assert.equal(r.partners[0]?.shareArl, "0.000000000000320000");
  });

  it("answers the report over HTTP and refuses a bad month", async () => {
    const ok = await handlePartnerRewards(
      new Request("https://arlcoin.io/api/v1/partners/rewards?month=2027-01"),
      sources(),
      options,
    );
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as { month: string }).month, "2027-01");
    const bad = await handlePartnerRewards(
      new Request("https://arlcoin.io/api/v1/partners/rewards?month=2027-13"),
      sources(),
      options,
    );
    assert.equal(bad.status, 400);
    const down = await handlePartnerRewards(
      new Request("https://arlcoin.io/api/v1/partners/rewards"),
      sources({ partners: () => Promise.reject(new Error("no table")) }),
      options,
      Date.UTC(2027, 0, 15),
    );
    assert.equal(down.status, 503);
  });
});
