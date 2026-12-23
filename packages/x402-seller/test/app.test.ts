import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";

import {
  decodePaymentRequiredHeader,
  decodePaymentResponseHeader,
  encodePaymentSignatureHeader,
} from "@x402/core/http";
import type { FacilitatorClient } from "@x402/core/server";
import type { Hono } from "hono";

import { AGENT_PRICE, createApp, routes } from "../src/app.ts";
import { memoryPayments, type Payments } from "../src/payments.ts";

const PAY_TO = "0x4d9be214f71b391574a3A8dbE145AeF142eB0c13";

/** A facilitator that supports exact payments on Base and never settles anything. */
const facilitator = {
  getSupported: () =>
    Promise.resolve({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
      extensions: ["bazaar"],
      signers: {},
    }),
  verify: () => Promise.reject(new Error("not in this test")),
  settle: () => Promise.reject(new Error("not in this test")),
} as unknown as FacilitatorClient;

function decode(header: string | null): Record<string, unknown> {
  assert.ok(header, "PAYMENT-REQUIRED header");
  return JSON.parse(Buffer.from(header, "base64").toString("utf8")) as Record<string, unknown>;
}

describe("ARL's paid x402 endpoint", () => {
  it("asks for 0.01 USDC on Base, paid to the Treasury Safe, before it answers", async () => {
    let upstream = 0;
    const app = createApp({
      payTo: PAY_TO,
      facilitator,
      fetch: () => {
        upstream++;
        return Promise.resolve(new Response("{}"));
      },
    });
    const res = await app.request("https://arlcoin.io/api/x402/agents/1221687");
    assert.equal(res.status, 402);
    assert.equal(upstream, 0, "nothing is read before payment");
    const required = decode(res.headers.get("PAYMENT-REQUIRED"));
    const accepts = required.accepts as Record<string, unknown>[];
    assert.equal(accepts.length, 1);
    const [option] = accepts;
    assert.ok(option);
    assert.equal(option.scheme, "exact");
    assert.equal(option.network, "eip155:8453");
    assert.equal(String(option.payTo).toLowerCase(), PAY_TO.toLowerCase());
    // 0.01 USDC with 6 decimals.
    assert.equal(option.amount, "10000");
    const ext = required.extensions as Record<string, unknown> | undefined;
    assert.ok(ext && "bazaar" in ext, "the Bazaar discovery extension is declared");
  });

  it("declares one discoverable route with a short description and the price", () => {
    const r = routes({ payTo: PAY_TO })["GET /api/x402/agents/:id"];
    assert.equal(r.accepts.price, AGENT_PRICE);
    assert.ok(r.description.length <= 500);
    assert.ok("bazaar" in r.extensions);
  });

  it("leaves other paths alone", async () => {
    const app = createApp({ payTo: PAY_TO, facilitator });
    const res = await app.request("https://arlcoin.io/api/x402/nothing");
    assert.equal(res.status, 404);
  });
});

const URL_1 = "https://arlcoin.io/api/x402/agents/1221687";

describe("a facilitator that does not answer at the start", () => {
  /** `facilitator`, whose first `failures` answers to getSupported are errors. */
  const failing = (failures: number) => {
    const calls = { supported: 0, verify: 0 };
    const client = {
      ...facilitator,
      getSupported: () => {
        calls.supported++;
        return calls.supported <= failures
          ? Promise.reject(new Error("Facilitator getSupported failed (502): upstream"))
          : facilitator.getSupported();
      },
      verify: () => {
        calls.verify++;
        return Promise.reject(new Error("not in this test"));
      },
    } as unknown as FacilitatorClient;
    return { client, calls };
  };

  it("is asked again within the request, so the buyer still gets the offer", async () => {
    const { client, calls } = failing(2);
    const app = createApp({ payTo: PAY_TO, facilitator: client });
    assert.equal((await app.request(URL_1)).status, 402);
    assert.equal(calls.supported, 3);
  });

  it("is asked once, however many requests arrive", async () => {
    const { client, calls } = failing(0);
    const app = createApp({ payTo: PAY_TO, facilitator: client });
    for (let i = 0; i < 3; i++) assert.equal((await app.request(URL_1)).status, 402);
    assert.equal(calls.supported, 1);
  });

  it("gets a 503 that says when to come back, takes no payment, and is asked on the next request", async () => {
    const { client, calls } = failing(3);
    const claimed: string[] = [];
    const reasons: unknown[] = [];
    const memory = memoryPayments();
    const app = createApp({
      payTo: PAY_TO,
      facilitator: client,
      onUnavailable: (error) => reasons.push(error),
      payments: {
        ...memory,
        claim: (id, path, at) => {
          claimed.push(id);
          return memory.claim(id, path, at);
        },
      },
    });
    const { header } = await payment(createApp({ payTo: PAY_TO, facilitator }));
    const res = await app.request(URL_1, { headers: { "payment-signature": header } });
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("Retry-After"), "2");
    assert.match(((await res.json()) as { error: string }).error, /nothing was charged/);
    assert.deepEqual(claimed, []);
    assert.equal(calls.verify, 0);
    assert.match(String(reasons), /getSupported failed \(502\)/);
    assert.equal((await app.request(URL_1)).status, 402);
  });
});
const PAYER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const RECORD = { agentId: "1221687", registered: true, completed: 2 };

type Fault = "lose" | "pending" | "hold" | undefined;

/**
 * A facilitator that verifies every payment and settles each one once: a second /settle for the
 * same payment is refused with `duplicate_settlement`. `fault` says what the nth /settle call does
 * instead: "lose" settles and then fails like a dropped connection, "pending" answers that the
 * settlement is not final yet, "hold" waits until `release()` is called. With `namesSpent` the
 * refusal of a spent payment names the transaction that spent it.
 */
function double(
  fault: (call: number) => Fault = () => undefined,
  opts: { namesSpent?: boolean } = {},
) {
  const spent = new Set<string>();
  const calls = { verify: 0, settle: 0 };
  let release = (): void => undefined;
  let entered = (): void => undefined;
  const held = new Promise<void>((r) => {
    release = r;
  });
  const inSettle = new Promise<void>((r) => {
    entered = r;
  });
  const transactionOf = (signature: string) =>
    `0x${createHash("sha256").update(signature).digest("hex")}`;
  const client = {
    getSupported: () =>
      Promise.resolve({
        kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
        extensions: ["bazaar"],
        signers: {},
      }),
    verify: () => {
      calls.verify++;
      return Promise.resolve({ isValid: true, payer: PAYER });
    },
    settle: async (payload: { payload: { signature: string } }) => {
      const what = fault(++calls.settle);
      const { signature } = payload.payload;
      const transaction = transactionOf(signature);
      const network = "eip155:8453";
      if (spent.has(signature)) {
        return {
          success: false,
          errorReason: "duplicate_settlement",
          transaction: opts.namesSpent ? transaction : "",
          network,
        };
      }
      if (what === "pending") {
        return { success: false, errorReason: "settlement_pending", transaction, network };
      }
      if (what === "hold") {
        entered();
        await held;
      }
      spent.add(signature);
      if (what === "lose") throw new TypeError("fetch failed");
      return { success: true, transaction, network, payer: PAYER };
    },
  } as unknown as FacilitatorClient;
  return {
    client,
    calls,
    spent,
    transactionOf,
    release: () => {
      release();
    },
    inSettle,
  };
}

/** A seller on the double, with a count of the answers read from the Agent API. */
function seller(facilitator: FacilitatorClient, payments?: Payments) {
  const upstream = { calls: 0 };
  const app = createApp({
    payTo: PAY_TO,
    facilitator,
    ...(payments === undefined ? {} : { payments }),
    fetch: () => {
      upstream.calls++;
      return Promise.resolve(Response.json(RECORD));
    },
  });
  return { app, upstream };
}

/** A signed payment for the route, as a PAYMENT-SIGNATURE header. `n` makes it a different one. */
async function payment(app: Hono, n = 1): Promise<{ header: string; signature: string }> {
  const offer = await app.request(URL_1);
  const header = offer.headers.get("PAYMENT-REQUIRED");
  assert.ok(header);
  const required = decodePaymentRequiredHeader(header);
  const [accepted] = required.accepts;
  assert.ok(accepted);
  const signature = `0x${n.toString(16).padStart(2, "0").repeat(65)}`;
  return {
    signature,
    header: encodePaymentSignatureHeader({
      x402Version: 2,
      resource: required.resource,
      accepted,
      payload: {
        signature,
        authorization: {
          from: PAYER,
          to: accepted.payTo,
          value: accepted.amount,
          validAfter: "0",
          validBefore: "99999999999",
          nonce: `0x${n.toString(16).padStart(64, "0")}`,
        },
      },
    }),
  };
}

const send = async (
  app: Hono,
  header: string,
  init: RequestInit = {},
  url = URL_1,
): Promise<Response> =>
  app.request(new Request(url, { ...init, headers: { "PAYMENT-SIGNATURE": header } }));

/** The settlement transaction an answer names, in its PAYMENT-RESPONSE header or its body. */
async function named(res: Response): Promise<{ transaction?: string; nonce?: string }> {
  const header = res.headers.get("PAYMENT-RESPONSE");
  const body = (await res
    .clone()
    .json()
    .catch(() => ({}))) as { payment?: { transaction?: string; nonce?: string } };
  const transaction =
    body.payment?.transaction ?? (header ? decodePaymentResponseHeader(header).transaction : "");
  return {
    ...(transaction ? { transaction } : {}),
    ...(body.payment?.nonce === undefined ? {} : { nonce: body.payment.nonce }),
  };
}

const served = async (res: Response): Promise<boolean> =>
  res.status === 200 && ((await res.clone().json()) as { agentId?: string }).agentId === "1221687";

describe("one signed payment", () => {
  it("is settled, answered once, and refused with its settlement when sent again", async () => {
    const f = double();
    const { app, upstream } = seller(f.client);
    const pay = await payment(app);
    const first = await send(app, pay.header);
    assert.equal(await served(first), true);
    const transaction = f.transactionOf(pay.signature);
    assert.equal((await named(first)).transaction, transaction);

    const again = await send(app, pay.header);
    assert.equal(again.status, 409);
    assert.equal((await named(again)).transaction, transaction);
    assert.ok(again.headers.get("PAYMENT-RESPONSE"));
    assert.deepEqual(f.calls, { verify: 1, settle: 1 });
    assert.equal(upstream.calls, 1);
  });

  it("is not verified or settled when it comes with HEAD, and still works with GET", async () => {
    const f = double();
    const { app, upstream } = seller(f.client);
    const pay = await payment(app);
    const head = await send(app, pay.header, { method: "HEAD" });
    assert.equal(head.status, 402);
    assert.equal(head.headers.get("PAYMENT-RESPONSE"), null);
    assert.deepEqual(f.calls, { verify: 0, settle: 0 });
    assert.equal(upstream.calls, 0);
    assert.equal(await served(await send(app, pay.header)), true);
    assert.equal(f.calls.settle, 1);
  });

  it("is settled once and answered once when eight copies arrive together", async () => {
    const f = double();
    const { app, upstream } = seller(f.client);
    const pay = await payment(app);
    const answers = await Promise.all(Array.from({ length: 8 }, () => send(app, pay.header)));
    const ok = await Promise.all(answers.map(served));
    assert.equal(ok.filter(Boolean).length, 1);
    assert.equal(answers.filter((r) => r.status === 409).length, 7);
    assert.equal(f.calls.settle, 1);
    assert.equal(upstream.calls, 1);
  });

  it("is settled once when its copies reach two instances that share the record", async () => {
    const f = double();
    const record = memoryPayments();
    const one = seller(f.client, record);
    const two = seller(f.client, record);
    const pay = await payment(one.app);
    const answers = await Promise.all(
      Array.from({ length: 8 }, (_, i) => send(i % 2 === 0 ? one.app : two.app, pay.header)),
    );
    assert.equal((await Promise.all(answers.map(served))).filter(Boolean).length, 1);
    assert.equal(f.calls.settle, 1);
    assert.equal(one.upstream.calls + two.upstream.calls, 1);
    // A later copy on the instance that did not settle it is answered from the record.
    const later = await send(two.app, pay.header);
    assert.equal(later.status, 409);
    assert.equal((await named(later)).transaction, f.transactionOf(pay.signature));
    assert.equal(f.calls.settle, 1);
  });

  it("is answered once when the facilitator's /settle answer was lost", async () => {
    const f = double((call) => (call === 1 ? "lose" : undefined));
    const { app } = seller(f.client);
    const pay = await payment(app, 7);
    const nonce = `0x${(7).toString(16).padStart(64, "0")}`;

    const lost = await send(app, pay.header);
    assert.equal(await served(lost), false);
    assert.equal(lost.status, 503, "not a 402: the client must not sign a new payment");
    assert.equal(lost.headers.get("Retry-After"), "2");
    assert.equal((await named(lost)).nonce, nonce, "the refusal names the payment");

    const second = await send(app, pay.header);
    assert.equal(await served(second), true, "the settlement completed, so the answer goes out");
    assert.equal(
      second.headers.get("PAYMENT-RESPONSE"),
      null,
      "the facilitator named no transaction, so no receipt claims one",
    );

    const third = await send(app, pay.header);
    assert.equal(third.status, 409);
    assert.equal((await named(third)).nonce, nonce);
    assert.equal(third.headers.get("PAYMENT-RESPONSE"), null);
    assert.equal(third.headers.get("Retry-After"), null, "final: sending it again changes nothing");
    assert.equal(f.calls.settle, 2, "asked once more, never a third time");
    assert.equal(f.calls.verify, 1, "a payment already sent to /settle is not verified again");
  });

  it("gets a receipt with the transaction when the facilitator names it for a spent payment", async () => {
    const f = double((call) => (call === 1 ? "lose" : undefined), { namesSpent: true });
    const { app } = seller(f.client);
    const pay = await payment(app, 19);
    const transaction = f.transactionOf(pay.signature);

    assert.equal((await send(app, pay.header)).status, 503);
    const second = await send(app, pay.header);
    assert.equal(await served(second), true);
    const receipt = second.headers.get("PAYMENT-RESPONSE");
    assert.ok(receipt);
    assert.deepEqual(
      [
        decodePaymentResponseHeader(receipt).success,
        decodePaymentResponseHeader(receipt).transaction,
      ],
      [true, transaction],
    );

    const third = await send(app, pay.header);
    assert.equal(third.status, 409);
    assert.equal((await named(third)).transaction, transaction);
    assert.ok(third.headers.get("PAYMENT-RESPONSE"));
  });

  it("is answered from the record without a receipt when its transaction is not known", async () => {
    const f = double((call) => (call === 1 ? "lose" : undefined));
    const { app } = seller(f.client);
    const pay = await payment(app, 21);

    assert.equal((await send(app, pay.header)).status, 503);
    // The settlement is found complete by a request whose client has already gone.
    const client = new AbortController();
    client.abort();
    await send(app, pay.header, { signal: client.signal }).catch(() => undefined);

    const back = await send(app, pay.header);
    assert.equal(await served(back), true, "the answer that never arrived goes out once");
    assert.equal(back.headers.get("PAYMENT-RESPONSE"), null);
    const more = await send(app, pay.header);
    assert.equal(more.status, 409);
    assert.equal(more.headers.get("PAYMENT-RESPONSE"), null);
    assert.equal(f.calls.settle, 2);
  });

  it("is handled to the end after its client has gone, where the platform can keep a request alive", async () => {
    const f = double((call) => (call === 1 ? "hold" : undefined));
    const { app } = seller(f.client);
    const pay = await payment(app, 23);
    const kept: Promise<unknown>[] = [];
    const platform = {
      waitUntil: (work: Promise<unknown>) => {
        kept.push(work);
      },
      passThroughOnException: () => undefined,
    };
    const client = new AbortController();
    const gone = Promise.resolve(
      app.request(
        new Request(URL_1, { headers: { "PAYMENT-SIGNATURE": pay.header }, signal: client.signal }),
        undefined,
        {},
        platform as never,
      ),
    );
    await f.inSettle;
    assert.equal(kept.length, 1, "the platform is asked to keep this request's work alive");
    let ended = false;
    void kept[0]?.then(() => {
      ended = true;
    });
    client.abort();
    await new Promise((r) => setImmediate(r));
    assert.equal(
      ended,
      false,
      "the work it keeps is the handling of the payment, still in /settle",
    );
    f.release();
    await kept[0];
    await gone.catch(() => undefined);

    const back = await send(app, pay.header);
    assert.equal(await served(back), true, "recorded as settled and not answered");
    assert.equal((await named(back)).transaction, f.transactionOf(pay.signature));
    assert.equal(f.calls.settle, 1);
  });

  it("asks the platform to keep nothing alive for a request without a payment", async () => {
    const { app } = seller(double().client);
    const kept: Promise<unknown>[] = [];
    const platform = {
      waitUntil: (work: Promise<unknown>) => {
        kept.push(work);
      },
      passThroughOnException: () => undefined,
    };
    const res = await app.request(new Request(URL_1), undefined, {}, platform as never);
    assert.equal(res.status, 402);
    assert.equal(kept.length, 0);
  });

  it("is never answered when the facilitator calls it spent on first sight", async () => {
    const f = double();
    const { app } = seller(f.client);
    const pay = await payment(app, 9);
    f.spent.add(pay.signature);
    for (let i = 0; i < 3; i++) {
      const res = await send(app, pay.header);
      assert.equal(await served(res), false);
      assert.equal(res.status, 402, "a definite refusal stays the library's 402");
    }
  });

  it("is answered once when its settlement was pending at first", async () => {
    // The first request asks twice (one retry inside the library); both say pending.
    const f = double((call) => (call <= 2 ? "pending" : undefined));
    const { app } = seller(f.client);
    const pay = await payment(app, 11);
    const transaction = f.transactionOf(pay.signature);

    const pending = await send(app, pay.header);
    assert.equal(await served(pending), false);
    assert.equal(pending.status, 503);
    assert.equal((await named(pending)).transaction, transaction);
    const told = (await pending.json()) as { payment: { transaction?: string } };
    assert.equal(told.payment.transaction, transaction, "the pending transaction is in the body");

    const final = await send(app, pay.header);
    assert.equal(await served(final), true);
    assert.equal((await named(final)).transaction, transaction);

    const after = await send(app, pay.header);
    assert.equal(after.status, 409);
    assert.equal((await named(after)).transaction, transaction);
    assert.equal(f.calls.settle, 3);
  });

  it("is settled once and answered to the next request when its client left during /settle", async () => {
    const f = double((call) => (call === 1 ? "hold" : undefined));
    const { app } = seller(f.client);
    const pay = await payment(app, 13);
    const client = new AbortController();
    const gone = send(app, pay.header, { signal: client.signal });
    await f.inSettle;
    client.abort();
    f.release();
    await gone.catch(() => undefined);

    const back = await send(app, pay.header);
    assert.equal(await served(back), true);
    assert.equal((await named(back)).transaction, f.transactionOf(pay.signature));
    const more = await send(app, pay.header);
    assert.equal(more.status, 409);
    assert.equal(f.calls.settle, 1);
  });

  it("is refused for another address than the one it was first sent for", async () => {
    const f = double();
    const { app } = seller(f.client);
    const pay = await payment(app, 15);
    assert.equal(await served(await send(app, pay.header)), true);
    const other = await send(app, pay.header, {}, "https://arlcoin.io/api/x402/agents/77");
    assert.equal(other.status, 409);
    assert.equal(f.calls.settle, 1);
  });

  it("is not charged when the record of payments cannot be reached", async () => {
    const f = double();
    const down: Payments = {
      ...memoryPayments(),
      claim: () => Promise.reject(new Error("database down")),
    };
    const { app, upstream } = seller(f.client, down);
    const pay = await payment(app, 17);
    const res = await send(app, pay.header);
    assert.equal(res.status, 503);
    assert.deepEqual(f.calls, { verify: 0, settle: 0 });
    assert.equal(upstream.calls, 0);
  });
});
