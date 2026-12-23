import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import {
  handleValidatorRewards,
  monthBounds,
  monthRewards,
  teamValidatorsFromEnv,
  type RewardSources,
} from "../src/validatorRewards.ts";

const A = "0x00000000000000000000000000000000000000aa";
const B = "0x00000000000000000000000000000000000000bb";
const TEAM = "0x00000000000000000000000000000000000000cc";

function sources(over: Partial<RewardSources> = {}): RewardSources {
  return {
    // 300 records paid at one cent in USDC: 3 USDC.
    paidChecksUsdc: () => Promise.resolve(3_000_000n),
    // 200 records paid in ARL at 0.008: worth 1.6 USDC.
    paidChecksArl: () => Promise.resolve(1_600_000n),
    // 400 invoiced records at one cent: 4 USDC.
    invoicedRecords: () => Promise.resolve(400),
    // 2 paid requests at 0.7 USDC: 1.4 USDC.
    paidRequests: () => Promise.resolve(2),
    signatures: () =>
      Promise.resolve([
        { signer: A, count: 3 },
        { signer: B, count: 1 },
        { signer: TEAM, count: 6 },
      ]),
    ...over,
  };
}

const options = {
  usdcPerRecord: 10_000n,
  requestFeeUsdc: 700_000n,
  exclude: new Set([TEAM]),
};

describe("validators' share of fee income", () => {
  it("bounds a calendar month in UTC", () => {
    assert.deepEqual(monthBounds("2026-12"), {
      from: Date.UTC(2026, 11, 1) / 1000,
      to: Date.UTC(2027, 0, 1) / 1000,
    });
    assert.equal(monthBounds("2026-13"), undefined);
    assert.equal(monthBounds("12-2026"), undefined);
  });

  it("gives 20% of the month's income to outside validators, by verdicts signed", async () => {
    const r = await monthRewards("2026-12", sources(), options);
    assert.equal(r.incomeUsdc, "10.000000");
    assert.equal(r.incomePaidInUsdc, "8.400000");
    assert.equal(r.incomePaidInArlUsdc, "1.600000");
    assert.equal(r.poolUsdc, "2.000000");
    assert.equal(r.verdicts, 4);
    // Each part is paid in the currency it came in: 1.68 USDC in USDC, 0.32 USDC worth in ARL.
    assert.deepEqual(
      r.validators.map((v) => [v.validator, v.verdicts, v.usdc, v.arlValueUsdc]),
      [
        [A, 3, "1.260000", "0.240000"],
        [B, 1, "0.420000", "0.080000"],
      ],
    );
    assert.equal(r.validators[0]?.arl, undefined);
  });

  it("states the ARL amount at the pool price", async () => {
    // Tick 292399 is about 0.2004 USD per ARL: 0.24 USDC worth is about 1.198 ARL.
    const r = await monthRewards("2026-12", sources(), { ...options, tick: 292_399 });
    const arl = Number(r.validators[0]?.arl);
    assert.ok(arl > 1.19 && arl < 1.21, String(arl));
    assert.ok(r.usdPerArl !== undefined && Math.abs(r.usdPerArl - 0.2004) < 0.001);
  });

  it("pays nobody when no outside validator signed, and nothing when nothing was earned", async () => {
    const onlyTeam = await monthRewards(
      "2026-12",
      sources({ signatures: () => Promise.resolve([{ signer: TEAM, count: 2 }]) }),
      options,
    );
    assert.equal(onlyTeam.poolUsdc, "2.000000");
    assert.deepEqual(onlyTeam.validators, []);
    const none = await monthRewards(
      "2026-12",
      sources({
        paidChecksUsdc: () => Promise.resolve(0n),
        paidChecksArl: () => Promise.resolve(0n),
        invoicedRecords: () => Promise.resolve(0),
        paidRequests: () => Promise.resolve(0),
      }),
      options,
    );
    assert.equal(none.poolUsdc, "0.000000");
    assert.ok(none.validators.every((v) => v.usdc === "0.000000"));
  });

  it("answers the report over HTTP, the current month by default", async () => {
    const at = Date.UTC(2026, 11, 17);
    const res = await handleValidatorRewards(
      new Request("https://arlcoin.io/api/v1/validators/rewards"),
      sources(),
      { ...options, tick: () => Promise.reject(new Error("no RPC")) },
      at,
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { month: string; sharePercent: number };
    assert.equal(body.month, "2026-12");
    assert.equal(body.sharePercent, 20);
    const bad = await handleValidatorRewards(
      new Request("https://arlcoin.io/api/v1/validators/rewards?month=2026-1"),
      sources(),
      options,
      at,
    );
    assert.equal(bad.status, 400);
  });

  it("answers 503, not an error, while the database cannot give the month", async () => {
    const res = await handleValidatorRewards(
      new Request("https://arlcoin.io/api/v1/validators/rewards?month=2026-12"),
      sources({ paidChecksUsdc: () => Promise.reject(new Error("no such column: value_usdc")) }),
      options,
    );
    assert.equal(res.status, 503);
  });

  it("reads the team's validators from the Pages variable", () => {
    assert.deepEqual(
      [...teamValidatorsFromEnv(` ${TEAM.toUpperCase().replace("0X", "0x")} , nope,${A}`)],
      [TEAM, A],
    );
  });
});
