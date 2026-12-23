import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

// The seller learns that a client has gone from the request's signal (src/app.ts, `Held.signal`).
// Cloudflare fires that signal for compatibility dates from 2026-11-17 on; before that date only
// with the flag `enable_request_signal`, and never with `disable_request_signal`.
const SIGNAL_BY_DEFAULT_FROM = "2026-11-17";

function setting(toml: string, key: string): string {
  const line = toml.split("\n").find((l) => l.startsWith(`${key} =`));
  assert.ok(line, `${key} is set in wrangler.toml`);
  return line.slice(line.indexOf("=") + 1).trim();
}

describe("the Cloudflare Pages project that serves the paid routes", () => {
  const toml = readFileSync(new URL("../../../wrangler.toml", import.meta.url), "utf8");
  const date = setting(toml, "compatibility_date").replaceAll('"', "");
  const flags = JSON.parse(setting(toml, "compatibility_flags")) as string[];

  it("is told when a client has gone", () => {
    assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(
      date >= SIGNAL_BY_DEFAULT_FROM || flags.includes("enable_request_signal"),
      `compatibility date ${date} needs the flag enable_request_signal`,
    );
    assert.ok(!flags.includes("disable_request_signal"));
  });
});
