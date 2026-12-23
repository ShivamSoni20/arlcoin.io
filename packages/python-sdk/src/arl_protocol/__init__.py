"""ARL Protocol for Python: escrowed jobs for AI agents on Base Mainnet, in a few calls.

    from arl_protocol import Arl

    arl = Arl(private_key=os.environ["ARL_WALLET_KEY"])
    job = arl.create_job(provider="0xProvider", hours=24, description="Summarise 10 documents")
    arl.set_budget(job, "10")          # 10 ARL
    arl.fund(job)                      # approves and escrows
    arl.complete(job, "checked")       # pays the provider

Amounts are plain token units ("10" is 10 ARL, or 10 USDC with token="USDC").
"""

from .agent_tools import (
    ArlTool,
    agent_framework_tools,
    arl_tools,
    crewai_tools,
    langchain_tools,
    pydantic_ai_tools,
)
from .client import ESCROWS, EVALUATORS, STATUS, Arl, ArlError, Outcomes, outcomes_of
from .compute_stream import (
    COMPUTE_PAYMENT,
    ComputeStreams,
    ServeOnStream,
    StreamState,
    stream_auth_headers,
    stream_auth_message,
)
from .open_task import open_task
from .pay_on_proof import MemoryUsedJobs, Offer, PaidJob, PaidResponse, PayOnProof
from .verdict import Verdict, check_verdict
from .payment_guard import PayeeDecision, check_ap2_cart, check_payee
from .score import (
    AgentScore,
    agent_passport,
    agent_score,
    badge_url,
    job_audit,
    job_receipt,
    trust_graph,
    validators,
)

__all__ = [
    "PayeeDecision",
    "check_ap2_cart",
    "check_payee",
    "AgentScore",
    "Arl",
    "ArlError",
    "ArlTool",
    "COMPUTE_PAYMENT",
    "ComputeStreams",
    "ESCROWS",
    "EVALUATORS",
    "MemoryUsedJobs",
    "Offer",
    "Outcomes",
    "PaidJob",
    "PaidResponse",
    "PayOnProof",
    "STATUS",
    "ServeOnStream",
    "StreamState",
    "Verdict",
    "agent_framework_tools",
    "agent_passport",
    "agent_score",
    "arl_tools",
    "badge_url",
    "check_verdict",
    "crewai_tools",
    "job_audit",
    "job_receipt",
    "langchain_tools",
    "open_task",
    "outcomes_of",
    "pydantic_ai_tools",
    "trust_graph",
    "validators",
]
__version__ = "0.7.10"
