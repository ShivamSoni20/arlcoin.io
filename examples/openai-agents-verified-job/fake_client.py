"""Deterministic ARL fake for the offline demo and tests."""

from __future__ import annotations

from collections import deque
from typing import Any


class FakeArlClient:
    def __init__(
        self,
        *,
        statuses: list[str] | None = None,
        provider_record: dict[str, Any] | None = None,
        receipt: dict[str, Any] | None = None,
    ) -> None:
        self.provider_address = "0x1111111111111111111111111111111111111111"
        self.statuses = deque(statuses or [])
        self.provider_record = provider_record or {
            "registered": True,
            "owner": self.provider_address,
            "block": "123456",
            "outcomes": [{"job": "ARL:4", "outcome": "completed"}],
            "score_bps": 9100,
        }
        self.receipt = receipt or {
            "receipt": {
                "jobId": "701",
                "outcome": "completed",
                "voteHash": "0x" + "ab" * 32,
            },
            "attest": {"unsigned": True},
            "schemaUid": "0x" + "cd" * 32,
            "block": "123456",
        }
        self.calls: list[tuple[Any, ...]] = []
        self.jobs: dict[int, dict[str, Any]] = {}
        self.next_job_id = 701
        self.create_calls = 0
        self.fund_calls = 0
        self.submit_calls = 0
        self.verdicts = deque()

    def read_provider_record(self, agent_id: int) -> dict[str, Any]:
        self.calls.append(("read_provider_record", agent_id))
        return self.provider_record

    def create_job(self, description: str, hours: float) -> int:
        self.calls.append(("create_job", description, hours))
        self.create_calls += 1
        job_id = self.next_job_id
        self.next_job_id += 1
        self.jobs[job_id] = {
            "job_id": job_id,
            "status": "Open",
            "budget": "0",
            "provider": self.provider_address,
            "description": description,
            "expires_at": 0,
        }
        return job_id

    def get_job(self, job_id: int) -> dict[str, Any]:
        self.calls.append(("get_job", job_id))
        job = self.jobs.setdefault(
            job_id,
            {
                "job_id": job_id,
                "status": "Open",
                "budget": "0",
                "provider": self.provider_address,
                "expires_at": 0,
            },
        )
        if self.statuses:
            job["status"] = self.statuses.popleft()
        return dict(job)

    def set_budget(self, job_id: int, budget: str) -> None:
        self.calls.append(("set_budget", job_id, budget))
        self.jobs[job_id]["budget"] = budget

    def fund(self, job_id: int) -> None:
        self.calls.append(("fund", job_id))
        self.fund_calls += 1
        self.jobs[job_id]["status"] = "Funded"

    def submit(self, job_id: int, deliverable: str) -> None:
        self.calls.append(("submit", job_id, deliverable))
        self.submit_calls += 1
        self.jobs[job_id]["status"] = "Submitted"

    def read_signed_proof(self, job_id: int) -> dict[str, Any]:
        self.calls.append(("read_signed_proof", job_id))
        return self.receipt

    def read_verdict(self, job_id: int) -> dict[str, Any]:
        self.calls.append(("read_verdict", job_id))
        status = self.jobs.get(job_id, {}).get("status", "Submitted")
        if self.verdicts:
            status = self.verdicts.popleft()
        if status in {"Completed", "Rejected", "Expired"} and job_id in self.jobs:
            self.jobs[job_id]["status"] = status
        outcome = {"Completed": "approved", "Rejected": "rejected"}.get(status, "pending")
        return {"jobId": job_id, "status": status, "verdict": outcome}
