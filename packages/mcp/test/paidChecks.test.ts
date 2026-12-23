import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { BASE_MAINNET_TASK_DEPLOYMENTS } from "../../protocol/src/index.ts";
import {
  checkFeeFromEnv,
  freeKeysFromEnv,
  handlePaidCheck,
  handoverPieces,
  memoryPaidCheckStore,
  MONTHLY_FREE_RECORDS,
  sha256Hex,
  USDC_CENT,
} from "../src/paidChecks.ts";
import type { Transfer } from "../src/queue.ts";

const load = (dir: string, name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../examples/${dir}/demo/${name}.json`, import.meta.url), "utf8"),
  ) as Record<string, unknown>;
const orders = { registry: load("order-proof", "registry"), orders: load("order-proof", "orders") };
const handover = {
  registry: load("handover-proof", "registry"),
  records: load("handover-proof", "records"),
};
const ORDER_COUNT = (orders.orders.orders as unknown[]).length;

const RECIPIENT = "0x4d9be214f71b391574a3A8dbE145AeF142eB0c13";
const fee = { recipient: RECIPIENT, usdcPerRecord: USDC_CENT } as const;
const TX = `0x${"ab".repeat(32)}`;
const usdc = BASE_MAINNET_TASK_DEPLOYMENTS.USDC.token;

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://arlcoin.io${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const pays =
  (amount: bigint, to = RECIPIENT, token = usdc) =>
  (): Promise<Transfer[]> =>
    Promise.resolve([{ token, to, amount } as Transfer]);
const json = async (r: Response) => (await r.json()) as Record<string, unknown>;

describe("paid record checks", () => {
  it("is free while no fee is configured", async () => {
    const r = await handlePaidCheck(post("/api/v1/checks/order-proof", orders));
    assert.equal(r.status, 200);
    assert.deepEqual((await json(r)).billing, { charged: false, reason: "free" });
  });

  it("asks one cent per record before the result", async () => {
    const r = await handlePaidCheck(post("/api/v1/checks/order-proof", orders), { fee });
    assert.equal(r.status, 402);
    const terms = (await json(r)).fee as { records: number; accepted: { amount: string }[] };
    assert.equal(terms.records, ORDER_COUNT);
    assert.equal(terms.accepted[0]?.amount, (USDC_CENT * BigInt(ORDER_COUNT)).toString());
  });

  it("answers once the transfer pays, and only once per transfer", async () => {
    const store = memoryPaidCheckStore();
    const opts = { fee, store, readTransfers: pays(USDC_CENT * BigInt(ORDER_COUNT)) };
    const ok = await handlePaidCheck(
      post("/api/v1/checks/order-proof", { ...orders, paymentTx: TX }),
      opts,
    );
    assert.equal(ok.status, 200);
    assert.equal(((await json(ok)).billing as { charged: boolean }).charged, true);
    const again = await handlePaidCheck(
      post("/api/v1/checks/order-proof", { ...orders, paymentTx: TX }),
      opts,
    );
    assert.equal(again.status, 409);
  });

  it("refuses a transfer that is too small or goes elsewhere", async () => {
    const store = memoryPaidCheckStore();
    const short = await handlePaidCheck(
      post("/api/v1/checks/order-proof", { ...orders, paymentTx: TX }),
      { fee, store, readTransfers: pays(USDC_CENT) },
    );
    assert.equal(short.status, 402);
    const elsewhere = await handlePaidCheck(
      post("/api/v1/checks/order-proof", { ...orders, paymentTx: TX }),
      {
        fee,
        store,
        readTransfers: pays(10n ** 9n, "0x0000000000000000000000000000000000000001"),
      },
    );
    assert.equal(elsewhere.status, 402);
  });

  it("quotes ARL at the live price and accepts a transfer 5% short of it", async () => {
    const arl = BASE_MAINNET_TASK_DEPLOYMENTS.ARL.token;
    const perRecord = 4n * 10n ** 16n;
    const opts = { fee, arlPerRecordNow: () => Promise.resolve(perRecord) };
    const quote = await handlePaidCheck(post("/api/v1/checks/order-proof", orders), opts);
    const terms = (await json(quote)).fee as { accepted: { token: string; amount: string }[] };
    assert.equal(
      terms.accepted.find((a) => a.token === "ARL")?.amount,
      (perRecord * BigInt(ORDER_COUNT)).toString(),
    );
    // What the check brought in is recorded at the ARL price per record (0.008 USDC), for the
    // validators' share of fee income.
    const store = memoryPaidCheckStore();
    const incomes: unknown[] = [];
    const claim = store.claim.bind(store);
    store.claim = (...args) => {
      incomes.push(args[4]);
      return claim(...args);
    };
    const ok = await handlePaidCheck(
      post("/api/v1/checks/order-proof", { ...orders, paymentTx: TX }),
      {
        ...opts,
        fee: { ...fee, arlUsdcPerRecord: 8_000n },
        store,
        readTransfers: pays((perRecord * BigInt(ORDER_COUNT) * 96n) / 100n, RECIPIENT, arl),
      },
    );
    assert.equal(ok.status, 200);
    assert.deepEqual(incomes, [{ token: "ARL", valueUsdc: 8_000n * BigInt(ORDER_COUNT) }]);
  });

  it("lets a pilot key through free", async () => {
    const keys = new Set([await sha256Hex("pilot-key-1")]);
    const r = await handlePaidCheck(
      post("/api/v1/checks/handover", handover, { "x-arl-key": "pilot-key-1" }),
      { fee, freeKeyHashes: keys },
    );
    assert.equal(r.status, 200);
    assert.deepEqual((await json(r)).billing, { charged: false, reason: "pilot key" });
    const wrong = await handlePaidCheck(
      post("/api/v1/checks/handover", handover, { "x-arl-key": "guess" }),
      { fee, freeKeyHashes: keys },
    );
    assert.equal(wrong.status, 401);
  });

  const NOW = Date.UTC(2027, 0, 15) / 1000;
  const account = async (plan: "pay" | "invoice", freeUntil = 0) => {
    const h = await sha256Hex(`key-${plan}-${String(freeUntil)}`);
    return {
      key: `key-${plan}-${String(freeUntil)}`,
      hash: h,
      store: memoryPaidCheckStore({ [h]: { name: "Shop", plan, freeUntil } }),
    };
  };

  it("checks an account's first 1,000 records each month free", async () => {
    const a = await account("pay");
    const r = await handlePaidCheck(
      post("/api/v1/checks/order-proof", orders, { "x-arl-key": a.key }),
      { fee, store: a.store, now: () => NOW },
    );
    assert.equal(r.status, 200);
    assert.deepEqual((await json(r)).billing, {
      charged: false,
      reason: "monthly free records",
      free_left: MONTHLY_FREE_RECORDS - ORDER_COUNT,
    });
  });

  it("asks only for the records above the free ones", async () => {
    const a = await account("pay");
    await a.store.addUsage(a.hash, "2027-01", MONTHLY_FREE_RECORDS - 1, 0);
    const r = await handlePaidCheck(
      post("/api/v1/checks/order-proof", orders, { "x-arl-key": a.key }),
      { fee, store: a.store, now: () => NOW },
    );
    assert.equal(r.status, 402);
    const terms = (await json(r)).fee as { records: number };
    assert.equal(terms.records, ORDER_COUNT - 1);
  });

  it("bills an invoice account monthly instead of per check", async () => {
    const a = await account("invoice");
    await a.store.addUsage(a.hash, "2027-01", MONTHLY_FREE_RECORDS, 0);
    const r = await handlePaidCheck(
      post("/api/v1/checks/order-proof", orders, { "x-arl-key": a.key }),
      { fee, store: a.store, now: () => NOW },
    );
    assert.equal(r.status, 200);
    assert.deepEqual((await json(r)).billing, {
      charged: "monthly invoice",
      month: "2027-01",
      unit: "record",
      records: ORDER_COUNT,
    });
    const u = await handlePaidCheck(
      new Request("https://arlcoin.io/api/v1/checks/usage", { headers: { "x-arl-key": a.key } }),
      { fee, store: a.store, now: () => NOW },
    );
    const usage = await json(u);
    assert.equal(usage.billable_records, ORDER_COUNT);
    assert.equal(usage.amount_usdc, (USDC_CENT * BigInt(ORDER_COUNT)).toString());
  });

  it("counts a paid check made with a partner's key for that partner", async () => {
    const h = await sha256Hex("partner-key");
    const store = memoryPaidCheckStore({
      [h]: { name: "Agent platform", plan: "pay", freeUntil: 0, partner: "crovia" },
    });
    await store.addUsage(h, "2027-01", MONTHLY_FREE_RECORDS, 0);
    const partners: unknown[] = [];
    const claim = store.claim.bind(store);
    store.claim = (...args) => {
      partners.push(args[5]);
      return claim(...args);
    };
    const r = await handlePaidCheck(
      post(
        "/api/v1/checks/order-proof",
        { ...orders, paymentTx: TX },
        { "x-arl-key": "partner-key" },
      ),
      { fee, store, now: () => NOW, readTransfers: pays(USDC_CENT * BigInt(ORDER_COUNT)) },
    );
    assert.equal(r.status, 200);
    assert.deepEqual(partners, ["crovia"]);
  });

  it("keeps a pilot or partner free until its date", async () => {
    const a = await account("pay", NOW + 86_400);
    const r = await handlePaidCheck(
      post("/api/v1/checks/handover", handover, { "x-arl-key": a.key }),
      { fee, store: a.store, now: () => NOW },
    );
    assert.equal(r.status, 200);
    assert.equal(((await json(r)).billing as { reason: string }).reason, "pilot or partner");
  });

  it("prices a handover per piece when a piece price is set", async () => {
    const pieceFee = { ...fee, usdcPerPiece: 5n * USDC_CENT, arlUsdcPerRecord: 8_000n };
    // The demo file: three shipments of four pieces and three single items.
    assert.equal(handoverPieces(handover.records), 15);
    const due = await handlePaidCheck(post("/api/v1/checks/handover", handover), { fee: pieceFee });
    assert.equal(due.status, 402);
    const terms = (await json(due)).fee as {
      unit: string;
      records: number;
      accepted: { per_record: string; amount: string }[];
    };
    assert.equal(terms.unit, "piece");
    assert.equal(terms.records, 15);
    assert.deepEqual(
      terms.accepted.slice(0, 1).map((a) => [a.per_record, a.amount]),
      [["50000", "750000"]],
    );

    const store = memoryPaidCheckStore();
    const short = await handlePaidCheck(
      post("/api/v1/checks/handover", { ...handover, paymentTx: TX }),
      { fee: pieceFee, store, readTransfers: pays(749_999n) },
    );
    assert.equal(short.status, 402);
    const ok = await handlePaidCheck(
      post("/api/v1/checks/handover", { ...handover, paymentTx: TX }),
      { fee: pieceFee, store, readTransfers: pays(750_000n) },
    );
    assert.equal(ok.status, 200);
    assert.deepEqual((await json(ok)).billing, {
      charged: true,
      unit: "piece",
      records: 15,
      payment_tx: TX,
    });

    // Orders stay one cent per record under the same fee.
    const orderDue = await handlePaidCheck(post("/api/v1/checks/order-proof", orders), {
      fee: pieceFee,
    });
    const orderTerms = (await json(orderDue)).fee as {
      unit: string;
      accepted: { amount: string }[];
    };
    assert.equal(orderTerms.unit, "record");
    assert.equal(orderTerms.accepted[0]?.amount, (USDC_CENT * BigInt(ORDER_COUNT)).toString());
  });

  it("invoices a piece at its own price", async () => {
    const pieceFee = { ...fee, usdcPerPiece: 5n * USDC_CENT };
    const a = await account("invoice");
    await a.store.addUsage(a.hash, "2027-01", MONTHLY_FREE_RECORDS, 0);
    const r = await handlePaidCheck(
      post("/api/v1/checks/handover", handover, { "x-arl-key": a.key }),
      { fee: pieceFee, store: a.store, now: () => NOW },
    );
    assert.equal(r.status, 200);
    const u = await handlePaidCheck(
      new Request("https://arlcoin.io/api/v1/checks/usage", { headers: { "x-arl-key": a.key } }),
      { fee: pieceFee, store: a.store, now: () => NOW },
    );
    assert.equal((await json(u)).amount_usdc, "750000");
  });

  it("answers a malformed file before anything is due", async () => {
    const r = await handlePaidCheck(post("/api/v1/checks/handover", { registry: {} }), { fee });
    assert.equal(r.status, 400);
  });

  it("reads the fee and the pilot keys from the Pages variables", async () => {
    assert.equal(checkFeeFromEnv({}), undefined);
    assert.equal(checkFeeFromEnv({ FEE_RECIPIENT: RECIPIENT }), undefined);
    assert.deepEqual(
      checkFeeFromEnv({ FEE_RECIPIENT: RECIPIENT, CHECK_FEE_USDC_PER_RECORD: "10000" }),
      {
        recipient: RECIPIENT,
        usdcPerRecord: 10_000n,
      },
    );
    const h = await sha256Hex("k");
    assert.deepEqual([...freeKeysFromEnv(` ${h} , nope`)], [h]);
  });
});
