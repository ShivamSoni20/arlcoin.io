// Turn Loop Returns webhooks into order proof events. Node only, no packages.
//
// Loop already tells a shop when a return is asked for and where its parcel is. This file maps
// those two webhooks onto the `return_request` and `return_scan` events of ../../check.mjs, and
// a Loop item grade onto `return_intake`. What Loop does not carry (the weight the carrier and
// the warehouse measured, the serial number and the photo taken at intake) is passed in by the
// party that measured it. Nothing here calls Loop or holds a key: the caller verifies the
// webhook, and each party signs its own event.
//
// Webhook fields follow https://docs.loopreturns.com/webhook-reference (Return and Label topics).

import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import { eventMessage } from "../../check.mjs";

/** Label states in which the carrier has the return parcel. */
export const WITH_CARRIER = ["in_transit", "out_for_delivery", "available_for_pickup", "delivered"];

/** Loop item grades as the condition order proof records. */
export const CONDITION = {
  grade_a: "unused",
  grade_b: "used",
  grade_c: "used",
  grade_d: "used",
  junk: "damaged",
};

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isCount = (n) => Number.isInteger(n) && n > 0;

/** True when `signature` is Loop's X-Loop-Signature for this raw request body. */
export function verifyLoopSignature(rawBody, secret, signature) {
  if (typeof secret !== "string" || secret === "" || typeof signature !== "string") return false;
  const mine = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("base64"));
  const theirs = Buffer.from(signature);
  return mine.length === theirs.length && timingSafeEqual(mine, theirs);
}

function seconds(iso, field) {
  const ms = typeof iso === "string" ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(ms)) throw new Error(`${field} is not a date`);
  return Math.floor(ms / 1000);
}

/** The shop's own order id, which is the order id of the record. */
function orderId(payload) {
  if (!isObject(payload)) throw new Error("webhook body is not an object");
  const id = payload.provider_order_id;
  if ((typeof id !== "string" && typeof id !== "number") || String(id) === "") {
    throw new Error("webhook has no provider_order_id");
  }
  return String(id);
}

/** `return_request` from a Return webhook with trigger `return.created`. */
export function returnRequest(payload) {
  const order_id = orderId(payload);
  if (payload.topic !== "return" || payload.trigger !== "return.created") {
    throw new Error("not a return.created webhook");
  }
  const reasons = (Array.isArray(payload.line_items) ? payload.line_items : [])
    .map((li) => li?.return_reason)
    .filter((r) => typeof r === "string" && r !== "");
  return {
    type: "return_request",
    order_id,
    ts: seconds(payload.created_at, "created_at"),
    data: { reason: [...new Set(reasons)].join("; ") || "not given" },
  };
}

/**
 * `return_scan` from a Label webhook, once the carrier has the parcel. Loop sends the tracking
 * number and the status; the weight is the carrier's own measurement. Returns null while the
 * label is not yet with the carrier.
 */
export function returnScan(payload, weight_g) {
  const order_id = orderId(payload);
  if (payload.topic !== "label") throw new Error("not a label webhook");
  if (!WITH_CARRIER.includes(payload.label_status)) return null;
  if (typeof payload.tracking_number !== "string" || payload.tracking_number === "") {
    throw new Error("label webhook has no tracking_number");
  }
  if (!isCount(weight_g)) throw new Error("the carrier's measured weight_g is needed");
  return {
    type: "return_scan",
    order_id,
    ts: seconds(payload.label_updated_at, "label_updated_at"),
    data: { tracking: payload.tracking_number, weight_g },
  };
}

/**
 * `return_intake` from what the warehouse found. `grade` is a Loop item grade
 * (`condition_category`). `incorrect_item` and `missing` describe the parcel, not the item that
 * was sent, so for those the warehouse passes the `condition` it saw; the serial and the weight
 * carry the finding.
 */
export function returnIntake(order_id, at, grade, measured) {
  if (!isObject(measured)) throw new Error("the warehouse's measurements are needed");
  const condition = measured.condition ?? CONDITION[grade];
  if (!condition) throw new Error(`no condition for grade ${grade}`);
  return {
    type: "return_intake",
    order_id: String(order_id),
    ts: typeof at === "number" ? at : seconds(at, "intake time"),
    data: {
      serial: measured.serial,
      weight_g: measured.weight_g,
      condition,
      photo_sha256: measured.photo_sha256,
    },
  };
}

/** The event as its party signs it. `sign` is the party's own EIP-191 personal_sign. */
export function signEvent(event, party_id, sign) {
  const e = { ...event, party_id };
  return { ...e, signature: sign(eventMessage(e)) };
}
