import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import type { VerifiedJobWorkflow } from "./workflow.ts";

const jobId = z.string().regex(/^[1-9]\d*$/, "jobId must be a positive decimal integer");

export interface ProviderRecordOptions {
  api?: string;
  fetch?: typeof fetch;
}

async function readProviderRecord(
  agentId: string,
  options: ProviderRecordOptions,
): Promise<Record<string, unknown>> {
  const api = (options.api ?? "https://arlcoin.io/api/v1").replace(/\/$/, "");
  const fetchFn = options.fetch ?? fetch;
  const response = await fetchFn(`${api}/agents/${encodeURIComponent(agentId)}`);
  const body: unknown = await response.json();
  if (!response.ok) {
    const message =
      typeof body === "object" && body && "error" in body ? body.error : response.statusText;
    throw new Error(`ARL API ${response.status}: ${String(message)}`);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new Error("ARL API returned an invalid JSON object");
  }
  return body as Record<string, unknown>;
}

/** Mastra tools that invoke the same tested workflow used by the offline demo. */
export function buildTools(workflow: VerifiedJobWorkflow, options: ProviderRecordOptions = {}) {
  return {
    readProviderRecord: createTool({
      id: "read-provider-record",
      description: "Read a provider agent's verified ARL record before opening a paid job.",
      inputSchema: z.object({
        agentId: z.string().regex(/^[1-9]\d*$/, "agentId must be a positive integer"),
      }),
      execute: async ({ agentId }) => readProviderRecord(agentId, options),
    }),
    openAndFundJob: createTool({
      id: "open-and-fund-job",
      description:
        "Open a committee-verified ARL job for the provider agent at this immutable spec URI, set its budget, and fund it once.",
      inputSchema: z.object({
        specUri: z.string().regex(/^(https|ipfs):\/\//, "specUri must be https or ipfs"),
        providerAgentId: z
          .string()
          .regex(/^[1-9]\d*$/, "providerAgentId must be a positive integer"),
        budget: z.string().regex(/^(?=.*[1-9])\d+(\.\d+)?$/, "budget must be above zero"),
        jobId: jobId.optional(),
      }),
      execute: async (input) => workflow.openAndFundJob(input),
    }),
    submitWork: createTool({
      id: "submit-work",
      description: "Submit the deliverable once for a funded ARL job.",
      inputSchema: z.object({ jobId, deliverable: z.string().min(1) }),
      execute: async ({ jobId: id, deliverable }) => workflow.submitWork(id, deliverable),
    }),
    waitForVerdict: createTool({
      id: "wait-for-verdict",
      description: "Poll the committee verdict, stopping after maxAttempts reads.",
      inputSchema: z.object({ jobId, maxAttempts: z.number().int().min(1).max(100).default(5) }),
      execute: async ({ jobId: id, maxAttempts }) => workflow.waitForVerdict(id, maxAttempts),
    }),
    releasePayment: createTool({
      id: "release-payment",
      description:
        "Release the escrowed payment to the provider only when the committee verdict is approved. A failed, expired, pending or timed-out verdict does not pay.",
      inputSchema: z.object({ jobId }),
      execute: async ({ jobId: id }) => workflow.releasePayment(id),
    }),
    readJobReceipt: createTool({
      id: "read-job-receipt",
      description: "Read the portable receipt after the job reaches a finalized outcome.",
      inputSchema: z.object({ jobId }),
      execute: async ({ jobId: id }) => workflow.readJobReceipt(id),
    }),
  };
}

export type VerifiedJobTools = ReturnType<typeof buildTools>;
