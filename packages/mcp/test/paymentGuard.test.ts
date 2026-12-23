import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { handle, arlTools, type ChainReader } from "../src/index.ts";
import { BASE_USDC, x402PaymentTool, type PaymentDecision } from "../src/paymentGuard.ts";

const GOOD = "0x69CF9b31076E6d4F581A79045eBAbc624E3cd4bf";
const BAD = "0x1111111111111111111111111111111111111111";
const NONE = "0x2222222222222222222222222222222222222222";
const ARL = "0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4";

function fakeApi() {
  const calls: string[] = [];
  const reply = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));
  const fetchFn = ((url: string | URL) => {
    const u = String(url);
    calls.push(u);
    if (u.endsWith(`/by-wallet/${GOOD}`)) return reply({ agents: [{ agentId: "1" }] });
    if (u.endsWith(`/by-wallet/${BAD}`)) return reply({ agents: [{ agentId: "2" }] });
    if (u.includes("/by-wallet/")) return reply({ agents: [] });
    if (u.endsWith("/agents/1/score")) return reply({ score_bps: 10000 });
    if (u.endsWith("/agents/2/score")) return reply({ score_bps: 4000 });
    return reply({ error: "not found" }, 404);
  }) as typeof fetch;
  return { calls, fetchFn };
}

const chain: ChainReader = {
  getChainId: () => Promise.resolve(8453),
  getBlock: () => Promise.resolve({ number: 1n, timestamp: 1n }),
  readContract: () => Promise.resolve(null),
};

/** A real x402 v2 accepts entry: extra fields are ignored, the asset address may be any case. */
function accepts(over: Record<string, unknown> = {}) {
  return {
    scheme: "exact",
    network: "eip155:8453",
    amount: "5000000",
    asset: BASE_USDC.toLowerCase(),
    payTo: GOOD,
    maxTimeoutSeconds: 60,
    extra: { name: "USD Coin", version: "2" },
    ...over,
  };
}

const limits = (over: Record<string, unknown> = {}) => ({ maxAmount: "5000000", ...over });

async function decide(
  fetchFn: typeof fetch,
  args: { accepts: Record<string, unknown>; limits: Record<string, unknown> },
  opts: { apiBase?: string; now?: () => number } = {},
): Promise<PaymentDecision> {
  const tool = x402PaymentTool({ fetch: fetchFn, apiBase: "https://api.test/v1", ...opts });
  return (await tool.run(args)) as PaymentDecision;
}

function codes(d: PaymentDecision): string[] {
  return d.reasons.map((r) => r.code);
}

describe("arl_check_x402_payment", () => {
  it("allows a Base USDC payment to a seller whose verified score passes", async () => {
    const { calls, fetchFn } = fakeApi();
    const d = await decide(fetchFn, { accepts: accepts(), limits: limits() });
    assert.equal(d.decision, "allow");
    assert.deepEqual(codes(d), ["allowed"]);
    assert.equal(d.reasons[0]?.message, "verified score 10000 >= 7000");
    assert.equal(d.guardApproved, true);
    assert.equal(d.scoreBps, 10000);
    assert.equal(d.agentId, "1");
    assert.equal(d.proof, "https://arlcoin.io/agent/?id=1");
    assert.equal(d.amount, "5000000");
    assert.equal(d.asset, BASE_USDC.toLowerCase());
    assert.ok(calls.every((u) => u.startsWith("https://api.test/v1/")));
    assert.equal(calls.length, 2);
  });

  it("denies a payment over the agent's maxAmount even when the score passes", async () => {
    const { fetchFn } = fakeApi();
    const d = await decide(fetchFn, {
      accepts: accepts({ amount: "5000001" }),
      limits: limits(),
    });
    assert.equal(d.decision, "deny");
    assert.deepEqual(codes(d), ["over_limit"]);
    assert.equal(d.reasons[0]?.message, "amount 5000001 exceeds maxAmount 5000000");
    assert.equal(d.guardApproved, true);
    assert.equal(d.scoreBps, 10000);
  });

  it("denies a network the agent did not allow, including a small amount the guard would pay", async () => {
    const { calls, fetchFn } = fakeApi();
    const d = await decide(fetchFn, {
      accepts: accepts({ network: "eip155:137", amount: "1" }),
      limits: limits(),
    });
    assert.equal(d.decision, "deny");
    assert.deepEqual(codes(d), ["wrong_network"]);
    assert.equal(d.guardApproved, true);
    assert.match(d.guardReason, /small amount allowed/);
    assert.equal(calls.length, 0);
  });

  it("denies an asset other than USDC on Base unless the agent lists it", async () => {
    const { fetchFn } = fakeApi();
    const denied = await decide(fetchFn, {
      accepts: accepts({ asset: ARL }),
      limits: limits(),
    });
    assert.equal(denied.decision, "deny");
    assert.deepEqual(codes(denied), ["unknown_asset"]);
    assert.equal(denied.guardApproved, true);
    assert.match(denied.reasons[0]?.message ?? "", new RegExp(ARL));
    const listed = await decide(fetchFn, {
      accepts: accepts({ asset: ARL }),
      limits: limits({ assets: [BASE_USDC, ARL] }),
    });
    assert.equal(listed.decision, "allow");
  });

  it("denies a seller whose verified score is below minScoreBps", async () => {
    const { fetchFn } = fakeApi();
    const d = await decide(fetchFn, {
      accepts: accepts({ payTo: BAD, amount: "10" }),
      limits: limits(),
    });
    assert.equal(d.decision, "deny");
    assert.deepEqual(codes(d), ["low_score"]);
    assert.equal(d.scoreBps, 4000);
    assert.equal(d.guardApproved, false);
    assert.match(d.guardReason, /4000 < 7000/);
  });

  it("pays an unknown seller only up to maxUnknownAmount", async () => {
    const { fetchFn } = fakeApi();
    const within = await decide(fetchFn, {
      accepts: accepts({ payTo: NONE, amount: "10000" }),
      limits: limits({ maxAmount: "10000" }),
    });
    assert.equal(within.decision, "allow");
    assert.equal(within.scoreBps, null);
    assert.match(within.reasons[0]?.message ?? "", /small amount allowed/);
    const over = await decide(fetchFn, {
      accepts: accepts({ payTo: NONE, amount: "10001" }),
      limits: limits({ maxAmount: "100000" }),
    });
    assert.equal(over.decision, "deny");
    assert.deepEqual(codes(over), ["unknown_seller"]);
    assert.match(over.guardReason, /no ARL record/);
    assert.match(over.guardReason, /amount above limit/);
  });

  it("reports every failed limit together with the guard", async () => {
    const { calls, fetchFn } = fakeApi();
    const d = await decide(fetchFn, {
      accepts: accepts({ network: "eip155:137", asset: ARL, amount: "10001" }),
      limits: limits({ maxAmount: "100" }),
    });
    assert.equal(d.decision, "deny");
    assert.deepEqual(codes(d), ["unknown_asset", "wrong_network", "over_limit", "unknown_seller"]);
    assert.equal(calls.length, 0);
  });

  it("reads an x402 v1 amount and looks up other EVM chains only when asked", async () => {
    const { calls, fetchFn } = fakeApi();
    const v1 = await decide(fetchFn, {
      accepts: accepts({ amount: undefined, maxAmountRequired: "5000000" }),
      limits: limits(),
    });
    assert.equal(v1.decision, "allow");
    assert.equal(v1.amount, "5000000");
    const offBase = await decide(fetchFn, {
      accepts: accepts({ network: "eip155:137" }),
      limits: limits({ anyEvmChain: true }),
    });
    assert.equal(offBase.decision, "allow");
    assert.equal(offBase.scoreBps, 10000);
    assert.ok(calls.some((u) => u.includes("/by-wallet/")));
  });

  it("judges the larger amount when an entry names both, and never pays on a failed lookup", async () => {
    const { fetchFn } = fakeApi();
    const both = await decide(fetchFn, {
      accepts: accepts({ payTo: NONE, amount: "1", maxAmountRequired: "20000" }),
      limits: limits(),
    });
    assert.equal(both.amount, "20000");
    assert.deepEqual(codes(both), ["unknown_seller"]);
    const over = await decide(fetchFn, {
      accepts: accepts({ amount: "1", maxAmountRequired: "5000001" }),
      limits: limits(),
    });
    assert.deepEqual(codes(over), ["over_limit"]);

    const down = (() => Promise.resolve(new Response("{}", { status: 503 }))) as typeof fetch;
    const failed = await decide(down, {
      accepts: accepts({ payTo: NONE, amount: "1" }),
      limits: limits(),
    });
    assert.equal(failed.decision, "deny");
    assert.deepEqual(codes(failed), ["lookup_failed"]);
    assert.match(failed.guardReason, /ARL lookup failed \(status 503\)/);
  });

  it("refuses a passing seller when the Proof Rail receipt is missing", async () => {
    const receipt = JSON.parse(
      readFileSync(new URL("./fixtures/proofrail-receipt.json", import.meta.url), "utf8"),
    ) as { checked_at: string };
    const { fetchFn } = fakeApi();
    const now = () => Date.parse(receipt.checked_at) + 3_600_000;
    const none = await decide(
      fetchFn,
      {
        accepts: accepts(),
        limits: limits({ proofRail: { receipt: null } }),
      },
      { now },
    );
    assert.equal(none.decision, "deny");
    assert.deepEqual(codes(none), ["proof_rail"]);
    assert.equal(none.guardApproved, false);
    const fresh = await decide(
      fetchFn,
      {
        accepts: accepts(),
        limits: limits({ proofRail: { receipt } }),
      },
      { now },
    );
    assert.equal(fresh.decision, "allow");
    assert.equal(fresh.proofRail?.accepted, true);
  });

  it("answers malformed input as a tool error and never calls the API", async () => {
    const { calls, fetchFn } = fakeApi();
    const tools = arlTools({ chain, fetch: fetchFn, apiBase: "https://api.test/v1" });
    const call = async (args: unknown) => {
      const res = await handle(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "arl_check_x402_payment", arguments: args },
        },
        tools,
      );
      const result = res?.result as { content: { text: string }[]; isError: boolean };
      return result;
    };
    for (const args of [
      {},
      { accepts: accepts(), limits: {} },
      { accepts: accepts({ amount: "1.5" }), limits: limits() },
      { accepts: accepts(), limits: limits({ minScoreBps: 7000.5 }) },
      { accepts: null, limits: limits() },
    ]) {
      const bad = await call(args);
      assert.equal(bad.isError, true);
      assert.match(bad.content[0]?.text ?? "", /ToolInputError/);
    }
    assert.equal(calls.length, 0);
    const ok = await call({ accepts: accepts(), limits: limits() });
    assert.equal(ok.isError, false);
    const body = JSON.parse(ok.content[0]?.text ?? "") as PaymentDecision;
    assert.equal(body.decision, "allow");
  });
});

describe("arl_check_mpp_payment", () => {
  const challenge = (over: Record<string, unknown> = {}) => ({
    network: "eip155:8453",
    recipient: GOOD,
    amount: "5000000",
    asset: BASE_USDC,
    ...over,
  });
  function setup() {
    const { calls, fetchFn } = fakeApi();
    const tools = arlTools({ chain, fetch: fetchFn, apiBase: "https://api.test/v1" });
    async function call(args: unknown) {
      const res = await handle(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "arl_check_mpp_payment", arguments: args },
        },
        tools,
      );
      return res?.result as { content: { text: string }[]; isError: boolean };
    }
    async function check(q = challenge(), policy = limits()) {
      const res = await call({ challenge: q, limits: policy });
      assert.equal(res.isError, false);
      return JSON.parse(res.content[0]?.text ?? "") as PaymentDecision;
    }
    return { calls, call, check };
  }

  it("returns the verified record and proof from a single lookup", async () => {
    const { check, calls } = setup();
    const d = await check();
    assert.equal(d.decision, "allow");
    assert.deepEqual(codes(d), ["allowed"]);
    assert.equal(d.proof, "https://arlcoin.io/agent/?id=1");
    assert.equal(d.scoreBps, 10000);
    assert.equal(d.payTo, GOOD);
    assert.equal(d.amount, "5000000");
    assert.deepEqual(calls, [
      `https://api.test/v1/agents/by-wallet/${GOOD}`,
      "https://api.test/v1/agents/1/score",
    ]);
  });

  it("surfaces hook refusals as decisions and honors the caller's score threshold", async () => {
    const { check } = setup();
    const q = challenge({ recipient: BAD });
    const d = await check(q);
    assert.equal(d.decision, "deny");
    assert.deepEqual(codes(d), ["low_score"]);
    assert.equal(d.proof, "https://arlcoin.io/agent/?id=2");
    assert.equal((await check(q, limits({ minScoreBps: 4000 }))).decision, "allow");
  });

  it("checks the unknown seller allowance at its boundary", async () => {
    const { check } = setup();
    const policy = limits({ maxUnknownAmount: "3" });
    const denied = await check(challenge({ recipient: NONE, amount: "4" }), policy);
    assert.deepEqual(codes(denied), ["unknown_seller"]);
    assert.equal(denied.proof, null);
    assert.equal(
      (await check(challenge({ recipient: NONE, amount: "3" }), policy)).decision,
      "allow",
    );
  });

  it("enforces token, network and precise atomic limits even for a verified seller", async () => {
    const { check } = setup();
    const d = await check(
      challenge({ asset: ARL, amount: "9007199254740993" }),
      limits({ networks: [], maxAmount: "9007199254740992" }),
    );
    assert.equal(d.guardApproved, true);
    assert.equal(d.decision, "deny");
    assert.deepEqual(codes(d), ["unknown_asset", "wrong_network", "over_limit"]);
  });

  it("requires opt-in for other EVM chains and supports a token allowlist", async () => {
    const { check, calls } = setup();
    const q = challenge({ network: "eip155:4217", asset: ARL });
    assert.equal((await check(q)).decision, "deny");
    assert.equal(calls.length, 0);
    assert.equal(
      (await check(q, limits({ anyEvmChain: true, networks: [q.network], assets: [ARL] })))
        .decision,
      "allow",
    );
  });

  it("reports a missing required Proof Rail receipt", async () => {
    const { check } = setup();
    const d = await check(challenge(), limits({ proofRail: { receipt: null } }));
    assert.deepEqual(codes(d), ["proof_rail"]);
  });

  it("rejects malformed requests before any API call", async () => {
    const { call, calls } = setup();
    for (const args of [
      {},
      { challenge: null, limits: limits() },
      { challenge: challenge(), limits: {} },
      ...[
        { amount: 5 },
        { amount: "1.5" },
        { recipient: "invalid" },
        { asset: null },
        { network: "" },
      ].map((q) => ({ challenge: challenge(q), limits: limits() })),
    ]) {
      const result = await call(args);
      assert.equal(result.isError, true);
      assert.match(result.content[0]?.text ?? "", /ToolInputError/);
    }
    assert.equal(calls.length, 0);
  });
});
