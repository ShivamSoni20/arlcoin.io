import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { privateKeyToAccount } from "viem/accounts";

import {
  ATTESTATION_VERSION,
  BASE_MAINNET_TASK_DEPLOYMENTS,
  VERDICT_TYPES,
  verdictDomain,
} from "../../protocol/src/index.ts";
import {
  PASS_SHA256,
  PASS_TEXT,
  passDeliverable,
  testsPassSpec,
} from "../../verifier/src/claim.ts";
import {
  MATCH_SHA256,
  MATCH_TEXT,
  matchDeliverable,
  numbersMatchSpec,
  numbersOf,
} from "../../verifier/src/numbers.ts";
import {
  CALC_SHA256,
  CALC_TEXT,
  calcDeliverable,
  calcMatchSpec,
  calcOf,
} from "../../verifier/src/calc.ts";
import {
  CODE_SHA256,
  CODE_TEXT,
  codeDeliverable,
  codeOf,
  codeRunsSpec,
} from "../../verifier/src/code.ts";
import {
  SOURCE_SHA256,
  SOURCE_TEXT,
  sourceDeliverable,
  sourceMatchSpec,
  sourceOf,
} from "../../verifier/src/source.ts";
import { parseSpec, specHash } from "../../verifier/src/spec.ts";
import { handleHttp } from "../src/http.ts";
import { handleQueue, memoryStore, type QueueStore } from "../src/queue.ts";
import { envQueue, feeFromEnv, type QueueEnv } from "../src/queueEnv.ts";
import { arlTools } from "../src/tools.ts";
import {
  calcClaimOf,
  claimOf,
  codeClaimOf,
  numbersClaimOf,
  sourceClaimOf,
  type QueueCall,
} from "../src/verify.ts";

type Hex = `0x${string}`;
const EVAL = BASE_MAINNET_TASK_DEPLOYMENTS.ARL.evaluator;
const NOW = 1_800_000_000;
const REPO = "https://github.com/armanalabsai/arlcoin.io";
const COMMIT = "07d6c7859852c1d7657867bdfb3cee452e9420d6";
const DIRECTORY = "examples/partners/epochrail-signed-diff";
const ID: Hex = `0x${"ab".repeat(32)}`;

const first = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const second = privateKeyToAccount(
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
);
const validators = [first, second];

/** A chain where every validator but `poor` holds 1,000 ARL of free stake. */
function chain(poor: string[] = []) {
  return {
    getChainId: () => Promise.resolve(8453),
    getBlock: () => Promise.resolve({ number: 123n, timestamp: BigInt(NOW) }),
    readContract: (a: { functionName: string; args?: readonly unknown[] }) => {
      const who = String(a.args?.[0]).toLowerCase();
      if (a.functionName === "stakeOf") {
        return Promise.resolve(poor.includes(who) ? 0n : 1000n * 10n ** 18n);
      }
      return Promise.resolve(0n);
    },
  };
}

const queueOf =
  (store: QueueStore, options: Parameters<typeof handleQueue>[2] = NOW): QueueCall =>
  (request) =>
    handleQueue(request, store, options);

const pkt = (line: string) => (line.length + 4).toString(16).padStart(4, "0") + line;

/** The refs REPO advertises here: `main` and the tag `v1` both sit on COMMIT. */
const refs = (): Promise<Response> =>
  Promise.resolve(
    new Response(
      pkt("# service=git-upload-pack\n") +
        "0000" +
        pkt(`${COMMIT} HEAD\0symref=HEAD:refs/heads/main\n`) +
        pkt(`${COMMIT} refs/heads/main\n`) +
        pkt(`${COMMIT} refs/tags/v1\n`) +
        "0000",
      { headers: { "content-type": "application/x-git-upload-pack-advertisement" } },
    ),
  );

function tools(
  store: QueueStore,
  over: {
    poor?: string[];
    queue?: QueueCall;
    deployments?: typeof BASE_MAINNET_TASK_DEPLOYMENTS;
    retired?: Record<"ARL" | "USDC", readonly Hex[]>;
  } = {},
) {
  const all = arlTools({
    chain: chain(over.poor),
    queue: over.queue ?? queueOf(store),
    refs,
    ...(over.deployments ? { deployments: over.deployments } : {}),
    ...(over.retired ? { retired: over.retired } : {}),
  });
  const run = (name: string, args: Record<string, unknown>) => {
    const tool = all.find((t) => t.name === name);
    assert.ok(tool, name);
    return tool.run(args) as Promise<Record<string, unknown>>;
  };
  return { all, run };
}

async function vote(
  store: QueueStore,
  account: typeof first,
  request: { requestId: Hex; specHash: Hex; deliverable: Hex },
  approve: boolean,
) {
  const verdict = {
    ...request,
    approve,
    evidence: `0x${"00".repeat(32)}` as const,
    issuedAt: BigInt(NOW),
  };
  const signature = await account.signTypedData({
    domain: verdictDomain(8453, EVAL),
    types: VERDICT_TYPES,
    primaryType: "Verdict",
    message: verdict,
  });
  const res = await handleQueue(
    new Request(`https://arlcoin.io/api/v1/requests/${request.requestId}/signatures`, {
      method: "POST",
      body: JSON.stringify({
        version: ATTESTATION_VERSION,
        chainId: 8453,
        evaluator: EVAL,
        verdict: { ...verdict, issuedAt: verdict.issuedAt.toString() },
        signer: account.address,
        signature,
      }),
    }),
    store,
    NOW,
  );
  assert.equal(res.status, 200, await res.clone().text());
}

describe("tests-pass claim", () => {
  it("pins the passing result before anyone runs it", () => {
    assert.equal(createHash("sha256").update(PASS_TEXT).digest("hex"), PASS_SHA256);
    const spec = testsPassSpec({ repository: REPO, commit: COMMIT, directory: DIRECTORY });
    assert.deepEqual(spec.outputs, ["result.txt"]);
    assert.equal(spec.expected_exit_code, 0);
    assert.equal(spec.workdir, `repo/${DIRECTORY}`);
    // The hashes a real container run of this spec produced (recorded 2026-12-05).
    assert.equal(
      specHash(spec),
      "0x15bf6e7ad8e5813276eb89ff5c137a446aaf5767d0ce8e91bd3439f43e198344",
    );
    assert.equal(
      passDeliverable(spec),
      "0xf0ddbcb219c418bc34d57597db43049e8bad6a8028a9397946e21bd87ec19761",
    );
  });

  it("differs by runtime and reads a spec back as the claim it states", () => {
    const node = testsPassSpec({ repository: REPO, commit: COMMIT });
    const python = testsPassSpec({ repository: REPO, commit: COMMIT, runtime: "python" });
    assert.notEqual(specHash(node), specHash(python));
    assert.match(python.container_digest, /^docker\.io\/library\/python@sha256:[0-9a-f]{64}$/);
    assert.deepEqual(claimOf(python, passDeliverable(python)), {
      kind: "tests-pass",
      repository: REPO,
      commit: COMMIT,
      directory: "",
      runtime: "python",
    });
    // With dependencies: the spec names the install, the command stays the project's own.
    const npm = testsPassSpec({ repository: REPO, commit: COMMIT, runtime: "npm" });
    assert.equal(npm.install, "npm");
    assert.equal(npm.container_digest, node.container_digest);
    assert.match(npm.command.at(-1) ?? "", /^npm test > /);
    assert.deepEqual(npm.limits, { seconds: 600, memory_mb: 1024, cpus: 1 });
    const pytest = testsPassSpec({ repository: REPO, commit: COMMIT, runtime: "pytest" });
    assert.equal(pytest.install, "pip");
    assert.match(pytest.command.at(-1) ?? "", /^PYTHONPATH="\$PWD\/\.arl-deps" python -m pytest /);
    assert.equal(node.install, undefined);
    assert.equal(python.install, undefined);
    for (const [runtime, spec] of [
      ["npm", npm],
      ["pytest", pytest],
    ] as const) {
      assert.equal(claimOf(spec, passDeliverable(spec))?.runtime, runtime);
    }
    // Another deliverable, or a spec that only looks alike, is not the claim.
    assert.equal(claimOf(node, `0x${"11".repeat(32)}`), undefined);
    const altered = parseSpec({
      ...node,
      command: ["sh", "-c", "echo tests-pass > /out/result.txt"],
    });
    assert.equal(claimOf(altered, passDeliverable(altered)), undefined);
  });
});

describe("verification tools", () => {
  it("opens a request for the claim and reports it pending, then approved", async () => {
    const store = memoryStore();
    const t = tools(store);
    assert.deepEqual(
      t.all.slice(-6).map((x) => x.name),
      [
        "arl_request_verification",
        "arl_get_verification",
        "arl_request_numbers_check",
        "arl_request_calc_check",
        "arl_request_source_check",
        "arl_request_code_check",
      ],
    );
    const opened = await t.run("arl_request_verification", {
      repository: REPO,
      commit: COMMIT,
      directory: DIRECTORY,
      agentId: "42",
      assistant: " Claude ",
    });
    assert.equal(opened.status, "open");
    const requestId = opened.requestId as Hex;
    assert.match(requestId, /^0x[0-9a-f]{64}$/);
    assert.equal(opened.proof, `https://arlcoin.io/verify/?id=${requestId}`);
    assert.equal(opened.evaluator, EVAL);
    assert.equal(
      opened.deliverable,
      "0xf0ddbcb219c418bc34d57597db43049e8bad6a8028a9397946e21bd87ec19761",
    );

    // What validators read from the queue is the spec the tool built, unchanged.
    const queued = await store.getRequest(requestId);
    assert.equal(specHash(parseSpec(queued?.spec)), opened.specHash);
    assert.equal(queued?.agentId, "42");
    assert.equal(queued.assistant, "claude");

    const pending = await t.run("arl_get_verification", { requestId });
    assert.equal(pending.status, "pending");
    assert.deepEqual(pending.claim, {
      kind: "tests-pass",
      repository: REPO,
      commit: COMMIT,
      directory: DIRECTORY,
      runtime: "node",
    });

    const about = {
      requestId,
      specHash: opened.specHash as Hex,
      deliverable: opened.deliverable as Hex,
    };
    await vote(store, first, about, true);
    assert.equal((await t.run("arl_get_verification", { requestId })).status, "pending");
    await vote(store, second, about, true);
    const done = await t.run("arl_get_verification", { requestId });
    assert.equal(done.status, "approved");
    assert.equal((done.approvals as string[]).length, 2);
    assert.equal(done.block, "123");
    assert.equal(done.agentId, "42");
    assert.equal(done.assistant, "claude");
    assert.match(String(done.meaning), /every test passed/);

    // An agent on another platform is named by its account there.
    const onAcp = await t.run("arl_request_verification", {
      repository: REPO,
      commit: COMMIT,
      subject: { platform: "virtuals-acp", account: "0x00000000000000000000000000000000000000AA" },
    });
    assert.deepEqual((await store.getRequest(onAcp.requestId as Hex))?.subject, {
      platform: "virtuals-acp",
      account: "0x00000000000000000000000000000000000000aa",
    });
    assert.deepEqual(
      (await t.run("arl_get_verification", { requestId: onAcp.requestId })).subject,
      {
        platform: "virtuals-acp",
        account: "0x00000000000000000000000000000000000000aa",
      },
    );
  });

  it("reports a failed re-run as rejected and never counts a signer without stake", async () => {
    const store = memoryStore();
    const t = tools(store);
    const opened = await t.run("arl_request_verification", { repository: REPO, commit: COMMIT });
    const about = {
      requestId: opened.requestId as Hex,
      specHash: opened.specHash as Hex,
      deliverable: opened.deliverable as Hex,
    };
    await vote(store, first, about, false);
    await vote(store, second, about, false);
    const rejected = await t.run("arl_get_verification", { requestId: about.requestId });
    assert.equal(rejected.status, "rejected");
    assert.match(String(rejected.meaning), /does not hold/);

    // The same two signatures from signers without stake decide nothing.
    const poor = tools(store, { poor: validators.map((v) => v.address.toLowerCase()) });
    const undecided = await poor.run("arl_get_verification", { requestId: about.requestId });
    assert.equal(undecided.status, "pending");
    assert.equal(undecided.ignored, 2);

    // A signature about another spec does not count either.
    const other = memoryStore();
    const o = tools(other);
    const again = await o.run("arl_request_verification", { repository: REPO, commit: COMMIT });
    const wrong = {
      requestId: again.requestId as Hex,
      specHash: `0x${"22".repeat(32)}` as const,
      deliverable: again.deliverable as Hex,
    };
    await vote(other, first, wrong, true);
    await vote(other, second, wrong, true);
    const still = await o.run("arl_get_verification", { requestId: again.requestId });
    assert.equal(still.status, "pending");
    assert.equal(still.ignored, 2);
  });

  it("still reads a proof signed for an earlier evaluator after a redeploy", async () => {
    const store = memoryStore();
    const opened = await tools(store).run("arl_request_verification", {
      repository: REPO,
      commit: COMMIT,
    });
    const about = {
      requestId: opened.requestId as Hex,
      specHash: opened.specHash as Hex,
      deliverable: opened.deliverable as Hex,
    };
    await vote(store, first, about, true);
    await vote(store, second, about, true);

    // The evaluator is redeployed: EVAL is now an earlier one.
    const NEXT: Hex = "0x00000000000000000000000000000000000000E1";
    const deployments = {
      ...BASE_MAINNET_TASK_DEPLOYMENTS,
      ARL: { ...BASE_MAINNET_TASK_DEPLOYMENTS.ARL, evaluator: NEXT },
    };
    const known = tools(store, { deployments, retired: { ARL: [EVAL], USDC: [] } });
    const kept = await known.run("arl_get_verification", { requestId: about.requestId });
    assert.equal(kept.status, "approved");
    assert.equal(kept.evaluator, EVAL);
    assert.equal(kept.ignored, 0);

    // An evaluator that was never ours decides nothing, and neither do signers without stake.
    const unknown = tools(store, { deployments, retired: { ARL: [], USDC: [] } });
    const lost = await unknown.run("arl_get_verification", { requestId: about.requestId });
    assert.notEqual(lost.status, "approved");
    assert.equal(lost.ignored, 2);
    const poor = tools(store, {
      deployments,
      retired: { ARL: [EVAL], USDC: [] },
      poor: validators.map((v) => v.address.toLowerCase()),
    });
    const unstaked = await poor.run("arl_get_verification", { requestId: about.requestId });
    assert.notEqual(unstaked.status, "approved");
    assert.equal(unstaked.ignored, 2);
  });

  it("pins a branch, a tag or a short id to the commit it names", async () => {
    const store = memoryStore();
    const t = tools(store);
    const full = await t.run("arl_request_verification", { repository: REPO, commit: COMMIT });
    assert.equal(full.resolved, undefined);
    for (const ref of ["main", "v1", COMMIT.slice(0, 7), " main "]) {
      const out = await t.run("arl_request_verification", { repository: REPO, commit: ref });
      assert.equal(out.status, "open");
      assert.deepEqual(out.resolved, { from: ref.trim(), commit: COMMIT });
      assert.equal((out.claim as { commit: string }).commit, COMMIT);
      // The request is the same claim as one opened with the full id.
      assert.equal(out.specHash, full.specHash);
      const read = await t.run("arl_get_verification", { requestId: out.requestId });
      assert.equal((read.claim as { commit: string }).commit, COMMIT);
    }
  });

  it("refuses what cannot be pinned", async () => {
    const t = tools(memoryStore());
    const bad = (args: Record<string, unknown>, message: RegExp) =>
      assert.rejects(t.run("arl_request_verification", args), (e: Error) => {
        assert.equal(e.name, "ToolInputError");
        assert.match(e.message, message);
        return true;
      });
    await bad({ repository: "git@github.com:a/b.git", commit: COMMIT }, /https/);
    await bad({ repository: REPO, commit: "no-such-branch" }, /no branch or tag named/);
    await bad({ repository: REPO, commit: "abcdef0" }, /full commit id/);
    await bad({ repository: REPO, commit: COMMIT.toUpperCase() }, /full commit id/);
    await bad({ repository: REPO, commit: "a b" }, /branch, a tag or a short id/);
    await bad({ repository: REPO, commit: COMMIT, runtime: "ruby" }, /runtime/);
    await bad({ repository: REPO, commit: COMMIT, directory: "../etc" }, /relative path/);
    await bad({ repository: REPO, commit: COMMIT, token: "ETH" }, /token/);
    await bad({ repository: REPO, commit: COMMIT, agentId: "x" }, /agentId/);
    await bad({ repository: REPO, commit: COMMIT, subject: { platform: "acp" } }, /subject/);
    await bad({ repository: REPO, commit: COMMIT, assistant: "<b>gpt</b>" }, /assistant/);
    await assert.rejects(t.run("arl_get_verification", { requestId: "0x12" }), /64 hex/);
    await assert.rejects(t.run("arl_get_verification", { requestId: ID }), /no such request/);
  });

  it("returns the fee terms instead of opening a request when the queue charges", async () => {
    const store = memoryStore();
    const recipient = "0x00000000000000000000000000000000000000fe";
    const fee = feeFromEnv({ FEE_RECIPIENT: recipient, FEE_ARL: "5000000000000000000" });
    assert.deepEqual(fee, { recipient, arl: 5000000000000000000n });
    assert.equal(feeFromEnv({ FEE_RECIPIENT: recipient }), undefined);
    assert.equal(feeFromEnv({ FEE_ARL: "1" }), undefined);
    const arl = BASE_MAINNET_TASK_DEPLOYMENTS.ARL.token;
    const paid: Hex = `0x${"cd".repeat(32)}`;
    const t = tools(store, {
      queue: queueOf(store, {
        now: NOW,
        fee,
        readTransfers: (tx) =>
          Promise.resolve(
            tx === paid ? [{ token: arl, to: recipient, amount: 5000000000000000000n }] : [],
          ),
      }),
    });
    const asked = await t.run("arl_request_verification", { repository: REPO, commit: COMMIT });
    assert.equal(asked.status, "payment_required");
    assert.equal(await store.countOpen(NOW), 0);
    const terms = asked.fee as { recipient: string; accepts: { token: string; amount: string }[] };
    assert.equal(terms.recipient, recipient);
    assert.deepEqual(
      terms.accepts.map((a) => [a.token, a.amount]),
      [["ARL", "5000000000000000000"]],
    );
    const opened = await t.run("arl_request_verification", {
      repository: REPO,
      commit: COMMIT,
      paymentTx: paid,
    });
    assert.equal(opened.status, "open");
    assert.equal(await store.countOpen(NOW), 1);
  });

  it("answers 503 through the hosted queue until its database is bound", async () => {
    const receipts = {
      getTransactionReceipt: () => Promise.reject(new Error("unused")),
      getBlock: () => Promise.reject(new Error("unused")),
      readContract: () => Promise.reject(new Error("unused")),
    };
    const bound: { env?: QueueEnv } = {};
    const t = tools(memoryStore(), { queue: envQueue(() => bound.env, receipts) });
    await assert.rejects(
      t.run("arl_request_verification", { repository: REPO, commit: COMMIT }),
      /503: the request queue is not configured/,
    );
    bound.env = {};
    await assert.rejects(t.run("arl_get_verification", { requestId: ID }), /503/);
  });

  it("serves both tools over the HTTP API", async () => {
    const store = memoryStore();
    const t = tools(store);
    const post = await handleHttp(
      new Request("https://arlcoin.io/api/v1/verifications", {
        method: "POST",
        body: JSON.stringify({ repository: REPO, commit: COMMIT, runtime: "python" }),
      }),
      t.all,
    );
    assert.equal(post.status, 200);
    const opened = (await post.json()) as { requestId: string; status: string };
    assert.equal(opened.status, "open");
    const get = await handleHttp(
      new Request(`https://arlcoin.io/api/v1/verifications/${opened.requestId}`),
      t.all,
    );
    assert.equal(get.status, 200);
    assert.equal(get.headers.get("cache-control"), "no-store");
    const read = (await get.json()) as { status: string; claim: { runtime: string } };
    assert.equal(read.status, "pending");
    assert.equal(read.claim.runtime, "python");
    const bad = await handleHttp(
      new Request("https://arlcoin.io/api/v1/verifications", {
        method: "POST",
        body: JSON.stringify({ repository: REPO, commit: "no-such-branch" }),
      }),
      t.all,
    );
    assert.equal(bad.status, 400);
    const missing = await handleHttp(
      new Request(`https://arlcoin.io/api/v1/verifications/${ID}`),
      t.all,
    );
    assert.equal(missing.status, 400);
  });
});

describe("numbers-match claim", () => {
  const FILE = "https://example.org/invoices.csv";
  // SHA-256 of examples/verify-numbers/invoices.csv.
  const SHA = "29e43125423842995f8373d5b5aa2b55b92bd360ecfb0df107886ae65077cf2d";
  const checks = [
    { column: "amount", is: "sum", equals: "5000.00" },
    { column: "amount", is: "count", equals: "4" },
  ] as const;

  it("pins the matching result before anyone runs it", () => {
    assert.equal(createHash("sha256").update(MATCH_TEXT).digest("hex"), MATCH_SHA256);
    assert.equal(
      createHash("sha256")
        .update(
          readFileSync(new URL("../../../examples/verify-numbers/invoices.csv", import.meta.url)),
        )
        .digest("hex"),
      SHA,
    );
    const spec = numbersMatchSpec({ file: FILE, sha256: SHA, checks });
    assert.deepEqual(spec.inputs, [{ kind: "file", path: "data.csv", url: FILE, sha256: SHA }]);
    assert.deepEqual(spec.outputs, ["result.txt"]);
    assert.equal(spec.expected_exit_code, 0);
    // The hashes a real container run of this spec produced (recorded 2026-12-05).
    assert.equal(
      specHash(spec),
      "0xd5f96faf67d72a9c3b2f98dc956717f2283cde008b6666f89d52ca1bf4aa63e1",
    );
    assert.equal(
      matchDeliverable(spec),
      "0x877e0fc865bce9fc4a3575f5053ffe31a7cb8a2744147684bf2311daa788aceb",
    );
  });

  it("reads a spec back as the figures it states, and nothing that only looks alike", () => {
    const spec = numbersMatchSpec({ file: FILE, sha256: SHA, checks });
    assert.deepEqual(numbersOf(spec), { file: FILE, sha256: SHA, checks: [...checks] });
    assert.deepEqual(numbersClaimOf(spec, matchDeliverable(spec)), {
      kind: "numbers-match",
      file: FILE,
      sha256: SHA,
      checks: [...checks],
    });
    assert.equal(numbersClaimOf(spec, `0x${"11".repeat(32)}`), undefined);
    const altered = parseSpec({
      ...spec,
      command: ["python", "-c", "open('/out/result.txt','w').write('numbers-match\\n')", "[]"],
    });
    assert.equal(numbersOf(altered), undefined);
    assert.equal(claimOf(spec, matchDeliverable(spec)), undefined);
    for (const equals of ["5,000.00", "5e3", "", " 5000"]) {
      assert.throws(
        () => numbersMatchSpec({ file: FILE, sha256: SHA, checks: [{ ...checks[0], equals }] }),
        /plain number/,
      );
    }
    assert.throws(() => numbersMatchSpec({ file: FILE, sha256: SHA, checks: [] }), /1 to 16/);
  });

  it("opens the check, reports it pending, then approved, and words the badge", async () => {
    const store = memoryStore();
    const t = tools(store);
    const opened = await t.run("arl_request_numbers_check", {
      file: FILE,
      sha256: SHA,
      checks,
    });
    assert.equal(opened.status, "open");
    const requestId = opened.requestId as Hex;
    assert.equal(
      opened.deliverable,
      "0x877e0fc865bce9fc4a3575f5053ffe31a7cb8a2744147684bf2311daa788aceb",
    );
    const about = {
      requestId,
      specHash: opened.specHash as Hex,
      deliverable: opened.deliverable as Hex,
    };
    const pending = await t.run("arl_get_verification", { requestId });
    assert.equal(pending.status, "pending");
    assert.deepEqual(pending.claim, {
      kind: "numbers-match",
      file: FILE,
      sha256: SHA,
      checks: [...checks],
    });
    await vote(store, first, about, true);
    await vote(store, second, about, true);
    const done = await t.run("arl_get_verification", { requestId });
    assert.equal(done.status, "approved");
    assert.match(String(done.meaning), /every stated figure held/);
    const badge = await handleHttp(
      new Request(`https://arlcoin.io/api/v1/verifications/${requestId}/badge.svg`),
      t.all,
    );
    assert.match(await badge.text(), /figures match/);
  });

  it("refuses figures that cannot be pinned, also over the HTTP API", async () => {
    const t = tools(memoryStore());
    const bad = (args: Record<string, unknown>, message: RegExp) =>
      assert.rejects(t.run("arl_request_numbers_check", args), (e: Error) => {
        assert.equal(e.name, "ToolInputError");
        assert.match(e.message, message);
        return true;
      });
    await bad({ file: "http://example.org/a.csv", sha256: SHA, checks }, /https/);
    await bad({ file: FILE, sha256: "abc", checks }, /SHA-256/);
    await bad({ file: FILE, sha256: SHA }, /checks/);
    await bad({ file: FILE, sha256: SHA, checks: [{ column: "amount", is: "median" }] }, /one of/);
    await bad({ file: FILE, sha256: SHA, checks: ["amount"] }, /column/);
    const post = await handleHttp(
      new Request("https://arlcoin.io/api/v1/verifications/numbers", {
        method: "POST",
        body: JSON.stringify({ file: FILE, sha256: SHA, checks }),
      }),
      t.all,
    );
    assert.equal(post.status, 200);
    assert.equal(((await post.json()) as { status: string }).status, "open");
  });
});

describe("calc-match claim", () => {
  const checks = [
    { expr: "340*12/100", equals: "40.80" },
    { expr: "200000*(0.035/12)/(1-(1+0.035/12)**-360)", equals: "898.09" },
  ] as const;

  it("pins the matching result before anyone runs it, with no input file", () => {
    assert.equal(createHash("sha256").update(CALC_TEXT).digest("hex"), CALC_SHA256);
    const spec = calcMatchSpec(checks);
    assert.deepEqual(spec.inputs, []);
    assert.deepEqual(spec.outputs, ["result.txt"]);
    assert.equal(spec.expected_exit_code, 0);
    assert.deepEqual(calcOf(spec), [...checks]);
    assert.equal(calcClaimOf(spec, calcDeliverable(spec))?.kind, "calc-match");
    assert.equal(calcClaimOf(spec, `0x${"11".repeat(32)}`), undefined);
    assert.equal(numbersOf(spec), undefined);
    assert.equal(claimOf(spec, calcDeliverable(spec)), undefined);
  });

  it("refuses anything but plain arithmetic", () => {
    for (const expr of ["__import__('os')", "2^3", "abs(-1)", "1e3", "", "1".repeat(201)]) {
      assert.throws(() => calcMatchSpec([{ expr, equals: "1" }]), /calculation/);
    }
    assert.throws(() => calcMatchSpec([{ expr: "1+1", equals: "2,0" }]), /plain number/);
    assert.throws(() => calcMatchSpec([]), /1 to 16/);
  });

  it("opens the check, reports it approved, and words the badge, also over HTTP", async () => {
    const store = memoryStore();
    const t = tools(store);
    const opened = await t.run("arl_request_calc_check", { checks });
    assert.equal(opened.status, "open");
    const requestId = opened.requestId as Hex;
    const about = {
      requestId,
      specHash: opened.specHash as Hex,
      deliverable: opened.deliverable as Hex,
    };
    const pending = await t.run("arl_get_verification", { requestId });
    assert.equal(pending.status, "pending");
    assert.deepEqual(pending.claim, { kind: "calc-match", checks: [...checks] });
    await vote(store, first, about, true);
    await vote(store, second, about, true);
    const done = await t.run("arl_get_verification", { requestId });
    assert.equal(done.status, "approved");
    assert.match(String(done.meaning), /every stated result held/);
    const badge = await handleHttp(
      new Request(`https://arlcoin.io/api/v1/verifications/${requestId}/badge.svg`),
      t.all,
    );
    assert.match(await badge.text(), /calculation holds/);
    const post = await handleHttp(
      new Request("https://arlcoin.io/api/v1/verifications/calc", {
        method: "POST",
        body: JSON.stringify({ checks: [{ expr: "2+2", equals: "4" }] }),
      }),
      t.all,
    );
    assert.equal(post.status, 200);
    await assert.rejects(t.run("arl_request_calc_check", { checks: "2+2" }), /checks/);
  });
});

describe("source-match claim", () => {
  const source = "Ara toplam: 1.234,56 TL\r\nKDV %20: 246,91 TL\nGenel toplam: 1.481,47 TL";
  const figures = [
    { label: "Genel toplam", equals: "1481.47" },
    { label: "KDV", equals: "246.91" },
  ];

  it("carries the document in the spec and pins the matching result", () => {
    assert.equal(createHash("sha256").update(SOURCE_TEXT).digest("hex"), SOURCE_SHA256);
    const spec = sourceMatchSpec(source, figures);
    assert.deepEqual(spec.inputs, []);
    assert.equal(spec.command[3], source.replace(/\r\n/g, "\n"));
    assert.deepEqual(sourceOf(spec)?.figures, figures);
    assert.equal(sourceClaimOf(spec, sourceDeliverable(spec))?.kind, "source-match");
    assert.equal(sourceClaimOf(spec, `0x${"11".repeat(32)}`), undefined);
    assert.equal(calcOf(spec), undefined);
    assert.equal(codeOf(spec), undefined);
  });

  it("refuses an empty or oversized document and figures that are not plain numbers", () => {
    assert.throws(() => sourceMatchSpec(" ", figures), /document text/);
    assert.throws(() => sourceMatchSpec("ş".repeat(9000), figures), /bytes/);
    assert.throws(() => sourceMatchSpec(source, [{ label: "", equals: "1.481,47" }]), /plain/);
    assert.throws(() => sourceMatchSpec(source, []), /1 to 16/);
  });

  it("opens the check and words the badge, also over HTTP", async () => {
    const store = memoryStore();
    const t = tools(store);
    const opened = await t.run("arl_request_source_check", { source, figures });
    const requestId = opened.requestId as Hex;
    const about = {
      requestId,
      specHash: opened.specHash as Hex,
      deliverable: opened.deliverable as Hex,
    };
    const pending = await t.run("arl_get_verification", { requestId });
    assert.equal((pending.claim as { kind: string }).kind, "source-match");
    await vote(store, first, about, true);
    await vote(store, second, about, true);
    const done = await t.run("arl_get_verification", { requestId });
    assert.match(String(done.meaning), /every stated figure is in it/);
    const badge = await handleHttp(
      new Request(`https://arlcoin.io/api/v1/verifications/${requestId}/badge.svg`),
      t.all,
    );
    assert.match(await badge.text(), /figures in source/);
    const post = await handleHttp(
      new Request("https://arlcoin.io/api/v1/verifications/source", {
        method: "POST",
        body: JSON.stringify({ source: "Total 12", figures: [{ equals: "12" }] }),
      }),
      t.all,
    );
    assert.equal(post.status, 200);
  });
});

describe("code-runs claim", () => {
  it("pins the result for both languages and reads each back", () => {
    assert.equal(createHash("sha256").update(CODE_TEXT).digest("hex"), CODE_SHA256);
    const py = codeRunsSpec({ language: "python", code: "print(2)\r\n", output: "2" });
    const js = codeRunsSpec({ language: "node", code: "console.log(2)", output: "" });
    assert.notEqual(py.container_digest, js.container_digest);
    assert.deepEqual(codeOf(py), { language: "python", code: "print(2)\n", output: "2" });
    assert.deepEqual(codeOf(js), { language: "node", code: "console.log(2)", output: "" });
    assert.equal(codeClaimOf(js, codeDeliverable(js))?.kind, "code-runs");
    assert.equal(sourceOf(js), undefined);
    assert.throws(
      () => codeRunsSpec({ language: "ruby" as "node", code: "1", output: "" }),
      /language/,
    );
    assert.throws(() => codeRunsSpec({ language: "node", code: "  ", output: "" }), /code/);
  });

  it("checks one line of the output and reads the line back", () => {
    const one = codeRunsSpec({ language: "python", code: "print(1)", output: "1", line: 1 });
    assert.equal(one.command[5], "1");
    assert.deepEqual(codeOf(one), { language: "python", code: "print(1)", output: "1", line: 1 });
    assert.notEqual(
      codeDeliverable(one),
      codeDeliverable(codeRunsSpec({ language: "python", code: "print(1)", output: "1" })),
    );
    for (const bad of [0, 1.5, 201]) {
      assert.throws(
        () => codeRunsSpec({ language: "node", code: "1", output: "1", line: bad }),
        /line/,
      );
    }
    assert.throws(
      () => codeRunsSpec({ language: "node", code: "1", output: "1\n2", line: 1 }),
      /one line/,
    );
  });

  it("opens the check and words the badge, also over HTTP", async () => {
    const store = memoryStore();
    const t = tools(store);
    const opened = await t.run("arl_request_code_check", { code: "print(6*7)", output: "42" });
    const requestId = opened.requestId as Hex;
    const about = {
      requestId,
      specHash: opened.specHash as Hex,
      deliverable: opened.deliverable as Hex,
    };
    await vote(store, first, about, false);
    await vote(store, second, about, false);
    const done = await t.run("arl_get_verification", { requestId });
    assert.equal(done.status, "rejected");
    assert.equal((done.claim as { language: string }).language, "python");
    const badge = await handleHttp(
      new Request(`https://arlcoin.io/api/v1/verifications/${requestId}/badge.svg`),
      t.all,
    );
    assert.match(await badge.text(), /code fails/);
    const post = await handleHttp(
      new Request("https://arlcoin.io/api/v1/verifications/code", {
        method: "POST",
        body: JSON.stringify({ language: "node", code: "console.log(1)" }),
      }),
      t.all,
    );
    assert.equal(post.status, 200);
  });
});
