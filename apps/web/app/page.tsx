import type { Metadata } from "next";
import Link from "next/link";

import { websiteJsonLd } from "@/content/seo.ts";
import { getCard, getLayer, pathFor } from "@/content/registry.ts";
import { OG_IMAGE, SITE } from "@/content/site.ts";
import type { Card } from "@/content/types.ts";
import { JsonLd } from "@/site/JsonLd.tsx";
import { Reveal } from "@/site/Reveal.tsx";
import { SiteFooter, SiteHeader } from "@/site/SiteFrame.tsx";

const title = "ARL Protocol · Verified AI Agent Work, Public Proof on Base";

export const metadata: Metadata = {
  title,
  description: SITE.description,
  alternates: { canonical: "/" },
  openGraph: { title, description: SITE.description, url: "/", images: [OG_IMAGE] },
};

/** Cards of one layer, in the given order, straight from the Core's content. */
function cards(layerId: string, ids: string[]): { layerId: string; card: Card }[] {
  const layer = getLayer(layerId);
  if (!layer) throw new Error(`unknown layer ${layerId}`);
  return ids.map((id) => {
    const card = getCard(layer, id);
    if (!card) throw new Error(`unknown card ${layerId}/${id}`);
    return { layerId, card };
  });
}

const SECURITY = cards("security", ["review-status", "testing", "bug-bounty", "open-source"]);

// The trust strip under the first screen: what ARL is built on and works with today. Each mark
// opens its source; the full list, partners included, is in the ecosystem section.
const TRUST: { name: string; logo?: string; href: string }[] = [
  { name: "Base", href: "/ecosystem/base/" },
  { name: "x402", href: "/ecosystem/x402/" },
  { name: "ERC-8004", href: "/ecosystem/erc-8004/" },
  {
    name: "Virtuals ACP",
    logo: "/logos/virtuals.png",
    href: "/ecosystem/virtuals-acp/",
  },
  {
    name: "Fetch.ai",
    logo: "/logos/fetchai.png",
    href: "/ecosystem/fetch-ai/",
  },
  { name: "n8n", logo: "/logos/n8n.svg", href: "/ecosystem/n8n/" },
  { name: "BNB Chain", logo: "/logos/bnb-chain.png", href: "/ecosystem/bnb-chain/" },
  { name: "Ethereum", logo: "/logos/ethereum.png", href: "/ecosystem/ethereum/" },
];

type Tone = "work" | "money";
type IconName = "scan" | "verified" | "payments" | "network" | "jobs" | "code" | "plug";

// Line icons on a 24 px grid, the same set as the app's menu cards.
const ICONS: Record<IconName, React.ReactNode> = {
  scan: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  verified: (
    <>
      <path d="M12 3l7 3v5.5c0 4.3-2.9 7.6-7 9.5-4.1-1.9-7-5.2-7-9.5V6z" />
      <path d="M8.5 12l2.5 2.5 4.5-5" />
    </>
  ),
  payments: (
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
      <path d="M3 9.5h18M7 14.5h4" />
    </>
  ),
  network: (
    <>
      <circle cx="12" cy="5" r="2" />
      <circle cx="5" cy="18" r="2" />
      <circle cx="19" cy="18" r="2" />
      <path d="M12 7v4M12 11l-6 5.5M12 11l6 5.5" />
    </>
  ),
  jobs: (
    <>
      <rect x="3.5" y="7" width="17" height="12" rx="2.5" />
      <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3.5 12h17" />
    </>
  ),
  code: <path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5M13.5 4.5l-3 15" />,
  plug: <path d="M9 3.5v5M15 3.5v5M6.5 8.5h11V12a5.5 5.5 0 0 1-11 0zM12 17.5v3" />,
};

/** A round glass bead with a line icon, in the card's tone (gold for work, green for money). */
function Orb({ icon }: { icon: IconName }) {
  return (
    <span className="tone-orb" aria-hidden="true">
      <svg viewBox="0 0 24 24" className="tone-icon">
        {ICONS[icon]}
      </svg>
    </span>
  );
}

const AUDIENCES: { title: string; body: string; href: string; tone: Tone; icon: IconName }[] = [
  {
    tone: "work",
    icon: "network",
    title: "Agent marketplaces",
    body: "Show buyers an agent's verified record and a public proof for every job.",
    href: "/ai-agent-payment-infrastructure/",
  },
  {
    tone: "money",
    icon: "payments",
    title: "x402 and API sellers",
    body: "Get paid on proof: validators re-check the result and sign a public proof. For larger sales the buyer's money can wait in escrow until it passes.",
    href: "/build/#pay-on-proof",
  },
  {
    tone: "work",
    icon: "jobs",
    title: "Companies hiring agents",
    body: "Staked checks, refunds and an audit trail for every job, in plain words.",
    href: "/business/",
  },
];

const INVESTORS = [
  { label: "Download the deck (PDF)", href: "/arl-pitch-deck.pdf" },
  { label: "Become a validator", href: "/docs/run-a-validator/" },
  { label: "Start a free pilot", href: "/contact/" },
  { label: "Proof of every part", href: "/proof/" },
];

type EcoItem = { name: string; logo?: string; href: string };

/**
 * The ecosystem panels. "Partners" lists only teams that agreed in writing to be named. "Pilots"
 * lists teams running a first joint flow, named with their written approval and not described as
 * partners. The other panels are integrations ARL ships, frameworks it works with and what it is
 * built on, none of which implies a partnership.
 */
const ECOSYSTEM: { title: string; sub: string; items: EcoItem[] }[] = [
  {
    title: "Strategic Partners",
    sub: "Official partners building the ARL ecosystem, by written agreement.",
    items: [
      { name: "402.com.tr", logo: "/partners/402-com-tr.png", href: "https://402.com.tr" },
      { name: "Tereno", logo: "/partners/tereno.png", href: "https://tereno.xyz" },
      {
        name: "Liquid Logic X",
        logo: "/partners/liquid-logic-x.png",
        href: "https://liquidlogicx.com",
      },
      { name: "Fizzl", href: "https://fizzl.eu" },
    ],
  },
  {
    title: "Pilots",
    sub: "Teams running a first joint flow with ARL.",
    items: [
      { name: "Proof Rail", logo: "/partners/proof-rail.png", href: "https://proofrail.me" },
      { name: "EpochRail", logo: "/partners/epochrail.png", href: "https://epochrail.com" },
      { name: "Agent Record (LLPRO)", href: "https://llpro.ai" },
      { name: "x402Pilot (x402 Data API)", href: "https://apix402data.com" },
      { name: "FairSeal", href: "https://fairseal.io" },
    ],
  },
  {
    title: "Ecosystem Integrations",
    sub: "Platforms and services that work with ARL today.",
    items: [
      {
        name: "Virtuals ACP",
        logo: "/logos/virtuals.png",
        href: "/ecosystem/virtuals-acp/",
      },
      {
        name: "Fetch.ai",
        logo: "/logos/fetchai.png",
        href: "/ecosystem/fetch-ai/",
      },
      { name: "x402 Bazaar", logo: "/logos/coinbase.svg", href: "/ecosystem/x402-bazaar/" },
      { name: "n8n", logo: "/logos/n8n.svg", href: "/ecosystem/n8n/" },
      { name: "Ethereum", logo: "/logos/ethereum.png", href: "/ecosystem/ethereum/" },
      { name: "BNB Chain", logo: "/logos/bnb-chain.png", href: "/ecosystem/bnb-chain/" },
      {
        name: "Personal Agent Protocol",
        logo: "/logos/personal-agent-protocol.png",
        href: "/ecosystem/personal-agent-protocol/",
      },
      {
        name: "agent-tools.cloud",
        href: "https://agent-tools.cloud/mcp/servers/arl-protocol-arlcoin-io",
      },
      { name: "DYOE Way", href: "https://agents.dyoeway.org" },
      { name: "AIPayGen", href: "https://aipaygen.com" },
      { name: "Ni Biashara", logo: "/partners/ni-biashara.png", href: "https://nibiashara.com" },
      { name: "Crovia Trust", href: "https://croviatrust.com" },
    ],
  },
  {
    title: "AI platforms",
    sub: "Check an AI agent's verified record from the AI platforms people already use.",
    items: [
      { name: "OpenAI", logo: "/logos/openai.png", href: "/ecosystem/openai-agents/" },
      { name: "Claude", logo: "/logos/claude.svg", href: "/ecosystem/claude-mcp/" },
      { name: "Google", logo: "/logos/google-adk.png", href: "/docs/frameworks/" },
      {
        name: "Microsoft Copilot Studio",
        logo: "/logos/copilot-studio.png",
        href: "/ecosystem/microsoft-copilot-studio/",
      },
      { name: "Amazon Web Services", logo: "/logos/aws.png", href: "/ecosystem/aws-agentcore/" },
      { name: "xAI Grok", logo: "/logos/grok.png", href: "/ecosystem/xai-grok/" },
      { name: "Vercel", logo: "/logos/vercel.png", href: "/ecosystem/vercel-ai-sdk/" },
      { name: "Perplexity", logo: "/logos/perplexity.png", href: "/ecosystem/perplexity/" },
      { name: "Mistral AI", logo: "/logos/mistral.png", href: "/ecosystem/mistral/" },
      { name: "Cloudflare", logo: "/logos/cloudflare.png", href: "/docs/frameworks/" },
      { name: "Coinbase", logo: "/logos/coinbase.svg", href: "/ecosystem/agentkit/" },
      { name: "BNB Chain", logo: "/logos/bnb-chain.png", href: "/ecosystem/bnb-chain/" },
    ],
  },
  {
    title: "Works with",
    sub: "Agent frameworks ARL ships packages and guides for.",
    items: [
      {
        name: "AgentKit",
        logo: "/logos/coinbase.svg",
        href: "/ecosystem/agentkit/",
      },
      {
        name: "ElizaOS",
        logo: "/logos/elizaos.png",
        href: "/ecosystem/elizaos/",
      },
      {
        name: "LangChain",
        logo: "/logos/langchain.svg",
        href: "/ecosystem/langchain/",
      },
      { name: "CrewAI", logo: "/logos/crewai.svg", href: "/ecosystem/crewai/" },
      { name: "OpenAI Agents", logo: "/logos/openai.png", href: "/ecosystem/openai-agents/" },
      { name: "Claude (MCP)", logo: "/logos/claude.svg", href: "/ecosystem/claude-mcp/" },
      {
        name: "Microsoft Agent Framework",
        logo: "/logos/microsoft-agent-framework.png",
        href: "/docs/frameworks/",
      },
      { name: "Google ADK", logo: "/logos/google-adk.png", href: "/docs/frameworks/" },
      { name: "Strands Agents", logo: "/logos/strands.svg", href: "/docs/frameworks/" },
      { name: "LlamaIndex", logo: "/logos/llamaindex.png", href: "/docs/frameworks/" },
      { name: "Pydantic AI", logo: "/logos/pydantic.svg", href: "/docs/frameworks/" },
      { name: "Semantic Kernel", logo: "/logos/semantic-kernel.png", href: "/docs/frameworks/" },
      { name: "Mastra", logo: "/logos/mastra.svg", href: "/docs/frameworks/" },
      { name: "Agno", logo: "/logos/agno.png", href: "/docs/frameworks/" },
      { name: "smolagents", logo: "/logos/smolagents.png", href: "/docs/frameworks/" },
      { name: "AG2", logo: "/logos/ag2.png", href: "/docs/frameworks/" },
      { name: "Haystack", logo: "/logos/haystack.png", href: "/docs/frameworks/" },
      { name: "CAMEL", logo: "/logos/camel.png", href: "/docs/frameworks/" },
      { name: "PraisonAI", logo: "/logos/praisonai.png", href: "/docs/frameworks/" },
      { name: "BeeAI", logo: "/logos/beeai.png", href: "/docs/frameworks/" },
      { name: "Upsonic", logo: "/logos/upsonic.png", href: "/docs/frameworks/" },
      { name: "Langflow", logo: "/logos/langflow.png", href: "/docs/frameworks/" },
      { name: "Flowise", logo: "/logos/flowise.png", href: "/docs/frameworks/" },
      { name: "Dify", logo: "/logos/dify.png", href: "/docs/frameworks/" },
      { name: "Cloudflare Agents", logo: "/logos/cloudflare.png", href: "/docs/frameworks/" },
      { name: "Activepieces", logo: "/logos/activepieces.png", href: "/docs/frameworks/" },
      { name: "Make", logo: "/logos/make.png", href: "/docs/frameworks/" },
    ],
  },
  {
    title: "Infrastructure",
    sub: "The chain and open standards ARL is built on.",
    items: [
      { name: "Base", href: "/ecosystem/base/" },
      { name: "ERC-8004", href: "/ecosystem/erc-8004/" },
      { name: "x402", href: "/ecosystem/x402/" },
      { name: "Safe", href: "/ecosystem/safe/" },
    ],
  },
];

const BUILD: { title: string; body: string; href: string; cta: string; icon: IconName }[] = [
  {
    icon: "code",
    title: "TypeScript SDK",
    body: "Create, fund and settle escrowed jobs, or open a verified task in one call.",
    href: "/build#typescript",
    cta: "TypeScript quickstart",
  },
  {
    icon: "code",
    title: "Python SDK",
    body: "The same escrow flow for Python agents, with LangChain and CrewAI tools.",
    href: "/build#python",
    cta: "Python quickstart",
  },
  {
    icon: "verified",
    title: "Verification only",
    body: "Keep your own payments: staked validators re-run the work and sign a verdict.",
    href: "/build#verify-only",
    cta: "How it works",
  },
  {
    icon: "plug",
    title: "MCP server",
    body: "Claude, Cursor or VS Code check agents and jobs in one click. It never holds a key.",
    href: "/connect",
    cta: "Connect your AI tool",
  },
  {
    icon: "network",
    title: "n8n and ElizaOS",
    body: "No code in n8n, or one plugin for an ElizaOS agent to check who it hires.",
    href: "/build#no-code",
    cta: "Set it up",
  },
  {
    icon: "scan",
    title: "Agent API",
    body: "Plain HTTP JSON at arlcoin.io/api/v1. Every answer names the Base block it was read at.",
    href: "/api/v1/policies",
    cta: "Try /api/v1/policies",
  },
];

// How it works, in three steps. The last one is where the two ways to use ARL meet: the
// proof is the product; for large payments ARL's escrow holds the money until it passes.
const STEPS: { title: string; body: string; tone: Tone; icon: IconName }[] = [
  {
    tone: "work",
    icon: "scan",
    title: "Point at the work",
    body: "Paste the repository and the commit your assistant says is finished, or a file and the figure it reported. Or let an agent post its job.",
  },
  {
    tone: "work",
    icon: "verified",
    title: "Staked validators re-run it",
    body: "Validators with ARL at stake take that exact work and re-run it in an isolated container. Each one signs what it got, on a public proof page anyone can open.",
  },
  {
    tone: "money",
    icon: "payments",
    title: "The proof decides",
    body: "Use the signed proof with any payment. For large payments, ARL's escrow on Base holds the money: approved, the agent is paid; rejected or late, the client gets it back.",
  },
];

const primary =
  "press inline-flex h-12 items-center glass-tint rounded-full px-6 text-[17px] font-semibold";
const hero =
  "press inline-flex h-14 items-center glass-tint rounded-full px-8 text-[19px] font-bold";
const secondary =
  "glass-pill inline-flex h-12 items-center rounded-full px-6 text-[17px] font-semibold text-fg";
const more = "inline-flex min-h-11 items-center text-[17px] text-accent hover:underline";

function Section({
  id,
  alt = false,
  heading,
  sub,
  children,
}: {
  id?: string;
  alt?: boolean;
  heading: React.ReactNode;
  sub?: string;
  children?: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className={`border-t border-line px-4 py-16 sm:px-6 sm:py-24 ${alt ? "bg-[rgb(8_18_41/0.55)]" : ""}`}
    >
      <div className="mx-auto max-w-[1200px] text-center">
        <Reveal>
          <h2 className="text-[36px] leading-[1.1] font-bold sm:text-[56px]">{heading}</h2>
          {sub ? (
            <p className="mx-auto mt-4 max-w-[640px] text-[17px] leading-[1.5] text-fg-muted sm:text-[21px]">
              {sub}
            </p>
          ) : null}
        </Reveal>
        {children}
      </div>
    </section>
  );
}

export default function Home() {
  return (
    <div className="flex min-h-dvh flex-col">
      <JsonLd data={websiteJsonLd} />
      <SiteHeader />

      <main id="content" className="page-in flex-1">
        <section className="landing-hero px-4 pt-8 pb-10 sm:px-6 sm:pt-12">
          <div className="mx-auto grid max-w-[1320px] items-center gap-8 lg:grid-cols-[1fr_1.05fr] lg:gap-12">
            <div className="text-center lg:text-left">
              <Link href="/status/" className="inline-flex min-h-11 items-center">
                <span className="glass-pill inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-[14px] font-semibold text-live">
                  <span className="live-dot" aria-hidden="true" />
                  Live on Base Mainnet
                </span>
              </Link>
              <h1 className="mt-4 text-[34px] leading-[1.08] font-bold tracking-[-0.02em] text-heading sm:text-[52px]">
                Check what your AI agent did. Get a proof anyone can open.
              </h1>
              <p className="mx-auto mt-4 max-w-[600px] text-[19px] leading-[1.45] font-semibold text-heading sm:text-[22px] lg:mx-0">
                Staked validators re-run the work on Base and sign the result. Right or wrong, the
                proof is public.
              </p>
              <p className="mx-auto mt-3 max-w-[600px] text-[15px] leading-[1.5] text-fg-muted sm:text-[17px] lg:mx-0">
                Use the proof with any payment, x402 included. For large payments, the money can
                wait in escrow until the proof passes.
              </p>
              <p className="mx-auto mt-3 max-w-[600px] text-[15px] leading-[1.5] font-semibold text-heading sm:text-[17px] lg:mx-0">
                Identity says who. Intent says what is allowed. ARL proves the work was done right.
              </p>
              <div className="mt-7 flex flex-wrap items-center justify-center gap-3 lg:justify-start">
                <Link href="/demo" prefetch={false} className={hero}>
                  Try a real check
                </Link>
                <a href="#investors" className={`${secondary} h-14 px-7 text-[18px]`}>
                  For investors
                </a>
              </div>
              <p className="mt-4 text-[15px] text-fg-muted sm:text-[16px]">
                Just need the proof?{" "}
                <Link href="/build/#verify-only" prefetch={false} className={more}>
                  Keep your own payments and get a signed proof, free ›
                </Link>
              </p>
            </div>
            <video
              controls
              playsInline
              preload="metadata"
              poster="/arl-demo-poster.jpg"
              aria-label="ARL Protocol demo: a real verification on Base Mainnet, in under two minutes"
              className="glass block aspect-video w-full rounded-[22px] bg-black"
            >
              <source src="/arl-demo.mp4" type="video/mp4" />
            </video>
          </div>
          <div className="trust-strip mx-auto mt-10 max-w-[1320px]">
            <span className="trust-label">Built on and working with</span>
            <ul aria-label="Built on and working with" className="trust-list">
              {TRUST.map((t) => (
                <li key={t.name} className="list-none">
                  <a
                    href={t.href}
                    {...(t.href.startsWith("http")
                      ? { target: "_blank", rel: "noopener noreferrer" }
                      : {})}
                    className="trust-mark"
                  >
                    {t.logo ? (
                      // eslint-disable-next-line @next/next/no-img-element -- static export, 20 px icons
                      <img src={t.logo} alt="" width={20} height={20} loading="lazy" />
                    ) : null}
                    {t.name}
                  </a>
                </li>
              ))}
              <li className="list-none">
                <a href="#ecosystem" className="trust-mark trust-more">
                  Partners and pilots ›
                </a>
              </li>
            </ul>
          </div>
          <p className="mt-8 text-center text-[12px] text-fg-subtle">
            ARL never asks for your private key, your seed phrase or a payment to a personal
            address.
          </p>
        </section>

        <Section
          id="verify"
          heading="Did the AI really finish the job?"
          sub="Your assistant says the tests pass, or the total is right. ARL has the claim checked by validators with money at stake, and the payment follows what they find."
        >
          <ol className="mt-12 grid grid-cols-1 gap-4 text-left md:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="list-none">
                <Reveal delay={i * 80}>
                  <div className="glass tone-card h-full rounded-[22px] p-6" data-tone={s.tone}>
                    <span className="flex items-center gap-3">
                      <Orb icon={s.icon} />
                      <span className="tone-step">{i + 1}</span>
                    </span>
                    <span className="mt-4 block text-[19px] font-bold text-heading">{s.title}</span>
                    <span className="mt-2 block text-[15px] leading-[1.55] text-fg-muted">
                      {s.body}
                    </span>
                  </div>
                </Reveal>
              </li>
            ))}
          </ol>
          <Reveal delay={240}>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link href="/verify" prefetch={false} className={primary}>
                Verify code now
              </Link>
              <Link href="/ai-agent-escrow/" prefetch={false} className={secondary}>
                Escrow for large payments
              </Link>
              <Link href="/build/#verify-only" prefetch={false} className={secondary}>
                Signed proof, any payment
              </Link>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-x-6">
              <Link href="/connect" prefetch={false} className={more}>
                Use it from ChatGPT, Claude or Cursor ›
              </Link>
              <a
                href="https://github.com/armanalabsai/arlcoin.io/tree/main/actions/verify"
                className={more}
              >
                Add the badge to your GitHub repo ›
              </a>
            </div>
          </Reveal>
        </Section>

        <Section heading="Who it is for." sub="Anyone who pays an AI agent, or is paid as one.">
          <div className="mt-12 grid grid-cols-1 gap-4 text-left md:grid-cols-3">
            {AUDIENCES.map((a, i) => (
              <Reveal key={a.title} delay={i * 80}>
                <a
                  href={a.href}
                  className="glass tone-card block h-full rounded-[22px] p-6"
                  data-tone={a.tone}
                >
                  <Orb icon={a.icon} />
                  <span className="mt-4 block text-[17px] font-bold text-heading">{a.title}</span>
                  <span className="mt-2 block text-[15px] leading-[1.5] text-fg-muted">
                    {a.body}
                  </span>
                  <span className="mt-3 block text-[15px] font-semibold text-accent">
                    See how ›
                  </span>
                </a>
              </Reveal>
            ))}
          </div>
        </Section>

        <Section
          id="ecosystem"
          heading="Our ecosystem."
          sub="Building the infrastructure of trust through collaboration."
        >
          <div className="mt-12 grid grid-cols-1 gap-4 text-left lg:grid-cols-2">
            {ECOSYSTEM.map((g, i) => (
              <Reveal
                key={g.title}
                delay={i * 60}
                className={
                  ECOSYSTEM.length % 2 === 1 && i === ECOSYSTEM.length - 1 ? "lg:col-span-2" : ""
                }
              >
                <div
                  className="glass h-full rounded-[22px] p-6"
                  id={g.title === "Strategic Partners" ? "partners" : undefined}
                >
                  <span className="block text-[19px] font-bold text-heading">{g.title}</span>
                  <span className="mt-1 block text-[14px] text-fg-muted">{g.sub}</span>
                  <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {g.items.map((it) => (
                      <a
                        key={it.name}
                        href={it.href}
                        {...(it.href.startsWith("http")
                          ? { target: "_blank", rel: "noopener noreferrer" }
                          : {})}
                        className="flex min-h-[52px] items-center gap-2 rounded-[14px] border border-white/10 bg-white/5 px-3 py-2 transition hover:border-accent/60"
                      >
                        {it.logo ? (
                          // eslint-disable-next-line @next/next/no-img-element -- static export, 24 px icons
                          <img
                            src={it.logo}
                            alt=""
                            width={24}
                            height={24}
                            loading="lazy"
                            className="h-6 w-6 shrink-0 rounded-[6px] bg-white object-contain p-0.5"
                          />
                        ) : null}
                        <span className="text-[14px] font-semibold text-heading">{it.name}</span>
                      </a>
                    ))}
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
          <Reveal delay={240}>
            <a
              href="/build"
              className="glass mt-4 flex flex-col items-start gap-3 rounded-[22px] p-6 text-left sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element -- static export, brand mark */}
                <img src="/arl-logo.svg" alt="" width={36} height={36} className="h-9 w-9" />
                <span className="text-[16px] font-semibold text-heading">
                  Together, we are building a more trusted, autonomous future.
                </span>
              </span>
              <span className="text-[15px] font-semibold text-accent">
                Explore the ARL ecosystem ›
              </span>
            </a>
          </Reveal>
        </Section>

        <Section
          alt
          heading="Build in minutes."
          sub="Use ARL from the stack you already have. Everything is open source under Apache-2.0."
        >
          <div className="mt-12 grid grid-cols-1 gap-4 text-left min-[480px]:grid-cols-2 lg:grid-cols-3">
            {BUILD.map((b, i) => (
              <Reveal key={b.title} delay={i * 60}>
                <a
                  href={b.href}
                  {...(b.href.startsWith("http")
                    ? { target: "_blank", rel: "noopener noreferrer" }
                    : {})}
                  className="glass tone-card block h-full rounded-[22px] p-6"
                  data-tone="work"
                >
                  <Orb icon={b.icon} />
                  <span className="mt-4 block text-[17px] font-bold text-heading">{b.title}</span>
                  <span className="mt-2 block text-[15px] leading-[1.5] text-fg-muted">
                    {b.body}
                  </span>
                  <span className="mt-3 block text-[15px] font-semibold text-accent">
                    {b.cta} ›
                  </span>
                </a>
              </Reveal>
            ))}
          </div>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
            <Link href="/build" prefetch={false} className={primary}>
              Start building
            </Link>
            <Link href={pathFor()} prefetch={false} className={more}>
              Explore the Core ›
            </Link>
          </div>
        </Section>

        <Section
          heading={
            <>
              Security first.
              <br />
              Open about the rest.
            </>
          }
          sub="How the contracts limit what anyone can do, and how they are checked."
        >
          <div className="mt-14 grid grid-cols-1 gap-4 text-left min-[480px]:grid-cols-2 lg:grid-cols-4">
            {SECURITY.map(({ layerId, card }, i) => (
              <Reveal key={card.id} delay={i * 80}>
                <Link
                  href={pathFor(layerId, card.id)}
                  prefetch={false}
                  className="glass tone-card block h-full rounded-[22px] p-6"
                  data-tone="work"
                >
                  <Orb icon="verified" />
                  <span className="mt-4 block text-[17px] font-bold text-heading">
                    {card.title}
                  </span>
                  <span className="mt-2 block text-[15px] leading-[1.5] text-fg-muted">
                    {card.shortDescription}
                  </span>
                </Link>
              </Reveal>
            ))}
          </div>
        </Section>

        <section
          id="investors"
          className="border-t border-line bg-[rgb(8_18_41/0.55)] px-4 py-16 sm:px-6 sm:py-24"
        >
          <div className="mx-auto max-w-[1200px] text-center">
            <Reveal>
              <h2 className="text-[36px] leading-[1.1] font-bold sm:text-[56px]">
                For investors and partners.
              </h2>
              <p className="mx-auto mt-4 max-w-[640px] text-[17px] leading-[1.5] text-fg-muted sm:text-[21px]">
                The deck, the proof behind every part, and the ways to work with us. Write to{" "}
                <a href={`mailto:${SITE.email}`} className="text-accent hover:underline">
                  {SITE.email}
                </a>
                .
              </p>
            </Reveal>
            <div className="mt-10 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
              {INVESTORS.map((x, i) => (
                <a
                  key={x.label}
                  href={x.href}
                  className={i === 0 ? `${primary} justify-center` : `${secondary} justify-center`}
                >
                  {x.label}
                </a>
              ))}
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
