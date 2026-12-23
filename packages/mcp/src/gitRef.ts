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

/** How long the refs request may take. */
const REFS_TIMEOUT_MS = 15_000;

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
  call: RefsCall = refsRequest,
): Promise<string> {
  if (!isRefName(ref)) {
    throw new GitRefError("commit must be a full commit id, a branch, a tag or a short id");
  }
  const url = refsUrl(repository);
  let res: Response;
  try {
    res = await call(url);
  } catch (e) {
    if (e instanceof GitRefError) throw e;
    throw new GitRefError("the repository could not be reached to read its branches and tags");
  }
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.startsWith("application/x-git-upload-pack-advertisement")) {
    throw new GitRefError(
      "the repository did not answer as a public git repository: check the address, or paste the full commit id",
    );
  }
  // A declared size over the limit is refused before the body is read.
  if (Number(res.headers.get("content-length") ?? 0) > MAX_REFS_BYTES) {
    throw new GitRefError("this repository has too many refs to search: paste the full commit id");
  }
  const bytes = await readCapped(res, MAX_REFS_BYTES);
  if (bytes === null) {
    throw new GitRefError("this repository has too many refs to search: paste the full commit id");
  }
  return pickCommit(parseRefs(bytes), ref);
}

/** Most redirects the refs request follows. */
const MAX_REFS_REDIRECTS = 3;

/** The eight 16-bit groups of an IPv6 literal, or null when the text is not one. */
function ipv6Groups(text: string): number[] | null {
  let literal = text;
  // A dotted IPv4 tail, as in ::ffff:127.0.0.1, stands for the last two groups.
  const tail = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(literal);
  if (tail) {
    const [b0, b1, b2, b3] = [Number(tail[2]), Number(tail[3]), Number(tail[4]), Number(tail[5])];
    if (b0 > 255 || b1 > 255 || b2 > 255 || b3 > 255) return null;
    const high = ((b0 << 8) | b1).toString(16);
    const low = ((b2 << 8) | b3).toString(16);
    literal = `${tail[1] ?? ""}${high}:${low}`;
  }
  const halves = literal.split("::");
  if (halves.length > 2) return null;
  const groups = (part: string | undefined) =>
    part === undefined || part === "" ? [] : part.split(":");
  const head = groups(halves[0]);
  const rest = halves.length === 2 ? groups(halves[1]) : [];
  if ([...head, ...rest].some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  const missing = 8 - head.length - rest.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const value = (group: string) => Number.parseInt(group, 16);
  return [...head.map(value), ...new Array<number>(missing).fill(0), ...rest.map(value)];
}

/**
 * Hosts that name this machine or a private network by their literal address (security report
 * 2026-12-14, M-04). A name that resolves to such an address is not caught here; where this
 * runs as ARL's hosted server, the platform has no route to private networks.
 *
 * Addresses are compared as numbers, never as text: matching the text "fe80" let the rest of
 * fe80::/10 through, and fec0::/10, NAT64 and IPv4-mapped literals matched nothing (security
 * report 2026-12-22). For IPv6 only global unicast (2000::/3) is public, less Teredo and the other
 * protocol assignments (2001::/23), documentation (2001:db8::/32, 3fff::/20) and 6to4 (2002::/16).
 */
export function localHost(hostname: string): boolean {
  const h = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/%.*$/, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".internal")) return true;
  if (h.includes(":")) {
    const groups = ipv6Groups(h);
    if (groups === null) return true;
    const [first = 0, second = 0] = groups;
    if ((first & 0xe000) !== 0x2000) return true;
    return (
      (first === 0x2001 && second < 0x0200) ||
      (first === 0x2001 && second === 0x0db8) ||
      first === 0x2002 ||
      (first === 0x3fff && second < 0x1000)
    );
  }
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (!m) return false;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

/**
 * The refs request: https only, never to a local or private address, redirects followed by hand
 * (at most MAX_REFS_REDIRECTS, each checked again), within REFS_TIMEOUT_MS.
 */
async function refsRequest(url: string): Promise<Response> {
  const signal = AbortSignal.timeout(REFS_TIMEOUT_MS);
  let current = new URL(url);
  for (let hop = 0; ; hop++) {
    if (current.protocol !== "https:" || localHost(current.hostname)) {
      throw new GitRefError("the repository must be on a public https address");
    }
    const res = await fetch(current, {
      headers: { "user-agent": "git/2.0 (arl-verify)" },
      redirect: "manual",
      signal,
    });
    const location = res.headers.get("location");
    if (res.status < 300 || res.status >= 400 || location === null) return res;
    await res.body?.cancel();
    if (hop >= MAX_REFS_REDIRECTS) throw new GitRefError("the repository redirects too often");
    current = new URL(location, current);
  }
}

/** The body, or null as soon as it grows past `max` bytes (the rest is not read). */
async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  if (!res.body) return new Uint8Array(0);
  const reader: ReadableStreamDefaultReader<Uint8Array> = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
