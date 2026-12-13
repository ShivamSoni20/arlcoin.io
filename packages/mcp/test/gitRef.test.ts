import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { GitRefError, parseRefs, pickCommit, refsUrl, resolveCommit } from "../src/gitRef.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const T = "d".repeat(40);
const S = `1234567${"e".repeat(33)}`;

const pkt = (line: string) => {
  const size = new TextEncoder().encode(line).length + 4;
  return size.toString(16).padStart(4, "0") + line;
};

/** A smart-http advertisement as a git server sends it. */
function advertisement(lines: [string, string][]): Uint8Array {
  const [first, ...rest] = lines;
  const head = first as [string, string];
  return new TextEncoder().encode(
    pkt("# service=git-upload-pack\n") +
      "0000" +
      pkt(`${head[0]} ${head[1]}\0multi_ack symref=HEAD:refs/heads/main agent=git/x\n`) +
      rest.map(([id, name]) => pkt(`${id} ${name}\n`)).join("") +
      "0000",
  );
}

const REFS = advertisement([
  [A, "HEAD"],
  [B, "refs/heads/feature/x"],
  [A, "refs/heads/main"],
  [S, "refs/heads/short"],
  [C, "refs/pull/7/head"],
  [B, "refs/tags/light"],
  [T, "refs/tags/v1.0.0"],
  [C, "refs/tags/v1.0.0^{}"],
]);

const serve =
  (bytes: Uint8Array, init: ResponseInit = {}) =>
  (): Promise<Response> =>
    Promise.resolve(
      new Response(bytes, {
        headers: { "content-type": "application/x-git-upload-pack-advertisement" },
        ...init,
      }),
    );

describe("gitRef", () => {
  it("reads the advertised refs", () => {
    const refs = parseRefs(REFS);
    assert.equal(refs.get("HEAD"), A);
    assert.equal(refs.get("refs/heads/feature/x"), B);
    assert.equal(refs.get("refs/tags/v1.0.0^{}"), C);
    assert.equal(refs.size, 8);
    assert.equal(parseRefs(new TextEncoder().encode("not git")).size, 0);
  });

  it("resolves a branch, a tag, HEAD and a full ref name", () => {
    const refs = parseRefs(REFS);
    assert.equal(pickCommit(refs, "main"), A);
    assert.equal(pickCommit(refs, "feature/x"), B);
    assert.equal(pickCommit(refs, "light"), B);
    assert.equal(pickCommit(refs, "HEAD"), A);
    assert.equal(pickCommit(refs, "refs/pull/7/head"), C);
  });

  it("resolves a tag object to the commit it points at", () => {
    assert.equal(pickCommit(parseRefs(REFS), "v1.0.0"), C);
    assert.equal(pickCommit(parseRefs(REFS), "refs/tags/v1.0.0"), C);
  });

  it("resolves a short id only when it is the tip of one branch or tag", () => {
    const refs = parseRefs(REFS);
    assert.equal(pickCommit(refs, "1234567"), S);
    assert.equal(pickCommit(refs, "ccccccc"), C);
    assert.throws(() => pickCommit(refs, "ddddddd"), /git rev-parse ddddddd/);
    assert.throws(() => pickCommit(refs, "0000000"), /paste the full commit id/);
  });

  it("refuses a name that fits nothing, two commits, or is no ref name", () => {
    const refs = parseRefs(REFS);
    assert.throws(() => pickCommit(refs, "nope"), /no branch or tag named "nope"/);
    const both = parseRefs(
      advertisement([
        [A, "refs/heads/same"],
        [B, "refs/tags/same"],
      ]),
    );
    assert.throws(() => pickCommit(both, "same"), /more than one commit/);
    for (const bad of ["", "a b", "a..b", "a:b", "x\n", "a".repeat(201)]) {
      assert.throws(() => pickCommit(refs, bad), GitRefError);
    }
  });

  it("builds the refs address from a plain https repository only", () => {
    assert.equal(
      refsUrl("https://github.com/owner/project/"),
      "https://github.com/owner/project/info/refs?service=git-upload-pack",
    );
    assert.equal(
      refsUrl("https://gitlab.com/group/project.git"),
      "https://gitlab.com/group/project.git/info/refs?service=git-upload-pack",
    );
    for (const bad of [
      "http://github.com/o/p",
      "git@github.com:o/p.git",
      "https://user:pw@github.com/o/p",
      "https://github.com/o/p?x=1",
      "https://github.com/o/p#main",
      "nonsense",
    ]) {
      assert.throws(() => refsUrl(bad), GitRefError);
    }
  });

  it("resolves over the network call it is given", async () => {
    let asked = "";
    const id = await resolveCommit("https://github.com/owner/project", "main", (url) => {
      asked = url;
      return serve(REFS)();
    });
    assert.equal(id, A);
    assert.equal(asked, "https://github.com/owner/project/info/refs?service=git-upload-pack");
  });

  it("says so when the repository does not answer as git", async () => {
    const repo = "https://example.com/o/p";
    await assert.rejects(
      resolveCommit(repo, "main", serve(REFS, { status: 404 })),
      /did not answer as a public git repository/,
    );
    await assert.rejects(
      resolveCommit(repo, "main", () =>
        Promise.resolve(new Response("<html>", { headers: { "content-type": "text/html" } })),
      ),
      /did not answer as a public git repository/,
    );
    await assert.rejects(
      resolveCommit(repo, "main", () => Promise.reject(new Error("down"))),
      /could not be reached/,
    );
    await assert.rejects(resolveCommit(repo, "a b", serve(REFS)), GitRefError);
  });
});
