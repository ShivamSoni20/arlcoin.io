// The request queue on a real SQLite database built from db/verification, file by file in name
// order, as the hosted database is. queue.test.ts runs on the in-memory store, which has no column
// limits: a verdict the tables refuse passes there and fails only when hosted.
import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { privateKeyToAccount } from "viem/accounts";

import {
  ATTESTATION_VERSION,
  BASE_MAINNET_TASK_DEPLOYMENTS,
  VERDICT_TYPES,
  pqKeyBindingMessage,
  pqKeygen,
  pqSignDigest,
  verdictDigest,
  verdictDomain,
} from "../../protocol/src/index.ts";
import { MAX_QUEUE_BODY, d1Store, handleQueue, type D1Like } from "../src/queue.ts";

const MIGRATIONS = fileURLToPath(new URL("../../../db/verification", import.meta.url));
const H = (n: number): `0x${string}` => `0x${n.toString(16).padStart(64, "0")}`;
const EVAL = BASE_MAINNET_TASK_DEPLOYMENTS.ARL.evaluator;
const validator = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const NOW = 1_800_000_000;

/** A database with every migration up to (not including) the first whose name starts with `before`. */
function database(before?: string): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    if (before !== undefined && file >= before) break;
    db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
  }
  return db;
}

function d1(db: DatabaseSync): D1Like {
  type Value = null | number | bigint | string;
  return {
    prepare: (sql) => ({
      bind: (...values) => {
        const statement = db.prepare(sql);
        const bound = values as Value[];
        return {
          first: () => Promise.resolve(statement.get(...bound) ?? null),
          all: () => Promise.resolve({ results: statement.all(...bound) }),
          run: () =>
            Promise.resolve({ meta: { changes: Number(statement.run(...bound).changes) } }),
        };
      },
    }),
  };
}

const call = (method: string, path: string, body?: unknown) =>
  new Request(`https://arlcoin.io${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const VERDICT = {
  requestId: H(1),
  specHash: H(2),
  deliverable: H(3),
  approve: true,
  evidence: H(4),
  issuedAt: BigInt(NOW),
};

/** A verdict on request H(1), signed with the Ethereum key. */
async function signed() {
  const signature = await validator.signTypedData({
    domain: verdictDomain(8453, EVAL),
    types: VERDICT_TYPES,
    primaryType: "Verdict",
    message: VERDICT,
  });
  return {
    version: ATTESTATION_VERSION,
    chainId: 8453,
    evaluator: EVAL,
    verdict: { ...VERDICT, issuedAt: VERDICT.issuedAt.toString() },
    signer: validator.address,
    signature,
  };
}

/** The same verdict, also signed post-quantum (arl-pq/1). */
async function signedPostQuantum() {
  const key = pqKeygen(new Uint8Array(32).fill(3));
  return {
    ...(await signed()),
    pq: {
      publicKey: key.publicKey,
      signature: pqSignDigest(key.secretKey, verdictDigest(8453, EVAL, VERDICT)),
      binding: await validator.signMessage({
        message: pqKeyBindingMessage(validator.address, key.publicKey),
      }),
    },
  };
}

const open = (db: DatabaseSync) =>
  handleQueue(
    call("POST", "/api/v1/requests", {
      requestId: H(1),
      spec: { version: "arl-task/1", note: "the platform's re-execution spec" },
      deliverable: H(3),
    }),
    d1Store(d1(db)),
    NOW,
  );
const post = (db: DatabaseSync, body: unknown) =>
  handleQueue(call("POST", `/api/v1/requests/${H(1)}/signatures`, body), d1Store(d1(db)), NOW);

describe("verification request queue on the database", () => {
  it("stores a verdict signed post-quantum and returns it whole", async () => {
    const db = database();
    assert.equal((await open(db)).status, 201);
    const verdict = await signedPostQuantum();
    const stored = await post(db, verdict);
    assert.equal(stored.status, 200, await stored.clone().text());
    const read = (await (
      await handleQueue(call("GET", `/api/v1/requests/${H(1)}`), d1Store(d1(db)), NOW)
    ).json()) as { signatures: { pq?: { publicKey: string; signature: string } }[] };
    assert.equal(read.signatures.length, 1);
    assert.equal(read.signatures[0]?.pq?.signature, verdict.pq.signature);
  });

  it("has room in the signatures table for the largest body the queue reads", () => {
    const db = database();
    db.prepare(
      "INSERT INTO requests (request_id, spec, deliverable, token, created_at, expires_at) VALUES (?, '{}', ?, 'ARL', ?, ?)",
    ).run(H(1), H(3), NOW, NOW + 60);
    const put = db.prepare(
      "INSERT INTO signatures (request_id, signer, verdict, posted_at) VALUES (?, ?, ?, ?)",
    );
    // Stored text is the body parsed and written again: never longer than the body plus the two
    // quotes around issuedAt.
    put.run(H(1), validator.address.toLowerCase(), "x".repeat(MAX_QUEUE_BODY + 2), NOW);
  });

  it("keeps the verdicts stored before the table was widened", async () => {
    const db = database("0012_");
    assert.equal((await open(db)).status, 201);
    assert.equal((await post(db, await signed())).status, 200);
    const before = db.prepare("SELECT * FROM signatures").all();
    for (const file of readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith(".sql") && f >= "0012_")
      .sort()) {
      db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
    }
    assert.deepEqual(db.prepare("SELECT * FROM signatures").all(), before);
    assert.equal((await post(db, await signedPostQuantum())).status, 200);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM signatures").get()?.["n"], 1);
  });

  it("answers in JSON when the database refuses to store a verdict", async () => {
    const db = database("0012_");
    assert.equal((await open(db)).status, 201);
    const refused = await post(db, await signedPostQuantum());
    assert.equal(refused.status, 503);
    assert.match(
      ((await refused.json()) as { error: string }).error,
      /could not be stored; post it again later/,
    );
  });
});
