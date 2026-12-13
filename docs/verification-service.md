# Verification without escrow (arl-attestation/1)

For platforms that keep their own payments: ARL checks the work, the money never moves through ARL.

A platform (an agent marketplace, a launchpad, an agent framework) sends a task and the deliverable
it received from an agent. Staked ARL validators re-run the task in an isolated container and each
signs a verdict. The platform counts the signatures from validators with enough stake on the ARL
verified evaluator on Base and releases its own payment on that verdict. ARL holds no funds and sends
no transaction for the platform.

## Flow

1. The platform picks a `requestId` (any 32 bytes of its own) and pins the task as an
   [arl-task/1](../spec/arl-task/v0.1.0) re-execution spec; its hash is the `specHash`.
2. Validators re-run the spec and compare the result hash with the `deliverable`:
   `arl-verifier attest <evaluator> <requestId> <spec.json> <deliverable>`.
3. Each validator returns a signed verdict:

```json
{
  "version": "arl-attestation/1",
  "chainId": 8453,
  "evaluator": "0x752B276908cBAd2646144d5363Af89690682Fc29",
  "verdict": {
    "requestId": "0x…",
    "specHash": "0x…",
    "deliverable": "0x…",
    "approve": true,
    "evidence": "0x…",
    "issuedAt": "1795838951"
  },
  "signer": "0x…",
  "signature": "0x…"
}
```

4. The platform decides with the signatures it collected, in one of three ways:
   - `POST https://arlcoin.io/api/v1/verdicts/check` with
     `{ "signatures": [...], "requestId", "specHash", "deliverable", "threshold"?, "minStake"? }`;
   - the MCP tool `arl_check_verdict`;
   - in code, `checkVerdict(signatures, { requestId, specHash, deliverable })` from
     `arl-protocol-sdk`, or `decideVerdict` from `@arl/protocol` with its own stake reader.

## The rule

A signature counts when it is well formed, signed by the address it names (EIP-712, domain
`ARL Verification` version `1`, chain 8453, verifying contract = the evaluator), about exactly this
`requestId`, `specHash` and `deliverable`, and its signer has at least `minStake` free stake (stake
minus locked bonds) on that evaluator at the block the check reads. Each signer counts once; a signer
who signed both ways is ignored. The outcome is `approved` or `rejected` when `threshold` distinct
signers agree (default 2, minimum stake 100 ARL), otherwise `undecided`.

The queue stores a signature only from a signer that holds at least 100 ARL of stake on the
evaluator when it is posted, so a request cannot be filled by signers that stake nothing.

Binding the signature to the evaluator means a stake elsewhere never counts, and the stake behind a
signature is the same stake that can be slashed in ARL's escrowed jobs.

## The request queue: post once, collect the signatures

A platform does not need to reach validators itself. It posts the request once and reads the
signatures back:

1. `POST https://arlcoin.io/api/v1/requests` with
   `{ "requestId", "spec": <arl-task/1 spec>, "deliverable", "token"? }` (token `ARL` by default;
   `USDC` names the USDC escrow's evaluator). The request stays open for 7 days.
2. Validators read `GET /api/v1/requests`, re-run the spec and post their signed verdicts to
   `POST /api/v1/requests/{requestId}/signatures`
   (`arl-verifier serve-queue https://arlcoin.io/api/v1 <evaluator>` does this unattended).
   A signature is kept only when it is signed by the address it names, for this request and
   deliverable, on chain 8453 and for the request's evaluator; one per signer.
   When the queue charges a fee, `POST /api/v1/requests` without `paymentTx` answers `402` with
   the terms (recipient, and the amount in USDC or ARL). Transfer one of those amounts to the
   recipient on Base and send the transaction hash as `paymentTx`; each payment opens one request.
3. The platform reads `GET /api/v1/requests/{requestId}` and decides with the signatures it holds,
   as above (`/verdicts/check`, `checkVerdict`, `check_verdict`). Stake is checked then, at the
   block read, so the queue itself never decides.

## One call: do the tests pass at this commit?

The most common claim needs no spec written by hand. Name a public repository and a commit (the full id, or a branch, tag or short id, which is resolved to the full id before the request opens);
the spec is built for you and its passing result is known in advance, so the request already names
the deliverable validators must reproduce:

- MCP: `arl_request_verification` with `{ "repository", "commit", "runtime"?, "directory"? }`, then
  `arl_get_verification` with the `requestId` it returned.
- HTTP: `POST https://arlcoin.io/api/v1/verifications` with the same body, then
  `GET https://arlcoin.io/api/v1/verifications/{requestId}`.
- Badge: `https://arlcoin.io/api/v1/verifications/{requestId}/badge.svg` shows the outcome and
  the short commit id, for a README.
- GitHub: the [ARL Verify action](../actions/verify/README.md) opens the check on every pull
  request and puts the proof link and the badge line in the job summary.
- In a browser: <https://arlcoin.io/verify>; the page of a request is its proof.

`runtime` says which tests run:

| `runtime` | Installed first                                   | Then runs                                   |
| --------- | ------------------------------------------------- | ------------------------------------------- |
| `node`    | nothing                                           | `node --test` (at least one test must pass) |
| `npm`     | the locked packages (`package-lock.json`)         | the project's own `npm test`                |
| `python`  | nothing                                           | `python -m unittest discover`               |
| `pytest`  | `requirements.txt` and pytest (wheels, from PyPI) | `pytest`                                    |

The tests always run in a container without network. For `npm` and `pytest` the validators first
install the pinned dependencies, with network, in the same image: packages come from the public
registry only (a lockfile entry or a requirements line that points anywhere else is refused), no
package script runs and nothing is built from source. Two small projects to try it on are in
[`examples/verify`](../examples/verify). The answer is `approved` when two validators with at least 100 ARL of free stake
each re-ran the tests and they passed, `rejected` when their run did not pass, and `pending` until
then. It runs on the queue above: the same requests, signatures and fee terms
(`packages/verifier/src/claim.ts`, `packages/mcp/src/verify.ts`).

Only what can be re-run is checked: that these tests pass on this code. Whether the tests cover
what matters stays the reader's judgement.

A request may also say what wrote the work: add `"assistant"` (a short label such as `"chatgpt"`,
`"claude"`, `"cursor"` or `"human"`). It is the requester's own word, stored as stated and never
checked, and it changes nothing about the run or the verdict.

## Figures, not only code

The same queue checks a figure someone reports from a spreadsheet or a data export: "column
`amount` of this file sums to 5000.00".

```sh
curl -s https://arlcoin.io/api/v1/verifications/numbers -H 'content-type: application/json' -d '{
  "file": "https://raw.githubusercontent.com/armanalabsai/arlcoin.io/main/examples/verify-numbers/invoices.csv",
  "sha256": "29e43125423842995f8373d5b5aa2b55b92bd360ecfb0df107886ae65077cf2d",
  "checks": [
    { "column": "amount", "is": "sum", "equals": "5000.00" },
    { "column": "amount", "is": "count", "equals": "4" }
  ]
}'
```

- `file` is an https link to a CSV file (UTF-8, first row holds the column names) and `sha256` is
  its fingerprint: validators fetch the file and refuse it when the bytes differ, so the file
  cannot be swapped after the check.
- A check is `sum`, `count`, `mean`, `min` or `max` of one column; up to 16 in one request. Empty
  cells are skipped. A cell that is not a plain number, or a missing column, fails the claim.
- `equals` is the stated figure as text. The computed value is rounded half up to the number of
  decimals it is written with: `"5000"` and `"5000.00"` both match a sum of 5000.004.
- The answer, the proof page and the badge ("figures match" or "figures differ") work as for a
  tests-pass check; the MCP tool is `arl_request_numbers_check`.

The check is a fixed script carried in the request itself (`packages/verifier/src/numbers.ts`), so
validators need nothing but the file.

## An agent's attested record

A request may name the agent that did the work: add `"agentId"` (its ERC-8004 id, as a decimal
string) to the request. `GET https://arlcoin.io/api/v1/agents/{agentId}/attested` lists the
requests that named the agent, with each validator's signed vote. The record is kept apart from the
`arl-reputation/1` score, which counts on-chain outcomes only: anyone can open a request, so what it
says about an agent is shown as a claim with its signatures, never folded into the score.

An agent with no ERC-8004 id is named by its account on the platform it works on: add
`"subject": { "platform": "virtuals-acp", "account": "0x…" }` instead. The platform is a short
lowercase slug (`virtuals-acp`, `fetch`, ...) and the account is up to 128 letters, digits, `.`,
`:`, `-` or `_`; an 0x address is kept lowercase.
`GET https://arlcoin.io/api/v1/subjects/{platform}/{account}/attested` lists its record in the same
shape, `GET .../badge.svg` shows it as a badge, and
[arlcoin.io/agent](https://arlcoin.io/agent?platform=virtuals-acp&account=0x0000000000000000000000000000000000000000)
shows it as a page.

## What is live and what comes next

Live in this repository: the format and rule (`packages/protocol/src/attestation.ts`), the
validator commands (`attest`, `serve-queue`), the request queue (`packages/mcp/src/queue.ts`), the
API routes and MCP tools, the SDK and Python functions, the one-call tests-pass check and the
agent's attested record.
