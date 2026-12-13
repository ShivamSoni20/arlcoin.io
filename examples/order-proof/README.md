# Verified orders, deliveries and returns

An online order leaves a trail written by several parties: the buyer, or the AI agent buying
for them, says what may be bought; the merchant confirms and ships; the carrier delivers; and
if the item comes back, the carrier and the warehouse record what arrived. When something goes
wrong, each side holds only its own part of that trail. This example puts the parts into one
record that every party signs, and checks it, so a dispute is settled by evidence and not by
whose word is believed.

Who needs that:

- a merchant who loses money to returns of empty boxes, swapped or used items, and to
  "it never arrived" claims on parcels that were delivered,
- a buyer whose agent ordered something else, or for more, than it was allowed to,
- a marketplace, payment provider or dispute handler that has to decide who is right.

For each order, ARL validators check:

| Check    | Finds                                                                                                |
| -------- | ---------------------------------------------------------------------------------------------------- |
| Events   | an event not signed (EIP-191) by the registered key of a party with the right role, changed after signing, copied from another order, repeated or out of time order |
| Mandate  | an order for another item, a larger quantity or a higher price than the buyer allowed                 |
| Delivery | a parcel the carrier delivered under another tracking number, or lighter or heavier than it was packed |
| Claim    | a "not received" claim on a parcel the carrier signed as delivered, or one with no delivery on record |
| Return   | a returned parcel that does not weigh what was sent (an empty or swapped box), a different serial number, a used or damaged item, a return asked for after the window |

## The record

Each party signs the canonical JSON of `{data, order_id, party_id, ts, type}` with its own key.
`registry.json` lists the parties, their roles and their signing addresses.

| Event            | Signed by | Data                                               |
| ---------------- | --------- | -------------------------------------------------- |
| `mandate`        | buyer     | `sku`, `max_qty`, `max_price`, `currency`          |
| `order`          | merchant  | `sku`, `qty`, `price`, `currency`, `return_days`   |
| `shipped`        | merchant  | `tracking`, `serial`, `weight_g`, `photo_sha256`   |
| `delivered`      | carrier   | `tracking`, `weight_g`                             |
| `claim`          | buyer     | `kind` (`not_received`)                            |
| `return_request` | buyer     | `reason`                                           |
| `return_scan`    | carrier   | `tracking`, `weight_g`                             |
| `return_intake`  | warehouse | `serial`, `weight_g`, `condition`, `photo_sha256`  |

Prices are in the currency's smallest unit. Two weights agree when they differ by at most 20 g
or 3 %, whichever is more. The result gives, for each order, `mandate` (`inside`, `outside`,
`no_mandate`), `delivery` (`not_shipped`, `in_transit`, `delivered`), `claim` (`none`,
`supported`, `contradicted`), `refund` (`not_requested`, `waiting`, `approve`, `hold`) and the
list of findings.

## Run it

```sh
node check.mjs demo/registry.json demo/orders.json result.json
node --test check.test.mjs
node make-demo.mjs        # writes demo/ again, byte for byte
```

`demo/` holds four orders of a made-up shop, signed with public test keys that must never hold
value:

| Order  | What happened                                         | Result                                   |
| ------ | ----------------------------------------------------- | ---------------------------------------- |
| A-1001 | bought and delivered                                  | no finding                               |
| A-1002 | returned unused, same serial, same weight             | refund `approve`                         |
| A-1003 | "returned", but the parcel came back 470 g lighter    | refund `hold`, `return_weight_mismatch`  |
| A-1004 | buyer claims it never arrived; the carrier delivered  | claim `contradicted`                     |

The check exits 0 when no order has a finding, 1 when one has and 2 on malformed input, so the
demo exits 1.

## What it does not do

The check reads signed statements; it does not open the parcel. A weight, a serial number or a
condition is as good as the party that measured it, which is why each one is signed by the party
that did. Connecting a real shop, carrier or warehouse means having that system sign these
events; the check stays the same. Signature recovery is shared with
`examples/partners/fizzl-guard`.

## Connect a returns system

[`connectors/loop`](connectors/loop) turns Loop Returns webhooks, and
[`connectors/aftership`](connectors/aftership) turns AfterShip Returns webhooks, into the return
events of this record: the return request, the carrier's scan and the warehouse's intake. The
check is the same.

## From an agent

The same check is a tool on the ARL MCP server (`https://arlcoin.io/mcp`): `arl_check_order_proof` takes the registry and the orders and returns the result above. It calls nobody and holds no key.
