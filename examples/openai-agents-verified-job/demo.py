"""Run the fake-backed workflow offline, or opt into a live model and ARL wallet."""

from __future__ import annotations

import argparse
import os
from typing import Any

from agents import Runner

from adapter import SdkArlClient
from agent import build_agent
from fake_client import FakeArlClient
from workflow import VerifiedJobWorkflow


def run_demo() -> dict[str, Any]:
    fake = FakeArlClient(
        statuses=["Open", "Open", "Funded"]
    )
    fake.verdicts.extend(["Submitted", "Completed"])
    workflow = VerifiedJobWorkflow(fake, poll_interval_seconds=0, sleep_fn=lambda _: None)
    agent = build_agent(workflow)
    print(f"OpenAI Agent ready: {agent.name}")
    print("Tools: " + ", ".join(tool.name for tool in agent.tools))
    result = workflow.run(
        provider_agent_id=42,
        description="Summarize three sample reports",
        budget="1",
        deliverable="The reports agree on the stated trend.",
        hours=24,
        max_attempts=3,
    )
    for call in fake.calls:
        print(f"step: {call[0]}")
    print(f"verdict: {result['verdict']}")
    print(f"final outcome: {result['final_outcome']}")
    print(f"receipt: {result['receipt']}")
    return result


def run_live() -> str:
    required = (
        "OPENAI_API_KEY",
        "ARL_WALLET_KEY",
        "ARL_PROVIDER_AGENT_ID",
        "ARL_JOB_DESCRIPTION",
        "ARL_JOB_BUDGET",
        "ARL_JOB_DELIVERABLE",
    )
    missing = [name for name in required if not os.environ.get(name)]
    if missing:
        raise SystemExit("Missing live-mode environment variables: " + ", ".join(missing))

    client = SdkArlClient()
    workflow = VerifiedJobWorkflow(client)
    agent = build_agent(workflow)
    prompt = (
        f"Read the provider record for agent {os.environ['ARL_PROVIDER_AGENT_ID']}. "
        "Then open and fund one ARL job using the following terms, submit the deliverable, "
        "wait for a bounded committee verdict, read its portable receipt, and report the result. "
        f"Description: {os.environ['ARL_JOB_DESCRIPTION']} "
        f"Budget in ARL: {os.environ['ARL_JOB_BUDGET']} "
        f"Deliverable: {os.environ['ARL_JOB_DELIVERABLE']} "
        f"Hours: {os.environ.get('ARL_JOB_HOURS', '24')}"
    )
    result = Runner.run_sync(agent, prompt, max_turns=10)
    print(result.final_output)
    return result.final_output


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--live",
        action="store_true",
        help="use OpenAI and the wallet from environment variables; this can spend ARL",
    )
    args = parser.parse_args()
    if args.live:
        run_live()
    else:
        run_demo()


if __name__ == "__main__":
    main()
