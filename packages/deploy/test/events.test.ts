import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { getAddress, parseAbiItem, toEventSelector, type AbiEvent, type Address } from "viem";

import {
  WATCHED,
  scan,
  stringifyArgs,
  summary,
  type EventsClient,
  type EventsConfig,
  type LogLike,
} from "../src/events.ts";

const config = JSON.parse(
  readFileSync(new URL("../../../contracts/deploy/events-8453.json", import.meta.url), "utf8"),
) as EventsConfig;

/**
 * A chain with logs by event name; like public RPCs, it refuses ranges wider than `cap` and more
 * than 10 addresses in one call.
 */
function fakeClient(head: bigint, logs: Record<string, LogLike[]>, cap = 1_000n): EventsClient {
  return {
    getBlockNumber: () => Promise.resolve(head),
    getLogs: (p) => {
      if (p.toBlock - p.fromBlock + 1n > cap) return Promise.reject(new Error("range too wide"));
      if (p.address.length > 10) return Promise.reject(new Error("too many addresses"));
      const name = p.event.name;
      return Promise.resolve(
        (logs[name] ?? []).filter(
          (l) =>
            l.blockNumber !== null &&
            l.blockNumber >= p.fromBlock &&
            l.blockNumber <= p.toBlock &&
            p.address.includes(l.address),
        ),
      );
    },
  };
}

const evaluator = config.evaluators[0] as Address;
const jobs = config.jobs[0] as Address;

describe("protocol event alerts (S-4)", () => {
  it("watches the mainnet contracts named in the docs", () => {
    const docs = readFileSync(
      new URL("../../../docs/mainnet-services.md", import.meta.url),
      "utf8",
    );
    for (const a of [...config.jobs, ...config.evaluators, ...config.staking])
      assert.ok(docs.includes(getAddress(a)), a);
    assert.equal(config.chainId, 8453);
  });

  it("alerts on disputes, slashes, refused refunds and payments, expired disputes and failed feedback only", () => {
    const alerts = WATCHED.filter((w) => w.level === "alert").map((w) => w.event.name);
    assert.deepEqual(alerts.sort(), [
      "DisputeExpired",
      "Disputed",
      "FeedbackFailed",
      "PaymentDeferred",
      "RefundDeferred",
      "RefundDeferred",
      "Slashed",
    ]);
    for (const w of WATCHED) if (w.level === "alert") assert.ok(w.action);
  });

  it("reads the escrow's deferred refund and payment with the events the escrow emits", () => {
    // Security report 2026-12-22: the escrow has emitted RefundDeferred with the client and the
    // amount since it took the refund over from the evaluator, and only the evaluator's older
    // event was watched, so the alert could not fire on the live escrows.
    const source = readFileSync(
      new URL("../../../contracts/src/ARLJobs.sol", import.meta.url),
      "utf8",
    );
    const emitted = new Set(
      [...source.matchAll(/^\s*event\s+(\w+\s*\([^;]*\))\s*;/gm)].map((m) =>
        toEventSelector(parseAbiItem(`event ${(m[1] ?? "").replace(/\s+/g, " ")}`) as AbiEvent),
      ),
    );
    const onEscrow = WATCHED.filter((w) => w.kind === "jobs");
    for (const w of onEscrow) assert.ok(emitted.has(toEventSelector(w.event)), w.event.name);
    assert.deepEqual(
      onEscrow
        .filter((w) => w.level === "alert")
        .map((w) => w.event.name)
        .sort(),
      ["PaymentDeferred", "RefundDeferred"],
    );
  });

  it("scans in bounded windows, sorts by block and counts alerts", async () => {
    const client = fakeClient(10_500n, {
      Disputed: [
        {
          address: evaluator,
          blockNumber: 10_400n,
          transactionHash: "0xdd",
          args: { jobId: 3n, challenger: evaluator, evidence: "0x00" },
        },
      ],
      JobFunded: [
        {
          address: jobs,
          blockNumber: 8_100n,
          transactionHash: "0xaa",
          args: { jobId: 3n, amount: 5n },
        },
        // Outside the scanned range.
        { address: jobs, blockNumber: 7_000n, transactionHash: "0xbb", args: { jobId: 1n } },
      ],
    });
    const report = await scan(client, config, 8_000n);
    assert.equal(report.alerts, 1);
    assert.deepEqual(
      report.findings.map((f) => [f.event, f.block, f.level]),
      [
        ["JobFunded", "8100", "info"],
        ["Disputed", "10400", "alert"],
      ],
    );
    assert.equal(report.findings[1]?.args.jobId, "3");
    const md = summary(report);
    assert.ok(md.includes("**ALERT** Disputed"));
    assert.ok(md.includes("arbiterDeadline"));
  });

  it("reports a quiet range as no events", async () => {
    const report = await scan(fakeClient(5_000n, {}), config, 4_000n);
    assert.equal(report.alerts, 0);
    assert.ok(summary(report).includes("No events."));
  });

  it("splits more than 10 watched contracts across calls and finds events in every batch", async () => {
    const many: EventsConfig = {
      ...config,
      evaluators: Array.from({ length: 12 }, (_, i) =>
        getAddress(`0x${(i + 1).toString(16).padStart(40, "0")}`),
      ),
    };
    const last = many.evaluators[11] as Address;
    const report = await scan(
      fakeClient(5_000n, {
        Disputed: [{ address: last, blockNumber: 4_500n, transactionHash: "0xee", args: {} }],
      }),
      many,
      4_000n,
    );
    assert.equal(report.alerts, 1);
    assert.equal(report.findings[0]?.contract, last);
  });

  it("stringifies decoded arguments", () => {
    assert.deepEqual(stringifyArgs({ a: 1n, b: true, c: "x" }), { a: "1", b: "true", c: "x" });
    assert.deepEqual(stringifyArgs(undefined), {});
  });
});
