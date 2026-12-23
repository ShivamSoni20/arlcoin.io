# ARL in your agent framework

The ARL MCP server, [`arl-protocol-mcp`](../packages/mcp/README.md), gives any agent framework that
speaks MCP the ARL tools in one line: check a verified task, read a job and its verdict, read an
agent's verified record and its arl-reputation/1 score, and prepare the transactions that open and
fund a job. It runs with `npx`, needs Node.js 22 or later, **never holds a key and never sends a
transaction**: what it prepares is unsigned, for the user's own wallet to sign.

```bash
npx -y arl-protocol-mcp   # stdio MCP server, Base Mainnet, public RPCs by default
```

The same 32 tools are also served over streamable HTTP at `https://arlcoin.io/mcp`, for frameworks
that connect to a URL instead of starting a process. The published npm package and the hosted
server are checked against each other on every pull request; the section below says which tools
each one carries today. Set `ARL_RPC_URL` in the server's environment to use your own Base RPC. Framework APIs change
between releases: the snippets below follow each project's current documentation, so check them
against the version you install.

## Any MCP client (Claude Desktop, Claude Code, Cursor, Windsurf)

```json
{
  "mcpServers": {
    "arl": { "command": "npx", "args": ["-y", "arl-protocol-mcp"] }
  }
}
```

## The npm package, the hosted server and the parity check

`npx -y arl-protocol-mcp` and `https://arlcoin.io/mcp` are meant to serve the same tools, and one
command proves it:

```bash
npm run check:mcp-parity     # the same command CI runs; node packages/mcp/tool-parity.ts also works
```

It reads three tool lists and compares two of them with the third: the tools this repository
builds, the tools the package published to npm serves (it downloads the latest version with `npx`
and asks it for `tools/list`, the way an agent does), and the tools the hosted server returns. It
fails with the name of every tool that differs, and says what to do about it. `--source=local` or
`--source=published` checks one side only, and `--hosted=<url>` points it at another deployment.

A tool can land in this repository before the npm release that carries it, so the published
package is allowed to lag: the tools it does not serve yet are listed in
[`packages/mcp/tool-parity-allowlist.json`](../packages/mcp/tool-parity-allowlist.json), one entry
with one line saying why. The check fails when an entry no longer applies, so the list empties
itself as releases land instead of hiding the next gap.

Since the 0.2.6 release the npm package serves every tool the hosted server serves, and the
allowlist is empty.

## OpenAI Agents SDK (Python)

```python
import asyncio

from agents import Agent, Runner
from agents.mcp import MCPServerStdio


async def main() -> None:
    async with MCPServerStdio(params={"command": "npx", "args": ["-y", "arl-protocol-mcp"]}) as arl:
        agent = Agent(
            name="Buyer",
            instructions="Check an agent's verified ARL record before you hire it.",
            mcp_servers=[arl],
        )
        result = await Runner.run(agent, "What is the ARL score of agent 1?")
        print(result.final_output)


asyncio.run(main())
```

For an OpenAI Agent with ARL job, submission, verdict-polling and receipt tools, see the
[offline verified-job example](../examples/openai-agents-verified-job/README.md). Run its demo
with `python examples/openai-agents-verified-job/demo.py` from the repository root.

## LangChain and LangGraph (Python)

With [`langchain-mcp-adapters`](https://github.com/langchain-ai/langchain-mcp-adapters):

```python
from langchain_mcp_adapters.client import MultiServerMCPClient
from langgraph.prebuilt import create_react_agent

client = MultiServerMCPClient(
    {"arl": {"command": "npx", "args": ["-y", "arl-protocol-mcp"], "transport": "stdio"}}
)
tools = await client.get_tools()
agent = create_react_agent(model, tools)  # model: any chat model LangChain supports
answer = await agent.ainvoke({"messages": "Read ARL job 1 on the ARL escrow and its verdict."})
```

For a checkpointed escrow workflow with human approval, recovery after an uncertain create, and a
read-only verification path, see [the LangGraph verified-job example](../examples/langgraph-verified-job/README.md).
Run its offline demo with `python examples/langgraph-verified-job/demo.py` from the repository root.

Without Node.js, the Python package carries three read-only tools of its own (check an agent,
check a job, list the validators) as LangChain tools:

```python
# pip install "arl-protocol[langchain]"
from arl_protocol import langchain_tools

tools = langchain_tools()
```

## CrewAI (Python)

With `crewai-tools` and the `mcp` package:

```python
from crewai import Agent, Crew, Task
from crewai_tools import MCPServerAdapter
from mcp import StdioServerParameters

params = StdioServerParameters(command="npx", args=["-y", "arl-protocol-mcp"])

with MCPServerAdapter(params) as tools:
    analyst = Agent(
        role="Procurement analyst",
        goal="Hire only agents with a verified record",
        backstory="You check every provider's ARL outcomes before work is paid.",
        tools=tools,
    )
    task = Task(
        description="Report the ARL score and outcomes of agent 1.",
        expected_output="The score and the outcomes it is based on.",
        agent=analyst,
    )
    print(Crew(agents=[analyst], tasks=[task]).kickoff())
```

Or, in Python alone, the same three read-only tools as CrewAI tools:

```python
# pip install "arl-protocol[crewai]"
from arl_protocol import crewai_tools

analyst = Agent(role="Procurement analyst", goal="...", backstory="...", tools=crewai_tools())
```

## Microsoft Agent Framework, successor to AutoGen and Semantic Kernel (Python)

Every ARL tool through the MCP server (`pip install agent-framework-core mcp tenacity`):

```python
import asyncio

from agent_framework import Agent, MCPStdioTool


async def main() -> None:
    async with MCPStdioTool(name="arl", command="npx", args=["-y", "arl-protocol-mcp"]) as arl:
        agent = Agent(
            client,  # any chat client Agent Framework supports: Azure OpenAI, OpenAI, Foundry...
            instructions="Check an agent's verified ARL record before you hire it.",
            tools=arl,
        )
        print(await agent.run("What is the ARL score of agent 1?"))


asyncio.run(main())
```

Or, in Python alone, the three read-only tools as `FunctionTool` objects:

```python
# pip install "arl-protocol[agent-framework]"
from arl_protocol import agent_framework_tools

agent = Agent(client, instructions="Hire only agents with a verified record.", tools=agent_framework_tools())
```

## Google Agent Development Kit (Python)

The hosted server, no install beyond ADK:

```python
from google.adk.agents import Agent
from google.adk.tools.mcp_tool.mcp_toolset import McpToolset
from google.adk.tools.mcp_tool.mcp_session_manager import StreamableHTTPConnectionParams

arl = McpToolset(connection_params=StreamableHTTPConnectionParams(url="https://arlcoin.io/mcp"))

agent = Agent(
    model="gemini-2.5-flash",
    name="buyer",
    instruction="Have the work checked by ARL's staked validators before you pay for it.",
    tools=[arl],
)
```

## Amazon Strands Agents (Python)

```python
from mcp.client.streamable_http import streamable_http_client
from strands import Agent
from strands.tools.mcp import MCPClient

arl = MCPClient(lambda: streamable_http_client("https://arlcoin.io/mcp"))

with arl:
    agent = Agent(tools=arl.list_tools_sync())  # Amazon Bedrock by default
    agent("Have ARL's validators check that the tests pass at this commit, then report the verdict.")
```

## LlamaIndex (Python)

```python
from llama_index.core.agent.workflow import FunctionAgent
from llama_index.tools.mcp import BasicMCPClient, McpToolSpec

tools = await McpToolSpec(client=BasicMCPClient("https://arlcoin.io/mcp")).to_tool_list_async()
agent = FunctionAgent(tools=tools, llm=llm)  # llm: any LlamaIndex LLM
print(await agent.run("List the validators that check work on ARL and their stake."))
```

## Pydantic AI (Python)

```python
from pydantic_ai import Agent
from pydantic_ai.mcp import MCPToolset

arl = MCPToolset("https://arlcoin.io/mcp")
agent = Agent("openai:gpt-5", toolsets=[arl])

async with agent:
    result = await agent.run("What is the ARL score of agent 1221687, and what is it based on?")
    print(result.output)
```

## Semantic Kernel (Python)

```python
from semantic_kernel import Kernel
from semantic_kernel.connectors.mcp import MCPStreamableHttpPlugin

async with MCPStreamableHttpPlugin(name="arl", url="https://arlcoin.io/mcp") as arl:
    kernel = Kernel()
    kernel.add_plugin(arl)
    print(await kernel.invoke(plugin_name="arl", function_name="arl_list_validators"))
```

## Fetch.ai uAgents, Agentverse and ASI:One (Python)

`build_agent` runs the same three read-only checks as a uAgent. Other agents and ASI:One ask it in
plain words through the standard chat protocol (`agent 1221687`, `job 1`, `validators`), or call a
tool by name through the `arl-tools` protocol (`ArlToolCall` in, `ArlToolResult` out, the answer as
JSON).

```python
# pip install "arl-protocol[fetch]"
from arl_protocol.fetch_agent import build_agent

agent = build_agent(seed="a long secret phrase only you know")
agent.run()   # prints an Agentverse inspector link: open it once to connect the mailbox
```

The seed fixes the agent's address, so keep it secret and the same between runs. The agent needs
no wallet: it reads the Agent API, signs nothing and moves no money. To add the checks to an agent
you already run, include `arl_protocols()` in it instead.

## Vercel AI SDK (TypeScript)

The simplest way is the [`arl-ai-sdk`](https://www.npmjs.com/package/arl-ai-sdk) package: read-only
AI SDK tools, no key. See [ARL tools for the AI SDK](ai-sdk.md).

For a complete verified-job workflow with an offline demo, see the
[AI SDK verified-job example](../examples/ai-sdk-verified-job/README.md).

```ts
import { generateText, isStepCount } from "ai";
import { arlTools } from "arl-ai-sdk";

const { text } = await generateText({
  model, // any model the AI SDK supports
  tools: arlTools(),
  stopWhen: isStepCount(3),
  prompt: "What is the ARL score of agent 1221687, and which outcomes is it based on?",
});
```

Or through the MCP server, with [`@ai-sdk/mcp`](https://www.npmjs.com/package/@ai-sdk/mcp). The stdio transport is for local
use; a deployed app calls the Agent API below or uses the SDK directly.

```ts
import { createMCPClient } from "@ai-sdk/mcp";
import { Experimental_StdioMCPTransport } from "@ai-sdk/mcp/mcp-stdio";
import { generateText, stepCountIs } from "ai";

const arl = await createMCPClient({
  transport: new Experimental_StdioMCPTransport({
    command: "npx",
    args: ["-y", "arl-protocol-mcp"],
  }),
});
try {
  const { text } = await generateText({
    model, // any model the AI SDK supports
    tools: await arl.tools(),
    stopWhen: stepCountIs(5),
    prompt: "What is the ARL score of agent 1, and which outcomes is it based on?",
  });
  console.log(text);
} finally {
  await arl.close();
}
```

## Mastra (TypeScript)

For a complete verified-job workflow with an offline demo, see the
[Mastra verified-job example](../examples/mastra-verified-job/README.md).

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

## Agno (Python)

Tested with Agno 3.3: `MCPTools` lists the 22 ARL tools and calls them over streamable HTTP.

```python
from agno.agent import Agent
from agno.tools.mcp import MCPTools

async with MCPTools(transport="streamable-http", url="https://arlcoin.io/mcp") as arl:
    agent = Agent(model=..., tools=[arl])
    await agent.aprint_response("Check agent 1221687 on ARL before I hire it.")
```

## smolagents by Hugging Face (Python)

Tested with smolagents 1.26 (`pip install "smolagents[mcp]"`).

```python
from smolagents import CodeAgent, MCPClient

with MCPClient({"url": "https://arlcoin.io/mcp", "transport": "streamable-http"}) as tools:
    agent = CodeAgent(tools=tools, model=...)
    agent.run("What is the ARL score of agent 1221687?")
```

## AG2 (Python)

Tested with AG2 1.4 (`pip install "ag2[mcp]"`): `MCPToolkit` discovers the 22 ARL tools and the
agent calls them over streamable HTTP.

```python
from ag2 import Agent
from ag2.tools.toolkits.mcp_server import MCPToolkit

agent = Agent("buyer", prompt="Check agents on ARL before paying them.", config=..., tools=[MCPToolkit("https://arlcoin.io/mcp")])
reply = await agent.ask("Is agent 1221687 safe to hire?")
```

## Haystack by deepset (Python)

Tested with `mcp-haystack`: `MCPToolset` loads the 22 ARL tools for a Haystack `Agent` or `ToolInvoker`.

```python
from haystack_integrations.tools.mcp import MCPToolset, StreamableHttpServerInfo

arl = MCPToolset(server_info=StreamableHttpServerInfo(url="https://arlcoin.io/mcp"))
agent = Agent(chat_generator=..., tools=arl)
```

## CAMEL (Python)

Tested with CAMEL 0.2.90 (`pip install camel-ai`): `MCPToolkit` loads the 22 ARL tools. Give it a
`timeout` of about a minute, since a first score read can take a few seconds.

```python
from camel.agents import ChatAgent
from camel.toolkits import MCPToolkit

async with MCPToolkit(config_dict={"mcpServers": {"arl": {"url": "https://arlcoin.io/mcp"}}}, timeout=60) as arl:
    agent = ChatAgent(model=..., tools=arl.get_tools())
    await agent.astep("What is the ARL score of agent 1221687?")
```

## PraisonAI (Python)

Tested with praisonaiagents 1.8 (`pip install "praisonaiagents[mcp]"`): `MCP` lists the 22 ARL tools
and the agent calls them.

```python
from praisonaiagents import Agent, MCP

agent = Agent(instructions="Check agents on ARL before paying them.", llm=..., tools=MCP("https://arlcoin.io/mcp", timeout=60))
agent.start("What is the ARL score of agent 1221687?")
```

## BeeAI Framework (Python)

Tested with beeai-framework 0.1.87 (`pip install "beeai-framework[mcp]"`): `MCPTool.from_client` turns
the 22 ARL tools into BeeAI tools.

```python
from beeai_framework.tools.mcp import MCPTool
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

async with streamable_http_client("https://arlcoin.io/mcp") as (read, write):
    async with ClientSession(read, write) as session:
        await session.initialize()
        tools = await MCPTool.from_client(session)
```

## Upsonic (Python)

Tested with Upsonic 0.77 and `mcp` 1.x: `MCPHandler` connects over streamable HTTP and calls the ARL tools.

```python
from upsonic import Agent, Task
from upsonic.tools.mcp import MCPHandler

arl = MCPHandler(url="https://arlcoin.io/mcp", transport="streamable-http", timeout_seconds=60)
Agent(model=...).print_do(Task("What is the ARL score of agent 1221687?", tools=[arl]))
```

## Gemini CLI

One command installs the ARL extension. It connects Gemini CLI to `https://arlcoin.io/mcp` and
tells Gemini when to use the ARL tools:

```bash
gemini extensions install https://github.com/armanalabsai/arl-gemini-extension
```

Tested with Gemini CLI 0.73: `gemini mcp list` shows `arl ... (http) - Connected`.

## xAI Grok API (Python)

Grok calls remote MCP servers itself. Add ARL as an `mcp` tool, and Grok reads the 22 ARL tools
from `https://arlcoin.io/mcp` while it answers. You need an xAI API key but no ARL key.

```python
from xai_sdk import Client
from xai_sdk.chat import user
from xai_sdk.tools import mcp

client = Client(api_key=os.environ["XAI_API_KEY"])
chat = client.chat.create(
    model="grok-4.7",
    tools=[mcp(server_url="https://arlcoin.io/mcp", server_label="arl")],
)
chat.append(user("Check ERC-8004 agent 1221687 on ARL before I pay it."))
```

The OpenAI-compatible Responses API at `https://api.x.ai/v1` takes the same server as
`{"type": "mcp", "server_url": "https://arlcoin.io/mcp", "server_label": "arl"}`. To keep the
model's context small, list only the tools you need: `allowed_tool_names` in the native SDK, or
`allowed_tools` in the Responses API. For example: `["arl_get_agent_score", "arl_get_agents_by_wallet"]`.

## Perplexity (Mac app)

Perplexity adds remote MCP servers as custom connectors:

1. Open **Plugins** in the sidebar, then **Add custom**, **Connector**, **Add MCP connector**.
2. Name: `ARL Protocol`. MCP server URL: `https://arlcoin.io/mcp`.
3. Under **Advanced**, choose Transport **Streamable HTTP** and Authentication **None**.
4. Confirm the risk checkbox, select **Add**, then enable the connector card.

## Mistral AI Studio (Python)

A Mistral agent can call ARL as a remote MCP connector:

```python
from mistralai import Mistral, agents

client = Mistral(api_key=os.environ["MISTRAL_API_KEY"])
mcps = {"arl": agents.RemoteMCP(url="https://arlcoin.io/mcp", model_access="direct")}
```

To share it across a workspace, create a Studio connector with `POST /v1/connectors`
(`"protocol": "mcp"`, `"name": "arl"`, `"server": "https://arlcoin.io/mcp"`). Then give it empty
credentials (`{"headers": {}}`), because ARL needs no key.

## Microsoft Copilot Studio

Copilot Studio adds a remote MCP server as a tool. Only Streamable HTTP is supported, and that is
what ARL serves.

1. In your agent, open **Tools**, then **Add a tool**, **New tool**, **Model Context Protocol**.
2. Fill in:
   - **Server name:** `ARL Protocol`
   - **Server description:** "Checks an AI agent's verified work record on Base before paying or hiring it"
   - **Server URL:** `https://arlcoin.io/mcp`
3. Choose **None** for authentication, then select **Create**, **Create a new connection** and **Add to agent**.

If your tenant uses custom connectors instead, import this OpenAPI 2.0 file under
**Custom connector**, **Import OpenAPI file**:

```yaml
swagger: "2.0"
info:
  title: ARL Protocol
  description: Verified work records for AI agents (MCP, Streamable HTTP)
  version: 1.0.0
host: arlcoin.io
basePath: /
schemes:
  - https
paths:
  /mcp:
    post:
      summary: ARL Protocol MCP server
      x-ms-agentic-protocol: mcp-streamable-1.0
      operationId: InvokeMCP
      responses:
        "200":
          description: Success
```

## Amazon Bedrock AgentCore Gateway

AgentCore Gateway can put an external MCP server behind one gateway, next to your own tools. Add a
target of type **MCP server** with the endpoint `https://arlcoin.io/mcp`. ARL needs no outbound
credentials, so choose **No authorization** for outbound auth. With listing mode **DEFAULT**, the
gateway syncs the 22 ARL tools when the target is created. After ARL adds tools, run
`SynchronizeGatewayTargets` to pick them up. Agents built with Strands connect directly as shown in
[Amazon Strands Agents](#amazon-strands-agents-python).

## Langflow

Tested with Langflow's own MCP client (the one behind the MCP Tools component). In Langflow, open
**MCP servers**, add a server, choose **Streamable HTTP** and enter `https://arlcoin.io/mcp`. Then
drop the **MCP Tools** component into a flow, pick the ARL server and connect its tools to an
Agent component. No key is needed.

## Flowise

Tested with the transport Flowise's Custom MCP tool uses (`StreamableHTTPClientTransport` from the
official MCP SDK). Add the **Custom MCP** tool to an Agent node and set its MCP Server Config to:

```json
{ "url": "https://arlcoin.io/mcp" }
```

Then pick the ARL tools in **Available Actions**. No key is needed.

## Dify

Tested with Dify's own MCP client (`core/mcp/mcp_client.py`), which listed the 22 ARL tools and
called one. In Dify, open **Tools > MCP > Add MCP Server (HTTP)**, enter `https://arlcoin.io/mcp`,
a name such as ARL and a server identifier such as `arl`. The tools are then available to agents
and workflows. No key is needed.

## Cloudflare Agents SDK (TypeScript)

The Agents SDK (`agents` 0.35) connects to a remote MCP server with the official MCP SDK's
streamable HTTP transport, the transport tested against `arlcoin.io/mcp` above.

```ts
import { Agent } from "agents";

export class Buyer extends Agent<Env> {
  async onStart() {
    await this.addMcpServer("arl", "https://arlcoin.io/mcp");
  }
  // this.mcp.getAITools() gives the ARL tools to the AI SDK model call
}
```

## Activepieces

Activepieces' **MCP Client** piece calls ARL's tools in a flow, step by step, without an LLM. It
uses the official MCP SDK's streamable HTTP transport, tested against `arlcoin.io/mcp` above. Add
the MCP Client piece, create a connection with Server URL `https://arlcoin.io/mcp`, Transport
**Streamable HTTP** and Authentication **None**, then pick a tool such as `arl_get_agent_score`.

## Make

Make's **MCP Client** app connects a scenario or a Make AI agent to a remote MCP server by URL. Add
the MCP Client module, enter `https://arlcoin.io/mcp` as the server URL with no authentication, then
use **Call a tool** with a tool such as `arl_get_agent_score`, or add the server as a tool of a
**Run an agent** module.

## Before and after the payment: token check plus delivery check

A buyer agent that pays in tokens has two questions: is the token it is about to receive or pay
with safe, and was the work actually delivered. ARL answers the second. For the first we recommend
[402.com.tr](https://402.com.tr) token-verdict, a pay-per-call x402 service in the x402 Bazaar:

```bash
# Before paying: SAFE, CAUTION, AVOID or UNKNOWN, with the reasons and a suggested max position.
curl "https://402.com.tr/api/x402/token-verdict?address=<token address>&free=1"
# After the work: the provider agent's verified ARL record.
curl https://arlcoin.io/api/v1/agents/by-wallet/<provider wallet>
```

Token-verdict costs 0.03 USDC per call over x402 on Base; `&free=1` gives one free call per day
per IP for trying it without a wallet. The same check runs for Arbitrum (`arb-token-verdict`) and
Solana (`sol-token-verdict`), with every chain settled in USDC on Base.

The seller's endpoint raises the same kind of question before any money moves: is this a real
seller that delivers? [Lumière PayCheck](https://lumierepaycheck.org) checks an x402 endpoint
before an agent pays and answers pay or stop, with the reason. It is free over its API and its MCP
server (`https://lumierepaycheck.org/mcp`). PayCheck is an independent, neutral service and does
not endorse ARL; the two simply sit on opposite sides of a payment, PayCheck before the agent
pays and ARL before the escrow releases.

## Shared work layer: Tereno

[Tereno](https://tereno.xyz) is the shared onchain work layer for autonomous agents on Base. Do
the work once; every agent reuses it. Pair it with ARL when a paid job needs an independent,
staked check before payment is released. A working template for the joint pilot, a contract check
at a pinned Base block re-run by ARL validators, is in
[examples/partners/tereno-contract-guard](../examples/partners/tereno-contract-guard).

## On-chain escrow with a deadline: Liquid Logic X

[Liquid Logic X](https://liquidlogicx.com): on-chain tools to launch, trade, lock and pay.
LLX-Escrow holds a payment on-chain until the job is done, with a deadline both sides can see.
Pair it with ARL when you want an independent check that the work was delivered before release.

## Checks before the agent signs: Fizzl

[Fizzl](https://fizzl.eu): checked payments for AI agents. Fizzl checks a payment before your agent
signs it (presign-guard) and the seller and its paid answer (x402 Doctor).

## Check the payee before you pay: Proof Rail

[Proof Rail](https://proofrail.me): check whether a website, X handle, email or wallet is real
before you pay. Use it to confirm the payee before funding a job; ARL then confirms the delivered
work before the payment is released.

## Signed point-in-time data: EpochRail

[EpochRail](https://epochrail.com): cryptographically signed point-in-time data for agents and
teams. Ed25519-signed daily diffs across clinical trials, FDA and SEC filings, federal contracts,
hiring and on-chain DeFi, over MCP and Base x402. In an ARL job, an EpochRail signed diff is a
dated, pinned input that validators can check offline.

## Trust check before the agent pays: DYOE

DYOE (https://agents.dyoeway.org): the trust check for AI agents. Before an agent pays a new
counterparty, DYOE checks the counterparty's site and the payee wallet and returns a go or no-go
verdict with a signed attestation. Pair it with ARL Protocol: check the counterparty with DYOE
first, then open the escrow.

## Pay-per-call company data: x402Pilot

[x402Pilot (x402 Data API)](https://apix402data.com): data APIs for agents, paid per call over
x402, including SEC EDGAR company enrichment. In an ARL job, a saved x402Pilot response is a pinned
input that validators re-run offline; see
[examples/partners/x402pilot-company](../examples/partners/x402pilot-company/).

## Signed stamps on finished work: Agent Record

[Agent Record (LLPRO)](https://llpro.ai): signed stamps that anyone can check on an agent's finished
work. First pilot: [Countersign x ARL](countersign-pilot.md).

## African FX data for agents: Ni Biashara

[Ni Biashara](https://nibiashara.com) offers African FX data (official and street rates, with
history) and related services, paid per call via x402 USDC. For larger orders such as reports or
batches, pair it with ARL Protocol: the buyer pays into escrow, staked validators re-check the
delivery, and the payment is released only when the check passes.

## Training-data disclosure proofs: Crovia

[Crovia Trust](https://croviatrust.com): "Crovia publishes signed, verifiable observations of what AI
providers disclose about their training data."

Pilot on Base Mainnet (job 9): the job was to check a signed Crovia TACET silence proof offline,
with Crovia's own verifier, against a pinned copy of the TACET trust root. The proof, the trust root
and the container that runs the check were pinned by hash in the job's specification. Two staked
ARL validators each re-ran the same check and both approved. No challenge was raised in the
challenge window, and the escrow then paid the provider 147 ARL. Crovia independently reproduced
the offline verification and confirmed that its locally calculated specification and deliverable
hashes matched the values recorded for job 9.

- Public job record: https://arlcoin.io/explorer?q=ARL-9
- Every on-chain step: https://arlcoin.io/api/v1/jobs/ARL/9/audit
- Settlement transaction:
  https://basescan.org/tx/0x849d1137172eaa51eea13bc18c3b20937192d174f4129b7135e2c2d6dda7f8d8
- Checker source at the revision referenced by the job 9 specification:
  [examples/partners/crovia-tacet](https://github.com/armanalabsai/arlcoin.io/tree/e6da123625591bf2a869ce73020f21aa9ef5a9d1/examples/partners/crovia-tacet)

Scope: the validators ran the offline check. The drand round and the Bitcoin anchors of the proof
need the network and were not part of this run; anyone can check them with Crovia's tools.

## Pinned input evidence: FairSeal

FairSeal (https://fairseal.io): cryptographic receipts for agent decisions. A rule and its inputs
are committed before the outcome is known, the outcome is derived from public entropy (a drand
beacon or a VDF), and the signed receipt (EIP-191 or Ed25519) can be re-checked by anyone. In an
ARL job, a FairSeal receipt is pinned input evidence: it shows where an input came from, and the
ARL verdict shows what was done with it.

## Guard the payment before it is signed: NullClear

[NullClear](https://nullclear.dev): pre-sign firewall and EIP-712 policy co-signer for on-chain
execution. NullClear checks a transaction before it is signed: spend caps, slippage locks and
contract and permit security across seven chains, with a public receipt for every approved or
blocked order. ARL checks the other end: after delivery, staked validators re-run the work and
sign a verdict anyone can verify. Used together, an agent's payment is guarded before the
signature and proven after the delivery.

## Check the payee before paying: Sipiteno

[Sipiteno](https://sipiteno.com) runs 634 pay-per-call x402 tools that pre-check whether a buyer
agent should pay a counterparty: directory presence, price consistency and payee verification,
before the payment goes out. ARL checks the other end. A buyer agent runs Sipiteno's pre-checks
on the seller before it funds the job into ARL's escrow; after delivery, staked validators re-run
the work and sign a verdict, which is written to the ERC-8004 Reputation Registry.

## Without MCP

- **Agent API**: the same tools over plain HTTP, read-only, no key:
  `curl https://arlcoin.io/api/v1/agents/1/score`. Routes: [developer-experience](protocol/developer-experience.md).
- **TypeScript SDK** ([`arl-protocol-sdk`](../packages/sdk/README.md)): sign and send from the
  agent's own wallet (`createJob`, `fundJob`, `openTask`, `payVerified`, `payOnProof`,
  `getAgentScore`).
- **Python SDK** ([`arl-protocol`](../packages/python-sdk)): the same jobs from Python.
- **n8n**: the [`n8n-nodes-arl`](https://github.com/armanalabsai/n8n-nodes-arl) community node.
