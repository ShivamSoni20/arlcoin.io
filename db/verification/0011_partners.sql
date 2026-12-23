-- Partners' share of fee income (packages/mcp/src/partnerRewards.ts): 20% of what the paid checks
-- made with a partner's keys bring in, paid monthly in ARL to the partner's payout address.
CREATE TABLE IF NOT EXISTS partners (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 2 AND 40 AND id NOT GLOB '*[^a-z0-9-]*'),
  payout_address TEXT CHECK (
    payout_address IS NULL OR (payout_address GLOB '0x*' AND length(payout_address) = 42)
  ),
  created_at INTEGER NOT NULL
);
-- An account (a key) can belong to a partner; a partner can hold several keys (sub-keys).
ALTER TABLE check_accounts ADD COLUMN partner TEXT REFERENCES partners (id);
-- The partner each paid check is counted for, fixed when the payment is claimed.
ALTER TABLE paid_checks ADD COLUMN partner TEXT;
CREATE INDEX IF NOT EXISTS paid_checks_partner_idx ON paid_checks (partner, paid_at);
