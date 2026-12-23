# Check before paying: Visa Intelligent Commerce

An AI agent that buys with a Visa card through
[Visa Intelligent Commerce](https://developer.visa.com/capabilities/visa-intelligent-commerce)
asks Visa for a purchase instruction. Visa's mandate defines how much the agent may spend and where.
This example adds one step before that request. It looks up the merchant's verified record on
ARL Protocol, and it creates the instruction only when the record passes the buyer's policy. The
mandate is then capped at the amount ARL allowed. After delivery, the same limits can be signed and
checked with the [order proof](../order-proof/README.md).

The ARL side is read-only, so it needs no wallet key and no transaction. The check reads two public
endpoints. `GET /api/v1/agents/by-wallet/{address}` returns the merchant's agents, and
`GET /api/v1/agents/{id}/score` returns the share of finished jobs that staked validators
re-ran and approved.

## Decision

| `reason`                                                  | `allow`                        |
| --------------------------------------------------------- | ------------------------------ |
| `score_ok`                                                | yes                            |
| `score_too_low`                                           | no                             |
| `no_arl_identity`, `no_arl_record`, `no_verified_job`     | only up to `maxUnknownMinor`   |
| `lookup_failed`                                           | no, at any amount              |
| `over_limit`, `bad_amount`                                | no, and nothing is looked up   |

The defaults are `minScoreBps` 8000 and `maxUnknownMinor` 0, so an unknown merchant is refused. A
failed lookup never pays: when the record cannot be read (an error, an answer that is not the
record, no answer within `lookupTimeoutMs`, 10 seconds by default for the whole lookup) the merchant
is refused at any amount, and a score that could not be read is not skipped. Amounts are in the
currency's smallest unit. `arlWallet` is the address the merchant publishes as its ARL identity, for example in its
order-proof registry.

## Run it

```sh
node --test
node run.mjs demo/offer.json          # real ARL lookup; prints the decision and the Visa mandate
```

The dry run needs no Visa account. It exits 0 when the payment is allowed and 1 when it is refused.

## Live in the Visa sandbox

1. Create a project for Visa Intelligent Commerce at developer.visa.com and keep its credentials
   in your own environment. Never commit them.
2. Build Visa's API client from [github.com/visa/ai](https://github.com/visa/ai)
   (`packages/api-client`, MIT). Set the `VISA_*` variables that client reads: `VISA_API_BASE_URL`,
   `VISA_VIC_API_KEY`, `VISA_VIC_API_KEY_SS`, `VISA_MLE_SERVER_CERT`, `VISA_MLE_PRIVATE_KEY` and
   `VISA_KEY_ID`.
3. Enroll a test card with Visa's own example. Save the rest of the instruction request as JSON:
   `consumerId`, `tokenId`, `appInstance`, `assuranceData` and `clientReferenceId`.
4. Run:

```sh
VISA_AI_CLIENT=/path/to/visa-ai/packages/api-client/dist/index.js \
VISA_INSTRUCTION_TEMPLATE=/path/to/instruction.json \
node run.mjs demo/offer.json --live
```

ARL adds only `mandates`. When ARL refuses the merchant, Visa is not called.

## In your own agent

```js
import { withArlCheck } from "./check.mjs";

const pay = withArlCheck((body) => vic.initiatePurchaseInstruction(body), { minScoreBps: 8000 });
const { decision, instruction } = await pay(offer, { ...enrollment, mandateOptions });
if (!decision.allow) console.log("refused:", decision.reason, decision.proof);
```
