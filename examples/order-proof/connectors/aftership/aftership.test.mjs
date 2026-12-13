// node --test aftership.test.mjs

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
  verifyAfterShipSignature,
} from "./aftership.mjs";

const T0 = 1_796_000_000;
const DAY = 86_400;
const iso = (s) => new Date(s * 1000).toISOString();
const photo = (label) => createHash("sha256").update(label).digest("hex");

// The returns page states that the buyer asked for the return; it has its own key.
const page = testKey("arl order-proof demo aftership returns page");
const registry = {
  version: "arl-order-registry/1",
  parties: [
    ...Object.entries(KEYS).map(([party_id, { role, key }]) => ({
      party_id,
      role,
      signer: key.address,
    })),
    { party_id: "returns-page-1", role: "buyer", signer: page.address },
  ],
};

/** A webhook as AfterShip Returns documents it, cut to the fields the mapping reads. */
const webhook = (id, event, at, more = {}) => ({
  id: "3df04d0cdf3c492fad33a15f753fb960",
  version: "2026-07",
  event,
  created_at: iso(at),
  data: {
    id: "b3eedf69b7c0410d8975d4350c007705",
    rma_number: "A1B2C3D4",
    order: { external_id: id, order_number: "10001", order_name: "#10001" },
    return_items: [{ sku: "HEADPHONES-X2", return_quantity: 1, return_reason: "Not as expected" }],
    shipments: [],
    receivings: [],
    ...more,
  },
});

const shipment = (tracking_number, tracking_status, at) => ({
  id: "s1",
  tracking_number,
  tracking_status,
  slug: "usps",
  tracking_status_updated_at: iso(at),
});

const scanned = (id, status) =>
  webhook(id, "return.shipment.updated", T0 + 6 * DAY, {
    shipments: [shipment(`RET-${id}`, status, T0 + 6 * DAY)],
  });

const received = (id) =>
  webhook(id, "return.receiving.created", T0 + 8 * DAY, {
    receivings: [{ id: "r1", items: [{}], received_at: iso(T0 + 8 * DAY) }],
  });

/** A delivered order, then a return told through AfterShip webhooks. */
function order(id, scanWeight, measured) {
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
      signEvent(
        returnRequest(webhook(id, "return.submitted", T0 + 5 * DAY)),
        "returns-page-1",
        page.sign,
      ),
      signEvent(returnScan(scanned(id, "InTransit"), scanWeight), "carrier-1", carrier),
      signEvent(
        returnIntake(received(id), { photo_sha256: photo(`intake ${id}`), ...measured }),
        "warehouse-1",
        warehouse,
      ),
    ],
  };
}

const check = (...orders) => checkOrders(registry, { version: "arl-order-proof/1", orders }).orders;

test("a clean return through AfterShip is approved", () => {
  const [r] = check(
    order("4254002020558", 609, { serial: "SN-48212", weight_g: 610, condition: "unused" }),
  );
  assert.equal(r.refund, "approve");
  assert.deepEqual(r.rejected_events, []);
  assert.deepEqual(r.findings, []);
});

test("an empty box is held", () => {
  const [r] = check(
    order("4254002020559", 141, { serial: "SN-48212", weight_g: 140, condition: "unused" }),
  );
  assert.equal(r.refund, "hold");
  assert.deepEqual(
    r.findings.map((f) => f.code),
    ["return_weight_mismatch"],
  );
});

test("a used item and another item are held", () => {
  const [used, other] = check(
    order("4254002020560", 609, { serial: "SN-48212", weight_g: 610, condition: "used" }),
    order("4254002020561", 600, { serial: "SN-00001", weight_g: 601, condition: "unused" }),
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

test("the request carries the platform's order id, the time and the reasons", () => {
  const e = returnRequest(webhook("4254002020558", "return.submitted", T0 + 5 * DAY));
  assert.deepEqual(e, {
    type: "return_request",
    order_id: "4254002020558",
    ts: T0 + 5 * DAY,
    data: { reason: "Not as expected" },
  });
  assert.throws(() => returnRequest(webhook("1", "return.approved", T0)));
  assert.throws(() => returnRequest({ event: "return.submitted", created_at: iso(T0), data: {} }));
});

test("a shipment is a scan only once the carrier has the parcel, and needs its weight", () => {
  assert.equal(returnScan(scanned("1", "Pending"), 600), null);
  assert.equal(returnScan(scanned("1", "InfoReceived"), 600), null);
  assert.equal(returnScan(scanned("1", "Delivered"), 600).data.tracking, "RET-1");
  assert.throws(() => returnScan(scanned("1", "InTransit")));
  assert.throws(() => returnScan(webhook("1", "return.shipment.updated", T0), 600));
});

test("a return with several parcels names the one that was scanned", () => {
  const two = webhook("1", "return.shipment.updated", T0, {
    shipments: [shipment("RET-A", "Pending", T0), shipment("RET-B", "InTransit", T0 + 60)],
  });
  assert.throws(() => returnScan(two, 600));
  assert.equal(returnScan(two, 600, "RET-A"), null);
  assert.deepEqual(returnScan(two, 600, "RET-B").data, { tracking: "RET-B", weight_g: 600 });
  assert.throws(() => returnScan(two, 600, "RET-C"));
});

test("intake needs a receiving and what the warehouse found", () => {
  const e = returnIntake(received("1"), { serial: "x", weight_g: 1, condition: "unused" });
  assert.equal(e.ts, T0 + 8 * DAY);
  assert.throws(() => returnIntake(received("1"), { serial: "x", weight_g: 1 }));
  assert.throws(() =>
    returnIntake(webhook("1", "return.receiving.created", T0), { condition: "unused" }),
  );
});

test("the webhook signature is AfterShip's base64 HMAC-SHA256 of the raw body", () => {
  const body = JSON.stringify(webhook("4254002020558", "return.submitted", T0));
  const good = createHmac("sha256", "whsec-test").update(body).digest("base64");
  assert.equal(verifyAfterShipSignature(body, "whsec-test", good), true);
  assert.equal(verifyAfterShipSignature(body, "whsec-test", `hmac-sha256 ${good}`), true);
  assert.equal(verifyAfterShipSignature(`${body} `, "whsec-test", good), false);
  assert.equal(verifyAfterShipSignature(body, "other", good), false);
  assert.equal(verifyAfterShipSignature(body, "", good), false);
  assert.equal(verifyAfterShipSignature(body, "whsec-test", undefined), false);
});
