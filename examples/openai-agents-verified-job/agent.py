"""OpenAI Agents SDK interface and function tools for the ARL job workflow."""

from __future__ import annotations

import json

from agents import Agent, function_tool

from workflow import VerifiedJobWorkflow


def build_agent(workflow: VerifiedJobWorkflow) -> Agent:
    """Create an OpenAI Agent whose function tools call the supplied ARL workflow."""

    @function_tool
    def read_provider_record(agent_id: int) -> str:
        """Read an agent's ARL verified record by its agent id."""
        return json.dumps(workflow.read_provider_record(agent_id), sort_keys=True)

    @function_tool
    def open_and_fund_job(
        description: str,
        budget: str,
        hours: float = 24,
        job_id: int | None = None,
    ) -> str:
        """Open a job for this wallet and fund it once, or resume a known job id."""
        return json.dumps(
            workflow.open_and_fund_job(description, budget, hours, job_id),
            sort_keys=True,
        )

    @function_tool
    def submit_work(job_id: int, deliverable: str) -> str:
        """Submit the deliverable once for a funded job."""
        return json.dumps(workflow.submit_work(job_id, deliverable), sort_keys=True)

    @function_tool
    def wait_for_verdict(job_id: int, max_attempts: int = 5) -> str:
        """Poll the committee verdict for a bounded number of attempts."""
        return json.dumps(
            workflow.wait_for_verdict(job_id, max_attempts=max_attempts),
            sort_keys=True,
        )

    @function_tool
    def read_job_receipt(job_id: int) -> str:
        """Read the finalized portable job receipt through the ARL Agent API."""
        return json.dumps(workflow.read_signed_proof(job_id), sort_keys=True)

    return Agent(
        name="ARL Verified Job Agent",
        instructions=(
            "Open and fund a job for the configured provider wallet, submit the requested work, "
            "wait for the ARL committee verdict, and read the portable receipt when the job "
            "is finalized. Use the tools in that order. Report the job id, verdict, and receipt "
            "clearly. Never claim a pending job has passed."
        ),
        tools=[
            read_provider_record,
            open_and_fund_job,
            submit_work,
            wait_for_verdict,
            read_job_receipt,
        ],
    )
