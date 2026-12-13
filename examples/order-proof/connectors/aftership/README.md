# AfterShip Returns to order proof

A shop that runs its returns on [AfterShip Returns](https://www.aftership.com/docs/returns)
already receives a webhook when a return is submitted, when its parcel moves and when the items
are received. `aftership.mjs` turns those webhooks into the return events of the
[order proof record](../../README.md), so the same return can be checked against the parcel that
was sent: an empty box, another item or a used item shows up before the refund goes out.

| AfterShip sends                                      | Order proof event | Added by the party that measured it          |
| ---------------------------------------------------- | ----------------- | -------------------------------------------- |
| `return.submitted`                                   | `return_request`  | nothing                                      |
| `return.shipment.updated`, once the carrier has the parcel | `return_scan`     | the carrier's weight                         |
| `return.receiving.created`                           | `return_intake`   | serial number, weight, condition, photo hash |

The order id on the shop's platform (`data.order.external_id`) is the order id of the record. A
parcel counts as scanned when its tracking status is `InTransit`, `OutForDelivery`,
`AttemptFail`, `AvailableForPickup` or `Delivered`. A return with several parcels names the
tracking number that was scanned.

## Use it

```js
import {
  returnIntake,
  returnRequest,
  returnScan,
  signEvent,
  verifyAfterShipSignature,
} from "./aftership.mjs";

const signature = request.headers["as-signature-hmac-sha256"];
if (!verifyAfterShipSignature(rawBody, webhookSecret, signature)) return 401;
const webhook = JSON.parse(rawBody);
if (webhook.event === "return.submitted") {
  events.push(signEvent(returnRequest(webhook), "returns-page-1", pageSign));
}
if (webhook.event === "return.shipment.updated") {
  const scan = returnScan(webhook, weightFromCarrier);
  if (scan) events.push(signEvent(scan, "carrier-1", carrierSign));
}
if (webhook.event === "return.receiving.created") {
  events.push(signEvent(returnIntake(webhook, foundAtIntake), "warehouse-1", warehouseSign));
}
```

```sh
node --test aftership.test.mjs
```

The tests build webhook bodies with the fields AfterShip documents, sign them with public test
keys that must never hold value, and run the unchanged check: a clean return is approved, an
empty box, a used item and a swapped item are held.

## Who signs what

Each event is signed by the party that states it. The return request reaches the shop through
its AfterShip returns page, so it is the page's statement that the buyer asked, signed with a
key of its own and listed in the registry under the buyer role; it is not the buyer's own
signature. The scan is the carrier's and the intake is the warehouse's.

## What it does not do

It does not call AfterShip, and it holds no key and no webhook secret. AfterShip does not send a
measured weight, a serial number, a condition or a photo, so without the carrier's and the
warehouse's figures there is no scan and no intake to check, and the refund stays `waiting`.
