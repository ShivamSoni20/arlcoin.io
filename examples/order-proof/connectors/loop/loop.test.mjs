// node --test loop.test.mjs

import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { test } from "node:test";
import { checkOrders } from "../../check.mjs";
import { KEYS, signed, testKey } from "../../make-demo.mjs";
import {
  returnIntake,
  returnRequest,
  returnScan,
  signEvent,
  verifyLoopSignature,
} from "./loop.mjs";

const T0 = 1_796_000_000;
const DAY = 86_400;
const iso = (s) => new Date(s * 1000).toISOString().replace(".000Z", "+00:00");
const photo = (label) => createHash("sha256").update(label).digest("hex");

// The return portal states that the buyer asked for the return; it has its own key.
const portal = testKey("arl order-proof demo loop portal");
const registry = {
  version: "arl-order-registry/1",
  parties: [
    ...Object.entries(KEYS).map(([party_id, { role, key }]) => ({
      party_id,
      role,
      signer: key.address,
    })),
    { party_id: "loop-portal-1", role: "buyer", signer: portal.address },
  ],
};

/** A Return webhook as Loop documents it, cut to the fields the mapping reads. */
const returnWebhook = (id) => ({
  topic: "return",
  trigger: "return.created",
  shop_id: 12345,
  id: "1673",
  state: "open",
  created_at: iso(T0 + 5 * DAY),
  order_name: `#${id}`,
  provider_order_id: id,
  line_items: [
    {
      line_item_id: 1,
      sku: "HEADPHONES-X2",
      weight_in_grams: 612,
      return_reason: "Not as expected",
    },
  ],
});

const labelWebhook = (id, label_status) => ({
  topic: "label",
  trigger: "label.updated",
  shop_id: 12345,
  id: "1673",
  provider_order_id: id,
  carrier: "USPS",
  tracking_number: `RET-${id}`,
  label_status,
  label_updated_at: iso(T0 + 6 * DAY),
});

/** A delivered order, then a return told through Loop webhooks. */
function order(id, scanWeight, grade, measured) {
  const carrier = KEYS["carrier-1"].key.sign;
  const warehouse = KEYS["warehouse-1"].key.sign;
  return {
    order_id: id,
    events: [
      signed(id, "order", "shop-1", T0 + 60, {
        sku: "HEADPHONES-X2",
        qty: 1,
        price: "124500000",
        currency: "USDC",
        return_days: 14,
      }),
      signed(id, "shipped", "shop-1", T0 + 3600, {
        tracking: `TRK-${id}`,
        serial: "SN-48212",
        weight_g: 612,
        photo_sha256: photo(`packed ${id}`),
      }),
      signed(id, "delivered", "carrier-1", T0 + 2 * DAY, { tracking: `TRK-${id}`, weight_g: 615 }),
      signEvent(returnRequest(returnWebhook(id)), "loop-portal-1", portal.sign),
      signEvent(returnScan(labelWebhook(id, "in_transit"), scanWeight), "carrier-1", carrier),
      signEvent(
        returnIntake(id, T0 + 8 * DAY, grade, { photo_sha256: photo(`intake ${id}`), ...measured }),
        "warehouse-1",
        warehouse,
      ),
    ],
  };
}

const check = (...orders) => checkOrders(registry, { version: "arl-order-proof/1", orders }).orders;

test("a clean return through Loop is approved", () => {
  const [r] = check(order("58997314", 609, "grade_a", { serial: "SN-48212", weight_g: 610 }));
  assert.equal(r.refund, "approve");
  assert.deepEqual(r.rejected_events, []);
  assert.deepEqual(r.findings, []);
});

test("an empty box is held", () => {
  const [r] = check(order("58997315", 141, "grade_a", { serial: "SN-48212", weight_g: 140 }));
  assert.equal(r.refund, "hold");
  assert.deepEqual(
    r.findings.map((f) => f.code),
    ["return_weight_mismatch"],
  );
});

test("a used item and another item are held", () => {
  const [used, other] = check(
    order("58997316", 609, "grade_c", { serial: "SN-48212", weight_g: 610 }),
    order("58997317", 600, "incorrect_item", {
      serial: "SN-00001",
      weight_g: 601,
      condition: "unused",
    }),
  );
  assert.deepEqual(
    used.findings.map((f) => f.code),
    ["return_condition"],
  );
  assert.deepEqual(
    other.findings.map((f) => f.code),
    ["return_serial_mismatch"],
  );
});

test("the request carries the shop's order id, the time and the reasons", () => {
  const e = returnRequest(returnWebhook("58997314"));
  assert.deepEqual(e, {
    type: "return_request",
    order_id: "58997314",
    ts: T0 + 5 * DAY,
    data: { reason: "Not as expected" },
  });
  assert.throws(() => returnRequest({ ...returnWebhook("1"), trigger: "return.closed" }));
  assert.throws(() => returnRequest({ topic: "return", trigger: "return.created" }));
});

test("a label is a scan only once the carrier has the parcel, and needs its weight", () => {
  assert.equal(returnScan(labelWebhook("1", "new"), 600), null);
  assert.equal(returnScan(labelWebhook("1", "pre_transit"), 600), null);
  assert.equal(returnScan(labelWebhook("1", "delivered"), 600).data.tracking, "RET-1");
  assert.throws(() => returnScan(labelWebhook("1", "in_transit")));
  assert.throws(() => returnIntake("1", T0, "missing", { serial: "x", weight_g: 1 }));
});

test("the webhook signature is Loop's base64 HMAC-SHA256 of the raw body", () => {
  const body = JSON.stringify(returnWebhook("58997314"));
  const good = createHmac("sha256", "whsec-test").update(body).digest("base64");
  assert.equal(verifyLoopSignature(body, "whsec-test", good), true);
  assert.equal(verifyLoopSignature(`${body} `, "whsec-test", good), false);
  assert.equal(verifyLoopSignature(body, "other", good), false);
  assert.equal(verifyLoopSignature(body, "", good), false);
  assert.equal(verifyLoopSignature(body, "whsec-test", undefined), false);
});
