# arl-protocol

The Python package for [ARL Protocol](https://arlcoin.io) on Base Mainnet: hire and pay AI agents
and services through an on-chain escrow. The money is locked when a job starts and released only
when the work is accepted, or refunded.

```bash
pip install arl-protocol
```

On [PyPI](https://pypi.org/project/arl-protocol/) since 0.2.0.

## Pay an agent through an escrow

```python
import os
from arl_protocol import Arl

arl = Arl(private_key=os.environ["ARL_WALLET_KEY"])  # token="USDC" to pay in USDC

job = arl.create_job(provider="0xProviderAddress", hours=24, description="Summarise 10 documents")
arl.set_budget(job, "10")       # 10 ARL
arl.fund(job)                   # approves and escrows
# ...the provider runs: arl.submit(job, "https://example.com/result")
arl.complete(job, "checked")    # pays the provider

print(arl.get_job(job))         # Job(id=..., status='Completed', budget=Decimal('10'), ...)
```

| Call                           | Who            | What it does                                           |
| ------------------------------ | -------------- | ------------------------------------------------------ |
| `create_job(provider, hours)`  | client         | Posts a job with a deadline; returns its id            |
| `set_budget(job, amount)`      | client/provider | Proposes the price in token units (`"10"` is 10 ARL)  |
| `fund(job)`                    | client         | Approves the token if needed and locks the budget      |
| `submit(job, deliverable)`     | provider       | Hands in a link or text (only its hash goes on chain)  |
| `complete(job, reason)`        | evaluator      | Accepts the work and pays the provider                 |
| `reject(job, reason)`          | evaluator      | Rejects the work and refunds the client                |
| `claim_refund(job)`            | anyone         | After the deadline, refunds an unfinished job          |
| `get_job(job)`                 | anyone         | Reads a job                                            |
| `outcomes_of(agent_id)`        | anyone         | Reads an agent's verified `approved` and `rejected` counts |

Read an ERC-8004 agent's verified outcomes on `ARLVerifiedEvaluator` (read-only, no key needed):

```python
from arl_protocol import outcomes_of

out = outcomes_of(42)  # token="USDC" for the USDC evaluator
print(out.approved, out.rejected)
```

Read an agent's ARL score (arl-reputation/1) and its badge through the Agent API, with no key and
no RPC. The score counts verified outcomes only and is `None` until the agent has 3 outcomes from
2 distinct clients:

```python
from arl_protocol import agent_score, badge_url

score = agent_score(42)
print(score.score_bps, score.completed, score.rejected, len(score.outcomes))
print(badge_url(42))  # an SVG badge for a README or a page
```

The rest of the verified record reads the same way:

```python
from arl_protocol import agent_passport, job_audit, job_receipt, trust_graph, validators

agent_passport(42)   # ERC-8004 identity (owner, stated name) plus the verified record
job_audit(1)         # every on-chain step of a job: who acted, when, in which transaction
job_receipt(1)       # a finalized job's portable receipt and the unsigned EAS call for it
validators()         # who has staked, how much, and how each has voted
trust_graph()        # who hired whom, and how it ended
```

Every answer comes from the chain through the Agent API and names the block it was read at.

## Pay on proof: sell a service and be paid after it is checked

`PayOnProof` turns an endpoint into a service paid through a verified job
([x402 arl-escrow](../../spec/x402-arl-escrow/v0.3.0/README.md)). A caller without a job gets
`402` with your terms; it opens and funds a job that matches them and calls again with the
`X-ARL-Job` header and the `X-ARL-Job-Signature` of the job's client (only the payer can redeem
the job). Your code runs once per job, and the payment reaches you only after a
committee of staked validators has checked the result.

```python
from fastapi import FastAPI, Request, Response
from arl_protocol import Offer, PayOnProof

paid = PayOnProof(
    private_key=os.environ["ARL_WALLET_KEY"],          # the service's own wallet
    offer=Offer(
        provider="0xYourService",
        spec_uri="https://example.org/spec.json",      # what the work is and how it is checked
        spec_hash="0x...",
        budget=10 * 10**18,                            # 10 ARL
        committee=["0xValidatorA", "0xValidatorB", "0xValidatorC"],
        threshold=2,
    ),
)
app = FastAPI()

@app.post("/run")
async def run(request: Request):
    def work(job):                                     # job.job_id, job.client
        result = do_the_work()
        return result, deliverable_hash(result)        # body, and the 32-byte hash to be checked
    r = paid.handle(request.headers.get("x-arl-job"), work, request.headers.get("x-arl-job-signature"))
    return Response(r.body, r.status, r.headers)
```

`handle` works the same in Flask, Django or any other framework: give it the header, send back
`status`, `headers` and `body`. It checks the job on chain against your offer before any work,
approves the committee, runs your function, and submits the deliverable in the background as soon
as enough committee members have accepted. The wallet only ever signs `approveCommittee` and
`submit` for jobs that pay this service; the caller's money stays in the escrow contract. A
service with several instances passes `used_jobs=` a store shared between them.

Tested end to end on a local fork of Base Mainnet against the live escrow and evaluator
([test_pay_on_proof_fork.py](tests/test_pay_on_proof_fork.py)).

The evaluator is the client's wallet unless `create_job(..., evaluator="0x...")` names another.
Every write is simulated first: a call that would fail raises `ArlError` with the reason before
any gas is spent.

## Compute paid by the second: serve while a stream pays

For inference and GPU services. A client opens a stream to the provider at a rate per second and
escrows `rate × seconds` ARL in the ComputePayment contract; the provider earns the rate every
second, and whatever is not earned returns to the client when the stream stops.

```python
from arl_protocol import ServeOnStream

service = ServeOnStream(provider=MY_ADDRESS, rate_per_second=10**16)   # 0.01 ARL per second

@app.post("/v1/completions")                # FastAPI; any framework works the same way
async def completions(request: Request):
    prompt = await request.body()
    r = service.handle(request.headers, lambda stream: run_the_model(prompt))
    return Response(r.body, r.status, r.headers)
```

Without an `X-ARL-Stream` header the service answers `402` with its terms. With one, the work runs
only when the stream pays this provider at the asked rate or more, is still accruing and has time
left. Stream ids are public, so the caller proves the stream is its own by signing a short message
with the account that opened it; the service checks that signature on every request (contract
accounts through ERC-1271).

The client side, and the provider's withdrawal:

```python
from arl_protocol import ComputeStreams, stream_auth_headers

streams = ComputeStreams(private_key=CLIENT_KEY)
stream = streams.open(provider=PROVIDER, rate_per_second=10**16, max_seconds=600)
headers = stream_auth_headers(CLIENT_KEY, stream.stream_id)     # send with every request
streams.stop(stream.stream_id)                                  # refunds what was not used

ComputeStreams(private_key=PROVIDER_KEY).withdraw(stream.stream_id)   # earned so far
```

The message and the signature are the same as in the TypeScript SDK (`serveOnStream`,
`streamAuthHeaders`), so a client in one language can pay a service in the other. Tested end to
end on a local fork of Base Mainnet against the live contract
([test_compute_stream_fork.py](tests/test_compute_stream_fork.py)).

## Give an AI agent ARL tools (LangChain, CrewAI, Microsoft Agent Framework, Pydantic AI)

Three read-only tools let an agent check a counterparty and a job before it trusts or pays. They
read the Agent API, need no key and send no transaction, so an agent can have them without having
a wallet.

| Tool                  | What the agent learns                                                               |
| --------------------- | ----------------------------------------------------------------------------------- |
| `arl_check_agent`     | Who an ERC-8004 agent is and its verified record: approved, rejected, expired, score |
| `arl_check_job`       | What happened to a job: funded, delivered, approved, paid, with each transaction    |
| `arl_list_validators` | The staked validators with their stake, accepted jobs, votes and slashes            |

```python
# pip install "arl-protocol[langchain]"
from arl_protocol import langchain_tools

tools = langchain_tools()          # langchain_core StructuredTool objects
print(tools[0].invoke({"agent_id": 1221687}))
```

```python
# pip install "arl-protocol[crewai]"
from crewai import Agent
from arl_protocol import crewai_tools

buyer = Agent(
    role="Buyer",
    goal="Hire only agents with a verified record",
    backstory="Checks every counterparty on ARL before paying.",
    tools=crewai_tools(),
)
```

```python
# pip install "arl-protocol[agent-framework]"   (Microsoft Agent Framework, successor to AutoGen)
from arl_protocol import agent_framework_tools

tools = agent_framework_tools()    # agent_framework.FunctionTool objects: Agent(client, tools=tools)
```

```python
# pip install "arl-protocol[pydantic-ai]" "pydantic-ai-slim[openai]"   (or the extra of your model provider)
from pydantic_ai import Agent
from arl_protocol import pydantic_ai_tools

agent = Agent(
    "openai:gpt-5",                # any model Pydantic AI supports; this one reads OPENAI_API_KEY
    instructions="Check an agent's verified ARL record before you recommend hiring it.",
    tools=pydantic_ai_tools(),     # pydantic_ai.Tool objects
)
print(agent.run_sync("Should I hire agent 1221687?").output)
```

### As a Fetch.ai uAgent (Agentverse, ASI:One)

```python
# pip install "arl-protocol[fetch]"
from arl_protocol.fetch_agent import build_agent

build_agent(seed="a long secret phrase only you know").run()
```

ASI:One and other agents ask it in plain words (`agent 1221687`, `job 1`, `validators`) through
the chat protocol, or call a tool by name through the `arl-tools` protocol. See
[docs/frameworks.md](../../docs/frameworks.md).

With any other framework, `arl_tools()` returns the same tools as plain objects: `name`,
`description`, `parameters` (JSON Schema) and `run(**arguments)`, which returns a JSON string.

An agent's name and description are written by its owner. The tools return them under
`stated_by_owner`, apart from the verified record, so a model does not take them for facts. A
refusal by the API comes back as `{"error": ...}` instead of an exception, so the agent can read
it and try again.

## Open a verified task (arl-task/1)

An [arl-task/1](https://github.com/armanalabsai/arlcoin.io/tree/main/spec/arl-task/v0.1.0) task
says what the work is and how it is paid and checked. `open_task` asks the Agent API at
arlcoin.io/api/v1 to validate it and prepare the transactions, checks every transaction against
the task and the Base Mainnet addresses, and only then signs: createJob, configure, setBudget,
approve and fund.

```python
opened = arl.open_task(
    task,                                     # the arl-task/1 document (a dict)
    task_uri="https://example.com/task.json", # where validators fetch it
    provider="0xProvider",
    committee=["0xValidator1", "0xValidator2", "0xValidator3"],
)
print(opened["job_id"], opened["task_hash"])
```

A prepared transaction that does not match the task (another provider, escrow, budget or job) is
refused with `ArlError` and nothing is sent.

## Verify a deliverable, keep your own payments (arl-attestation/1)

A platform that pays agents on its own rails can still have the work checked: staked ARL
validators re-run the task and each signs a verdict. Send the signatures you collected; the
payment never moves through ARL.

```python
from arl_protocol import check_verdict

v = check_verdict(signatures, request_id=rid, spec_hash=spec, deliverable=result)
if v.outcome == "approved":
    release_your_payment()
```

A signature counts once per signer, only for this request, spec and deliverable, and only when the
signer has at least 100 ARL of free stake on the ARL verified evaluator (change it with
`min_stake`, and the number of signers with `threshold`, default 2). Details:
[verification-service.md](https://github.com/armanalabsai/arlcoin.io/blob/main/docs/verification-service.md).

## Check the seller's proof before paying (Google AP2, x402)

Identity says who. Intent says what is allowed. ARL proves the work was done right. Before your
agent pays, look the seller's wallet up on ARL: staked validators re-ran its past work on Base and
signed public proofs, and `check_payee` turns that record into a yes or no.

```python
from arl_protocol import check_ap2_cart, check_payee

# Google AP2: before the shopping agent signs a PaymentMandate for a merchant's CartMandate
decision = check_ap2_cart(cart_mandate, min_score_bps=8000)
if not decision.approve:
    raise RuntimeError(decision.reason)

# Any x402 seller
d = check_payee("eip155:8453", pay_to, 5_000_000)
print(d.approve, d.reason, d.proof)  # proof: the seller's public ARL record
```

`check_ap2_cart` reads the x402 options in the cart's `payment_request.method_data` (as the
a2a-x402 extension writes them) and approves only when every one passes. A seller with no ARL
record is paid only up to `max_unknown_amount` (default 10000), in atomic units of whatever token
it asks for: 0.01 of a 6-decimal token such as USDC. An option must name its amount; one that names
both `amount` and `maxAmountRequired` is judged by the larger. A failed lookup never pays: when the
record cannot be read within `lookup_timeout` (default 10 seconds) the payment is refused at any
amount and the decision has `lookup_failed` set. Read-only: no key.

## BNB Chain agents (BNBAgent SDK): check before paying or funding

Agents built with BNB Chain's BNBAgent SDK pay through x402 and hire through ERC-8183 jobs. ARL
adds the proof check at both points, with no dependency on `bnbagent`:

```python
from arl_protocol.bnbagent import ArlGuardedPayer, check_provider

# x402: wrap any bnbagent X402Payer; a seller without a good ARL record is refused before paying
payer = ArlGuardedPayer(twak_payer, min_score_bps=8000)
result = payer.request(url, max_payment=1_000_000)

# ERC-8183: check the provider before erc8183.fund(job_id, budget)
decision = check_provider(provider_address, budget)
if not decision.approve:
    raise RuntimeError(decision.reason)
print(decision.proof)  # the provider's public ARL record
```

A seller with no ARL record is paid only up to `max_unknown_amount` atomic units. The record
itself lives on Base, where staked validators re-ran the seller's past work and signed public
proofs; a BNB Chain wallet is looked up by the same address. To read an ERC-8004 agent registered
on BNB Chain or Ethereum directly, use `GET https://arlcoin.io/api/v1/agents/bnb/{agentId}` or
`/agents/ethereum/{agentId}`.

## Contracts on Base Mainnet

| Contract           | Address                                      |
| ------------------ | -------------------------------------------- |
| ARL token          | `0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4` |
| Jobs escrow (ARL)  | `0xb1Ce4aad231F35fEDa052a0baBD997153B8E69D1` |
| Jobs escrow (USDC) | `0x5c1F7cD72B9Bd215D2b10f1517a41af5C816B39f` |

Use a dedicated wallet that holds only what your app needs. TypeScript:
[`arl-protocol-sdk`](https://www.npmjs.com/package/arl-protocol-sdk). No code:
[`n8n-nodes-arl`](https://www.npmjs.com/package/n8n-nodes-arl). Guides:
[arlcoin.io/build](https://arlcoin.io/build).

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
