"""Check a seller's verified ARL record before an agent pays it. No key and no RPC needed.

Identity says who. Intent says what is allowed. ARL proves the work was done right: staked
validators re-ran the seller's past work on Base and signed public proofs.

    from arl_protocol import check_payee, check_ap2_cart

    d = check_payee("eip155:8453", "0x69CF...d4bf", 5_000_000)
    print(d.approve, d.reason, d.proof)

    # Google AP2: before the shopping agent signs a PaymentMandate for a CartMandate
    decision = check_ap2_cart(cart_mandate, min_score_bps=8000)
    if not decision.approve:
        raise RuntimeError(decision.reason)

``check_ap2_cart`` reads the crypto payment options in the cart's PaymentRequest (x402
requirements under ``method_data[].data``, with ``payTo`` and ``network``) and approves only when
every one passes, since the payer may pick any of them. A cart with no crypto option has no wallet
to look up, so it is treated as an unknown seller.

A failed lookup never pays: when the seller's record cannot be read (no answer in time, an error,
an answer that is not the record) the payment is refused at any amount.
"""

from __future__ import annotations

import re
import time
from dataclasses import dataclass
from typing import Any

from .client import ArlError
from .score import AGENT_API, Get, http_get

BASE = "eip155:8453"
_ADDRESS = re.compile(r"^0x[0-9a-fA-F]{40}$")


@dataclass(frozen=True)
class PayeeDecision:
    pay_to: str
    network: str
    amount: int
    approve: bool
    #: Best verified score among the agents the wallet stands behind; None when none has one.
    score_bps: int | None
    agent_id: str | None
    reason: str
    #: The seller's public ARL record, which anyone can open.
    proof: str | None
    #: True when the seller's record could not be read; such a payment is always refused.
    lookup_failed: bool = False


class _LookupFailed(Exception):
    """The Agent API gave no usable answer. A seller is never paid on one."""


def _reader(get: Get, seconds: float) -> Get:
    """``get`` with one time limit for all its calls together. Any failure is _LookupFailed."""
    deadline = time.monotonic() + seconds

    def read(url: str) -> dict:
        left = deadline - time.monotonic()
        if left <= 0:
            raise _LookupFailed("no answer in time")
        try:
            answer = http_get(url, timeout=left) if get is http_get else get(url)
        except (ArlError, OSError, ValueError) as error:
            if time.monotonic() >= deadline:
                raise _LookupFailed("no answer in time") from error
            raise _LookupFailed(str(error) or type(error).__name__) from error
        if not isinstance(answer, dict):
            raise _LookupFailed("an answer that is not the record")
        return answer

    return read


def _digits(value: Any) -> bool:
    return isinstance(value, str) and value.isascii() and value.isdigit() and len(value) <= 78


def _covered(network: str, any_evm_chain: bool) -> bool:
    if network in (BASE, "base"):
        return True
    return any_evm_chain and re.fullmatch(r"eip155:[0-9]+", network) is not None


def check_payee(
    network: str,
    pay_to: str,
    amount: int,
    *,
    min_score_bps: int = 7000,
    max_unknown_amount: int = 10_000,
    any_evm_chain: bool = False,
    lookup_timeout: float = 10.0,
    api_url: str = AGENT_API,
    get: Get = http_get,
) -> PayeeDecision:
    """Decide whether to pay ``pay_to``: its best verified ARL score must reach ``min_score_bps``.
    A seller with no ARL record is paid only up to ``max_unknown_amount``, in atomic units of
    whatever token it asks for (the default 10000 is 0.01 of a 6-decimal token such as USDC).
    ``lookup_timeout`` is the longest the whole lookup may take, in seconds; a lookup that fails
    refuses the payment."""
    api = api_url.rstrip("/")

    def unknown(reason: str) -> PayeeDecision:
        ok = amount <= max_unknown_amount
        return PayeeDecision(pay_to, network, amount, ok, None, None,
                             f"{reason}; small amount allowed" if ok else f"{reason}; amount above limit", None)

    if not _covered(network, any_evm_chain) or not _ADDRESS.match(pay_to or ""):
        return unknown("seller is not on a covered chain, so ARL has no record")
    # One time limit for the whole lookup: the seller decides how many agents its wallet stands
    # behind, so a limit per call would not bound it.
    read = _reader(get, lookup_timeout)
    best: tuple[str, int] | None = None
    try:
        agents = read(f"{api}/agents/by-wallet/{pay_to}").get("agents")
        if not isinstance(agents, list):
            raise _LookupFailed("an answer without an agent list")
        ids = [a.get("agentId") if isinstance(a, dict) else None for a in agents]
        if not all(_digits(agent_id) for agent_id in ids):
            raise _LookupFailed("an agent list that is not agent numbers")
        if not ids:
            return unknown("seller has no ARL record")
        for agent_id in ids:
            # A score that cannot be read may be the failing one, so it is never skipped.
            bps = read(f"{api}/agents/{agent_id}/score").get("score_bps")
            if bps is None:
                continue
            if isinstance(bps, bool) or not isinstance(bps, int):
                raise _LookupFailed("an answer that is not a score")
            if best is None or bps > best[1]:
                best = (agent_id, bps)
    except _LookupFailed as failure:
        return PayeeDecision(pay_to, network, amount, False, None, None,
                             f"ARL lookup failed ({failure}), so the payment is refused", None, True)
    if best is None:
        return unknown("seller has no finished verified job yet")
    ok = best[1] >= min_score_bps
    sign = ">=" if ok else "<"
    return PayeeDecision(pay_to, network, amount, ok, best[1], best[0],
                         f"verified score {best[1]} {sign} {min_score_bps}",
                         f"https://arlcoin.io/agent/?id={best[0]}")


def _as_dict(obj: Any) -> Any:
    dump = getattr(obj, "model_dump", None)
    return dump(by_alias=True) if callable(dump) else obj


def _requirements(data: Any) -> list[dict]:
    """x402 requirements inside one payment method's data: the object itself, or its ``accepts``."""
    if isinstance(data, dict):
        if "payTo" in data:
            return [data]
        accepts = data.get("accepts")
        if isinstance(accepts, list):
            return [r for r in accepts if isinstance(r, dict) and "payTo" in r]
    return []


def _refused(option: dict, reason: str) -> PayeeDecision:
    return PayeeDecision(str(option.get("payTo", "")), str(option.get("network", "")), 0, False,
                         None, None, reason, None)


def check_ap2_cart(cart_mandate: Any, **options: Any) -> PayeeDecision:
    """Check every crypto payment option of an AP2 CartMandate (object or dict). Returns the
    first refusal, or the last approval when all pass."""
    cart = _as_dict(cart_mandate)
    contents = cart.get("contents", cart) if isinstance(cart, dict) else {}
    request = contents.get("payment_request") or {}
    found: list[dict] = []
    for method in request.get("method_data") or []:
        found += _requirements((method or {}).get("data"))
    if not found:
        name = str(contents.get("merchant_name", "merchant"))
        return PayeeDecision(name, "", 0, False, None, None,
                             "cart offers no crypto payment, so ARL has no wallet to check", None)
    last: PayeeDecision | None = None
    for r in found:
        # Security report 2026-12-13: an amount that is not plain ASCII digits (hex, padding)
        # used to be read as 0 and passed the unknown-seller limit; it is refused instead. So is
        # an option that names no amount (report 2026-12-22). One that names both ``amount`` and
        # ``maxAmountRequired`` is judged by the larger: nothing here knows which one is paid.
        named = [r[key] for key in ("amount", "maxAmountRequired") if key in r]
        if not named:
            return _refused(r, "the offer names no amount, so it is refused")
        amount = 0
        for raw in named:
            if isinstance(raw, int) and not isinstance(raw, bool) and raw >= 0:
                raw = str(raw)
            if not _digits(raw):
                return _refused(r, "the amount is not plain decimal digits, so it is refused")
            amount = max(amount, int(raw))
        last = check_payee(str(r.get("network", "")), str(r.get("payTo", "")), amount, **options)
        if not last.approve:
            return last
    assert last is not None
    return last
