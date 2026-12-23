// One record of the payments the paid routes have seen, shared by every instance that serves
// them. A single request cannot know whether another request is handling the same signed payment
// right now, whether an earlier request already sent it to the facilitator's /settle, or whether
// it settled. The record answers those three questions, so one signed payment is settled once and
// its content goes out once, also when a client sends it again or several copies at once.
//
// A payment is named by the SHA-256 of its signed payload (hex), and belongs to the path it was
// first sent for.

import type { SettleResponse } from "@x402/core/types";

/** Seconds a request may hold a payment before another request may take it over. */
export const HOLD_SECONDS = 180;

export type Claim =
  /** This request has the payment. `sent`: an earlier request called /settle for it and got no answer. */
  | { state: "held"; sent: boolean }
  /** Another request has it right now. */
  | { state: "busy" }
  /** It was first sent for another path. */
  | { state: "elsewhere" }
  /** It settled. `served`: its content has gone out. */
  | { state: "settled"; served: boolean; settlement: SettleResponse };

export interface Payments {
  /** Takes `payment` for one request. Of several calls for one payment at once, one gets "held". */
  claim(payment: string, path: string, now: number): Promise<Claim>;
  /** /settle is about to be called for a held payment. */
  sent(payment: string): Promise<void>;
  /** /settle answered success. `served`: the content goes out with this answer. */
  settled(payment: string, settlement: SettleResponse, served: boolean): Promise<void>;
  /** Takes the one answer a settled payment still has to give. False when it has gone out. */
  serve(payment: string): Promise<boolean>;
  /**
   * The request that held `payment` ended with no settlement. `unanswered`: /settle was called and
   * gave no answer, so the payment may have settled; it stays on record as sent, free for the next
   * request to take. Otherwise nothing settled and the payment is forgotten.
   */
  release(payment: string, unanswered: boolean): Promise<void>;
}

interface Row {
  path: string;
  heldAt: number;
  sent: boolean;
  served: boolean;
  settlement?: SettleResponse;
}

/** Rows kept before old ones are dropped (memory record only). */
const MEMORY_ROWS = 10_000;
/** A row older than this (seconds) is past any authorization's validity. */
const MEMORY_SECONDS = 86_400;

/** The record in this process's memory: for tests and for a seller that runs as one process. */
export function memoryPayments(): Payments {
  const rows = new Map<string, Row>();
  return {
    claim(payment, path, now) {
      const row = rows.get(payment);
      if (row === undefined) {
        if (rows.size >= MEMORY_ROWS) {
          for (const [key, old] of rows) if (old.heldAt < now - MEMORY_SECONDS) rows.delete(key);
        }
        rows.set(payment, { path, heldAt: now, sent: false, served: false });
        return Promise.resolve({ state: "held", sent: false });
      }
      if (row.path !== path) return Promise.resolve({ state: "elsewhere" });
      if (row.settlement !== undefined) {
        return Promise.resolve({
          state: "settled",
          served: row.served,
          settlement: row.settlement,
        });
      }
      if (row.heldAt > now - HOLD_SECONDS) return Promise.resolve({ state: "busy" });
      row.heldAt = now;
      return Promise.resolve({ state: "held", sent: row.sent });
    },
    sent(payment) {
      const row = rows.get(payment);
      if (row !== undefined) row.sent = true;
      return Promise.resolve();
    },
    settled(payment, settlement, served) {
      const row = rows.get(payment);
      if (row !== undefined) Object.assign(row, { sent: true, settlement, served });
      return Promise.resolve();
    },
    serve(payment) {
      const row = rows.get(payment);
      if (row?.settlement === undefined || row.served) return Promise.resolve(false);
      row.served = true;
      return Promise.resolve(true);
    },
    release(payment, unanswered) {
      const row = rows.get(payment);
      if (row !== undefined && row.settlement === undefined) {
        if (unanswered) row.heldAt = 0;
        else rows.delete(payment);
      }
      return Promise.resolve();
    },
  };
}

/** The part of Cloudflare D1 this record uses. */
export interface D1Like {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first(): Promise<unknown>;
      run(): Promise<{ meta: { changes: number } }>;
    };
  };
}

interface Seen {
  path: string;
  settlement: string | null;
  served: number;
}

/**
 * The record in a D1 database (table `x402_payments`, db/verification/0013_x402_payments.sql), which
 * every data centre reads and writes. Taking a payment is one statement, so two instances cannot
 * both take it.
 */
export function d1Payments(db: D1Like): Payments {
  return {
    async claim(payment, path, now) {
      const taken = (await db
        .prepare(
          "INSERT INTO x402_payments (payment, path, held_at) VALUES (?, ?, ?) " +
            "ON CONFLICT (payment) DO UPDATE SET held_at = excluded.held_at " +
            "WHERE x402_payments.settlement IS NULL AND x402_payments.path = excluded.path " +
            "AND x402_payments.held_at <= ? RETURNING sent",
        )
        .bind(payment, path, now, now - HOLD_SECONDS)
        .first()) as { sent: number } | null;
      if (taken !== null) return { state: "held", sent: taken.sent === 1 };
      const seen = (await db
        .prepare("SELECT path, settlement, served FROM x402_payments WHERE payment = ?")
        .bind(payment)
        .first()) as Seen | null;
      if (seen === null) return { state: "busy" };
      if (seen.path !== path) return { state: "elsewhere" };
      if (seen.settlement === null) return { state: "busy" };
      return {
        state: "settled",
        served: seen.served === 1,
        settlement: JSON.parse(seen.settlement) as SettleResponse,
      };
    },
    async sent(payment) {
      await db.prepare("UPDATE x402_payments SET sent = 1 WHERE payment = ?").bind(payment).run();
    },
    async settled(payment, settlement, served) {
      await db
        .prepare("UPDATE x402_payments SET sent = 1, settlement = ?, served = ? WHERE payment = ?")
        .bind(JSON.stringify(settlement), served ? 1 : 0, payment)
        .run();
    },
    async serve(payment) {
      const { meta } = await db
        .prepare(
          "UPDATE x402_payments SET served = 1 " +
            "WHERE payment = ? AND settlement IS NOT NULL AND served = 0",
        )
        .bind(payment)
        .run();
      return meta.changes === 1;
    },
    async release(payment, unanswered) {
      await db
        .prepare(
          unanswered
            ? "UPDATE x402_payments SET held_at = 0 WHERE payment = ? AND settlement IS NULL"
            : "DELETE FROM x402_payments WHERE payment = ? AND settlement IS NULL",
        )
        .bind(payment)
        .run();
    },
  };
}
