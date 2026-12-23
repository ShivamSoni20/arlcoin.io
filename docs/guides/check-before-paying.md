# Check before paying in five minutes

Use either MCP or the TypeScript hooks below. Both check the seller's verified record on Base.
No wallet key is needed for the check. Keep the spending policy in your application, separate
from the seller's challenge.

## 1. Start from this repository

Run `npm ci` at the repository root with Node.js 22.18 or newer. For MCP, start
`node packages/mcp/src/cli.ts` over stdio from that directory. Check that `tools/list`
includes both payment tools. For the library, run the TypeScript examples from this workspace.

## 2. MCP: send one tools/call request

Replace the example fields with the selected offer. Amounts are decimal strings in atomic units.
These examples cap a single Base USDC payment at 5 USDC and refuse unknown sellers for any
positive amount. The minimum score is 8000 out of 10000.

**x402** — pass one entry from the seller's `accepts` list. For v1 use `maxAmountRequired` instead of `amount`.

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "arl_check_x402_payment",
    "arguments": {
      "accepts": {
        "network": "eip155:8453",
        "payTo": "0x69CF9b31076E6d4F581A79045eBAbc624E3cd4bf",
        "amount": "5000000",
        "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
      },
      "limits": { "maxAmount": "5000000", "minScoreBps": 8000, "maxUnknownAmount": "0" }
    }
  }
}
```

**MPP** — resolve the challenge with the payment client first. Use the selected plan's
`requirement.network`, `recipient` and `amount.toString()` plus the actual token address
as `asset`. Do not send a raw HTTP header, credential or signing key.

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "arl_check_mpp_payment",
    "arguments": {
      "challenge": {
        "network": "eip155:8453",
        "recipient": "0x69CF9b31076E6d4F581A79045eBAbc624E3cd4bf",
        "amount": "5000000",
        "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
      },
      "limits": { "maxAmount": "5000000", "minScoreBps": 8000, "maxUnknownAmount": "0" }
    }
  }
}
```

These are JSON objects. For raw stdio serialize each request on one line. Stop on any RPC or tool
error. Parse `result.content[0].text` as JSON and proceed only if `decision === "allow"` for
the **same** payment. Inspect `reasons` and `proof` (null if no record). A passing
`guardApproved` alone can still leave the payment over budget. To see a refusal, lower
`maxAmount` to `"4999999"` and look for `over_limit`. When the seller's record cannot be read
(no answer in time, an error, an answer that is not the record) the decision is `deny` with
`lookup_failed`, at any amount: a failed lookup never pays.

Both tools default to Base USDC. For another EVM chain set `anyEvmChain: true` and restrict
`networks` and `assets` to the intended chain and token. Cross-chain lookup assumes the
same wallet address represents the same seller.

## 3. Library alternative

The hooks enforce seller policy. Enforce amount, network and asset separately in your payment
client before signing. The examples below only run the checks.

**x402** — use this as the confirmation callback in an existing x402 client.

```ts
import { arlPaymentGuard } from "@arl/payment-guard";

const confirmationCallback = arlPaymentGuard({
  minScoreBps: 8000,
  maxUnknownAmount: 0n,
  onDecision: (d) => console.log(d.reason, d.proof),
});
const ok = await confirmationCallback([
  {
    network: "eip155:8453",
    payTo: "0x69CF9b31076E6d4F581A79045eBAbc624E3cd4bf",
    amount: "5000000",
  },
]);
if (!ok) throw new Error("Payment refused");
```

**MPP** — pass `authorize` to `Mppx.create({ methods, authorize })`. The hook throws
`ArlPaymentRefused` on denial. Let it propagate so signing stops.

```ts
import { arlMppAuthorize } from "@arl/payment-guard";

const authorize = arlMppAuthorize({
  minScoreBps: 8000,
  maxUnknownAmount: 0n,
  anyEvmChain: false,
  onDecision: (d) => console.log(d.reason, d.proof),
});
await authorize({
  requirement: {
    network: "eip155:8453",
    recipient: "0x69CF9b31076E6d4F581A79045eBAbc624E3cd4bf",
    amount: 5000000n,
  },
});
```

For the client integrations and optional Proof Rail receipts see the
[payment guard README](../../packages/payment-guard/README.md).
