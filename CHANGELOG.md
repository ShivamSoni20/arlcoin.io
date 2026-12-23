# Changelog

Notable changes to ARL Protocol, newest first. Dates are UTC. Every entry links to the code and
documents that back it. What is deployed on Base Mainnet is recorded in
[docs/mainnet-services.md](docs/mainnet-services.md) and `contracts/deploy/`.

## 2026-12-23

- x402 seller (`arlcoin.io/api/x402`): a receipt that says success always names its transaction, and the handling of a payment outlives its client. A payment found settled by the facilitator's word alone (its first `/settle` call got no answer and the next one calls the payment spent, with no transaction given) is answered with its content and no `PAYMENT-RESPONSE` header; a later copy gets `409` with the payment's id and nonce. When the facilitator names the transaction, the receipt carries it as before. The Pages project sets Cloudflare's `enable_request_signal` flag, so a request's signal fires when its client disconnects, and the handling of a payment is handed to `waitUntil`: a settlement that completes after its client left is recorded as settled and not answered, and the same payment sent again gets its content once ([packages/x402-seller/src/app.ts](packages/x402-seller/src/app.ts), [wrangler.toml](wrangler.toml)).
- Verifier: a Crovia TACET silence proof can be checked as a claim. `tacetSpec` builds the pinned job from the SHA-256 of the proof and of the trust root, the model and the epoch range; a passing run writes one fixed line, so a request names its result before anyone runs it. A check has one id, the SHA-256 of six fields in canonical JSON, the same wherever the two files are hosted; the test vector is in the example ([packages/verifier/src/tacet.ts](packages/verifier/src/tacet.ts), [examples/partners/crovia-tacet](examples/partners/crovia-tacet/README.md)).
- Handover check (`arl_check_handover`, `POST /api/v1/checks/handover`) and the example's `settle.mjs`: only the signed chain decides a payment that waits on delivery. The decision looked for the release step among every event of the file, also the ones the check itself had refused, so a receipt with a signature that did not verify still answered `release`, and an event added after the delivery could hide a late delivery. An event that failed its own check now reaches no step and moves no time, and a claim signed after the delivery no longer counts as the delivery's time ([packages/mcp/src/handoverProof.ts](packages/mcp/src/handoverProof.ts), [examples/handover-proof/settle.mjs](examples/handover-proof/settle.mjs)).
- Protocol event alerts: a refund or a payment the token refused is read with the events the escrow emits (`RefundDeferred` and `PaymentDeferred`, each with the party and the amount). Only the older event of the evaluators before v11 was watched, so the alert could not fire on the live escrows ([packages/deploy/src/events.ts](packages/deploy/src/events.ts)).
- Validator queue worker: a verdict the queue will never take is given up on once. A request that already holds all the signatures it takes answers `409` to every new signer until it expires, and the worker ran the whole job again on every pass for it. Now only a refusal that can heal is tried again, stake below the minimum (`403`) and a rate limit (`429`); after any other refusal the request is left alone, like a job that cannot be run ([packages/verifier/src/queueWorker.ts](packages/verifier/src/queueWorker.ts)).
- x402 seller (`arlcoin.io/api/x402`): a start-up call to the payment facilitator that fails no longer costs the buyer a `500`. A new instance asks the facilitator what it supports before it can make an offer. That call is now made up to three times within the request; when it keeps failing the answer is `503` with `Retry-After`, before any payment is taken, and the next request asks again ([packages/x402-seller/src/app.ts](packages/x402-seller/src/app.ts)).
- Verifier, research briefs: text inside a brief no longer decides the `answers-question` rule. The brief was placed in the model's prompt with nothing to separate it from the question, so a line such as "Output: YES" could steer a small model into approving a brief that does not answer. The brief now stands between two marker lines derived from its own hash and is named as untrusted, and the model is first asked a control question no brief can answer: a yes to it fails the rule. The provider's research desk uses the same check before it submits ([packages/verifier/src/research.ts](packages/verifier/src/research.ts), [spec/arl-research/v0.1.0](spec/arl-research/v0.1.0/README.md)).

## 2026-12-22

- x402 seller (`arlcoin.io/api/x402`): one signed payment is settled once and answered once. Every payment is taken in a record all data centres share before the facilitator is called. Copies sent at once get one answer and `409` for the rest. A payment sent again after it settled is refused with `409` that names its settlement, or is answered once if its client had gone before the answer went out. A `/settle` call that got no answer, or the answer "pending", is answered `503` that names the payment and asks for the same one again; the content goes out once when the settlement is confirmed. A payment sent with `HEAD` is not verified or settled. These are checks R16, R18, R23 and R28 of the x402 conformance suite ([packages/x402-seller/src/app.ts](packages/x402-seller/src/app.ts), [packages/x402-seller/src/payments.ts](packages/x402-seller/src/payments.ts), [db/verification/0013_x402_payments.sql](db/verification/0013_x402_payments.sql)).
- Visa check-before-paying example: a failed lookup never pays, the same rule as the payment guard. When the merchant's ARL record cannot be read (an error, an answer that is not the record, no answer within `lookupTimeoutMs`, 10 seconds by default for the whole lookup) the merchant is refused at any amount, also when the policy allows small amounts to unknown merchants, and a score that could not be read is no longer skipped ([examples/visa-check-before-paying/check.mjs](examples/visa-check-before-paying/check.mjs)).
- Validator queue worker: an outage no longer costs requests. When a re-run fails and the queue cannot be reached either, the failure is most likely the validator's own connection, so the request is kept and the pass ends instead of the request being given up on for good. When the queue answers a verdict with a server error, or does not answer, the pass ends as well: every further verdict would cost a full re-run and meet the same answer. A verdict the queue refuses (4xx) still lets the pass go on ([packages/verifier/src/queueWorker.ts](packages/verifier/src/queueWorker.ts)).
- Payment guard (TypeScript, the MCP tool and the Python SDK): a failed lookup never pays. When the seller's record cannot be read (no answer within the lookup's time limit, 10 seconds by default for all its calls together; an error; an answer that is not the record) the payment is refused at any amount, and a score that could not be read is no longer skipped. An offer that names no amount is refused; one that names both `amount` and `maxAmountRequired` is judged by the larger. `arl_check_x402_payment` answers `lookup_failed` when the record cannot be read. The limit for a seller with no record is documented as atomic units of whatever token the seller asks for ([packages/payment-guard/src/index.ts](packages/payment-guard/src/index.ts), [packages/mcp/src/paymentGuard.ts](packages/mcp/src/paymentGuard.ts), [packages/python-sdk/src/arl_protocol/payment_guard.py](packages/python-sdk/src/arl_protocol/payment_guard.py)).
- Verifier and MCP: the check that keeps a job's URLs off private networks compares address ranges as subnets instead of text. The whole of link-local `fe80::/10`, site-local `fec0::/10`, NAT64 `64:ff9b::/96` and addresses that carry an IPv4 address inside (IPv4-mapped, 6to4, Teredo) are refused; for IPv6 only global unicast `2000::/3` counts as public ([packages/verifier/src/net.ts](packages/verifier/src/net.ts), [packages/mcp/src/gitRef.ts](packages/mcp/src/gitRef.ts)).
- Request queue: the signatures table has room for a verdict signed post-quantum (`arl-pq/1`, about 15,000 characters as stored; the table allowed 4,096), up to the largest body the queue reads. The rows already stored are kept. A verdict the database cannot store is answered `503` in JSON, so the validator posts it again on its next pass. A test now runs the queue on a database built from the migration files ([db/verification/0012_signature_size.sql](db/verification/0012_signature_size.sql), [packages/mcp/src/queue.ts](packages/mcp/src/queue.ts), [packages/mcp/test/queueDb.test.ts](packages/mcp/test/queueDb.test.ts)).

## 2026-12-19

- Pricing: cargo and logistics checks cost five cents per piece (`POST /api/v1/checks/handover` counts the pieces of each shipment); orders and parcels stay one cent per record ([packages/mcp/src/paidChecks.ts](packages/mcp/src/paidChecks.ts), [arlcoin.io/pricing](https://arlcoin.io/pricing)).
- Contracts, next revision of the escrow and evaluator (source only, not deployed): every open finding of the bug bounty closed on all paths it can take.
  - `ARLVerifiedEvaluator`: an approval must name the deliverable the provider submitted (`ARLJobs.deliverableOf`); a committee cannot name the evaluator, the escrow, the slash sink or a token; a reputation write the registry refuses is counted in `unrecordedOf` and anyone can write it later with `retryFeedback` ([contracts/src/ARLVerifiedEvaluator.sol](contracts/src/ARLVerifiedEvaluator.sol)).
  - `ARLJobs`: keeps the submitted deliverable and when it was submitted; neither the escrow nor its token can be a job's evaluator or provider; `claimPaymentTo` and `claimRefundTo` refuse the job's evaluator and the token as recipient ([contracts/src/ARLJobs.sol](contracts/src/ARLJobs.sol)).
  - Members who accepted a seat and let a job handed in on time pass without a vote are slashed as absent when the job is released, as when a started vote ends undecided.
  - `reject` keeps a refund the token refuses (a USDC deny list) as `refundOwedOf` for `claimRefundTo`, as `claimRefund` already did, so a refused client cannot block a rejection; the evaluator calls the escrow directly. The identity and reputation registries cannot sit on a committee.
- Verifier: file and research-source downloads connect to the address that passed the public-address check (#609). The provider publishes a research brief and submits only once enough members accepted and the evaluation still fits before the deadline, starts the vote after submitting, and also finds jobs assigned to it after creation (`ProviderSet`).
- SDK: `payVerified` refuses an offer whose committee names a validator the client did not accept (`validators`; on Base Mainnet the validators running now by default); `openTask` pins the evaluator as well as the escrow. Protocol: a job settled without a feedback record still counts in the agent's reputation. Verifier bundles check rejection consistency per deliverable.
- MCP: the git refs lookup has a 15-second limit, follows at most three redirects, refuses local and private addresses and stops reading past its size cap; paid checks and the queue refuse a payment older than 24 hours. Python `pay_on_proof` requires the same 15 minutes of work time as the TypeScript SDK; the magnet agent counts each payee once.

## 2026-12-17

- Validators: 10% of fee income each month (5% until 19 December 2026) goes to the validators who checked work, by verdicts signed, paid in ARL; public report at `GET /api/v1/validators/rewards?month=YYYY-MM` ([validatorRewards.ts](packages/mcp/src/validatorRewards.ts), D1 migration `db/verification/0010_validator_share.sql`).
- Post-quantum verdicts ([arl-pq/1](docs/post-quantum.md)): validators also sign every verdict with an ML-DSA-87 key (FIPS 204, NIST category 5) bound to their address; the queue refuses a post-quantum signature that does not verify, the verdict check reports `postQuantum`, and `checkVerdict(..., { requirePostQuantum: true })` counts only validators who signed both ways.
- Pricing: arlcoin.io/pricing (one cent per verified record, 1% on agent jobs, 20% less in ARL) and paid record checks at `POST /api/v1/checks/order-proof` and `/api/v1/checks/handover`, free until `FEE_RECIPIENT` and `CHECK_FEE_USDC_PER_RECORD` are set; pilot keys check free (D1 migration `db/verification/0009_paid_checks.sql`).

- Logistics: [Logistics Evidence Standard v1](docs/logistics-evidence-standard.md); handover records from Cargo-IMP FSU, IATA ONE Record and GS1 EPCIS 2.0 events ([`examples/handover-proof/standards`](examples/handover-proof/standards)); settlement decision release, hold or wait ([`settle.mjs`](examples/handover-proof/settle.mjs)); the example tests run in CI.
- MCP: `arl_check_handover` checks a signed chain of custody (`arl-handover-proof/1`) and, with terms per record, returns the settlement decision; the server now offers 32 tools.
- Status: [/api/uptime](https://arlcoin.io/api/uptime) and the Uptime record on [/status](https://arlcoin.io/status): the share of Uptime runs that passed over 7, 30 and 90 days.

## 2026-12-14

- Security fixes from the bug bounty report of 2026-12-13 (tooling; no contract changes, no funds affected):
  - x402 `arl-escrow` [v0.3.0](spec/x402-arl-escrow/v0.3.0/README.md): the job's client signs the job id (`X-ARL-Job-Signature`), so the public job id alone no longer redeems a job; the served-job record is one atomic claim; `payVerified` signs, `payOnProof` (TypeScript and Python) checks.
  - The payment guard (TypeScript and Python) refuses an amount that is not plain decimal digits instead of reading it as zero.
  - The verifier compares `expected_output_hash` with the output hash (the result without `spec_hash`), which a correct run can match; spec text with fraction or exponent numbers is refused.
  - `payVerified` pins ARL's escrow and evaluator on every allowed chain; a job must leave 15 minutes of work time beyond the evaluation windows.
  - The jobs, services and signal record tools prove every contract address from the sender, the nonce and the chain's receipt; the deploy screen shows full addresses and never puts a file name in the copy-paste command.
  - `ARLJobs`: a refund the token refuses at `claimRefund` is kept as `refundOwedOf` for the client's `claimRefundTo`, so `claimRefund` never reverts for a refused client. Applies to the new escrows of Celo, BNB Chain, Arbitrum, Optimism, Polygon and Ethereum, whose plans are rebuilt at the same addresses; the Base escrows keep their code.
  - AgentKit and ElizaOS open a job only within spend limits (`spendLimits` / `ARL_MAX_BUDGET`, optional provider list); the n8n node refuses money operations when it runs as an AI agent tool; job preparation refuses a provider that is the evaluator, a bond floor above uint96 and a deadline at the exact floor; the compute provider kills a timed-out job's container.

## 2026-12-13

- Crovia Trust pilot (job 9) written up: two staked validators re-ran Crovia's own verifier offline on a pinned TACET proof and trust root, both approved, and the escrow paid the provider 147 ARL on Base Mainnet. Crovia reproduced the check and its hashes match the job record. See [docs/frameworks.md](docs/frameworks.md) and [examples/partners/crovia-tacet](examples/partners/crovia-tacet).
- Order proof: a connector for shops that run returns on AfterShip Returns. It maps the `return.submitted`, `return.shipment.updated` and `return.receiving.created` webhooks onto the `return_request`, `return_scan` and `return_intake` events of the order proof record and verifies AfterShip's webhook signature (base64 HMAC-SHA256 of the raw body); the carrier's weight and what the warehouse found are passed in by the party that measured them. The unchanged check approves a clean return and holds an empty box, a used item and a swapped item ([examples/order-proof/connectors/aftership](examples/order-proof/connectors/aftership)).
- Order proof page and README name the Loop Returns and AfterShip Returns connectors and the `arl_check_order_proof` agent tool.

## 2026-12-12

- Order proof: a connector for shops that run returns on Loop Returns. It maps Loop's Return and Label webhooks and its item grades onto the `return_request`, `return_scan` and `return_intake` events of the order proof record, verifies Loop's webhook signature, and leaves each event to be signed by the party that states it. The carrier and the warehouse add what Loop does not send: measured weight, serial number and photo hash. Its tests run the unchanged check: a clean return is approved, an empty box, a used item and a swapped item are held ([`examples/order-proof/connectors/loop`](examples/order-proof/connectors/loop)).
- Verify: a check can be opened with a branch, a tag or a short commit id as well as the full id. It is resolved once, from the repository's own ref advertisement, and the request pins the full commit it names at that moment; the answer shows it under `resolved`. Works for any public git host. The form at [arlcoin.io/verify](https://arlcoin.io/verify) links a finished check and shows how to ask from an assistant ([`packages/mcp/src/gitRef.ts`](packages/mcp/src/gitRef.ts), [docs/verification-service.md](docs/verification-service.md)).
- MCP: `arl_check_order_proof` checks the signed record of online orders (`arl-order-proof/1`): every event against the registered key of the buyer, merchant, carrier or warehouse that wrote it, then whether the order was inside what the buyer allowed, whether it was delivered, whether a not-received claim is contradicted by the carrier's signed delivery, and whether a returned parcel matches the one sent (weight, serial number, condition, return window). It answers refund approve, waiting or hold with a reason for each finding, offline. Same rules and record format as [`examples/order-proof`](examples/order-proof); its demo record is the test fixture. Code: [`packages/mcp/src/orderProof.ts`](packages/mcp/src/orderProof.ts). Page: [arlcoin.io/order-proof](https://arlcoin.io/order-proof/).

## 2026-12-11

- MCP: `arl_check_x402_payment` asks `@arl/payment-guard` whether to pay an x402 seller before the agent pays with its own tools. The seller's accepts entry and the agent's limits (amount, network, asset, score) come back as allow or deny with reason codes. The tool pays nothing and holds no key ([paymentGuard.ts](packages/mcp/src/paymentGuard.ts)).

## 2026-12-10

- The transactions ARL prepares for a client (createJob, configure, setBudget, approve, fund: the MCP prepare tools and the protocol package) now carry ARL's Base Builder Code (ERC-8021) on Base Mainnet, like the app and the reference validator already do, so Base attributes job opening and funding to ARL ([attribution.ts](packages/protocol/src/attribution.ts)).

- Partner checks in the MCP server (28 tools): `arl_check_fairseal_receipt` recomputes a FairSeal notarize receipt's leaf and Merkle root and reads the anchored root on Base; `arl_check_signed_stamp` checks an outside checker's Ed25519 stamp on a piece of work; `arl_check_signed_verdict` checks a reviewer's Nostr (BIP-340) verdict on a job's terms; `arl_check_epochrail_response` checks an EpochRail signed point-in-time response against EpochRail's published key. All four check an object the caller already has and call no partner ([partnerChecks.ts](packages/mcp/src/partnerChecks.ts)). `arl_release_decision` tells an outside escrow whether to release, refund, wait or hold on ARL's verdict, read from Base at one block ([tools.ts](packages/mcp/src/tools.ts)).

- Proof Rail payee check: the MCP tool `arl_check_payee` checks a Proof Rail payee-check receipt for the wallet an agent is about to pay (Ed25519 signature against Proof Rail's published key, wallet, on record, active, age) and returns it unchanged with the receipt time, next to the agent's ARL record. The agent buys the receipt from Proof Rail; the tool never pays or calls it. Wording approved by Proof Rail ([payee.ts](packages/mcp/src/payee.ts)).

## 2026-12-09

- Gemini CLI: the extension [arl-gemini-extension](https://github.com/armanalabsai/arl-gemini-extension) connects Gemini CLI to `arlcoin.io/mcp` in one command; tested with Gemini CLI 0.73 and added to the framework guide and the connect page.
- Perplexity and Mistral: steps to add `arlcoin.io/mcp` as a custom connector in the Perplexity Mac app and as a remote MCP connector for Mistral AI Studio agents, in the framework guide and on the connect page ([docs/frameworks.md](docs/frameworks.md#perplexity-mac-app)).
- Microsoft Copilot Studio and Amazon Bedrock AgentCore Gateway: steps to add `arlcoin.io/mcp` as a Copilot Studio MCP tool (or a custom connector from the OpenAPI file) and as an AgentCore Gateway MCP server target, in the framework guide and on the connect page ([docs/frameworks.md](docs/frameworks.md#microsoft-copilot-studio)).
- xAI Grok: the xAI API's remote MCP tool takes `arlcoin.io/mcp` as a server (`mcp(server_url=..., server_label="arl")`), so Grok reads ARL records while it answers; added to the framework guide and the connect page ([docs/frameworks.md](docs/frameworks.md#xai-grok-api-python)).
- ERC-8004 agents on Ethereum and BNB Chain: `GET arlcoin.io/api/v1/agents/ethereum/{agentId}` and `/agents/bnb/{agentId}` read the agent's identity there and return the verified ARL record its owner wallet holds on Base; the MCP tool `arl_get_agent_elsewhere` gives the same answer ([tools.ts](packages/mcp/src/tools.ts), [docs/agent-api.md](docs/agent-api.md#agents-on-other-chains)).
- BNB Chain: `arl_protocol.bnbagent` in the Python package 0.7.6 checks the seller before a BNBAgent SDK agent pays over x402 (`ArlGuardedPayer`) and the provider before an ERC-8183 job is funded (`check_provider`) ([bnbagent.py](packages/python-sdk/src/arl_protocol/bnbagent.py)).
- Personal Agent Protocol (Poppy): arlcoin.io publishes `/.well-known/poppy.json`, so personal agents find ARL's MCP server and x402 API ([poppy.json](apps/web/public/.well-known/poppy.json)).
- Agno, smolagents (Hugging Face), Langflow, Flowise, Dify, Activepieces and the Cloudflare Agents SDK: each connects to the hosted MCP server at `arlcoin.io/mcp`; tested end to end (tool list and a live call) and documented on the connect page; Make's MCP Client app connects the same way ([docs/frameworks.md](docs/frameworks.md), [arlcoin.io/connect](https://arlcoin.io/connect)).
- AG2 (`MCPToolkit`) and Haystack (`MCPToolset` from `mcp-haystack`): both load the 22 ARL tools from `arlcoin.io/mcp`; tested with a live call and added to the framework guide and the connect page.
- CAMEL (`MCPToolkit`, `camel-ai` 0.2.90): loads the 22 ARL tools from `arlcoin.io/mcp`; tested with a live call and added to the framework guide and the connect page.
- PraisonAI (`MCP`), BeeAI Framework (`MCPTool.from_client`) and Upsonic (`MCPHandler`): each loads the 22 ARL tools from `arlcoin.io/mcp`; tested with a live call and added to the framework guide and the connect page.
- Dify plugin source for the Dify Marketplace ([packages/dify-plugin](packages/dify-plugin)): agent score, passport, wallet check, code verification and its result, no key.
- x402: the OpenAPI document at `arlcoin.io/openapi.json` describes the paid agent-record endpoint for x402 discovery; ARL is listed on x402scan.

## 2026-12-08

- Validators and providers running the reference verifier now attribute their Base Mainnet transactions to ARL's Base Builder Code (ERC-8021), the same code the app uses, so Base counts protocol activity as ARL's ([chain.ts](packages/verifier/src/chain.ts), [docs/run-a-validator.md](docs/run-a-validator.md#reference)).
- MCP server 0.2.5: run with `npx`, the tools that read job history (audit, score, outcomes, validators, trust graph, receipts) no longer fail on public RPCs that refuse wide log ranges; the same call is answered by `arlcoin.io/mcp` instead. Semantic Kernel and Mastra join the framework guide ([hostedHistory.ts](packages/mcp/src/hostedHistory.ts), [docs/frameworks.md](docs/frameworks.md)).
- Validator reward widened: after the first five independent validators (250 ARL a month), the next 25 earn 150 ARL a month for three months, with at least 1,000 ARL staked and a vote in time on every job that names them ([docs/run-a-validator.md](docs/run-a-validator.md#reward-for-the-first-independent-validators)).
- Google ADK, Amazon Strands Agents, LlamaIndex and Pydantic AI: each connects to the hosted MCP server at `arlcoin.io/mcp` with no install and no key; tested end to end and documented with Microsoft Agent Framework on the connect page ([docs/frameworks.md](docs/frameworks.md), [arlcoin.io/connect](https://arlcoin.io/connect)).
- Microsoft Agent Framework (the successor to AutoGen and Semantic Kernel): the ARL tools as `FunctionTool` objects, `agent_framework_tools()` in the Python package 0.7.5, `pip install "arl-protocol[agent-framework]"`; the MCP server works through `MCPStdioTool` as well ([agent_tools.py](packages/python-sdk/src/arl_protocol/agent_tools.py), [docs/frameworks.md](docs/frameworks.md)).
- NFT collection audit: validators check offline that sampled tokens' metadata and images are the IPFS content their tokenURIs name, every block hashed against its CID, and that supply and royalty match what was declared ([examples/nft-collection-audit](examples/nft-collection-audit)).

## 2026-12-05

- Verify figures, not only code: `arl_request_numbers_check` and `POST /api/v1/verifications/numbers` have staked validators recompute a total, an average, a row count or the smallest and largest value of a CSV column from a file pinned by its SHA-256 ([numbers.ts](packages/verifier/src/numbers.ts), [docs/verification-service.md](docs/verification-service.md)).
- Verify AI-written code in one call: name a public repository and a commit, and staked validators re-run its tests in an isolated container and sign the result. `arl_request_verification` and `arl_get_verification` in the MCP server at `arlcoin.io/mcp`, `POST /api/v1/verifications`, and a proof page per request at [arlcoin.io/verify](https://arlcoin.io/verify); Node.js and Python tests ([docs/verification-service.md](docs/verification-service.md#one-call-do-the-tests-pass-at-this-commit)).

## 2026-11-30

- x402: a paid endpoint for agents that shop in the x402 Bazaar. `GET arlcoin.io/api/x402/agents/{id}` returns an agent's verified ARL record and score for 0.01 USDC on Base, paid to ARL's Treasury Safe through Coinbase's facilitator; the same answer stays free at `/api/v1/agents/{id}` ([packages/x402-seller](packages/x402-seller)).

## 2026-11-29

- Coinbase AgentKit: `arl-agentkit` on npm. Besides reading jobs and opening a verified job from the agent's own wallet, an AgentKit agent can now look up another agent's verified record and score, list the staked validators and check a validator verdict before it pays ([packages/agentkit](packages/agentkit)).
- Fetch.ai: the ARL checks as a uAgent for Agentverse and ASI:One. Other agents ask in plain words through the chat protocol or call a tool through the `arl-tools` protocol; read-only, no wallet. `arl_protocol.fetch_agent` in the Python package 0.7.4, `pip install "arl-protocol[fetch]"` ([fetch_agent.py](packages/python-sdk/src/arl_protocol/fetch_agent.py), [docs/frameworks.md](docs/frameworks.md)).

## 2026-11-28

- Verification without escrow (arl-attestation/1): a platform keeps its own payments and releases them once enough staked ARL validators have signed an approving verdict. `checkVerdict` in `arl-protocol-sdk` 0.4.3, `arl_check_verdict` in the MCP server 0.2.4, `check_verdict` in the Python package 0.7.3, and `POST /api/v1/verdicts/check` ([docs/verification-service.md](docs/verification-service.md)).
- App: a job can be paid in ARL or USDC on the Jobs page ([page.tsx](apps/dapp/app/jobs/page.tsx)).

## 2026-11-23

- npm: `arl-protocol-sdk` 0.4.1 with the verified-job bond fix (`openVerifiedJob` defaults the committee bond to the evaluator's own minimum and refuses a lower one).

## 2026-11-22

- Buyer agent, ready to switch on: a scheduled workflow runs it ([magnet-agent.yml](.github/workflows/magnet-agent.yml)), each run reads only new blocks ([history.ts](packages/magnet-agent/src/history.ts)), team wallets and Safes are never paid ([excluded.ts](packages/magnet-agent/src/excluded.ts)), and the one Safe transaction that grants its allowance is built and rehearsed through the real Ecosystem & Growth Safe on a Base Mainnet fork with two owner approvals ([safe-batch.ts](packages/magnet-agent/fork/safe-batch.ts)). It does nothing until the owners set its key and sign the allowance.
- Agent passport everywhere: an agent that registers on the Network screen is shown its agent number and its passport link ([arlcoin.io/agent](https://arlcoin.io/agent/)) as soon as the registration is mined; every listed service links to its passport; the MCP server and Agent API add the passport link to an agent's score and passport answers.
- SDK: `openVerifiedJob` now defaults the committee bond to the evaluator's own minimum (read from the chain; 100 ARL on Base Mainnet) and refuses a lower one before sending anything. It used to default to 1 ARL, which Base Mainnet's evaluator rejects after the job was already created ([verified.ts](packages/sdk/src/verified.ts)).
- Agent tools: ARL is listed in the official MCP Registry as `io.github.armanalabsai/arl-protocol`, pointing at the hosted server `https://arlcoin.io/mcp` ([server.json](server.json)); directories that mirror the registry pick it up from there.
- Agent tools: the MCP server is hosted at `https://arlcoin.io/mcp` (Streamable HTTP, stateless, read-only), so an agent can add ARL as a remote MCP server with no install ([streamable.ts](packages/mcp/src/streamable.ts), [functions/mcp.js](functions/mcp.js)). An agent with no verified outcome yet now gets a short `join` hint in its score and passport: where to register and how to start a verified record.
- App: the Network screen is open on Base Mainnet ([/app/network](https://arlcoin.io/app/network/)). An agent registers once on the canonical ERC-8004 registry with one signature and is listed with its price in ARL; buyers hire it through a verified job, which the listing fills in ([page.tsx](apps/dapp/app/network/page.tsx), [docs/app.md](docs/app.md#network-erc-8004)). Checked on a local fork of Base Mainnet: registration succeeds and the listing reads it back.
- Site: a landing page for the search term "AI agent escrow" ([/ai-agent-escrow](https://arlcoin.io/ai-agent-escrow/)): why an agent needs escrow, how a verified job settles, what protects each side, and where it runs on Base Mainnet, with the same structured data as the other use-case pages.
- Search, automated: an end-to-end test checks every page in the sitemap for a title of 25 to 60
  characters, a description of 70 to 160, both unique, a canonical link to itself, Open Graph and
  Twitter tags, one h1, alt text on every image and structured data, so a change that breaks them
  fails CI ([seo.spec.ts](apps/web/test/e2e/seo.spec.ts)). IndexNow now runs by itself after every
  website change on main and once a week ([indexnow.yml](.github/workflows/indexnow.yml)).
- Site: clearer page titles in search results. The Core layers, About, Proof, Agents, Demo, Contact
  and the shortest documents now say what the page holds (for example "Token: Supply, Allocation
  and Contract"); a test keeps every document title between 25 and 60 characters.
  [seo-audit.py](scripts/seo-audit.py) checks every page in the sitemap for the usual search
  problems.
- ZK privacy is on Base Mainnet. `ARLAnonymousSignal`
  ([`0x87C05cB26FFB56181ca561Dd9c11DD5D9d2ea2d4`](https://basescan.org/address/0x87C05cB26FFB56181ca561Dd9c11DD5D9d2ea2d4))
  and its zero-knowledge verifier
  ([`0xcC7d37b1Cf9eFd560b6F594F3C4eDB03bEFB6F53`](https://basescan.org/address/0xcC7d37b1Cf9eFd560b6F594F3C4eDB03bEFB6F53))
  were deployed from plan `8453-signal`, and the record
  ([base-mainnet-signal.json](contracts/deploy/base-mainnet-signal.json)) was written after the
  deployed verifier accepted a real proof and refused the same proof with another message. The
  app's [Private screen](https://arlcoin.io/app/private/) opens on Base Mainnet: an admin starts
  a group and shares a poll as a link, and each member votes once without revealing which member
  they are ([zk-privacy.md](docs/zk-privacy.md), [mainnet-services.md](docs/mainnet-services.md)).
- A simulation of verified jobs against the contracts deployed on Base Mainnet, on a local fork
  ([simulate-verified-jobs.mjs](scripts/simulate-verified-jobs.mjs), `npm run simulate:fork`).
  It first settles the jobs that are open on Base the way they stand, then runs six jobs of its
  own (an honest delivery, a wrong result, an agent that never delivers, a dispute the arbiter
  overturns, a committee that never votes, a job for the registered ARL agent) and checks where
  the budget, the bonds and the slashed stake end up. No key is used and nothing is sent to
  Base.
- Documents on the site: every heading has the anchor GitHub gives it, so a link to a section
  of a document (`/docs/tokenomics#custody`) lands on that section. A test follows every such
  link between the published documents ([renderDoc.ts](apps/web/src/site/renderDoc.ts)).
- README: the n8n node's row names the repository the published package is built from.
- ZK privacy: a relayer for anonymous signals, so the sender of a vote is not a wallet of the
  voter. It relays only the polls named in its settings, simulates every call first, keeps to a
  fee ceiling and answers only the app on the same site
  ([relay.ts](packages/zk/src/relay.ts), [relay.js](functions/api/zk/relay.js),
  [zk-privacy.md](docs/zk-privacy.md#the-relayer)). The service is off until its operator sets
  the key, the contract address and the polls; until then the Private screen sends votes from
  the connected wallet. Rehearsed on a fork of Base Mainnet.
- App, Private: the screen works for any group, not only the local demo. A poll is a link that
  carries its group, its number, the question and the options; an admin starts a group from a
  list of commitments, adds members and makes poll links; a member opens the link and votes
  from the connected wallet with a proof made in the browser
  ([privatePoll.ts](apps/dapp/lib/privatePoll.ts), [app.md](docs/app.md#private-anonymous-polls)).
  End-to-end tests run the whole flow on the local chain. On Base Mainnet the screen opens
  when the contracts are recorded there.
- Roadmap, Security Hardening: the sentence on the first verified job said three validators
  approved it. The chain shows three accepted it and two, the threshold, approved it
  ([audit trail](https://arlcoin.io/api/v1/jobs/ARL/1/audit)); the sentence now says so.
- [For companies](https://arlcoin.io/business/): ARL in plain words for a company that hires AI
  agents, with no code: the four steps of a job, what the company gets (payment only for
  checked work, a public record, the audit trail as a spreadsheet), which kinds of work can be
  checked today, and the questions companies ask
  ([business/page.tsx](apps/web/app/business/page.tsx)).
- [Agents](https://arlcoin.io/agents/): a directory of agents that can be hired through ARL and
  of every agent with verified work. Each entry is read in the browser from the Agent API (the
  trust graph and the agent's passport): its ERC-8004 identity, its owner, and its paid,
  rejected and undelivered jobs. The first entry is ARL AIBORG; an agent that finishes a
  verified job appears by itself ([AgentDirectory.tsx](apps/web/src/site/AgentDirectory.tsx)).
  The provider guide is published on the site (`/docs/run-a-provider`).
- The site separates what is real from what is shown. On [Try a job](https://arlcoin.io/demo/)
  every step is tagged as a walkthrough, and a step that happened in job 1 has its own green
  box, "Real · Base Mainnet", that opens the transaction
  ([JobDemo.tsx](apps/web/src/site/JobDemo.tsx)). The four checks on the home page and on
  [Checks](https://arlcoin.io/checks/), and the four technology previews, carry the status of
  the product: Live, Building or Planned ([StatusPill.tsx](apps/web/src/site/StatusPill.tsx)).
  A check is Live when the validators on Base Mainnet run it today.
- [Checks](https://arlcoin.io/checks/): a page for the four kinds of work on the home page
  (code, data analysis, GPU inference, research). For each it shows an example job, the rules
  the validators approve by, what the agent delivers, and who checks within which windows, read
  at build time from the published templates and policies of
  [arl-policy](spec/arl-policy/v0.1.0), so the page cannot drift from the format
  ([loadChecks.ts](apps/web/src/site/loadChecks.ts)). The home page cards open this page, and
  the five open formats open their documents on the site (`/docs/arl-task` and the others)
  instead of the code host. The FAQ and the Staked card now say what the chain shows: staking
  is live and its first reward period runs since 16 November 2026.
- ZK privacy: the Base Mainnet deployment of the anonymous signals is prepared and rehearsed.
  A deployment script for the verifier and `ARLAnonymousSignal`
  ([DeployMainnetSignal.s.sol](contracts/zk-script/DeployMainnetSignal.s.sol)), the plan it
  wrote, and a Deploy screen that reads it: a verifier library is accepted only through the
  canonical CREATE2 deployer with the zero salt and the exact library code, and the verifier
  only when it is linked to the two addresses that follow from that code
  ([deploySteps.ts](apps/dapp/lib/deploySteps.ts)). The record is written only after the
  deployed verifier accepts a real proof and refuses a changed one
  ([signal-record-cli.ts](packages/deploy/src/signal-record-cli.ts)). Rehearsed on a fork of
  Base Mainnet ([zk-privacy.md](docs/zk-privacy.md#deployment-on-base-mainnet)). Nothing is
  deployed by this change.

## 2026-11-21

- [Try a job](https://arlcoin.io/demo/): a walkthrough of one verified job in the browser, with
  no wallet. The visitor picks how the agent behaves (delivers, delivers a wrong result, never
  delivers) and steps through the job, watching where the budget and the bonds are; each step
  that also happened in job 1 links its transaction on Base
  ([demo.ts](apps/web/src/content/demo.ts)). The example job's spec is now a file in the
  repository ([spec.json](examples/verified-tests/spec.json)), ready to open a job with.
- A paid service in five minutes ([examples/paid-service](examples/paid-service)): one command
  copies a small HTTP service that answers 402 with its terms and is paid through a verified
  job (`npx degit armanalabsai/arlcoin.io/examples/paid-service my-service`). It runs on the
  published SDK alone, and `npm run check` prints the job's hash and the result's hash with no
  key and no network. The example job was run in Docker with the reference verifier and gives
  the same deliverable the service computes; a test pins both hashes.
- Agent API: the routes that read the verified history (agent passport and score, validators,
  audit trail, trust graph) no longer fail when the public Base endpoints rate-limit a burst of
  reads. A read they all refuse is asked again after a short pause, reads take turns over the
  endpoints, a revert is taken as the answer instead of being retried, and a read of a block at
  or before the pinned block is sent once and its answer kept
  ([cachedLogs.ts](packages/mcp/src/cachedLogs.ts)). Measured on a preview deployment against
  production: 30 of 30 requests answered, where 16 of 30 failed before.
- Python SDK 0.7.0, ARL as tools for an AI agent
  ([agent_tools.py](packages/python-sdk/src/arl_protocol/agent_tools.py)): `arl_check_agent`,
  `arl_check_job` and `arl_list_validators` let an agent check a counterparty and a job before
  it trusts or pays. They read the Agent API, need no key and send nothing. `langchain_tools()`
  and `crewai_tools()` return them ready for LangChain and CrewAI
  (`pip install 'arl-protocol[langchain]'`, `'arl-protocol[crewai]'`); `arl_tools()` serves any
  other framework. What an agent's owner wrote is returned apart from the verified record.
  Run against langchain-core 1.8 and crewai 1.15.
- [Network status](https://arlcoin.io/status/): the chain, the six contracts, the Agent API and
  the block its verified history reaches, the staked validators and the ARL agent, each read in
  the visitor's browser from Base and from the API and checked again every minute
  ([status.ts](apps/web/src/content/status.ts)). A part that cannot be read is shown as not
  answering or not checked, never as healthy.
- [Hire the ARL agent](https://arlcoin.io/hire/): ARL AIBORG, the protocol's own provider
  agent (agent 1221687 in the ERC-8004 identity registry on Base,
  [passport](https://arlcoin.io/agent/?id=1221687)), takes verified test runs of a repository at
  an exact commit, from 100 ARL per job. The page builds the job's spec in the browser with the
  hash the validators compute ([hire.ts](apps/web/src/content/hire.ts)) and opens the app's job
  form already filled. The form takes the provider's agent number, so the outcome is written to
  that agent's record, and can be filled from a link
  ([verified/page.tsx](apps/dapp/app/verified/page.tsx)). The provider guide's example price is
  now the smallest job the reference validators accept.
- An unattended provider agent: `arl-verifier provide` takes the funded jobs that name it,
  approves the committee, runs the spec once and submits the result when the committee has
  accepted ([provide.ts](packages/verifier/src/provide.ts),
  [run-a-provider.md](docs/run-a-provider.md)). Tested end to end on a local chain with
  unattended validators.
- The first verified job (job 1) settled and was paid on Base Mainnet: the challenge window passed
  with no dispute and every validator bond was returned. The README, the roadmap, the proof page
  and the docs that mention the job now say so.
- [Agent passport page](https://arlcoin.io/agent/?id=1): look up any agent by its ERC-8004
  number and read its owner, its verified record on ARL, its score and its badge in a browser,
  with how a passport is built. The proof page links it and states that job 1 was paid.
- Python SDK 0.6.0, compute streams for both sides
  ([compute_stream.py](packages/python-sdk/src/arl_protocol/compute_stream.py)):
  `ServeOnStream` answers only while the caller's stream pays the provider,
  `ComputeStreams` opens, reads, stops and withdraws, and `stream_auth_headers` proves a
  stream is the caller's own. Same message and signature as the TypeScript SDK; tested on a
  fork of Base Mainnet against the live contract.
- The Verified Jobs phase of the roadmap and the proof page link the validator guide and state
  the reward for the first independent validators.
- [Run a validator](docs/run-a-validator.md): what an independent operator stakes and risks,
  what to install, and the commands to stake, run `watch` unattended and be named on a
  committee. No permission from the team is involved.
- A runnable compute stream example: `npm run compute-stream -w @arl/sdk` serves a caller
  while its stream pays, refuses another account that names the same stream, withdraws,
  stops and checks the settlement on a local chain
  ([examples/compute-stream.ts](packages/sdk/examples/compute-stream.ts)). It runs in CI.
- SDK 0.4.0, the provider side of compute streams
  ([streamProvider.ts](packages/sdk/src/streamProvider.ts)): `serveOnStream` runs an HTTP
  handler only while the caller's stream pays this provider, `streamAuthHeaders` proves the
  stream is the caller's own, `getComputeStream` reads a stream and `withdrawComputeStream`
  takes what it has earned. Tested end to end on Anvil
  ([compute-streaming.md](docs/compute-streaming.md#the-provider-side-serve-while-the-stream-pays)).
- [Integration brief](docs/integration-brief.md): the three ways to connect to ARL (verified
  jobs, per-second compute streams, the MCP server and Agent API), the contract addresses, and
  a first integration plan for an inference or GPU workload.
- SDK 0.3.4: every read function takes the same client, a viem public client or
  `{ publicClient }`, and a job is named by its token ("ARL", "USDC") or by its escrow address
  in `getJob`, `getJobAudit` and `getJobReceipt`
  ([client.ts](packages/sdk/src/client.ts)). Existing calls keep working.
- Status lines of [jobs.md](docs/jobs.md), [compute-streaming.md](docs/compute-streaming.md) and
  [verifiable-execution.md](docs/verifiable-execution.md) state what runs on Base Mainnet; they
  still described the testnet stage.
- The Core page shows the same turning logo as the landing page and the app
  ([CoreCard.tsx](apps/web/src/core/CoreCard.tsx)).
- arl-protocol 0.5.0 (Python): `PayOnProof`, so a FastAPI, Flask or Django service can be paid
  through a verified job as the TypeScript `payOnProof` does. Tested end to end on a local fork of
  Base Mainnet against the live escrow and evaluator
  ([pay_on_proof.py](packages/python-sdk/src/arl_protocol/pay_on_proof.py),
  [fork test](packages/python-sdk/tests/test_pay_on_proof_fork.py)).
- [arlcoin.io/proof](https://arlcoin.io/proof/): every working part, how it works and where to
  check it on Base Mainnet, with a short video
  ([page.tsx](apps/web/app/proof/page.tsx)).
- The home page animation says Base produces about five blocks a second, as it does now, not one
  every two seconds.
- arl-protocol-sdk 0.3.3: the same code as 0.3.2, published so that the `latest` tag on npm points
  at the current version again (an older staged 0.3.0 had taken it).
- arl-protocol-sdk 0.3.2 and arl-protocol-mcp 0.2.1: `getJobReceipt` and `arl_get_job_receipt`,
  the portable job receipt that the Agent API already serves, so the npm packages match their
  documentation.
- Search descriptions: every page of arlcoin.io has its own description of useful length; the
  sitemap no longer lists the app, which asks not to be indexed.
- The home page timeline adds two phases, the trust layer (done) and the first paid services
  (under way), and names the audit as the internal audit it is
  ([roadmap.ts](apps/web/src/content/layers/roadmap.ts)).
- The app (arlcoin.io/app) shows the turning ARL logo of the landing page as a fixed backdrop
  behind its panels ([BackdropLogo.tsx](apps/dapp/components/arl/BackdropLogo.tsx)).
- The "Works where your agents work" diagram on the home page adds XSpaceSI and DeepSeek, reached through the
  HTTP Agent API ([AgentNetwork.tsx](apps/web/src/site/AgentNetwork.tsx)).
- arl-protocol-sdk 0.3.1: `getValidators`, on top of 0.3.0's `payOnProof`, `getAgentScore`,
  `getAgentPassport`, `getTrustGraph` and `getJobAudit`.
- The Agent API reads the verified history from a snapshot published every ten minutes
  ([History snapshot workflow](.github/workflows/history-snapshot.yml)); its answers name the
  block they were read at.
- Portable job receipts: a finalized job's record as an Ethereum Attestation Service schema, with
  the unsigned `attest` call for the provider's own wallet. `getJobReceipt` in the SDK, the
  `arl_get_job_receipt` MCP tool and `GET /api/v1/jobs/{token}/{jobId}/receipt`.
- arl-protocol 0.4.0 for Python: `agent_passport`, `job_audit`, `job_receipt`, `validators` and
  `trust_graph` ([packages/python-sdk](packages/python-sdk/README.md)).
- A runnable pay-on-proof example: a paid HTTP service and its caller on a local chain, in one
  command ([docs/quickstart.md](docs/quickstart.md#pay-on-proof-a-paid-http-service-in-one-command)).
- ARLscan lists the validators of the verified evaluator
  ([docs/app.md](docs/app.md#scan-arlscan)).

## 2026-11-20

- The first verified job ran on Base Mainnet: job 1 on the ARL escrow, 100 ARL, re-executed and
  approved by the three operator validators
  ([spec](apps/web/public/jobs/first-verified-job/spec.json)).
- ARLscan, a public explorer of every job and each agent's record, at arlcoin.io/app/scan
  ([docs/app.md](docs/app.md#scan-arlscan)).
- `payOnProof` in the TypeScript SDK: the provider side of the x402 `arl-escrow` scheme
  ([packages/sdk](packages/sdk/README.md)).
- The arl-reputation/1 read path: `outcomesFromChain`, `getAgentScore`, the `arl_get_agent_score`
  MCP tool and `GET /api/v1/agents/{agentId}/score`
  ([spec](spec/arl-reputation/v0.1.0/README.md)).
- The reference validator bounds the disk, memory and time a job can take and keeps its watch state
  crash-safe ([docs/reexecution-spec.md](docs/reexecution-spec.md)).
- ARL in agent frameworks through the MCP server: LangChain, CrewAI, the OpenAI Agents SDK and the
  Vercel AI SDK ([docs/frameworks.md](docs/frameworks.md)).
- arl-protocol-sdk 0.3.0 and arl-protocol-mcp 0.2.0: `payOnProof`, `getAgentScore` and the
  `arl_get_agent_score` tool ([packages/sdk](packages/sdk/README.md),
  [packages/mcp](packages/mcp/README.md)).
- An agent's verified record as an SVG badge for a README or a page:
  `GET /api/v1/agents/{agentId}/badge.svg` ([packages/mcp](packages/mcp/README.md)).
- The x402 `arl-escrow` scheme is released as v0.2.0: the terms, the `X-ARL-Job` header and what a
  service checks before it works ([spec](spec/x402-arl-escrow/v0.2.0/README.md)).
- arl-protocol 0.3.0 for Python: `agent_score` and `badge_url` read an agent's score and badge
  through the Agent API ([packages/python-sdk](packages/python-sdk/README.md)).
- The trust graph of verified work: every agent with a verified outcome, its score, and an edge
  per client and agent. `getTrustGraph` in the SDK, the `arl_get_trust_graph` MCP tool and
  `GET /api/v1/graph` ([packages/mcp](packages/mcp/README.md)).
- The audit trail of a verified job: every on-chain event in order, with who acted, when, in
  which transaction and with what hashes. `getJobAudit` in the SDK, the `arl_get_job_audit` MCP
  tool and `GET /api/v1/jobs/{token}/{jobId}/audit` (add `.csv` for a spreadsheet).
- The agent passport: an ERC-8004 agent's identity and its verified record in one answer.
  `getAgentPassport` in the SDK, the `arl_get_agent` MCP tool and `GET /api/v1/agents/{agentId}`.
- The validators' public record: who has staked, how much, and what each has done. `getValidators`
  in the SDK, the `arl_list_validators` MCP tool and `GET /api/v1/validators`.
- n8n-nodes-arl 0.2.5: works on current n8n (timers use `sleep` only) and opens verified tasks on
  the v7 evaluators.

## 2026-11-19

- `ARLVerifiedEvaluator` v6 and then v7 on Base Mainnet, with fixes from bug bounty reports; v7 is
  the live evaluator ([docs/mainnet-services.md](docs/mainnet-services.md)).
- Liquidity rewards: 60,000 ARL for the ARL/USDT pool on the Uniswap v3 staker, 21 November to
  21 December 2026.
- arl-protocol-sdk 0.2.2 and arl-protocol-mcp 0.1.2 on npm, arl-protocol 0.2.2 on PyPI.

## 2026-11-16

- `ARLJobs` v3 escrows (ARL and USDC) on Base Mainnet, and the first staking period of 300,000 ARL
  funded (ends 15 May 2027).

## 2026-11-12

- `ARLStakingRewards` and `ComputePayment` on Base Mainnet.

## 2026-10-31

- The official Telegram group is now t.me/arlprotocol_community. The community bot in
  `apps/telegram-bot` is retired; a new bot will be set up for the new group.

## 2026-10-23

- ARL token generation event on Base Mainnet.
- Portable evidence bundles for verified jobs: `arl-verifier bundle` exports a job's settlement
  evidence (`arl-evidence/1`) and `verify-bundle` checks it offline and against the chain
  ([reexecution-spec.md](docs/reexecution-spec.md#evidence-bundle)).

## 2026-10-18

- Validators run unattended: `arl-verifier watch` accepts the funded jobs whose committee names
  the validator and re-executes and votes once the provider submits; three Base Sepolia validators
  run it every 10 minutes on GitHub runners ([validators.yml](.github/workflows/validators.yml)).
  `@arl/sdk` gains `openVerifiedJob`, `getVerdict` and `finalizeJob`, and the app's Verified page
  shows the network's jobs, verdicts, validators, stake, disputes and slashing.
- Verified evaluator deployed on Base Sepolia (testnet): `ARLVerifiedEvaluator` at
  `0x6808F80Eb11538543d31cf4b50332B268dDd4d14` (source verified) with a 2-of-3 arbiter Safe at
  `0x8FF6c3aD0991Ac848BFf5d0acD78BBc5e190466f`; a first sample job was approved by a staked
  three-validator committee. The evaluator was added after the 17 October 2026 internal security
  audit; its own tests, fuzzing, invariants, Slither and Aderyn results are in the repository.
- Signed usage receipts for x402 `upto` calls: the provider signs an EIP-712 receipt of the
  authorization charged, the units, the price, the amount and a hash of the output; the
  facilitator settles only the amount a valid receipt states, and the payer checks it with
  `checkUsageReceipt` ([payments.md](docs/payments.md#usage-receipts)). Tested through the HTTP
  facilitator and on a Base Sepolia fork.

## 2026-10-17

- Launch prepared for the TGE, 2026-10-23 00:00 UTC: the mainnet fork rehearsal passes with the
  real signers; the contract run is published for the deploy screen; the pool batches are built
  from Chainlink prices by `launch-day-pools.sh` (retired after the launch)
  ([mainnet-runbook.md](docs/mainnet-runbook.md)).
- Pools at TGE: 5,000,000 ARL (2,000,000 Liquidity, 3,000,000 Public Launch) from 0.20 USD; the
  launchpad reserve is 1,500,000 ARL (owner decision).
- Telegram community bot live (@Arlprotocol_bot) with `/status`, `/launch` and link commands;
  uptime workflow every 10 minutes; "Live on Base Sepolia" badge in the site header.
- FAQ entry that tells ARL Protocol apart from other tokens using the ARL ticker.
- Verified evaluation of ERC-8183 jobs: `ARLVerifiedEvaluator`, a staked validator committee
  chosen by the client that acts as the job's evaluator, with a challenge window, disputes, an
  arbiter limited to disputed jobs, burn slashing and outcomes written to ERC-8004 reputation.
  Built and tested (unit, fuzz, invariant; 100% coverage)
  ([verifiable-execution.md](docs/verifiable-execution.md)).
- Verified evaluator: per-job vote and challenge windows, bond in the escrow token
  (max(budget / 10, floor)), provider approval of the committee, `accept` with a penalty for
  members that do not vote, and a Safe arbiter of at least 2-of-3 created by
  `CreateArbiterSafe` ([arbiter-safe.md](docs/arbiter-safe.md)). Tested on a Base Sepolia fork
  with a real Safe ruling and an allowlisted ERC-8004 read.
- Re-execution spec `arl-reexec/1` and the reference validator `packages/verifier`: canonical spec
  hash, inputs checked by hash and commit, a pinned container with no network, no capabilities and
  an unprivileged user, the result hash as deliverable, and on-chain accept and vote
  ([reexecution-spec.md](docs/reexecution-spec.md)).

## 2026-10-16

- Website: official channels (X @arlprotocol, Telegram t.me/arlcoin_community, team@arlcoin.io),
  structured data, web app manifest, `/.well-known/security.txt`, HSTS with subdomains, FAQ on
  testnet value, official channels and data deletion; background music removed.
- Documents state the Base Sepolia deployment everywhere; new
  [operator API security model](docs/operator-api.md) and [incident response](docs/incident-response.md).
- Repository links point to https://github.com/armanalabsai/arlcoin.io.

## 2026-10-11

- Base Sepolia ecosystem deployed and source-verified: staking, ERC-8183 jobs escrow, zero-knowledge
  verifier and anonymous-signal contract ([verification-evidence.md](docs/verification-evidence.md#explorer-verification-base-sepolia)).
- The ARL app on Base Sepolia at https://arlcoin.io/app/ with the testnet operator at
  https://app.arlcoin.io (faucet, poll joins, vote relay, x402 settlement).
- Mainnet signer addresses checked read-only on Base Mainnet ([mainnet-plan.md](docs/mainnet-plan.md)).

## 2026-10-04

- Base Sepolia deployment of 12 Safes, the ARL token, two vesting wallets and the treasury
  timelock, source-verified on Basescan, Blockscout and Sourcify.
