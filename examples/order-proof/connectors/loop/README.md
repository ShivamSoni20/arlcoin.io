# Loop Returns to order proof

A shop that runs its returns on [Loop](https://docs.loopreturns.com) already receives a webhook
when a return is asked for and when its parcel moves. `loop.mjs` turns those webhooks into the
return events of the [order proof record](../../README.md), so the same return can be checked
against the parcel that was sent: an empty box, another item or a used item shows up before the
refund goes out.

| Loop sends                                    | Order proof event | Added by the party that measured it     |
| --------------------------------------------- | ----------------- | --------------------------------------- |
| Return webhook, `return.created`              | `return_request`  | nothing                                 |
| Label webhook, once the carrier has the parcel | `return_scan`     | the carrier's weight                    |
| Item grade (`condition_category`)             | `return_intake`   | serial number, weight, photo hash       |

Loop's order id from the shop (`provider_order_id`) is the order id of the record. Grades map to
the three conditions the check knows: `grade_a` is `unused`, `grade_b` to `grade_d` are `used`,
`junk` is `damaged`. `incorrect_item` and `missing` describe the parcel and not the item that
was sent, so for those the warehouse passes the condition it saw, and the serial number and the
weight carry the finding.

## Use it

```js
import { returnRequest, returnScan, signEvent, verifyLoopSignature } from "./loop.mjs";

if (!verifyLoopSignature(rawBody, webhookSecret, request.headers["x-loop-signature"])) return 401;
const payload = JSON.parse(rawBody);
if (payload.topic === "return" && payload.trigger === "return.created") {
  events.push(signEvent(returnRequest(payload), "loop-portal-1", portalSign));
}
if (payload.topic === "label") {
  const scan = returnScan(payload, weightFromCarrier);
  if (scan) events.push(signEvent(scan, "carrier-1", carrierSign));
}
```

```sh
node --test loop.test.mjs
```

The tests build webhook bodies with the fields Loop documents, sign them with public test keys
that must never hold value, and run the unchanged check: a clean return is approved, an empty
box, a used item and a swapped item are held.

## Who signs what

Each event is signed by the party that states it. The return request reaches the shop through
its Loop portal, so it is the portal's statement that the buyer asked, signed with a key of its
own and listed in the registry under the buyer role; it is not the buyer's own signature. The
scan is the carrier's and the intake is the warehouse's.

## What it does not do

It does not call Loop, and it holds no key and no webhook secret. Loop does not send a measured
weight, a serial number or a photo, so without the carrier's and the warehouse's figures there
is no scan and no intake to check, and the refund stays `waiting`.
