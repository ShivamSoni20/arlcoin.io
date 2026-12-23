import assert from "node:assert/strict";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";

import { pinnedGet, privateAddress, publicAddresses } from "../src/net.ts";

describe("pinnedGet", () => {
  it("connects to the address it is given, never to a fresh lookup of the host", async () => {
    // The host name cannot resolve, so a connection that reaches the local server can only come
    // from the pinned address (security report 2026-12-19).
    let connected = false;
    const server = createServer((socket) => {
      connected = true;
      socket.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    try {
      await assert.rejects(
        pinnedGet(new URL(`https://pinned-host.invalid:${String(port)}/f`), "127.0.0.1", {
          signal: AbortSignal.timeout(5_000),
        }),
      );
      assert.equal(connected, true);
    } finally {
      server.close();
    }
  });
});

describe("privateAddress", () => {
  const refused = [
    // IPv4: this machine, private networks, link-local, carrier NAT, special blocks.
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "100.127.255.255",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.2.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.51.100.7",
    "203.0.113.9",
    "224.0.0.1",
    "255.255.255.255",
    // IPv6 loopback, unspecified, IPv4-mapped and IPv4-compatible.
    "::1",
    "::",
    "::ffff:127.0.0.1",
    "::ffff:8.8.8.8",
    "::7f00:1",
    // The whole of link-local fe80::/10, not only the text "fe80" (security report 2026-12-22).
    "fe80::1",
    "fe90::1",
    "fea0::1",
    "feb0::1",
    "febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
    "fe80::1%eth0",
    // Site-local fec0::/10.
    "fec0::1",
    "feff::1",
    // NAT64: 64:ff9b::7f00:1 is 127.0.0.1, 64:ff9b::a9fe:a9fe is 169.254.169.254.
    "64:ff9b::7f00:1",
    "64:ff9b::a9fe:a9fe",
    "64:ff9b:1::1",
    // Unique local, multicast, discard.
    "fc00::1",
    "fdff::1",
    "ff02::1",
    "100::1",
    // Inside 2000::/3 but not public: Teredo, documentation, 6to4 of 127.0.0.1.
    "2001::1",
    "2001:db8::1",
    "2002:7f00:1::1",
    "3fff::1",
    // Not an address at all.
    "",
    "localhost",
    "fe80",
  ];
  const allowed = [
    "1.1.1.1",
    "8.8.8.8",
    "100.63.255.255",
    "100.128.0.1",
    "172.15.255.255",
    "172.32.0.1",
    "192.167.255.255",
    "2001:200::1",
    "2001:4860:4860::8888",
    "2606:4700:4700::1111",
    "2a00:1450:4001:81b::200e",
  ];

  for (const address of refused) {
    it(`refuses ${address === "" ? "an empty text" : address}`, () => {
      assert.equal(privateAddress(address), true);
    });
  }
  for (const address of allowed) {
    it(`allows ${address}`, () => {
      assert.equal(privateAddress(address), false);
    });
  }
});

describe("publicAddresses", () => {
  it("refuses a literal address outside the public ranges", async () => {
    for (const host of ["feb0::1", "[fec0::1]", "[64:ff9b::7f00:1]", "127.0.0.1"]) {
      assert.equal(await publicAddresses(host), null, host);
    }
  });

  it("returns a public literal address unchanged", async () => {
    assert.deepEqual(await publicAddresses("[2606:4700:4700::1111]"), ["2606:4700:4700::1111"]);
    assert.deepEqual(await publicAddresses("1.1.1.1"), ["1.1.1.1"]);
  });
});
