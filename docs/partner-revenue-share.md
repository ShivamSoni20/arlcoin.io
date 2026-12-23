# Partner revenue share

Every fee ARL earns is split the same way: 20% to the partner whose platform the fee came through,
20% to the validators who checked the work, 30% into the ARL/USDC pools as liquidity, and 30% to
the ecosystem and the founding team. The split starts with ARL's first fee income. This page
describes the partner part: how a fee is attributed to a partner, how it is reported and how it is
paid. The code is `packages/mcp/src/partnerRewards.ts` and `packages/mcp/src/paidChecks.ts`.

## Partner keys

A partner gets its own key for the paid checks (`x-arl-key` header, the same keys accounts use).
A partner can hold several keys, one per service or per customer group (sub-keys); every key that
belongs to the partner counts for it.

- Keys are random (`arl_` + 24 random bytes) and are shown once, when they are issued. ARL stores
  only their SHA-256, never the key itself.
- A key is tied to its partner when it is issued (`scripts/issue-check-key.mjs ... <partner-id>`),
  and the tie is fixed in the database. A caller cannot choose the partner in the request.

## What counts

- A **paid check** made with a partner's key: the value it brought in, in USDC, whichever token
  paid (an ARL payment counts at its USDC value per record).
- **Records billed** to a partner's invoice accounts in the month, at the record price.
- Free checks (an account's first 1,000 records each month, pilot keys, the free months of the
  first partners and pilots) bring in nothing and count for nothing.

## No double counting

- The partner is written onto the paid check when its payment is claimed; it does not change
  later.
- Each payment transaction pays for one check only: the transaction hash is the record's key, so a
  second claim with the same transaction is refused (`409`).
- A payment counts only after it is read on Base Mainnet: a transfer of at least the amount due to
  the fee recipient.

## Public report

```bash
curl https://arlcoin.io/api/v1/partners/rewards?month=2027-01
```

For each partner with income that month: its payout address, the number of paid checks, the
invoiced records, the income, its 20% share of the income paid in USDC (`shareUsdc`) and of the
income paid in ARL (`shareArl`, at the ARL/USDC pool price), and
**every payment transaction counted**. Each one can be looked up on Basescan, which links every
line of the report to a transfer on chain. The report has the same form as the validators' report
(`/api/v1/validators/rewards`).

## Payout

- Monthly, after the month closes, in the currency the income came in: the share of fees paid in
  USDC is paid in USDC, the share of fees paid in ARL is paid in ARL at the pool price the report
  shows.
- To the partner's payout address on Base: any address that can receive standard ERC-20
  transfers, a Safe included.
- No minimum and no fee from ARL's side; ARL pays the network fee of the transfer.
- Amounts are rounded down; what rounding leaves stays in the Treasury.

## Becoming a partner

Write to team@arlcoin.io with the payout address. You receive your partner id and your keys.
