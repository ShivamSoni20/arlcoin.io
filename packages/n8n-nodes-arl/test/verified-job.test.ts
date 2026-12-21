import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

const raw = readFileSync(
  new URL("../examples/verified-job-workflow.json", import.meta.url),
  "utf8",
);
const workflow = JSON.parse(raw) as {
  nodes: {
    name: string;
    type: string;
    parameters: Record<string, string>;
    credentials?: Record<string, { id: string }>;
  }[];
  connections: Record<string, { main: { node: string; type: string; index: number }[][] }>;
};
const nodes = new Map(workflow.nodes.map((n) => [n.name, n]));

it("connects all three trust decisions and only funds on approval", () => {
  assert.equal(nodes.size, workflow.nodes.length);
  for (const stop of ["Manual review", "Decline seller"])
    assert.match(nodes.get(stop)?.parameters.jsCode ?? "", /No job opened/);
  assert.equal(nodes.get("Open Task")?.type, "n8n-nodes-arl.arl");
  assert.equal(nodes.get("Open Task")?.parameters.operation, "openTask");
  assert.match(nodes.get("Seller passport")?.parameters.url ?? "", /api\/v1\/agents\//);
  assert.match(nodes.get("Read job")?.parameters.url ?? "", /api\/v1\/jobs\//);
  const edges = {
    Start: ["Job settings"],
    "Job settings": ["Seller passport"],
    "Seller passport": ["Check score"],
    "Check score": ["Approve?"],
    "Approve?": ["Open Task", "Review?"],
    "Review?": ["Manual review", "Decline seller"],
    "Open Task": ["Wait five minutes"],
    "Wait five minutes": ["Read job"],
    "Read job": ["Decide verdict"],
    "Decide verdict": ["Still pending?"],
    "Still pending?": ["Wait five minutes", "Paid?"],
    "Paid?": ["Notify buyer", "Refund guidance"],
    "Refund guidance": ["Notify buyer"],
  };
  assert.deepEqual(Object.keys(workflow.connections).sort(), Object.keys(edges).sort());
  for (const [source, outputs] of Object.entries(edges)) {
    assert.ok(nodes.has(source), source);
    for (const target of outputs) assert.ok(nodes.has(target), target);
    assert.deepEqual(
      workflow.connections[source]?.main,
      outputs.map((node) => [{ node, type: "main", index: 0 }]),
      source,
    );
  }
});

it("bounds polling and explains refunds on timeout or rejection", () => {
  const decide = nodes.get("Decide verdict")?.parameters.jsCode ?? "";
  assert.match(decide, /\$runIndex \+ 1 >= .*maxPolls/);
  assert.match(decide, /timeout/);
  assert.match(decide, /Rejected/);
  assert.match(decide, /jobLink/);
  assert.match(nodes.get("Refund guidance")?.parameters.jsCode ?? "", /Claim Refund/);
  assert.equal(nodes.get("Notify buyer")?.parameters.jsonBody, "={{ $json }}");
});

it("ships instructions and placeholder credentials without keys", () => {
  const notes = workflow.nodes.filter((n) => n.type === "n8n-nodes-base.stickyNote");
  assert.ok(notes.length >= 5 && notes.every((n) => n.parameters.content?.trim()));
  for (const node of workflow.nodes) {
    for (const credential of Object.values(node.credentials ?? {}))
      assert.match(credential.id, /^REPLACE_WITH_/);
  }
  assert.doesNotMatch(raw, /(?:0x)?[a-f0-9]{64}|private[_ -]?key|seed phrase/i);
});
