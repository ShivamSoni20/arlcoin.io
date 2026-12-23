import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Agent } from "@mastra/core/agent";

import { buildAgent } from "./agent.ts";
import { FakeArlClient, fakeAgentApi } from "./fake-client.ts";
import { VerifiedJobWorkflow } from "./workflow.ts";

type RunnableTool = {
  execute?: (input: unknown, context?: unknown) => Promise<unknown>;
  description?: string;
  id?: string;
};

function harness(client = new FakeArlClient()) {
  const workflow = new VerifiedJobWorkflow(client, { pollIntervalMs: 0, sleep: async () => {} });
  const { agent, tools } = buildAgent(workflow, {
    api: "https://api.test/v1",
    fetch: fakeAgentApi(),
  });
  const call = async (name: keyof typeof tools, input: unknown) => {
    const tool = tools[name] as RunnableTool;
    const execute = tool.execute;
    if (!execute) throw new Error(`${name} should be executable`);
    return execute(input, {});
  };
  return { agent, client, tools, call, workflow };
}

void describe("Mastra verified-job example", () => {
  void it("builds a Mastra agent with executable ARL tools", () => {
    const { agent, tools } = harness();
    assert.ok(agent instanceof Agent);
    assert.deepEqual(Object.keys(tools).sort(), [
      "openAndFundJob",
      "readJobReceipt",
      "readProviderRecord",
      "releasePayment",
      "submitWork",
      "waitForVerdict",
    ]);
    for (const tool of Object.values(tools)) {
      assert.equal(typeof tool.execute, "function");
      assert.ok(tool.description && tool.description.length > 10);
    }
  });

  void it("releases payment only after a passing verdict", async () => {
    const { client, call } = harness();
    client.verdicts.push("Submitted", "Completed", "Completed");

    const record = await call("readProviderRecord", { agentId: "1221687" });
    assert.deepEqual(record, {
      agentId: "1221687",
      registered: true,
      record: { approved: 3, rejected: 0, expired: 0 },
    });
    const opened = (await call("openAndFundJob", {
      specUri: "https://example.test/report.arl-reexec.json",
      providerAgentId: "1221687",
      budget: "2",
    })) as { jobId: string; status: string; created: boolean; funded: boolean };
    const submitted = (await call("submitWork", {
      jobId: opened.jobId,
      deliverable: "The sample report is complete.",
    })) as { submitted: boolean };
    const verdict = (await call("waitForVerdict", { jobId: opened.jobId, maxAttempts: 3 })) as {
      verdict: string;
      attempts: number;
    };
    const payment = (await call("releasePayment", { jobId: opened.jobId })) as {
      released: boolean;
      verdict: string;
    };
    const receipt = await call("readJobReceipt", { jobId: opened.jobId });

    const names = client.calls.map(([name]) => name);
    assert.ok(names.indexOf("createJob") < names.indexOf("setBudget"));
    assert.ok(names.indexOf("setBudget") < names.indexOf("fund"));
    assert.ok(names.indexOf("fund") < names.indexOf("submit"));
    assert.ok(names.indexOf("submit") < names.indexOf("readVerdict"));
    assert.ok(names.indexOf("readVerdict") < names.indexOf("releasePayment"));
    assert.equal(opened.status, "Funded");
    assert.equal(opened.created, true);
    assert.equal(opened.funded, true);
    assert.equal(submitted.submitted, true);
    assert.equal(verdict.verdict, "approved");
    assert.equal(verdict.attempts, 2);
    assert.equal(payment.released, true);
    assert.equal(payment.verdict, "approved");
    assert.equal(client.releaseCalls, 1);
    assert.equal(client.releasedJobs.has(opened.jobId), true);
    assert.deepEqual(receipt, client.receipt);
  });

  void it("does not release payment when the verdict fails", async () => {
    const { client, call } = harness();
    const opened = (await call("openAndFundJob", {
      specUri: "https://example.test/review.arl-reexec.json",
      providerAgentId: "1221687",
      budget: "1",
    })) as { jobId: string };
    await call("submitWork", { jobId: opened.jobId, deliverable: "Rejected result" });
    client.verdicts.push("Rejected", "Rejected");

    const verdict = (await call("waitForVerdict", { jobId: opened.jobId })) as {
      verdict: string;
    };
    const payment = (await call("releasePayment", { jobId: opened.jobId })) as {
      released: boolean;
      verdict: string;
    };
    const receipt = await call("readJobReceipt", { jobId: opened.jobId });

    assert.equal(verdict.verdict, "rejected");
    assert.equal(payment.released, false);
    assert.equal(payment.verdict, "rejected");
    assert.equal(client.releaseCalls, 0);
    assert.equal(client.releasedJobs.has(opened.jobId), false);
    assert.equal(
      client.calls.some(([name]) => name === "releasePayment"),
      false,
    );
    assert.deepEqual(receipt, client.receipt);
  });

  void it("rejects bad input before the client is called", async () => {
    const { client, call } = harness();
    const invalidAttempts = (await call("waitForVerdict", {
      jobId: "701",
      maxAttempts: 0,
    })) as { error?: boolean; message?: string };
    const invalidSpec = (await call("openAndFundJob", {
      specUri: "not-a-uri",
      providerAgentId: "1221687",
      budget: "1",
    })) as { error?: boolean; message?: string };

    assert.equal(invalidAttempts.error, true);
    assert.match(String(invalidAttempts.message), /maxAttempts/);
    assert.equal(invalidSpec.error, true);
    assert.match(String(invalidSpec.message), /specUri/);
    assert.equal(client.calls.length, 0);
  });
});
