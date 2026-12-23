import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  HOLD_SECONDS,
  d1Payments,
  memoryPayments,
  type D1Like,
  type Payments,
} from "../src/payments.ts";

const TABLE = fileURLToPath(
  new URL("../../../db/verification/0013_x402_payments.sql", import.meta.url),
);
const A = "a".repeat(64);
const PATH = "/api/x402/agents/1";
const NOW = 1_800_000_000;
const SETTLED = { success: true, transaction: "0x01", network: "eip155:8453" } as const;

/** The table as the hosted database has it, in a SQLite database in memory. */
function database(): D1Like {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(TABLE, "utf8"));
  type Value = null | number | bigint | string;
  return {
    prepare: (sql) => ({
      bind: (...values) => {
        const statement = db.prepare(sql);
        const bound = values as Value[];
        return {
          first: () => Promise.resolve(statement.get(...bound) ?? null),
          run: () =>
            Promise.resolve({ meta: { changes: Number(statement.run(...bound).changes) } }),
        };
      },
    }),
  };
}

const records: [string, () => Payments][] = [
  ["in memory", memoryPayments],
  ["in the database", () => d1Payments(database())],
];

for (const [where, make] of records) {
  describe(`the record of payments ${where}`, () => {
    it("gives a payment to one request at a time", async () => {
      const p = make();
      assert.deepEqual(await p.claim(A, PATH, NOW), { state: "held", sent: false });
      assert.deepEqual(await p.claim(A, PATH, NOW), { state: "busy" });
      assert.deepEqual(await p.claim(A, PATH, NOW + HOLD_SECONDS - 1), { state: "busy" });
    });

    it("lets another request take a payment whose holder never came back", async () => {
      const p = make();
      await p.claim(A, PATH, NOW);
      await p.sent(A);
      assert.deepEqual(await p.claim(A, PATH, NOW + HOLD_SECONDS), { state: "held", sent: true });
      assert.deepEqual(await p.claim(A, PATH, NOW + HOLD_SECONDS), { state: "busy" });
    });

    it("keeps a payment to the path it was first sent for", async () => {
      const p = make();
      await p.claim(A, PATH, NOW);
      assert.deepEqual(await p.claim(A, "/api/x402/agents/2", NOW), { state: "elsewhere" });
      await p.settled(A, SETTLED, true);
      assert.deepEqual(await p.claim(A, "/api/x402/agents/2", NOW), { state: "elsewhere" });
    });

    it("forgets a payment that was given back before /settle was called", async () => {
      const p = make();
      await p.claim(A, PATH, NOW);
      await p.release(A, false);
      assert.deepEqual(await p.claim(A, PATH, NOW), { state: "held", sent: false });
    });

    it("remembers that /settle was called when no answer came", async () => {
      const p = make();
      await p.claim(A, PATH, NOW);
      await p.sent(A);
      await p.release(A, true);
      assert.deepEqual(await p.claim(A, PATH, NOW), { state: "held", sent: true });
    });

    it("answers a settled payment from the record, served or not", async () => {
      const p = make();
      await p.claim(A, PATH, NOW);
      await p.sent(A);
      await p.settled(A, SETTLED, true);
      assert.deepEqual(await p.claim(A, PATH, NOW + HOLD_SECONDS * 10), {
        state: "settled",
        served: true,
        settlement: SETTLED,
      });
      assert.equal(await p.serve(A), false);
    });

    it("hands out the answer of a settled, unserved payment once", async () => {
      const p = make();
      await p.claim(A, PATH, NOW);
      await p.settled(A, SETTLED, false);
      assert.deepEqual(await p.claim(A, PATH, NOW), {
        state: "settled",
        served: false,
        settlement: SETTLED,
      });
      assert.deepEqual(await Promise.all([p.serve(A), p.serve(A), p.serve(A)]), [
        true,
        false,
        false,
      ]);
      // A settled payment is never given back or forgotten.
      await p.release(A, false);
      assert.equal((await p.claim(A, PATH, NOW)).state, "settled");
    });

    it("gives one of several claims made at once the payment", async () => {
      const p = make();
      const claims = await Promise.all(Array.from({ length: 8 }, () => p.claim(A, PATH, NOW)));
      assert.equal(claims.filter((c) => c.state === "held").length, 1);
      assert.equal(claims.filter((c) => c.state === "busy").length, 7);
    });
  });
}
