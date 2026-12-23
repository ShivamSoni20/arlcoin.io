// Which addresses a validator may fetch from: never its own machine or network. A URL in a job
// is chosen by the job's client, so every host it names, and every host a redirect leads to, is
// resolved and refused when any of its addresses is private, loopback or link-local.

import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";

// Ranges are compared as subnets, never as text: matching the text "fe80" let the rest of
// fe80::/10 (fe90:: to febf::) through, and fec0::/10 and the NAT64 prefix matched nothing
// (security report 2026-12-22).

// IPv4 a job may never reach: this machine, private networks, link-local, carrier NAT, and the
// documentation, benchmark, multicast and reserved blocks.
const REFUSED_V4 = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  REFUSED_V4.addSubnet(network, prefix, "ipv4");
}

// IPv6 is judged the other way round: only global unicast (2000::/3) is public. Loopback,
// IPv4-mapped and IPv4-compatible addresses, NAT64 (64:ff9b::/96, which maps any IPv4 address,
// 127.0.0.1 included), unique local, link-local, site-local and multicast all lie outside it, and
// so does any range assigned later.
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet("2000::", 3, "ipv6");

// Inside global unicast: protocol assignments with Teredo (which carries an IPv4 address), 6to4
// (the same) and the two documentation blocks.
const REFUSED_V6 = new BlockList();
for (const [network, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const) {
  REFUSED_V6.addSubnet(network, prefix, "ipv6");
}

/** True unless `ip` is an address on the public internet. Text that is not an address is refused. */
export function privateAddress(ip: string): boolean {
  const address = ip.replace(/%.*$/, "");
  const family = isIP(address);
  if (family === 4) return REFUSED_V4.check(address, "ipv4");
  if (family === 6) {
    return !GLOBAL_V6.check(address, "ipv6") || REFUSED_V6.check(address, "ipv6");
  }
  return true;
}

/** The host's addresses when it resolves, and only to public ones; otherwise null. */
export async function publicAddresses(hostname: string): Promise<string[] | null> {
  const host = hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  } catch {
    return null;
  }
  return addresses.length > 0 && !addresses.some(privateAddress) ? addresses : null;
}

/** True when the host resolves, and only to public addresses. */
export async function publicHost(hostname: string): Promise<boolean> {
  return (await publicAddresses(hostname)) !== null;
}

/**
 * GET `url` over https without following redirects, connected to `address` only: a public address
 * of the URL's host that the caller has just checked. Resolving the host again for the connection
 * would let a name server answer the check with a public address and the connection with a private
 * one (security report 2026-12-19). TLS still verifies the certificate for the URL's host name.
 */
export function pinnedGet(
  url: URL,
  address: string,
  init: { signal?: AbortSignal; headers?: Record<string, string> } = {},
): Promise<Response> {
  const family = isIP(address) === 6 ? 6 : 4;
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "GET",
        ...(init.headers ? { headers: init.headers } : {}),
        ...(init.signal ? { signal: init.signal } : {}),
        lookup: ((
          _host: string,
          options: { all?: boolean },
          callback: (
            err: Error | null,
            address: string | { address: string; family: number }[],
            family?: number,
          ) => void,
        ) => {
          if (options.all === true) callback(null, [{ address, family }]);
          else callback(null, address, family);
        }) as never,
      },
      (res) => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(res.headers)) {
          if (value === undefined) continue;
          for (const one of Array.isArray(value) ? value : [value]) headers.append(name, one);
        }
        const status = res.statusCode ?? 502;
        const empty = status === 204 || status === 205 || status === 304;
        if (empty) res.resume();
        resolve(
          new Response(empty ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), {
            status,
            headers,
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}
