import { Agent } from "@mastra/core/agent";

import { buildAgent } from "./agent.ts";
import { FakeArlClient, fakeAgentApi } from "./fake-client.ts";
import { VerifiedJobWorkflow } from "./workflow.ts";

type RunnableTool = {
  execute?: (input: unknown, context?: unknown) => Promise<unknown>;
};

/** Executes real Mastra tool objects directly; no model, key, RPC, API or network is used. */
export async function runDemo() {
  const client = new FakeArlClient();
  client.verdicts.push("Submitted", "Completed", "Completed");
  const workflow = new VerifiedJobWorkflow(client, { pollIntervalMs: 0, sleep: async () => {} });
  const { agent, tools } = buildAgent(workflow, {
    api: "https://api.test/v1",
    fetch: fakeAgentApi(),
  });
  if (!(agent instanceof Agent)) throw new Error("demo must construct a Mastra Agent");

  const execute = async (name: keyof typeof tools, input: unknown) => {
    const tool = tools[name] as RunnableTool;
    if (!tool.execute) throw new Error(`Tool ${name} does not have an execute function`);
    return tool.execute(input, {});
  };

  const providerRecord = await execute("readProviderRecord", { agentId: "1221687" });
  const opened = (await execute("openAndFundJob", {
    specUri: "https://example.test/reports.arl-reexec.json",
    providerAgentId: "1221687",
    budget: "1",
  })) as { jobId: string };
  await execute("submitWork", {
    jobId: opened.jobId,
    deliverable: "The reports agree on the stated trend.",
  });
  const verdict = (await execute("waitForVerdict", { jobId: opened.jobId, maxAttempts: 3 })) as {
    verdict: string;
    attempts: number;
  };
  const payment = (await execute("releasePayment", { jobId: opened.jobId })) as {
    released: boolean;
  };
  const receipt = await execute("readJobReceipt", { jobId: opened.jobId });

  process.stdout.write(`provider record: ${JSON.stringify(providerRecord)}\n`);
  process.stdout.write(`job: ${opened.jobId}\n`);
  process.stdout.write(`verdict: ${verdict.verdict} (${verdict.attempts} reads)\n`);
  process.stdout.write(`payment released: ${String(payment.released)}\n`);
  process.stdout.write(`receipt: ${JSON.stringify(receipt)}\n`);
  return { providerRecord, jobId: opened.jobId, verdict, payment, receipt, calls: client.calls };
}

runDemo().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
