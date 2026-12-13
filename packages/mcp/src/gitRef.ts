// Turn a branch, a tag or a short commit id into the full commit id it names right now, by
// reading the refs a public git repository advertises over https (the first step of a clone).
// The check itself always runs at the full id: the name is resolved once, before the request
// is opened, and the request carries only the id.

/** Reads the advertised refs of a repository: the bytes of `/info/refs?service=git-upload-pack`. */
export type RefsCall = (url: string) => Promise<Response>;

/** Reported to the caller as its own mistake (the HTTP API answers 400 for this name). */
export class GitRefError extends Error {
  override name = "ToolInputError";
}

const FULL_ID = /^[0-9a-f]{40}$/;
const SHORT_ID = /^[0-9a-f]{7,39}$/;
/**
 * A ref name as git allows it, narrowed: 1 to 200 characters, no spaces or control characters,
 * none of the characters git itself refuses, and no ".." or "@{".
 */
function isRefName(ref: string): boolean {
  if (ref.length === 0 || ref.length > 200) return false;
  if (ref.includes("..") || ref.includes("@{")) return false;
  for (const ch of ref) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0x20 || code === 0x7f || "\\~^:?*[".includes(ch)) return false;
  }
  return true;
}
const MAX_REFS_BYTES = 8 * 1024 * 1024;

/** The address the refs of a repository are read from; throws for anything but a plain https URL. */
export function refsUrl(repository: string): string {
  let u: URL;
  try {
    u = new URL(repository);
  } catch {
    throw new GitRefError("repository must be an https:// URL that git can clone");
  }
  if (u.protocol !== "https:" || u.username !== "" || u.password !== "") {
    throw new GitRefError("repository must be an https:// URL that git can clone");
  }
  if (u.search !== "" || u.hash !== "") {
    throw new GitRefError("repository must be the plain address of the repository");
  }
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}/info/refs?service=git-upload-pack`;
}

/** The refs in a smart-http advertisement (pkt-lines): name to commit or tag object id. */
export function parseRefs(bytes: Uint8Array): Map<string, string> {
  const refs = new Map<string, string>();
  const text = new TextDecoder();
  let at = 0;
  while (at + 4 <= bytes.length) {
    const size = Number.parseInt(text.decode(bytes.subarray(at, at + 4)), 16);
    if (Number.isNaN(size)) break;
    if (size < 4) {
      // A flush (0000), delimiter or end packet: no payload.
      at += 4;
      continue;
    }
    if (at + size > bytes.length) break;
    let line = text.decode(bytes.subarray(at + 4, at + size));
    at += size;
    const nul = line.indexOf("\0");
    if (nul !== -1) line = line.slice(0, nul);
    line = line.replace(/\n$/, "");
    const space = line.indexOf(" ");
    if (space === -1) continue;
    const id = line.slice(0, space);
    const name = line.slice(space + 1);
    if (FULL_ID.test(id) && name !== "") refs.set(name, id);
  }
  return refs;
}

/**
 * The full commit id a branch, tag or short id names among the advertised refs. A tag that is
 * its own object resolves to the commit it points at. Throws when nothing or more than one
 * commit fits.
 */
export function pickCommit(refs: ReadonlyMap<string, string>, ref: string): string {
  if (!isRefName(ref)) {
    throw new GitRefError("commit must be a full commit id, a branch, a tag or a short id");
  }
  const tag = (name: string) => refs.get(`${name}^{}`) ?? refs.get(name);
  if (ref === "HEAD" || ref.startsWith("refs/")) {
    const id = tag(ref);
    if (id !== undefined) return id;
  }
  const found = new Set<string>();
  const branch = refs.get(`refs/heads/${ref}`);
  if (branch !== undefined) found.add(branch);
  const tagged = tag(`refs/tags/${ref}`);
  if (tagged !== undefined) found.add(tagged);
  if (found.size === 0) {
    if (!SHORT_ID.test(ref)) {
      throw new GitRefError(`this repository has no branch or tag named "${ref}"`);
    }
    const tips = new Set<string>();
    for (const [name, id] of refs) {
      if (!name.startsWith("refs/heads/") && !name.startsWith("refs/tags/")) continue;
      // The commit behind a tag object is the entry with ^{}; the tag object itself is not one.
      if (name.startsWith("refs/tags/") && !name.endsWith("^{}") && refs.has(`${name}^{}`)) {
        continue;
      }
      if (id.startsWith(ref)) tips.add(id);
    }
    if (tips.size === 0) {
      throw new GitRefError(
        `"${ref}" is not the tip of a branch or a tag of this repository: paste the full commit id (git rev-parse ${ref})`,
      );
    }
    for (const id of tips) found.add(id);
  }
  if (found.size > 1) {
    throw new GitRefError(`"${ref}" names more than one commit here: paste the full commit id`);
  }
  return [...found][0] as string;
}

/** Resolves `ref` in a public repository to a full commit id. */
export async function resolveCommit(
  repository: string,
  ref: string,
  call: RefsCall = (url) => fetch(url, { headers: { "user-agent": "git/2.0 (arl-verify)" } }),
): Promise<string> {
  if (!isRefName(ref)) {
    throw new GitRefError("commit must be a full commit id, a branch, a tag or a short id");
  }
  const url = refsUrl(repository);
  let res: Response;
  try {
    res = await call(url);
  } catch {
    throw new GitRefError("the repository could not be reached to read its branches and tags");
  }
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.startsWith("application/x-git-upload-pack-advertisement")) {
    throw new GitRefError(
      "the repository did not answer as a public git repository: check the address, or paste the full commit id",
    );
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_REFS_BYTES) {
    throw new GitRefError("this repository has too many refs to search: paste the full commit id");
  }
  return pickCommit(parseRefs(bytes), ref);
}
