# arl-protocol-mcp

An [MCP](https://modelcontextprotocol.io) server for [ARL Protocol](https://arlcoin.io) on Base
Mainnet. It lets an AI agent check verified tasks, read jobs and prepare the transactions that open
and fund a job. **It never holds a key and never sends a transaction**: every transaction it
prepares is unsigned, for the user's own wallet to sign.

[![ARL Protocol MCP server](https://mcprush.com/badge/arl-protocol-mcp/card.svg)](https://mcprush.com/to/arl-protocol-mcp?ref=badge)

## Add it to your MCP client

```json
{
  "mcpServers": {
    "arl": { "command": "npx", "args": ["-y", "arl-protocol-mcp"] }
  }
}
```

Set `ARL_RPC_URL` in the server's environment to use your own Base RPC; by default it uses public
endpoints and the first answer wins. Requires Node.js 22 or later.

## Tools

| Tool                  | What it does                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| `arl_check_task`      | Validates an `arl-task/1` task and checks it against its `arl-policy/1` policy; returns its hashes |
| `arl_list_policies`   | The built-in verification policies and their hashes                                                |
| `arl_get_job`         | A job on the ARL or USDC escrow (USDC also on BNB, OP, Polygon), at one named block |
| `arl_get_agent_outcomes` | An agent's verified approvals and rejections, as both evaluators count them (`outcomesOf`)     |
| `arl_get_job_audit`      | Every on-chain event of a job in order: who acted, when, in which transaction, with what hashes |
| `arl_get_job_receipt`    | A finalized job's portable receipt and the unsigned EAS `attest` call that records it          |
| `arl_get_agent_score`    | An agent's arl-reputation/1 score from verified outcomes only, with the outcomes it used       |
| `arl_get_agent`          | An agent's passport: ERC-8004 identity (owner, stated name) and its verified record            |
| `arl_list_validators`    | Every validator that staked: stake, locked bonds, jobs accepted, votes and slashes             |
| `arl_get_trust_graph`    | Every agent with a verified outcome, its score, and an edge per client and agent               |
| `arl_check_evidence`  | Checks an `arl-evidence/2` package offline                                                         |
| `arl_check_x402_payment` | Allow or deny one x402 payment: the seller's ARL record plus the agent's limits              |
| `arl_check_mpp_payment` | Check a resolved MPP charge against the seller record and the same caller limits |
| `arl_prepare_job`     | Step 1: the unsigned `createJob` transaction for a task                                            |
| `arl_prepare_funding` | Step 2: the unsigned `configure`, `setBudget`, `approve` and `fund` transactions for that job      |
| `arl_request_verification` | Has the claim "the tests of this repository pass at this commit" checked by staked validators |
| `arl_get_verification` | The outcome of that check: approved, rejected or pending, with the validators that signed |
| `arl_request_numbers_check` | Has figures checked: "column X of this CSV file sums to Y" (also count, mean, min, max) |

`arl_prepare_funding` checks that the job is the one step 1 created for the same task (client,
provider, evaluator and on-chain description) before preparing anything that moves funds.

A hosted copy needs no install: add `https://arlcoin.io/mcp` as a remote MCP server (Streamable
HTTP, stateless, read-only, no key). For example, in Claude Code:
`claude mcp add --transport http arl https://arlcoin.io/mcp`.

The same tools answer over HTTP at `https://arlcoin.io/api/v1` (`GET /policies`,
`POST /tasks/check`, `GET /jobs/ARL/{id}`, `GET /jobs/ARL/{id}/audit`, `GET /jobs/ARL/{id}/audit.csv`, `GET /jobs/ARL/{id}/receipt`, `GET /agents/{agentId}`, `GET /agents/{agentId}/outcomes`, `GET /agents/{agentId}/score`, `GET /agents/{agentId}/badge.svg`, `GET /graph`, `GET /validators`, `POST /evidence/check`, `POST /jobs/prepare`,
`POST /jobs/prepare-funding`), for agents that do not speak MCP.

The task format is specified in
[spec/arl-task](https://github.com/armanalabsai/arlcoin.io/tree/main/spec/arl-task/v0.1.0). The same
transactions are sent by `openTask` in [`arl-protocol-sdk`](https://www.npmjs.com/package/arl-protocol-sdk).

## Check before paying

See the [five-minute x402 and MPP guide](../../docs/guides/check-before-paying.md) for MCP and library examples.

### Check before an x402 payment

`arl_check_x402_payment` asks [@arl/payment-guard](../payment-guard/README.md) whether to pay one
x402 seller, and returns `allow` or `deny` with a reason `code` and a message for each. It does
not pay, sign or hold a key. The agent pays afterwards with its own tools.

Pass the seller's `accepts` entry (`network`, `payTo`, `amount` or `maxAmountRequired`, `asset`)
and the agent's `limits`. When an entry names both amounts, the larger is judged. The payment is
allowed only when all of these hold:

- The asset is one that `limits.assets` names. The default is USDC on Base,
  `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, the USDC address recorded in
  `packages/protocol`. Any other asset, including ARL, is `unknown_asset`.
- The network is one that `limits.networks` names. The default is Base (`eip155:8453`, and the alias
  `base`). Another network is `wrong_network`, including a small amount the guard would still
  allow because it has no record on that chain. `limits.anyEvmChain: true` also allows other
  `eip155:` networks, which is the guard's own switch. Listing a network without that switch does
  not make the guard look the seller up there.
- The amount, in atomic units, is at most `limits.maxAmount`. A larger amount is `over_limit`,
  including when the seller's verified score would pass.
- The seller passes the payment guard: verified score at least `limits.minScoreBps` (default
  7000), or, with no ARL record or no finished verified job, at most `limits.maxUnknownAmount`
  (default 10000, in atomic units of the asset offered). A low score is `low_score`. Above that
  unknown amount is `unknown_seller`. When the seller's record cannot be read (no answer in time,
  an error from the Agent API) the payment is refused at any amount as `lookup_failed`. An optional `limits.proofRail` receipt is checked with the same
  rules as the guard, and a failure is `proof_rail`. The tool never buys or fetches the receipt.

`guardApproved` and `guardReason` are the payment guard's own decision. `decision` is `allow`
only when that decision approves and the agent's limits pass too.

## Pair it with a token check

ARL checks whether the work was delivered. To check the token itself before paying, pair it with
[402.com.tr](https://402.com.tr) token-verdict (x402 on Base, one free call a day with `&free=1`):
see [Before and after the payment](../../docs/frameworks.md#before-and-after-the-payment-token-check-plus-delivery-check).

## Where every fee goes

Every fee ARL earns is split the same way: 20% to the partner whose platform the fee came through,
20% to the validators who checked the work, 30% into the ARL/USDC pools as liquidity, and 30% to the
ecosystem and the founding team. Partners and validators are paid in the currency each fee came in (USDC or ARL), starting with ARL's first
fee income. If your platform sends
checks to ARL, write to team@arlcoin.io. Prices: [arlcoin.io/pricing](https://arlcoin.io/pricing/).

## Security

External independent security review report: every confirmed finding with its fix,
[docs/security-review.md](https://github.com/armanalabsai/arlcoin.io/blob/main/docs/security-review.md).
Report a vulnerability privately to team@arlcoin.io; the [bug bounty](https://github.com/armanalabsai/arlcoin.io/blob/main/docs/bug-bounty.md) pays in ARL.

License: Apache-2.0.
