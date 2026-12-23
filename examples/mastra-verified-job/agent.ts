import { Agent } from "@mastra/core/agent";

import { buildTools, type ProviderRecordOptions } from "./tools.ts";
import type { VerifiedJobWorkflow } from "./workflow.ts";

/** Mastra agent whose tools open a verified job, submit work, read the verdict and pay only on a pass. */
export function buildAgent(workflow: VerifiedJobWorkflow, options: ProviderRecordOptions = {}) {
  const tools = buildTools(workflow, options);
  const agent = new Agent({
    id: "arl-verified-job",
    name: "ARL Verified Job Agent",
    instructions: [
      "Read the provider's ARL record, then open and fund a verified job, submit the deliverable,",
      "and poll the committee verdict. Release the escrowed payment only when the verdict is",
      "approved. If the verdict is rejected, expired, pending or timed out, do not release payment.",
      "Read the portable receipt only after the job is finalized. Never claim a pending job has passed.",
    ].join(" "),
    model: "openai/gpt-5",
    tools,
  });
  return { agent, tools };
}
