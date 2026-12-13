// Turn AfterShip Returns webhooks into order proof events. Node only, no packages.
//
// AfterShip Returns tells a shop when a return is submitted, where its parcel is and when the
// items were received. This file maps those three webhooks onto the `return_request`,
// `return_scan` and `return_intake` events of ../../check.mjs. What AfterShip does not carry (the
// weight the carrier and the warehouse measured, the serial number, the condition and the photo
// taken at intake) is passed in by the party that measured it. Nothing here calls AfterShip or
// holds a key: the caller verifies the webhook, and each party signs its own event.
//
// Webhook fields follow https://www.aftership.com/docs/returns/webhook/specifications: every
// webhook carries `event`, `created_at` and `data`, a full snapshot of the return.

import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import { eventMessage } from "../../check.mjs";

/** Tracking statuses in which the carrier has the return parcel. */
export const WITH_CARRIER = [
  "InTransit",
  "OutForDelivery",
  "AttemptFail",
  "AvailableForPickup",
  "Delivered",
];

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isCount = (n) => Number.isInteger(n) && n > 0;

/**
 * True when `signature` is the `as-signature-hmac-sha256` header for this raw request body.
 * Older organisations send the value as `hmac-sha256 <signature>`; both forms are accepted.
 */
export function verifyAfterShipSignature(rawBody, secret, signature) {
  if (typeof secret !== "string" || secret === "" || typeof signature !== "string") return false;
  const mine = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("base64"));
  const theirs = Buffer.from(signature.replace(/^hmac-sha256 /, ""));
  return mine.length === theirs.length && timingSafeEqual(mine, theirs);
}

function seconds(iso, field) {
  const ms = typeof iso === "string" ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(ms)) throw new Error(`${field} is not a date`);
  return Math.floor(ms / 1000);
}

/** The return snapshot of a webhook with the given event code. */
function snapshot(webhook, event) {
  if (!isObject(webhook) || !isObject(webhook.data)) throw new Error("webhook has no data");
  if (webhook.event !== event) throw new Error(`not a ${event} webhook`);
  return webhook.data;
}

/** The order id on the shop's platform, which is the order id of the record. */
function orderId(data) {
  const id = data.order?.external_id;
  if ((typeof id !== "string" && typeof id !== "number") || String(id) === "") {
    throw new Error("webhook has no order.external_id");
  }
  return String(id);
}

/** `return_request` from a `return.submitted` webhook. */
export function returnRequest(webhook) {
  const data = snapshot(webhook, "return.submitted");
  const reasons = (Array.isArray(data.return_items) ? data.return_items : [])
    .map((item) => item?.return_reason)
    .filter((r) => typeof r === "string" && r !== "");
  return {
    type: "return_request",
    order_id: orderId(data),
    ts: seconds(webhook.created_at, "created_at"),
    data: { reason: [...new Set(reasons)].join("; ") || "not given" },
  };
}

/**
 * `return_scan` from a `return.shipment.updated` webhook, once the carrier has the parcel.
 * AfterShip sends the tracking number and the status; the weight is the carrier's own
 * measurement. A return with several parcels needs the `tracking` of the one that was scanned.
 * Returns null while that parcel is not yet with the carrier.
 */
export function returnScan(webhook, weight_g, tracking) {
  const data = snapshot(webhook, "return.shipment.updated");
  const order_id = orderId(data);
  const shipments = (Array.isArray(data.shipments) ? data.shipments : []).filter(
    (s) => typeof s?.tracking_number === "string" && s.tracking_number !== "",
  );
  if (tracking === undefined && shipments.length > 1) {
    throw new Error("the return has several parcels: say which tracking number was scanned");
  }
  const shipment =
    tracking === undefined ? shipments[0] : shipments.find((s) => s.tracking_number === tracking);
  if (!shipment) throw new Error("webhook has no shipment with that tracking number");
  if (!WITH_CARRIER.includes(shipment.tracking_status)) return null;
  if (!isCount(weight_g)) throw new Error("the carrier's measured weight_g is needed");
  return {
    type: "return_scan",
    order_id,
    ts: seconds(shipment.tracking_status_updated_at, "tracking_status_updated_at"),
    data: { tracking: shipment.tracking_number, weight_g },
  };
}

/**
 * `return_intake` from a `return.receiving.created` webhook. AfterShip says that the items were
 * received and when; the serial, the weight, the condition and the photo are what the warehouse
 * found.
 */
export function returnIntake(webhook, measured) {
  const data = snapshot(webhook, "return.receiving.created");
  const order_id = orderId(data);
  if (!isObject(measured)) throw new Error("the warehouse's measurements are needed");
  if (typeof measured.condition !== "string" || measured.condition === "") {
    throw new Error("the condition the warehouse saw is needed");
  }
  const times = (Array.isArray(data.receivings) ? data.receivings : [])
    .map((r) => r?.received_at)
    .filter((t) => typeof t === "string");
  if (times.length === 0) throw new Error("webhook has no receiving");
  return {
    type: "return_intake",
    order_id,
    ts: Math.max(...times.map((t) => seconds(t, "received_at"))),
    data: {
      serial: measured.serial,
      weight_g: measured.weight_g,
      condition: measured.condition,
      photo_sha256: measured.photo_sha256,
    },
  };
}

/** The event as its party signs it. `sign` is the party's own EIP-191 personal_sign. */
export function signEvent(event, party_id, sign) {
  const e = { ...event, party_id };
  return { ...e, signature: sign(eventMessage(e)) };
}
