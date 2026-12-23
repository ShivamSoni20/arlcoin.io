// Cloudflare Pages Function: arlcoin.io/api/v1/* (Agent API v1). The routes and the rule live in
// packages/mcp/src/http.ts; they are the MCP server's tools over HTTP. Read-only: no key, no
// transaction is ever sent.
import { createPublicClient, http } from "viem";
import { base } from "viem/chains";

import { handleHttp } from "../../../packages/mcp/src/http.ts";
import {
  QUEUE_PATH,
  d1Store,
  handleQueue,
  openListCache,
  withOpenListCache,
} from "../../../packages/mcp/src/queue.ts";
import {
  CLASSROOM_PATH,
  d1ClassroomStore,
  handleClassroom,
} from "../../../packages/mcp/src/classroom.ts";
import { arlForUsdc, poolTick } from "../../../packages/mcp/src/arlPrice.ts";
import {
  PAID_CHECK_PATH,
  checkFeeFromEnv,
  d1PaidCheckStore,
  freeKeysFromEnv,
  handlePaidCheck,
} from "../../../packages/mcp/src/paidChecks.ts";
import { envQueue, stakeReader } from "../../../packages/mcp/src/queueEnv.ts";
import {
  REWARDS_PATH,
  d1RewardSources,
  handleValidatorRewards,
  teamValidatorsFromEnv,
} from "../../../packages/mcp/src/validatorRewards.ts";
import {
  PARTNER_REWARDS_PATH,
  d1PartnerRewardSources,
  handlePartnerRewards,
} from "../../../packages/mcp/src/partnerRewards.ts";
import {
  PRESENCE_PATH,
  d1PresenceStore,
  handlePresence,
} from "../../../packages/mcp/src/presence.ts";
import { arlTools } from "../../../packages/mcp/src/tools.ts";
import {
  X402_COUNT_PATH,
  d1CountStore,
  handleX402Count,
} from "../../../packages/mcp/src/x402Count.ts";
import { RPCS, chain, logCache, logReader } from "../../_shared/history.js";

// Validators poll the open requests every 15 seconds; one database read per 10 seconds per
// worker serves them all and keeps D1 row reads inside the daily allowance.
const OPEN_LIST = openListCache();

// The variables of the request being served, for the verification tools (/api/v1/verifications).
let queueEnv;
const tools = arlTools({
  chain,
  logReader,
  wholeRangeLogs: true,
  queue: envQueue(() => queueEnv, chain),
});

/** GET /api/v1/health: how each endpoint answers from here, for the uptime monitor. */
async function health() {
  const rpcs = await Promise.all(
    RPCS.map(async (url) => {
      const started = Date.now();
      try {
        const client = createPublicClient({
          chain: base,
          transport: http(url, { timeout: 3000, retryCount: 0 }),
        });
        const block = await client.getBlockNumber({ cacheTime: 0 });
        return {
          host: new URL(url).host,
          ok: true,
          ms: Date.now() - started,
          block: String(block),
        };
      } catch {
        return { host: new URL(url).host, ok: false, ms: Date.now() - started };
      }
    }),
  );
  const ok = rpcs.some((r) => r.ok);
  return new Response(JSON.stringify({ ok, rpcs }, null, 2), {
    status: ok ? 200 : 503,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

// The fee for opening a verification request (packages/mcp/src/queue.ts): off unless
// FEE_RECIPIENT is set in the Pages project's variables, with FEE_USDC and/or FEE_ARL in base units.
function queueFee(env) {
  const recipient = env.FEE_RECIPIENT;
  if (!recipient || !/^0x[0-9a-fA-F]{40}$/.test(recipient)) return undefined;
  const amount = (v) => (v && /^[0-9]{1,30}$/.test(v) ? BigInt(v) : undefined);
  const fee = { recipient, usdc: amount(env.FEE_USDC), arl: amount(env.FEE_ARL) };
  return fee.usdc || fee.arl ? fee : undefined;
}

// How old a fee payment may be, in seconds.
const PAYMENT_MAX_AGE_S = 24 * 60 * 60;

const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

// The ERC-20 transfers of a successful transaction; none when it failed or is unknown.
async function readTransfers(hash) {
  let receipt;
  try {
    receipt = await chain.getTransactionReceipt({ hash });
  } catch {
    return [];
  }
  if (receipt.status !== "success") return [];
  // Security report 2026-12-14 (M-08): only a payment of the last 24 hours counts, so the
  // transfers the Treasury received before cannot be presented as fees.
  try {
    const block = await chain.getBlock({ blockNumber: receipt.blockNumber });
    if (Date.now() / 1000 - Number(block.timestamp) > PAYMENT_MAX_AGE_S) return [];
  } catch {
    return [];
  }
  return receipt.logs
    .filter((l) => l.topics[0] === TRANSFER_TOPIC && l.topics.length === 3)
    .map((l) => ({
      token: l.address,
      to: `0x${l.topics[2].slice(26)}`,
      amount: BigInt(l.data),
    }));
}

export function onRequest({ request, env }) {
  logCache.bind(env.INDEX_DB);
  queueEnv = env;
  // The verification request queue (packages/mcp/src/queue.ts) keeps its rows in the D1 database
  // `arl-verification`, bound as VERIFICATION_DB in wrangler.toml.
  // Which validators are running now (packages/mcp/src/presence.ts), in the same database.
  // The public count of payment checks per seller (packages/mcp/src/x402Count.ts).
  if (X402_COUNT_PATH.test(new URL(request.url).pathname)) {
    if (!env.VERIFICATION_DB) {
      return new Response(JSON.stringify({ error: "the count is not configured" }), {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    return handleX402Count(request, d1CountStore(env.VERIFICATION_DB));
  }
  if (PRESENCE_PATH.test(new URL(request.url).pathname)) {
    if (!env.VERIFICATION_DB) {
      return new Response(JSON.stringify({ error: "presence is not configured" }), {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    return handlePresence(request, d1PresenceStore(env.VERIFICATION_DB), {
      readStake: stakeReader(chain),
    });
  }
  // ARL for universities: class codes (packages/mcp/src/classroom.ts), in the same database.
  // EDU_ADMIN_TOKEN lets the team issue a sign-in link until an email service is set up.
  if (CLASSROOM_PATH.test(new URL(request.url).pathname)) {
    if (!env.VERIFICATION_DB) {
      return new Response(JSON.stringify({ error: "the classroom is not configured" }), {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    return handleClassroom(request, d1ClassroomStore(env.VERIFICATION_DB), {
      origin: "https://arlcoin.io",
      queue: d1Store(env.VERIFICATION_DB),
      ...(env.EDU_ADMIN_TOKEN ? { adminToken: env.EDU_ADMIN_TOKEN } : {}),
    });
  }
  // The validators' 5% of fee income (packages/mcp/src/validatorRewards.ts): a public monthly
  // report. TEAM_VALIDATORS lists the team's validator addresses, which take no share.
  if (REWARDS_PATH.test(new URL(request.url).pathname)) {
    if (!env.VERIFICATION_DB) {
      return new Response(JSON.stringify({ error: "the report is not configured" }), {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    const base = (v) => (/^[0-9]{1,12}$/.test(v ?? "") ? BigInt(v) : 0n);
    return handleValidatorRewards(request, d1RewardSources(env.VERIFICATION_DB), {
      usdcPerRecord: base(env.CHECK_FEE_USDC_PER_RECORD) || 10_000n,
      requestFeeUsdc: base(env.FEE_USDC),
      exclude: teamValidatorsFromEnv(env.TEAM_VALIDATORS),
      tick: () => poolTick(chain),
    });
  }
  // The partners' 20% of the fee income their keys bring in (packages/mcp/src/partnerRewards.ts):
  // a public monthly report that lists every payment it counts.
  if (PARTNER_REWARDS_PATH.test(new URL(request.url).pathname)) {
    if (!env.VERIFICATION_DB) {
      return new Response(JSON.stringify({ error: "the report is not configured" }), {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    const base = (v) => (/^[0-9]{1,12}$/.test(v ?? "") ? BigInt(v) : 0n);
    return handlePartnerRewards(request, d1PartnerRewardSources(env.VERIFICATION_DB), {
      usdcPerRecord: base(env.CHECK_FEE_USDC_PER_RECORD) || 10_000n,
      tick: () => poolTick(chain),
    });
  }
  // Paid record checks (packages/mcp/src/paidChecks.ts): one cent per order or shipment once
  // FEE_RECIPIENT and CHECK_FEE_USDC_PER_RECORD are set; free until then. PILOT_KEYS holds the
  // SHA-256 of the keys that check free.
  if (PAID_CHECK_PATH.test(new URL(request.url).pathname)) {
    const fee = checkFeeFromEnv(env);
    return handlePaidCheck(request, {
      ...(fee ? { fee } : {}),
      freeKeyHashes: freeKeysFromEnv(env.PILOT_KEYS),
      readTransfers,
      // ARL is priced live from the ARL/USDC pool: CHECK_FEE_ARL_USDC_PER_RECORD is the USDC
      // value per record (8000 = 0.008 USDC), ARL_PRICE_CAP_USD the most ARL is valued at.
      ...(/^[0-9]{1,12}$/.test(env.CHECK_FEE_ARL_USDC_PER_RECORD ?? "")
        ? {
            arlPerRecordNow: async () =>
              arlForUsdc(
                BigInt(env.CHECK_FEE_ARL_USDC_PER_RECORD),
                await poolTick(chain),
                Number(env.ARL_PRICE_CAP_USD) > 0 ? Number(env.ARL_PRICE_CAP_USD) : undefined,
              ),
          }
        : {}),
      ...(env.VERIFICATION_DB ? { store: d1PaidCheckStore(env.VERIFICATION_DB) } : {}),
    });
  }
  if (QUEUE_PATH.test(new URL(request.url).pathname)) {
    if (!env.VERIFICATION_DB) {
      return new Response(JSON.stringify({ error: "the request queue is not configured" }), {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    return handleQueue(request, withOpenListCache(d1Store(env.VERIFICATION_DB), OPEN_LIST, 10), {
      fee: queueFee(env),
      readTransfers,
      readStake: stakeReader(chain),
    });
  }
  if (
    request.method === "GET" &&
    new URL(request.url).pathname.replace(/\/$/, "") === "/api/v1/health"
  ) {
    return health();
  }
  return handleHttp(request, tools);
}
