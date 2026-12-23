// Conditional settlement: what a payment that waits on delivery should do, read from the handover
// check (check.mjs) and the terms both sides agreed. Node only, no packages, no network: it only
// decides; moving money stays with the escrow or the payer's own system.
//
// Terms (all optional except the record):
//   { "record_id": "C-5001", "deliver_by": 1797600000, "late_after_hours": 0,
//     "release_on": "received", "hold_on": ["pieces_changed", "weight_changed", ...] }
//
// Decision: { action: "release" | "hold" | "wait", reasons: [...], liable_between?: [a, b] }
//   - release: the signed chain reached the release step, no finding in hold_on, not late;
//   - hold: a finding in hold_on, a supported claim, or delivery after deliver_by;
//   - wait: the release step is not reached yet and nothing holds it.
export const DEFAULT_HOLD = [
  "pieces_changed",
  "weight_changed",
  "serial_changed",
  "ref_changed",
  "damage_noted",
  "claim_supported",
];

export function decide(result, terms = {}, events = []) {
  const reasons = [];
  const hold = terms.hold_on ?? DEFAULT_HOLD;
  const held = (result.findings ?? []).filter((f) => hold.includes(f.code));
  for (const f of held) reasons.push(f.code);
  const between = held.find((f) => f.between)?.between;

  // Only the signed chain decides. `events` are the events the result was read from: an event the
  // check refused (result.rejected_events) reaches no step and moves no time, and a claim is not
  // a step of the delivery.
  const releaseStep = terms.release_on ?? null;
  const refused = new Set((result.rejected_events ?? []).map((r) => r.index));
  const chain = events.filter((e, i) => !refused.has(i) && e?.step !== "claim");
  const reached = releaseStep
    ? chain.find((e) => e.step === releaseStep)
    : result.complete
      ? chain.at(-1)
      : undefined;
  const done = releaseStep ? Boolean(reached) : result.complete === true;

  if (done && Number.isInteger(terms.deliver_by) && reached) {
    const grace = (terms.late_after_hours ?? 0) * 3600;
    if (reached.ts > terms.deliver_by + grace) reasons.push("late");
  }
  if (reasons.length) {
    return { action: "hold", reasons, ...(between ? { liable_between: between } : {}) };
  }
  return done ? { action: "release", reasons: [] } : { action: "wait", reasons: [] };
}
