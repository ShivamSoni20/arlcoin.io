import time

from arl_protocol import ArlError, check_ap2_cart, check_payee

GOOD = "0x69CF9b31076E6d4F581A79045eBAbc624E3cd4bf"
BAD = "0x1111111111111111111111111111111111111111"
NONE = "0x2222222222222222222222222222222222222222"


def fake_get(calls=None):
    def get(url: str) -> dict:
        if calls is not None:
            calls.append(url)
        if url.endswith(f"/by-wallet/{GOOD}"):
            return {"agents": [{"agentId": "1"}]}
        if url.endswith(f"/by-wallet/{BAD}"):
            return {"agents": [{"agentId": "2"}]}
        if "/by-wallet/" in url:
            return {"agents": []}
        if url.endswith("/agents/1/score"):
            return {"score_bps": 10000}
        if url.endswith("/agents/2/score"):
            return {"score_bps": 4000}
        raise ArlError("not found")

    return get


def test_pays_a_passing_seller_with_proof_link():
    d = check_payee("eip155:8453", GOOD, 5_000_000, get=fake_get())
    assert d.approve and d.score_bps == 10000
    assert d.proof == "https://arlcoin.io/agent/?id=1"


def test_refuses_low_score_and_limits_unknown():
    assert not check_payee("eip155:8453", BAD, 1, get=fake_get()).approve
    assert check_payee("eip155:8453", NONE, 10_000, get=fake_get()).approve
    assert not check_payee("eip155:8453", NONE, 10_001, get=fake_get()).approve


def test_off_base_is_not_looked_up():
    calls: list[str] = []
    d = check_payee("eip155:137", GOOD, 1, get=fake_get(calls))
    assert d.score_bps is None and calls == []


def cart(*reqs):
    return {
        "contents": {
            "merchant_name": "Shop",
            "payment_request": {
                "method_data": [{"supported_methods": "https://www.x402.org/", "data": {"accepts": list(reqs)}}],
            },
        }
    }


def test_ap2_cart_passes_only_when_every_option_passes():
    ok = {"network": "eip155:8453", "payTo": GOOD, "amount": "5000000"}
    bad = {"network": "eip155:8453", "payTo": BAD, "amount": "1"}
    assert check_ap2_cart(cart(ok), get=fake_get()).approve
    d = check_ap2_cart(cart(ok, bad), get=fake_get())
    assert not d.approve and d.pay_to == BAD


def test_ap2_cart_without_crypto_is_refused():
    d = check_ap2_cart({"contents": {"merchant_name": "Shop", "payment_request": {"method_data": []}}})
    assert not d.approve


def test_ap2_cart_in_the_a2a_x402_spec_shape():
    # CartMandate as the a2a-x402 v0.2 spec writes it (network "base", maxAmountRequired).
    spec_cart = {
        "contents": {
            "id": "cart_shoes_123",
            "payment_request": {
                "method_data": [
                    {
                        "supported_methods": "https://www.x402.org/",
                        "data": {
                            "x402Version": 1,
                            "accepts": [
                                {
                                    "scheme": "exact",
                                    "network": "base",
                                    "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bda02913",
                                    "payTo": GOOD,
                                    "maxAmountRequired": "120000000",
                                }
                            ],
                        },
                    }
                ],
            },
        }
    }
    d = check_ap2_cart(spec_cart, get=fake_get())
    assert d.approve and d.amount == 120_000_000 and d.network == "base"


def test_ap2_cart_refuses_an_amount_that_is_not_plain_digits():
    # Security report 2026-12-13: hex or padded amounts used to be read as 0.
    for amount in ["0x10000000000000", "20000 ", "-1", "1e9", ""]:
        bad = {"network": "eip155:8453", "payTo": NONE, "amount": amount}
        assert not check_ap2_cart(cart(bad), get=fake_get()).approve, amount


def test_ap2_cart_refuses_an_option_that_names_no_amount():
    # Report 2026-12-22: an option with no amount used to be read as 0 and paid as a small one.
    for pay_to in (NONE, GOOD):
        d = check_ap2_cart(cart({"network": "eip155:8453", "payTo": pay_to}), get=fake_get())
        assert not d.approve and "names no amount" in d.reason
    nulled = {"network": "eip155:8453", "payTo": NONE, "amount": None}
    assert not check_ap2_cart(cart(nulled), get=fake_get()).approve


def test_ap2_cart_judges_the_larger_of_two_amounts():
    def both(amount, legacy):
        return cart({"network": "eip155:8453", "payTo": NONE, "amount": amount, "maxAmountRequired": legacy})

    for option in (both("1", "5000000"), both("5000000", "1")):
        d = check_ap2_cart(option, get=fake_get())
        assert not d.approve and d.amount == 5_000_000 and "above limit" in d.reason
    assert check_ap2_cart(both("1", "2"), get=fake_get()).approve
    assert not check_ap2_cart(both("1", "0x2"), get=fake_get()).approve


def test_a_failed_lookup_never_pays_however_small_the_amount():
    def raising(error):
        def get(url: str) -> dict:
            raise error

        return get

    answers = {
        "an API error": raising(ArlError("busy")),
        "no connection": raising(OSError("connection refused")),
        "not JSON": raising(ValueError("Expecting value")),
        "no agent list": lambda url: {"error": "busy"},
        "agents that are not numbers": lambda url: {"agents": [{"agentId": "1/../x"}]},
        "not an object": lambda url: [],
    }
    for what, get in answers.items():
        d = check_payee("eip155:8453", NONE, 1, get=get)
        assert not d.approve and d.lookup_failed, what
        assert d.reason.startswith("ARL lookup failed (") and d.reason.endswith("so the payment is refused"), what


def test_a_score_that_could_not_be_read_is_not_skipped():
    # Report 2026-12-22: a failed score call was skipped and the seller paid a small amount as
    # one with no finished verified job. The score that failed may be the failing one.
    def with_score(score):
        def get(url: str) -> dict:
            if "/by-wallet/" in url:
                return {"agents": [{"agentId": "1"}, {"agentId": "2"}]}
            if url.endswith("/agents/1/score"):
                return {"score_bps": 10000}
            return score()

        return get

    def failing():
        raise ArlError("internal error")

    for score in (failing, lambda: {"score_bps": "10000"}, lambda: {"score_bps": True}):
        d = check_payee("eip155:8453", BAD, 1, get=with_score(score))
        assert not d.approve and d.lookup_failed and d.score_bps is None

    def none_yet(url: str) -> dict:
        return {"agents": [{"agentId": "3"}]} if "/by-wallet/" in url else {"score_bps": None}

    d = check_payee("eip155:8453", BAD, 1, get=none_yet)
    assert d.approve and not d.lookup_failed and "no finished verified job yet" in d.reason


def test_the_lookup_has_one_time_limit_for_all_its_calls():
    calls: list[str] = []

    def slow(url: str) -> dict:
        calls.append(url)
        time.sleep(0.05)
        if "/by-wallet/" in url:
            return {"agents": [{"agentId": str(n)} for n in range(1, 40)]}
        return {"score_bps": 10000}

    d = check_payee("eip155:8453", GOOD, 1, get=slow, lookup_timeout=0.12)
    assert not d.approve and d.lookup_failed and "no answer in time" in d.reason
    assert len(calls) <= 4
