"""Live adapter over the repository's public arl_protocol API."""

from __future__ import annotations

import os
from typing import Any

from arl_protocol import Arl, agent_passport, job_receipt
from arl_protocol.score import http_get


class SdkArlClient:
    """Use the environment wallet as both the client and provider for this example."""

    def __init__(self, *, token: str = "ARL", rpc_url: str | None = None) -> None:
        self.arl = Arl(
            private_key=os.environ["ARL_WALLET_KEY"],
            token=token,
            rpc_url=rpc_url or os.environ.get("ARL_RPC_URL", "https://mainnet.base.org"),
        )
        self.provider_address = self.arl.address

    def read_provider_record(self, agent_id: int) -> dict[str, Any]:
        return agent_passport(agent_id)

    def create_job(self, description: str, hours: float) -> int:
        return self.arl.create_job(
            provider=self.provider_address,
            hours=hours,
            description=description,
        )

    def get_job(self, job_id: int) -> dict[str, Any]:
        job = self.arl.get_job(job_id)
        return {
            "job_id": job.id,
            "status": job.status,
            "budget": str(job.budget),
            "provider": job.provider,
            "expires_at": job.expires_at,
        }

    def set_budget(self, job_id: int, budget: str) -> None:
        self.arl.set_budget(job_id, budget)

    def fund(self, job_id: int) -> None:
        self.arl.fund(job_id)

    def submit(self, job_id: int, deliverable: str) -> None:
        self.arl.submit(job_id, deliverable)

    def read_signed_proof(self, job_id: int) -> dict[str, Any]:
        return job_receipt(job_id, token=self.arl.token_name)

    def read_verdict(self, job_id: int) -> dict[str, Any]:
        # get_job reads the escrow status; this Agent API endpoint includes committee verdict.
        return http_get(f"https://arlcoin.io/api/v1/jobs/{self.arl.token_name}/{job_id}")
