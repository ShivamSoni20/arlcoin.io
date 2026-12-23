import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildMandate,
  checkMerchant,
  orderProofMandate,
  toDecimal,
  withArlCheck,
} from "./check.mjs";

const WALLET = "0x69CF9b31076E6d4F581A79045eBAbc624E3cd4bf";
const offer = {
  merchantName: "Demo Store",
  arlWallet: WALLET,
  amountMinor: 4999,
  currency: "USD",
  sku: "SKU-1",
  quantity: 1,
  description: "Headphones",
};

/** A fake ARL API: `scores` maps agent id to score_bps (null = no finished job, "down" = an error). */
function api(agents, scores = {}, status = 200) {
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    if (url.includes("/by-wallet/")) {
      return { ok: status === 200, status, json: async () => ({ agents }) };
    }
    const id = url.split("/agents/")[1].split("/")[0];
    const bps = scores[id];
    return {
      ok: bps !== "down",
      status: bps === "down" ? 500 : 200,
      json: async () => ({ score_bps: bps }),
    };
  };
  return { f, calls };
}

describe("check before paying with a Visa card", () => {
  it("allows a merchant whose best verified score meets the minimum", async () => {
    const { f } = api([{ agentId: "1" }, { agentId: "2" }], { 1: 6000, 2: 9100 });
    const d = await checkMerchant(offer, { fetch: f });
    assert.equal(d.allow, true);
    assert.equal(d.scoreBps, 9100);
    assert.equal(d.agentId, "2");
    assert.equal(d.proof, "https://arlcoin.io/agent/?id=2");
  });

  it("refuses a merchant below the minimum", async () => {
    const { f } = api([{ agentId: "1" }], { 1: 7000 });
    const d = await checkMerchant(offer, { fetch: f, minScoreBps: 8000 });
    assert.equal(d.allow, false);
    assert.equal(d.reason, "score_too_low");
  });

  it("refuses a merchant with no ARL identity, record or finished job by default", async () => {
    const none = await checkMerchant({ ...offer, arlWallet: undefined }, { fetch: api([]).f });
    assert.deepEqual([none.allow, none.reason], [false, "no_arl_identity"]);
    const empty = await checkMerchant(offer, { fetch: api([]).f });
    assert.deepEqual([empty.allow, empty.reason], [false, "no_arl_record"]);
    const noScore = await checkMerchant(offer, { fetch: api([{ agentId: "1" }], { 1: null }).f });
    assert.deepEqual([noScore.allow, noScore.reason], [false, "no_verified_job"]);
  });

  it("allows a small amount to an unknown merchant only when the policy says so", async () => {
    const d = await checkMerchant(offer, { fetch: api([]).f, maxUnknownMinor: 5000 });
    assert.deepEqual([d.allow, d.reason], [true, "no_arl_record_small_amount_allowed"]);
  });

  it("never pays on a failed lookup, however small the amount", async () => {
    const small = { maxUnknownMinor: 5000 };
    const d = await checkMerchant(offer, { ...small, fetch: api([], {}, 500).f });
    assert.deepEqual([d.allow, d.reason], [false, "lookup_failed"]);
    const thrown = await checkMerchant(offer, {
      ...small,
      fetch: async () => {
        throw new Error("offline");
      },
    });
    assert.deepEqual([thrown.allow, thrown.reason], [false, "lookup_failed"]);
    const noList = await checkMerchant(offer, {
      ...small,
      fetch: async () => ({ ok: true, status: 200, json: async () => ({ error: "busy" }) }),
    });
    assert.deepEqual([noList.allow, noList.reason], [false, "lookup_failed"]);
  });

  it("does not take a score it could not read for a merchant with no finished job", async () => {
    // The score that could not be read may be the failing one.
    const small = { maxUnknownMinor: 5000 };
    const agents = [{ agentId: "1" }];
    const down = await checkMerchant(offer, { ...small, fetch: api(agents, { 1: "down" }).f });
    assert.deepEqual([down.allow, down.reason], [false, "lookup_failed"]);
    const odd = await checkMerchant(offer, { ...small, fetch: api(agents, { 1: "9000" }).f });
    assert.deepEqual([odd.allow, odd.reason], [false, "lookup_failed"]);
    const none = await checkMerchant(offer, { ...small, fetch: api(agents, { 1: null }).f });
    assert.deepEqual([none.allow, none.reason], [true, "no_verified_job_small_amount_allowed"]);
  });

  it("stops waiting for the lookup after its time limit and refuses", async () => {
    const started = Date.now();
    const d = await checkMerchant(offer, {
      maxUnknownMinor: 5000,
      lookupTimeoutMs: 30,
      fetch: () => new Promise(() => {}),
    });
    assert.deepEqual([d.allow, d.reason], [false, "lookup_failed"]);
    assert.ok(Date.now() - started < 2000);
  });

  it("refuses bad amounts and amounts over the buyer's limit before any lookup", async () => {
    const { f, calls } = api([{ agentId: "1" }], { 1: 9900 });
    assert.equal(
      (await checkMerchant({ ...offer, amountMinor: 0 }, { fetch: f })).reason,
      "bad_amount",
    );
    assert.equal(
      (await checkMerchant({ ...offer, amountMinor: 1.5 }, { fetch: f })).reason,
      "bad_amount",
    );
    const over = await checkMerchant(offer, { fetch: f, maxAmountMinor: 4998 });
    assert.deepEqual([over.allow, over.reason], [false, "over_limit"]);
    assert.equal(calls.length, 0);
  });

  it("refuses an agent list that is not agent numbers, and a non-https API base", async () => {
    const { f, calls } = api([{ agentId: "../x" }, { agentId: "7" }], { 7: 9000 });
    const d = await checkMerchant(offer, { fetch: f });
    assert.deepEqual([d.allow, d.reason], [false, "lookup_failed"]);
    assert.equal(
      calls.some((u) => u.includes("..")),
      false,
    );
    await assert.rejects(checkMerchant(offer, { fetch: f, apiBase: "http://example.com" }));
  });

  it("builds a Visa mandate capped at the allowed amount, and none on refusal", () => {
    assert.equal(toDecimal(4999), "49.99");
    assert.equal(toDecimal(5), "0.05");
    assert.equal(toDecimal(120000), "1200.00");
    const opts = { mandateId: "m-1", effectiveUntilTime: "2027-01-01T00:00:00Z" };
    const m = buildMandate(offer, { allow: true, amountMinor: 4999 }, opts);
    assert.deepEqual(m, {
      mandateId: "m-1",
      preferredMerchantName: "Demo Store",
      declineThreshold: { amount: "49.99", currencyCode: "USD" },
      effectiveUntilTime: "2027-01-01T00:00:00Z",
      quantity: "1",
      description: "Headphones",
    });
    assert.throws(() => buildMandate(offer, { allow: false, reason: "score_too_low" }, opts));
  });

  it("gives the order-proof mandate for the same limits", () => {
    assert.deepEqual(orderProofMandate(offer), {
      sku: "SKU-1",
      max_qty: 1,
      max_price: 4999,
      currency: "USD",
    });
  });

  it("calls Visa only when ARL allows the merchant", async () => {
    const sent = [];
    const initiate = async (body) => {
      sent.push(body);
      return { instructionId: "i-1" };
    };
    const payload = {
      consumerId: "c-1",
      tokenId: "t-1",
      mandateOptions: { mandateId: "m-1", effectiveUntilTime: "2027-01-01T00:00:00Z" },
    };
    const good = withArlCheck(initiate, { fetch: api([{ agentId: "1" }], { 1: 9000 }).f });
    const r = await good(offer, payload);
    assert.equal(r.instruction.instructionId, "i-1");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].mandates[0].declineThreshold.amount, "49.99");
    assert.equal("mandateOptions" in sent[0], false);

    const bad = withArlCheck(initiate, { fetch: api([{ agentId: "1" }], { 1: 5000 }).f });
    const r2 = await bad(offer, payload);
    assert.equal(r2.instruction, null);
    assert.equal(sent.length, 1);
  });
});
