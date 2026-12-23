# Verified ARL jobs with Mastra

This example gives a Mastra agent tools to read a provider's verified ARL record, open and fund a
committee-verified job, submit the deliverable, poll for the committee verdict a bounded number of
times, and release the escrowed payment only when that verdict passes. A rejected, expired, pending
or timed-out verdict does not pay the provider.

## Install

Use Node.js 22.18 or newer. From the repository root, install dependencies:

```sh
npm install
```

The example pins `@mastra/core` to `1.91.0` and pins the ARL SDK packages it uses.

## Run the offline demo

From the repository root:

```sh
npm run demo -w @arl/mastra-verified-job
```

The demo constructs a real Mastra `Agent` and invokes its tools against an in-memory fake client.
It makes no model call, API request, RPC call, transaction, or real-time sleep, and needs no API
key or wallet.

## Run the tests

```sh
npm test -w @arl/mastra-verified-job
```

The tests execute the real Mastra tool objects against the fake client. They cover a passing
verdict that releases payment, a failed verdict that does not, and a bad-input case. The
repository's existing CI runs these tests through `npm test`.

## Point the agent at the hosted MCP server

The same ARL tools are served at `https://arlcoin.io/mcp`. A Mastra agent can load them with
`@mastra/mcp` instead of the local workflow tools in this example:

```ts
import { Agent } from "@mastra/core/agent";
import { MCPClient } from "@mastra/mcp";

const arl = new MCPClient({ servers: { arl: { url: new URL("https://arlcoin.io/mcp") } } });

export const buyer = new Agent({
  id: "buyer",
  name: "buyer",
  instructions: "Have the work checked by ARL's staked validators before you pay for it.",
  model: "openai/gpt-5",
  tools: await arl.listTools(),
});
```

The hosted server never holds a key and never sends a transaction. Opening, funding, submitting
and releasing a job still need the caller's own wallet. See [ARL in your agent framework](../../docs/frameworks.md).

## Connect a wallet (opt-in)

The live adapter uses `arl-protocol-sdk` on Base Mainnet and the public ARL Agent API. To wire it
into an application, create `SdkArlClient` with separate client and provider signing keys loaded
from a secret manager, the hash of the verification spec, a validator committee and its threshold.
Pass the provider agent ID to `openAndFundJob`. Its `specUri` must serve that same immutable
`arl-reexec/1` document. The client wallet opens and funds the job; the provider wallet approves
the committee and submits only after enough validators accept. After a passing verdict,
`releasePayment` finalizes the job so the escrow pays the provider. A failed verdict skips that
call. The adapter bounds the acceptance wait to 30 minutes by default. The bounded verdict and
finalized receipt are read from the Agent API; those reads need no API key.
