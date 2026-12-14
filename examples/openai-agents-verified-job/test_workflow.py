"""Offline tests for the OpenAI Agents SDK example."""

from __future__ import annotations

from agents import Agent, FunctionTool

from agent import build_agent
from fake_client import FakeArlClient
from workflow import VerifiedJobWorkflow


def test_happy_path_opens_submits_waits_and_reads_receipt():
    client = FakeArlClient(statuses=["Open", "Open", "Funded"])
    client.verdicts.extend(["Submitted", "Completed"])
    workflow = VerifiedJobWorkflow(client, poll_interval_seconds=0, sleep_fn=lambda _: None)

    result = workflow.run(
        provider_agent_id=42,
        description="Check the sample report",
        budget="2",
        deliverable="The sample report is complete.",
        max_attempts=3,
    )

    names = [call[0] for call in client.calls]
    assert names.index("create_job") < names.index("set_budget") < names.index("fund")
    assert names.index("fund") < names.index("submit") < names.index("read_verdict")
    assert names.index("read_verdict") < names.index("read_signed_proof")
    assert result["verdict"] == "approved"
    assert result["final_outcome"] == "approved"
    assert result["receipt"] == client.receipt


def test_rejected_verdict_reads_proof_and_reports_rejection():
    client = FakeArlClient(
        statuses=["Open", "Open", "Funded"],
        receipt={"receipt": {"outcome": "rejected", "voteHash": "0xreject"}},
    )
    client.verdicts.append("Rejected")
    workflow = VerifiedJobWorkflow(client, poll_interval_seconds=0, sleep_fn=lambda _: None)

    result = workflow.run(
        provider_agent_id=42,
        description="Check rejected output",
        budget="2",
        deliverable="An incorrect answer.",
        max_attempts=2,
    )

    assert result["verdict"] == "rejected"
    assert result["receipt"] == client.receipt
    assert sum(call[0] == "read_signed_proof" for call in client.calls) == 1


def test_timeout_stops_at_attempt_bound_without_reading_proof():
    client = FakeArlClient(
        statuses=["Open", "Open", "Funded"]
    )
    client.verdicts.extend(["Submitted", "Submitted", "Submitted"])
    workflow = VerifiedJobWorkflow(client, poll_interval_seconds=0, sleep_fn=lambda _: None)

    result = workflow.run(
        provider_agent_id=42,
        description="Check pending output",
        budget="1",
        deliverable="Pending result",
        max_attempts=3,
    )

    assert result["verdict"] == "timeout"
    assert result["attempts"] == 3
    assert not any(call[0] == "read_signed_proof" for call in client.calls)


def test_existing_funded_and_submitted_job_skips_fund_and_submit():
    client = FakeArlClient(statuses=["Funded", "Submitted"])
    client.jobs[900] = {
        "job_id": 900,
        "status": "Funded",
        "budget": "1",
        "provider": client.provider_address,
        "expires_at": 0,
    }
    workflow = VerifiedJobWorkflow(client, sleep_fn=lambda _: None)

    opened = workflow.open_and_fund_job("Already funded", "1", job_id=900)
    submitted = workflow.submit_work(900, "Already submitted")

    assert opened["created"] is False
    assert opened["funded"] is True
    assert submitted["skipped"] is True
    assert client.create_calls == 0
    assert client.fund_calls == 0
    assert client.submit_calls == 0


def test_proof_and_provider_record_reads_return_fake_signed_data():
    record = {"registered": True, "outcomes": [{"outcome": "completed"}]}
    proof = {"receipt": {"voteHash": "0x1234", "outcome": "completed"}}
    client = FakeArlClient(provider_record=record, receipt=proof)
    client.jobs[701] = {
        "job_id": 701,
        "status": "Completed",
        "budget": "1",
        "provider": client.provider_address,
        "expires_at": 0,
    }
    workflow = VerifiedJobWorkflow(client)

    assert workflow.read_provider_record(42) == record
    assert workflow.read_signed_proof(701) == proof


def test_agent_uses_real_sdk_agent_and_function_tool_objects_without_running_model():
    agent = build_agent(VerifiedJobWorkflow(FakeArlClient(), sleep_fn=lambda _: None))

    assert isinstance(agent, Agent)
    assert all(isinstance(tool, FunctionTool) for tool in agent.tools)
    assert {tool.name for tool in agent.tools} == {
        "read_provider_record",
        "open_and_fund_job",
        "submit_work",
        "wait_for_verdict",
        "read_job_receipt",
    }


def test_offline_demo_runs_without_openai_or_arl_keys(capsys, monkeypatch):
    from demo import run_demo

    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("ARL_WALLET_KEY", raising=False)
    result = run_demo()

    assert result["final_outcome"] == "approved"
    assert "final outcome: approved" in capsys.readouterr().out
