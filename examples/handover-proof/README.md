# Handover proof

One signed record of who handed what to whom, and in which state.

This is the idea of [`../order-proof`](../order-proof) without the shop. A thing passes through
several hands. At each step the party that holds it signs what it sees with its own key: the
reference, the number of pieces, the weight, the serial number, a meter reading, the condition.
The check reads the chain and answers what a dispute turns on:

- did every step come from the party registered for it, in the right order;
- between which two parties did the pieces, the weight, the serial or the condition change;
- is a loss, shortage or damage claim supported or contradicted by what was signed.

Nobody can edit a step afterwards: an edited step no longer matches its signature and is dropped.

## Run it

Node 20 or newer, no packages.

```sh
node make-demo.mjs
node check.mjs demo/registry.json demo/records.json result.json
node --test
```

The demo has six made-up records:

| Record | Profile        | What happened                                                            | Result                                                              |
| ------ | -------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| C-2001 | `air_cargo`    | five parties signed the same four pieces                                 | no finding                                                          |
| C-2002 | `air_cargo`    | three pieces from the destination handler on; the consignee claims       | `pieces_changed` between carrier and destination handler, supported |
| C-2003 | `air_cargo`    | the consignee signed four pieces as received, then claims a loss         | claim contradicted                                                  |
| R-3001 | `rental`       | a camera came back as it left                                            | no finding                                                          |
| R-3002 | `rental`       | the owner signed the camera as damaged on return                         | `damage_noted` between renter and owner                             |
| I-4001 | `insured_item` | the watch the assessor inspected is not the one declared; a damage claim | `serial_changed`, claim contradicted                                |

## Profiles

A profile names the steps of one kind of handover, the role that signs each, who may claim, and
how much the weight may differ between two steps (in 1/1000 of the first weight, never less than
20 g).

| Profile        | Steps and the role that signs each                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `air_cargo`    | `tendered` shipper, `accepted` handler_origin, `uplifted` carrier, `arrived` handler_destination, `received` consignee |
| `rental`       | `handed_out` owner, `taken` renter, `returned` renter, `taken_back` owner                                              |
| `insured_item` | `declared` policyholder, `inspected` assessor                                                                          |

Another kind of handover does not need new code. A records file may carry its own profile:

```json
{
  "version": "arl-handover-proof/1",
  "profiles": {
    "cold_chain": {
      "steps": [
        ["packed", "producer"],
        ["collected", "carrier"],
        ["stored", "warehouse"]
      ],
      "claimants": ["producer"],
      "weight_permille": 5
    }
  },
  "records": []
}
```

## The files

`registry.json` lists the parties: an id, a role and the address of the key that signs.

A record is a list of events. Each event is one step:

```json
{
  "step": "arrived",
  "record_id": "C-2002",
  "party_id": "ground-destination-1",
  "ts": 1796064800,
  "data": { "ref": "AWB-C-2002", "pieces": 3, "weight_g": 136900, "condition": "ok" },
  "signature": "0x..."
}
```

`ref`, `pieces` and `condition` (`ok` or `damaged`) are required. `weight_g`, `serial`, `meter`
and `photo_sha256` are optional and compared only where both steps carry them. The signature is
an EIP-191 `personal_sign` over the canonical JSON of the other five fields.

A `claim` event carries `{ "kind": "loss" | "shortage" | "damage" }` and is signed by a party
whose role may claim in the profile.

## From GS1 EPCIS 2.0, IATA ONE Record, Cargo-IMP and CHAMP Cargospot

[`standards/adapt.mjs`](standards/adapt.mjs) turns events a company already produces into drafts
of these steps, so nobody has to type a handover twice:

- **GS1 EPCIS 2.0** (JSON / JSON-LD): `bizStep`, `disposition`, `readPoint`, `quantityList`,
  `bizTransactionList` and mass sensor reports become the step, the piece count, the reference,
  the condition and the weight.
- **IATA Cargo-IMP FSU**: the status messages carriers and handlers already send per air waybill
  (`RCS`, `MAN`, `DEP`, `ARR`, `RCF`, `DLV`, `DIS`), read by
  [`standards/cargo-imp.mjs`](standards/cargo-imp.mjs) for code, time, flight, airport, pieces and
  weight; lines it cannot read are listed.
- **IATA ONE Record**: `LogisticsEvent` objects matched by their event code (for example `DEP`,
  `RCF`, `DLV`); where a server keeps piece count and weight is set in the mapping, per pilot.
- **CHAMP Cargospot Track & Trace**: the JSON that `GET /airwaybill` returns for one air waybill
  (the API many carriers and handlers already run on Cargospot). Each event's milestone code,
  airport, pieces, weight and time become a step; times without a zone are read as UTC, or with
  the mapping's `utc_offset_minutes`. Sample and mapping: `standards/cargospot-*.json`.

A mapping names which standard event becomes which step and which registered party signs it.
Each draft carries the exact `message` that party signs with its own key; events no step maps are
listed, not dropped. The test builds one consignment from both standards (shipper and origin
handler in EPCIS, airline, destination handler and consignee in ONE Record), signs it and runs
the check; a second test runs an Istanbul to Dubai consignment from the shipper's EPCIS event and
four FSU messages, and finds a piece missing at Dubai between the airline and the Dubai handler:

```sh
node standards/adapt.mjs standards/epcis-mapping.json standards/epcis-sample.json drafts.json
node --test
```

## Conditional settlement

[`settle.mjs`](settle.mjs) reads a check result and the terms both sides agreed, and says what a
payment that waits on delivery should do: `release` (release step reached, no holding finding, on
time), `hold` (pieces, weight, serial, reference or condition changed, a supported claim, or
delivered after `deliver_by`; with the two roles between which the change happened) or `wait`. Only
the signed chain decides: an event that failed its own check reaches no step and moves no time, and
a claim is not a step of the delivery. It only decides; the money stays with the escrow or the
payer's own system.

## What is not here yet

Live connections to a company's own EPCIS repository or ONE Record server, and the signing step
inside that company's systems, are set up per pilot from the mapping above.
