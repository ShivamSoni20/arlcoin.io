-- Payments the paid x402 routes have seen (packages/x402-seller/src/payments.ts): one row per signed
-- payment, so a payment sent again, or several copies of it at once, is settled once and its content
-- goes out once, whichever data centre answers.
CREATE TABLE IF NOT EXISTS x402_payments (
  -- SHA-256 of the signed payment payload, hex.
  payment TEXT PRIMARY KEY CHECK (length(payment) = 64),
  -- The path it was first sent for.
  path TEXT NOT NULL CHECK (length(path) <= 200),
  -- When a request took it (unix seconds); 0 when it is free for the next request.
  held_at INTEGER NOT NULL,
  -- 1 once the facilitator's /settle was called for it.
  sent INTEGER NOT NULL DEFAULT 0 CHECK (sent IN (0, 1)),
  -- The facilitator's success answer (JSON) once it settled.
  settlement TEXT,
  -- 1 once its content went out.
  served INTEGER NOT NULL DEFAULT 0 CHECK (served IN (0, 1))
);
