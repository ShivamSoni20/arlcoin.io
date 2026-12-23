import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  ArlPaymentRefused,
  arlMppAuthorize,
  arlPaymentGuard,
  checkPayee,
  type ArlDecision,
} from "../src/index.ts";

const GOOD = "0x69CF9b31076E6d4F581A79045eBAbc624E3cd4bf";
const BAD = "0x1111111111111111111111111111111111111111";
const NONE = "0x2222222222222222222222222222222222222222";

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

const req = (payTo: string, amount: string, network = "eip155:8453") => ({
  network,
  payTo,
  amount,
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
});

describe("ARL payment guard", () => {
  it("pays a seller whose verified score passes and links the public proof", async () => {
    const { fetchFn } = fakeApi();
    const d = await checkPayee(req(GOOD, "5000000"), { fetch: fetchFn });
    assert.equal(d.approve, true);
    assert.equal(d.scoreBps, 10000);
    assert.equal(d.proof, "https://arlcoin.io/agent/?id=1");
  });

  it("refuses a seller whose verified score is too low", async () => {
    const { fetchFn } = fakeApi();
    const d = await checkPayee(req(BAD, "10"), { fetch: fetchFn });
    assert.equal(d.approve, false);
    assert.equal(d.scoreBps, 4000);
  });

  it("refuses an amount that is not plain decimal digits (security report 2026-12-13)", async () => {
    const { fetchFn } = fakeApi();
    for (const amount of ["0x10000000000000", "0X10", "20000 ", " 5", "-1", "1e9", "", "+5"]) {
      const d = await checkPayee(req(NONE, amount), { fetch: fetchFn, maxUnknownAmount: 0n });
      assert.equal(d.approve, false, amount);
      const g = await checkPayee(req(GOOD, amount), { fetch: fetchFn });
      assert.equal(g.approve, false, amount);
    }
  });

  it("refuses an offer that names no amount, whoever the seller is", async () => {
    const { fetchFn, calls } = fakeApi();
    for (const payTo of [NONE, GOOD]) {
      const d = await checkPayee({ network: "eip155:8453", payTo }, { fetch: fetchFn });
      assert.equal(d.approve, false);
      assert.match(d.reason, /names no amount/);
    }
    assert.equal(calls.length, 0, "nothing is looked up for an offer that cannot be judged");
    const nulled = { network: "eip155:8453", payTo: NONE, amount: null } as unknown as {
      network: string;
      payTo: string;
    };
    assert.equal((await checkPayee(nulled, { fetch: fetchFn })).approve, false);
  });

  it("judges an offer that names two amounts by the larger one", async () => {
    const { fetchFn } = fakeApi();
    const both = (amount: string, maxAmountRequired: string) => ({
      network: "eip155:8453",
      payTo: NONE,
      amount,
      maxAmountRequired,
    });
    for (const offer of [both("1", "5000000"), both("5000000", "1")]) {
      const d = await checkPayee(offer, { fetch: fetchFn });
      assert.equal(d.approve, false);
      assert.equal(d.amount, 5000000n);
      assert.match(d.reason, /above limit/);
    }
    assert.equal((await checkPayee(both("1", "2"), { fetch: fetchFn })).approve, true);
    const odd = await checkPayee(both("1", "0x2"), { fetch: fetchFn });
    assert.equal(odd.approve, false);
    assert.match(odd.reason, /not plain decimal digits/);
  });

  it("never pays on a failed lookup, however small the amount", async () => {
    const answers: Record<string, () => Promise<Response>> = {
      "an error status for the wallet": () => Promise.resolve(new Response("{}", { status: 503 })),
      "no answer": () => Promise.reject(new TypeError("fetch failed")),
      "an answer that is not JSON": () => Promise.resolve(new Response("<html>")),
      "an answer without agents": () => Promise.resolve(Response.json({ error: "busy" })),
      "agents that are not numbers": () =>
        Promise.resolve(Response.json({ agents: [{ agentId: "1/../../x" }] })),
    };
    for (const [what, answer] of Object.entries(answers)) {
      const d = await checkPayee(req(NONE, "1"), { fetch: answer });
      assert.equal(d.approve, false, what);
      assert.match(d.reason, /^ARL lookup failed \(.+\), so the payment is refused$/, what);
      assert.equal(d.amount, 1n);
    }
  });

  it("does not take a score it could not read for a seller with no finished job", async () => {
    // Report 2026-12-22: a failed score call was skipped, and the seller was then paid a small
    // amount as one with no finished verified job. The score that failed may be the failing one.
    const scores: Record<string, () => Promise<Response>> = {
      "status 500": () => Promise.resolve(new Response("{}", { status: 500 })),
      "not JSON": () => Promise.resolve(new Response("oops")),
      "not a score": () => Promise.resolve(Response.json({ score_bps: "10000" })),
    };
    for (const [what, score] of Object.entries(scores)) {
      const fetchFn = ((url: string | URL) =>
        String(url).includes("/by-wallet/")
          ? Promise.resolve(Response.json({ agents: [{ agentId: "1" }, { agentId: "2" }] }))
          : String(url).endsWith("/agents/1/score")
            ? Promise.resolve(Response.json({ score_bps: 10000 }))
            : score()) as typeof fetch;
      const d = await checkPayee(req(BAD, "1"), { fetch: fetchFn });
      assert.equal(d.approve, false, what);
      assert.match(d.reason, /ARL lookup failed/, what);
    }
    // A score the API does answer with "none yet" is still an unknown seller.
    const none = ((url: string | URL) =>
      Promise.resolve(
        Response.json(
          String(url).includes("/by-wallet/")
            ? { agents: [{ agentId: "3" }] }
            : { score_bps: null },
        ),
      )) as typeof fetch;
    const d = await checkPayee(req(BAD, "1"), { fetch: none });
    assert.equal(d.approve, true);
    assert.match(d.reason, /no finished verified job yet; small amount allowed/);
  });

  it("stops waiting for the lookup after its time limit and refuses", async () => {
    const never = ((_url: string | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason as Error);
        });
      })) as typeof fetch;
    const started = Date.now();
    const d = await checkPayee(req(GOOD, "1"), { fetch: never, lookupTimeoutMs: 30 });
    assert.equal(d.approve, false);
    assert.match(d.reason, /no answer in time/);
    assert.ok(Date.now() - started < 2000);

    // A fetch that ignores its signal, or a body that never ends, cannot hold the guard either.
    const deaf = (() => new Promise<Response>(() => undefined)) as typeof fetch;
    const unheard = await checkPayee(req(GOOD, "1"), { fetch: deaf, lookupTimeoutMs: 30 });
    assert.equal(unheard.lookupFailed, true);
    assert.match(unheard.reason, /no answer in time/);
    const endless = (() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => new Promise<unknown>(() => undefined),
      })) as unknown as typeof fetch;
    const unread = await checkPayee(req(GOOD, "1"), { fetch: endless, lookupTimeoutMs: 30 });
    assert.equal(unread.lookupFailed, true);
    assert.match(unread.reason, /no answer in time/);
  });

  it("pays an unknown seller only up to the small limit", async () => {
    const { fetchFn } = fakeApi();
    assert.equal((await checkPayee(req(NONE, "10000"), { fetch: fetchFn })).approve, true);
    assert.equal((await checkPayee(req(NONE, "10001"), { fetch: fetchFn })).approve, false);
    assert.equal(
      (await checkPayee(req(NONE, "1"), { fetch: fetchFn, maxUnknownAmount: 0n })).approve,
      false,
    );
  });

  it("does not look up sellers off Base", async () => {
    const { calls, fetchFn } = fakeApi();
    const d = await checkPayee(req(GOOD, "1", "eip155:137"), { fetch: fetchFn });
    assert.equal(d.scoreBps, null);
    assert.equal(calls.length, 0);
  });

  it("approves a payment only when every offered requirement passes", async () => {
    const { fetchFn } = fakeApi();
    const seen: ArlDecision[] = [];
    const guard = arlPaymentGuard({ fetch: fetchFn, onDecision: (d) => seen.push(d) });
    assert.equal(await guard([req(GOOD, "5000000")]), true);
    assert.equal(await guard([req(GOOD, "5000000"), req(BAD, "1")]), false);
    assert.equal(await guard([]), false);
    assert.equal(seen.length, 3);
  });
});

describe("ARL authorize hook for mppx", () => {
  it("lets a passing seller through and refuses a failing one before signing", async () => {
    const { fetchFn } = fakeApi();
    const authorize = arlMppAuthorize({ fetch: fetchFn });
    const plan = (recipient: string | undefined, network = "eip155:4217") => ({
      requirement: { network, amount: 5000000n, recipient },
    });
    await assert.doesNotReject(authorize(plan(GOOD)));
    await assert.rejects(authorize(plan(BAD)), ArlPaymentRefused);
    await assert.rejects(authorize(plan(undefined, "stripe")), ArlPaymentRefused);
  });

  it("stays on Base when anyEvmChain is false", async () => {
    const { calls, fetchFn } = fakeApi();
    const authorize = arlMppAuthorize({ fetch: fetchFn, anyEvmChain: false });
    await assert.rejects(
      authorize({ requirement: { network: "eip155:4217", amount: 5000000n, recipient: GOOD } }),
      ArlPaymentRefused,
    );
    assert.equal(calls.length, 0);
  });
});

describe("Proof Rail payee check in the guard (optional)", () => {
  const receipt = JSON.parse(
    readFileSync(
      new URL("../../mcp/test/fixtures/proofrail-receipt.json", import.meta.url),
      "utf8",
    ),
  ) as { checked_at: string };
  const soon = () => Date.parse(receipt.checked_at) + 3_600_000;
  const late = () => Date.parse(receipt.checked_at) + 48 * 3_600_000;

  it("is off by default", async () => {
    const d = await checkPayee(req(GOOD, "5000000"), { fetch: fakeApi().fetchFn });
    assert.equal(d.approve, true);
    assert.equal(d.proofRail, undefined);
  });

  it("pays when the ARL record and a fresh Proof Rail receipt both pass", async () => {
    const d = await checkPayee(req(GOOD, "5000000"), {
      fetch: fakeApi().fetchFn,
      proofRail: { receipt: () => Promise.resolve(receipt), now: soon },
    });
    assert.equal(d.approve, true, d.reason);
    assert.equal(d.proofRail?.accepted, true);
    assert.match(d.reason, /Proof Rail payee check passed/);
  });

  it("refuses with no receipt, an old one, or one for another wallet", async () => {
    const { fetchFn } = fakeApi();
    const none = await checkPayee(req(GOOD, "5000000"), {
      fetch: fetchFn,
      proofRail: { receipt: () => Promise.resolve(undefined) },
    });
    assert.equal(none.approve, false);
    const old = await checkPayee(req(GOOD, "5000000"), {
      fetch: fetchFn,
      proofRail: { receipt: () => Promise.resolve(receipt), now: late },
    });
    assert.equal(old.approve, false);
    assert.match(old.reason, /last 24 hours/);
    const other = await checkPayee(req(NONE, "1"), {
      fetch: fetchFn,
      proofRail: { receipt: () => Promise.resolve(receipt), now: soon },
    });
    assert.equal(other.approve, false);
    assert.match(other.reason, /not this wallet/);
  });

  it("does not ask for a receipt when the ARL record already refuses", async () => {
    let asked = false;
    const d = await checkPayee(req(BAD, "10"), {
      fetch: fakeApi().fetchFn,
      proofRail: {
        receipt: () => {
          asked = true;
          return Promise.resolve(receipt);
        },
      },
    });
    assert.equal(d.approve, false);
    assert.equal(asked, false);
  });
});
