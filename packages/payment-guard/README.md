# @arl/payment-guard

Check a seller's verified ARL record before your agent pays it, over x402 or MPP.

Identity says who. Intent says what is allowed. ARL proves the work was done right: staked
validators re-ran the seller's past work on Base and signed public proofs. This package turns that
record into a yes or no right before your agent pays.

## Cloudflare Agents SDK (x402)

`withX402Client` asks a `confirmationCallback` before each payment. `arlPaymentGuard()` is that
callback.

```ts
import { withX402Client } from "agents/x402";
import { arlPaymentGuard } from "@arl/payment-guard";

const paid = withX402Client(mcpClient, {
  account,
  network: "eip155:8453",
  confirmationCallback: arlPaymentGuard({
    minScoreBps: 8000, // pay sellers whose verified jobs pass at least 80% of the time
    maxUnknownAmount: 10_000n, // atomic units: 0.01 USDC to sellers with no ARL record yet
    onDecision: (d) => console.log(d.approve, d.reason, d.proof),
  }),
});
```

## MPP and x402 with mppx (Stripe and Tempo's Machine Payments Protocol)

mppx runs an `authorize` hook before it signs any credential. `arlMppAuthorize()` throws
`ArlPaymentRefused` when the seller does not pass, so nothing is signed or sent.

```ts
import { Mppx, tempo } from "mppx/client";
import { arlMppAuthorize } from "@arl/payment-guard";

const mppx = Mppx.create({
  methods: [tempo({ account })],
  authorize: arlMppAuthorize({ minScoreBps: 8000 }),
});
```

## Optional: Proof Rail payee check

Off by default. With `proofRail` set, a seller whose ARL record passes is paid only when a Proof
Rail payee-check receipt for its wallet also passes. Proof Rail checks the payee only. It says
whether a current public record proves control of the address. It never holds, routes or releases
funds, and the receipt is not KYC.

```ts
arlPaymentGuard({
  minScoreBps: 8000,
  proofRail: {
    // The receipt your agent bought from Proof Rail (x402) for this wallet, or undefined.
    receipt: (wallet) => receipts.get(wallet.toLowerCase()),
    maxAgeHours: 24,
  },
});
```

The guard never pays for or fetches the receipt. It checks the Ed25519 signature against Proof
Rail's published key, that the receipt is for this wallet, on record and active, and its age. The
decision carries the result as `proofRail`, with the receipt time and the receipt unchanged. The
same option on the AgentKit actions (`arlActions(z, { proofRail })`) checks the provider's wallet
before `arl_open_task` sends any transaction.

## What it checks

- The seller's wallet (`payTo`, or the MPP `recipient`) on the public Agent API at
  `https://arlcoin.io/api/v1`: the agents it stands behind, then their verified score.
- Pays when the best score is at least `minScoreBps` (default 7000). A seller with no ARL record,
  or no finished verified job, is paid only up to `maxUnknownAmount`.
- `maxUnknownAmount` counts atomic units of whatever token the seller asks for. The default 10000
  is 0.01 of a 6-decimal token such as USDC, and more of a token with fewer decimals. Set it for
  the tokens your agent pays with, or 0 to pay only sellers with a record.
- A failed lookup never pays. When the record cannot be read (no answer within `lookupTimeoutMs`,
  default 10 seconds for the whole lookup; an error; an answer that is not the record) the payment
  is refused at any amount, and the decision carries `lookupFailed`. A score that could not be
  read is not skipped: it may be the failing one.
- An offer must name its amount in plain decimal digits. One that names none is refused. One that
  names both `amount` and `maxAmountRequired` is judged by the larger.
- Every decision carries `proof`: the seller's public ARL record, which anyone can open.
- x402: every offered requirement must pass, since the client may pick any of them.
- Chains: Base by default for x402. The mppx hook also looks sellers up on other EVM chains
  (such as Tempo) by the same address; set `anyEvmChain: false` to keep it to Base.
- Read-only: no key, no transaction.

Checked against `agents` 0.35.1 and `mppx` 0.22.10 types, and live against Base Mainnet.
