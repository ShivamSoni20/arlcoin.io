# Verified ARL jobs with the OpenAI Agents SDK

This example gives an OpenAI Agent function tools to open and fund an ARL job, submit a
deliverable, wait for the committee verdict, and read the finalized job receipt. It also
includes a read-only tool for the provider's verified record.

## How it works

```text
read provider record → open job → check status and fund → check status and submit
→ bounded committee-verdict polling → read portable receipt → report outcome
```

The live adapter reads committee verdicts from the repository's documented Agent API job endpoint;
the SDK's `get_job` alone exposes only escrow status. The offline demo constructs a real Agents SDK
`Agent` with `function_tool` tools, then exercises the same workflow directly against
`FakeArlClient`. It never calls `Runner`, the OpenAI API, ARL's
Agent API, or an RPC. The tests also construct the SDK agent to verify its actual tool objects,
without running a model.

## Install

Python 3.10 or newer is required. From the repository root:

```sh
python -m venv .venv
```

Activate the environment (`.venv\Scripts\Activate.ps1` in PowerShell, or `source .venv/bin/activate`
on macOS/Linux), then install the pinned packages:

```sh
python -m pip install -r examples/openai-agents-verified-job/requirements.txt
```

The direct dependencies are pinned to `openai-agents==0.27.0`, `arl-protocol==0.7.6`, and
`pytest==9.0.3`.

## Run the offline demo and tests

From the repository root, with the venv active:

```sh
python examples/openai-agents-verified-job/demo.py
python -m pytest examples/openai-agents-verified-job/ -q
```

The demo uses no key, network, RPC, real sleeping, or on-chain transaction. The fake client returns
a deterministic approved verdict and receipt fixture. The SDK's `job_receipt` helper returns a
portable receipt and an unsigned EAS call; it does not return a signed EAS attestation.

## Opt-in live run

Live mode calls the OpenAI model and can create, fund, and submit a real Base Mainnet job. It is
never used by the demo or tests. Supply `OPENAI_API_KEY`, `ARL_WALLET_KEY`,
`ARL_PROVIDER_AGENT_ID`, `ARL_JOB_DESCRIPTION`, `ARL_JOB_BUDGET`, and `ARL_JOB_DELIVERABLE` through
your process environment or a secret manager. `ARL_RPC_URL` and `ARL_JOB_HOURS` are optional. Then
run:

```sh
python examples/openai-agents-verified-job/demo.py --live
```

The live adapter uses the wallet as both the job client and provider so that the same SDK wallet
can create, fund, and submit the example job. Keep wallet and OpenAI credentials out of source,
tests, and shell history.

The SDK has no create-job idempotency key or lookup-by-key. If a process stops after a create
transaction lands but before its returned job id is retained, automatically detecting that job is
not supported. When a known job id is supplied or retained, the workflow rereads its status before
funding and submission, skipping either action if that state is already reached. Verdict polling is
bounded by `max_attempts`; the interval and clock are injectable for tests.
