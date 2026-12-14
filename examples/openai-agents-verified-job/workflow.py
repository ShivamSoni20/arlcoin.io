"""Deterministic ARL job workflow used by function tools and the offline demo."""

from __future__ import annotations

import time
from decimal import Decimal
from typing import Any, Callable

from client import ArlClient

_FUNDED_OR_LATER = {"Funded", "Submitted", "Completed", "Rejected", "Expired"}
_SUBMITTED_OR_LATER = {"Submitted", "Completed", "Rejected", "Expired"}
_VERDICTS = {
    "Completed": "approved",
    "Rejected": "rejected",
    "Expired": "expired",
}


class VerifiedJobWorkflow:
    def __init__(
        self,
        client: ArlClient,
        *,
        poll_interval_seconds: float = 2.0,
        sleep_fn: Callable[[float], None] = time.sleep,
        clock_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        self.client = client
        self.poll_interval_seconds = poll_interval_seconds
        self.sleep_fn = sleep_fn
        self.clock_fn = clock_fn
        self.active_job_id: int | None = None

    def read_provider_record(self, agent_id: int) -> dict[str, Any]:
        return self.client.read_provider_record(agent_id)

    def open_and_fund_job(
        self,
        description: str,
        budget: str,
        hours: float = 24,
        job_id: int | None = None,
    ) -> dict[str, Any]:
        """Open a job if needed, then fund only after a fresh status read."""
        known_job_id = job_id or self.active_job_id
        created = known_job_id is None
        if created:
            known_job_id = self.client.create_job(description, hours)
            self.active_job_id = known_job_id

        current = self.client.get_job(known_job_id)
        status = current["status"]
        if status == "Open":
            current_budget = Decimal(str(current.get("budget", "0")))
            if current_budget == 0:
                self.client.set_budget(known_job_id, budget)
            # Read again immediately before the irreversible fund call.
            status = self.client.get_job(known_job_id)["status"]
            if status == "Open":
                self.client.fund(known_job_id)
                status = "Funded"
            elif status not in _FUNDED_OR_LATER:
                raise RuntimeError(f"Job {known_job_id} has unexpected status {status!r}; funding stopped.")
        elif status not in _FUNDED_OR_LATER:
            raise RuntimeError(f"Job {known_job_id} has unexpected status {status!r}; funding stopped.")

        return {
            "job_id": known_job_id,
            "status": status,
            "created": created,
            "funded": status in _FUNDED_OR_LATER,
        }

    def submit_work(self, job_id: int, deliverable: str) -> dict[str, Any]:
        """Submit once, after checking that the job is funded and not already submitted."""
        status = self.client.get_job(job_id)["status"]
        if status in _SUBMITTED_OR_LATER:
            return {"job_id": job_id, "status": status, "submitted": False, "skipped": True}
        if status != "Funded":
            raise RuntimeError(f"Job {job_id} must be funded before submission; current status is {status!r}.")
        # The status read above is immediately before this one-time submission.
        self.client.submit(job_id, deliverable)
        return {"job_id": job_id, "status": "Submitted", "submitted": True, "skipped": False}

    def wait_for_verdict(
        self,
        job_id: int,
        *,
        max_attempts: int = 5,
        timeout_seconds: float | None = None,
    ) -> dict[str, Any]:
        if max_attempts < 1:
            raise ValueError("max_attempts must be at least 1")
        deadline = self.clock_fn() + timeout_seconds if timeout_seconds is not None else None
        attempts = 0
        status = "pending"
        while attempts < max_attempts:
            verdict_state = self.client.read_verdict(job_id)
            status = verdict_state["status"]
            attempts += 1
            verdict = verdict_state.get("verdict", "pending")
            if verdict in {"approved", "rejected"}:
                return {"job_id": job_id, "verdict": verdict, "status": status, "attempts": attempts}
            if status in _VERDICTS:
                return {"job_id": job_id, "verdict": _VERDICTS[status], "status": status, "attempts": attempts}
            if status not in {"Open", "Funded", "Submitted"}:
                return {"job_id": job_id, "verdict": "unknown", "status": status, "attempts": attempts}
            if deadline is not None and self.clock_fn() >= deadline:
                break
            if attempts < max_attempts:
                self.sleep_fn(self.poll_interval_seconds)
        return {"job_id": job_id, "verdict": "timeout", "status": status, "attempts": attempts}

    def read_signed_proof(self, job_id: int) -> dict[str, Any]:
        status = self.client.get_job(job_id)["status"]
        if status not in {"Completed", "Rejected", "Expired"}:
            raise RuntimeError(f"Job {job_id} is not finalized; proof is not available yet.")
        return self.client.read_signed_proof(job_id)

    def run(
        self,
        *,
        provider_agent_id: int,
        description: str,
        budget: str,
        deliverable: str,
        hours: float = 24,
        max_attempts: int = 5,
    ) -> dict[str, Any]:
        record = self.read_provider_record(provider_agent_id)
        opened = self.open_and_fund_job(description, budget, hours)
        submitted = self.submit_work(opened["job_id"], deliverable)
        verdict = self.wait_for_verdict(opened["job_id"], max_attempts=max_attempts)
        proof = None
        if verdict["verdict"] in {"approved", "rejected", "expired"}:
            proof = self.read_signed_proof(opened["job_id"])
        return {
            "job_id": opened["job_id"],
            "provider_record": record,
            "submitted": submitted["submitted"],
            "verdict": verdict["verdict"],
            "attempts": verdict["attempts"],
            "receipt": proof,
            "final_outcome": verdict["verdict"],
        }
