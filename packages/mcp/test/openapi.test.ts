import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const httpSrc = readFileSync(new URL("../src/http.ts", import.meta.url), "utf8");
const openapi = JSON.parse(
  readFileSync(new URL("../../../apps/web/public/openapi.json", import.meta.url), "utf8"),
) as {
  openapi: string;
  paths: Record<string, Record<string, unknown>>;
};

/** Sample a pathname that the route's regular expression accepts. */
function samplePath(pattern: string): string {
  return pattern
    .replace(/^\^/, "")
    .replace(/\$$/, "")
    .replace(/\\\//g, "/")
    .replace(/\(ARL\|USDC\)/g, "ARL")
    .replace(/\(ethereum\|bnb\)/g, "ethereum")
    .replace(/\(\[0-9\]\{1,78\}\)/g, "1")
    .replace(/\(0x\[0-9a-fA-F\]\{40\}\)/g, `0x${"0".repeat(40)}`)
    .replace(/\(0x\[0-9a-fA-F\]\{64\}\)/g, `0x${"0".repeat(64)}`);
}

function templateRegex(path: string): RegExp {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\{[^}]+\\\}/g, "[^/]+");
  return new RegExp(`^${escaped}$`);
}

function routesFromHttp(src: string): { method: string; path: string; tool: string }[] {
  const block = /const ROUTES:[\s\S]*?= \[([\s\S]*?)\n\];/.exec(src);
  assert.ok(block?.[1], "ROUTES list missing from packages/mcp/src/http.ts");
  const routes: { method: string; path: string; tool: string }[] = [];
  const entry = /method:\s*"(GET|POST)"[\s\S]*?path:\s*\/(\^[^$\n]+\$)\/[\s\S]*?tool:\s*"([^"]+)"/g;
  for (const m of block[1].matchAll(entry)) {
    const method = m[1];
    const pattern = m[2];
    const tool = m[3];
    assert.ok(method && pattern && tool);
    routes.push({ method, path: samplePath(pattern), tool });
  }
  return routes;
}

function matchingOpenApiPath(sample: string): string | undefined {
  const paths = Object.keys(openapi.paths);
  const hits = paths.filter((p) => templateRegex(p).test(sample));
  hits.sort((a, b) => a.split("{").length - b.split("{").length || b.length - a.length);
  return hits[0];
}

describe("OpenAPI Agent API coverage", () => {
  it("is OpenAPI 3.1", () => {
    assert.equal(openapi.openapi, "3.1.0");
  });

  it("documents every ROUTES method and path so the spec cannot drift", () => {
    const routes = routesFromHttp(httpSrc);
    assert.ok(routes.length > 0, "no routes parsed from ROUTES");
    const missing: string[] = [];
    for (const route of routes) {
      const path = matchingOpenApiPath(route.path);
      const op = path === undefined ? undefined : openapi.paths[path]?.[route.method.toLowerCase()];
      if (path === undefined || op === undefined) {
        missing.push(`${route.method} ${route.path} (${route.tool})`);
      }
    }
    assert.deepEqual(missing, []);
  });
});
