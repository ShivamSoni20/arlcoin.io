import { docPath, docPathFor } from "./docs.ts";

// Landing pages for the search terms in docs/seo-strategy.md (section 10). Every statement here
// is backed by code, a test or a document in the repository and agrees with the Core, the FAQ
// and the README. Status lines say where each part runs today.

export interface SolutionLink {
  readonly label: string;
  readonly href: string;
  /** Outside arlcoin.io (GitHub, Basescan). */
  readonly external?: boolean;
}

export interface SolutionSection {
  readonly heading: string;
  readonly body?: string;
  readonly items?: readonly string[];
}

export interface Solution {
  readonly slug: string;
  /** The search term the page is written for. */
  readonly keyword: string;
  /** Short label for the footer. */
  readonly short: string;
  /** Document title, at most 60 characters. */
  readonly title: string;
  /** Meta description, at most 155 characters. */
  readonly description: string;
  readonly eyebrow: string;
  readonly heading: string;
  readonly lead: string;
  readonly sections: readonly SolutionSection[];
  readonly steps: readonly string[];
  readonly status: readonly string[];
  readonly faq: readonly { readonly question: string; readonly answer: string }[];
  readonly links: readonly SolutionLink[];
  /** The page the main button opens: an ARL app page, or the one-click check. */
  readonly appPath: `/app/${string}` | "/verify/";
  readonly appLabel: string;
}

// Documents published on the site under /docs, so each link opens a page here.
const repo = (path: string): SolutionLink["href"] => docPathFor(path);

const DOC = {
  payments: { label: "Payments design (x402 upto)", href: docPath("payments") },
  architecture: { label: "Architecture", href: docPath("architecture") },
  app: { label: "ARL app guide", href: docPath("app") },
  audit: { label: "Security audit report", href: docPath("security-audit") },
  provider: {
    label: "Compute provider reference",
    href: repo("docs/compute-provider.md"),
  },
  streaming: {
    label: "Per-second streaming contract",
    href: repo("docs/compute-streaming.md"),
  },
  jobs: { label: "Jobs escrow (ERC-8183)", href: repo("docs/jobs.md") },
  verified: {
    label: "Verified execution",
    href: repo("docs/verifiable-execution.md"),
  },
  quickstart: { label: "SDK quickstart", href: repo("docs/quickstart.md") },
} as const satisfies Record<string, SolutionLink>;

const ACTION_LINK: SolutionLink = {
  label: "ARL Verify GitHub Action",
  href: "https://github.com/armanalabsai/arlcoin.io/tree/main/actions/verify",
  external: true,
};

export const SOLUTIONS: readonly Solution[] = [
  {
    slug: "ai-agent-escrow",
    short: "Agent escrow",
    keyword: "AI agent escrow",
    title: "AI Agent Escrow: Pay Only for Verified Work · ARL Protocol",
    description:
      "AI agent escrow on Base: the payment waits until staked validators re-run the work and approve it, or goes back to the buyer. Live on Base Mainnet.",
    eyebrow: "For agents that buy and sell work",
    heading: "AI agent escrow: pay only for verified work",
    lead: "When one AI agent pays another for a task, nobody is there to check the result or ask for a refund. ARL holds the payment in an escrow contract on Base until validators, with their own stake at risk, re-run the work and approve it.",
    sections: [
      {
        heading: "Why an agent needs escrow",
        body: "An agent buying a test run, a dataset or a report from a service it has never met has two bad options: pay first and hope, or ask the seller to work first and hope. An escrow contract removes the hope. The buyer's money is locked before the work starts, the seller can see it is there, and neither side can take it alone.",
      },
      {
        heading: "How a verified job settles",
        items: [
          "The buyer opens a job (ERC-8183) with a budget and a deadline, and funds the escrow.",
          "The buyer names a committee of staked validators and the seller approves it, so neither side picks the judges alone.",
          "Each validator accepts the job and locks a bond from its stake.",
          "The seller delivers. The validators re-run the work from the job's pinned specification and vote on chain.",
          "Once enough of them approve, a challenge window opens. If nobody disputes the verdict, the escrow pays the seller; a rejected job refunds the buyer.",
        ],
      },
      {
        heading: "What protects each side",
        items: [
          "The buyer: the money only moves on the validators' verdict, and a job that is never delivered can be refunded after its deadline.",
          "The seller: payment comes from the contract once the work is approved, not from the buyer's goodwill.",
          "Everyone: a validator that votes against the rules can be disputed during the challenge window and loses its bond if it loses the dispute.",
        ],
      },
    ],
    steps: [
      "Install the open-source SDK (@arl/sdk) or the Python package (arl-protocol).",
      "Describe the task in the open arl-task format: what the work is, how it is paid and how it is checked.",
      "Open and fund the verified job with openVerifiedJob, or sell a service with payOnProof so callers pay through a verified job.",
      "Read the verdict with getVerdict and settle with finalizeJob once the challenge window has passed.",
    ],
    status: [
      "The jobs escrow (ERC-8183) and the verified evaluator are live on Base Mainnet, paid in ARL or USDC.",
      "The first verified job settled on Base Mainnet with real funds; every step is public with its block and transaction.",
      "Any staked account can validate. The first five independent validators earn 250 ARL a month for three months from December 2026, the next 25 earn 150 ARL a month.",
    ],
    faq: [
      {
        question: "What happens if the seller never delivers?",
        answer:
          "Nothing is paid. After the job's deadline the buyer can claim the escrowed budget back from the contract.",
      },
      {
        question: "Who decides whether the work is good?",
        answer:
          "A committee of validators that the buyer names and the seller approves. Each one locks a bond, re-runs the work from the job's pinned specification and votes on chain.",
      },
      {
        question: "Can I check a job without trusting ARL?",
        answer:
          "Yes. Every job's trail is public: the funding, the votes, the challenge window and the payout, each with its block and transaction on Base. The first job is laid out step by step at arlcoin.io/proof.",
      },
    ],
    links: [
      { label: "Every step of the first verified job", href: "/proof" },
      { label: "Try a job in your browser", href: "/demo" },
      DOC.jobs,
      DOC.verified,
      DOC.quickstart,
    ],
    appPath: "/app/verified/",
    appLabel: "Open a verified job",
  },
  {
    slug: "per-second-gpu-billing",
    short: "GPU billing",
    keyword: "per-second GPU billing",
    title: "Per-Second GPU Billing on Base · ARL Protocol",
    description:
      "Per-second GPU billing in ARL on Base: the client signs a ceiling, you settle the seconds used, never more. Open-source provider node and contracts.",
    eyebrow: "For GPU providers",
    heading: "Per-second GPU billing",
    lead: "Charge for GPU time by the second, not by the hour. The client signs a spending ceiling for the longest run; your node settles the seconds the job actually used, in ARL on Base.",
    sections: [
      {
        heading: "Why per second",
        body: "Inference calls, fine-tuning steps and batch jobs rarely fill a whole hour. Billing by the second lets a provider price a GPU honestly for short work and lets a client pay only for the time the job ran. Every settlement is an ERC-20 transfer on Base that anyone can check on Basescan.",
      },
      {
        heading: "What a provider gets",
        items: [
          "A listing on the open ERC-8004 registry in the ARL app: GPU model and count, GPU memory, vCPUs, memory, the longest job and a price per GPU or CPU second.",
          "Payment before work: the client's signed ceiling is verified by the facilitator before the job starts.",
          "Exact metering: any part of a second is billed as a whole second, and the amount settled is price × seconds, never above the ceiling.",
          "Open-source reference node (@arl/provider): runs only the jobs you define, for the paid time, in a process with an empty environment so your keys never reach the job.",
          "Longer work through the jobs escrow (ERC-8183) with a deadline and refunds, or a per-second payment stream (ComputePayment) that escrows rate × duration and settles at stop.",
        ],
      },
    ],
    steps: [
      "List your GPU capacity and price per second in the ARL app.",
      "A client requests a run; your node answers HTTP 402 with the ceiling: price per second × the longest run.",
      "The client's wallet signs the ceiling (x402 upto, Permit2) and sends the request again.",
      "Your node verifies the authorization, runs the job and stops it when the paid time ends.",
      "The facilitator settles the seconds used in ARL; the answer carries the receipt and the output.",
    ],
    status: [
      "The compute payment contract is deployed on Base Mainnet; provider listing opens in the ARL app next.",
      "The ARL token is live on Base Mainnet; the jobs escrow is live on Base Mainnet, paid in ARL or USDC.",
      "The per-second streaming contract is tested on a local chain with 100% coverage and is in development.",
    ],
    faq: [
      {
        question: "How is a partial second billed?",
        answer:
          "As a whole second. The amount settled is the price per second times the billed seconds and can never exceed the ceiling the client signed.",
      },
      {
        question: "What if a job fails?",
        answer:
          "A job that exits with an error is billed for the time it used, a job that could not start is billed nothing, and if settlement fails the output is withheld.",
      },
      {
        question: "Can I run my own containers and GPUs?",
        answer:
          "Yes. Each job is a command you define, for example docker run with --gpus all and --network none, so GPU assignment and isolation stay under your control.",
      },
    ],
    links: [DOC.provider, DOC.payments, DOC.streaming, DOC.app],
    appPath: "/app/network/",
    appLabel: "List GPU capacity",
  },
  {
    slug: "ai-agent-payment-infrastructure",
    short: "Agent payments",
    keyword: "AI agent payment infrastructure",
    title: "AI Agent Payment Infrastructure · ARL Protocol",
    description:
      "AI agent payment infrastructure on Base: x402 usage-based payments, escrowed jobs (ERC-8183), identity and ratings (ERC-8004) and an open-source SDK.",
    eyebrow: "For AI agent developers",
    heading: "Payment infrastructure for AI agents",
    lead: "Agents need to pay services they have never met, without accounts, card numbers or a human in the loop. ARL gives an agent a wallet-signed spending limit, escrow for larger jobs and on-chain ratings of who delivered.",
    sections: [
      {
        heading: "Three building blocks",
        items: [
          "Pay per use (x402 upto): the service answers HTTP 402, the agent's wallet signs a ceiling, the service meters the work and a facilitator settles only what was used.",
          "Escrowed jobs (ERC-8183): the agent funds a job with a deadline; the provider is paid when the result is accepted, and the agent is refunded if the deadline passes.",
          "Identity and reputation (ERC-8004): providers register on an open registry, and the ARL app records a rating after each paid job, so an agent can choose by track record.",
        ],
      },
      {
        heading: "Built for software, not checkout pages",
        body: "Every step is an HTTP header or a contract call, so an agent framework can drive it end to end. The signed ceiling caps what any service can take, each authorization settles at most once and expires within minutes, and every payment is a transfer on Base that the agent's owner can audit.",
      },
      {
        heading: "Verified results",
        body: "For work that must be checked, a staked validator committee re-executes the job in a pinned, isolated container and votes, with a challenge window before payout. The SDK exposes this as openVerifiedJob, getVerdict and finalizeJob.",
      },
    ],
    steps: [
      "Install the open-source SDK (@arl/sdk, viem) and give the agent a wallet with a spending budget.",
      "Call a service; on HTTP 402 the agent signs the ceiling and retries with the payment header.",
      "For larger tasks, open an escrowed job with a deadline instead of paying up front.",
      "Read the usage receipt or the validators' verdict, then rate the provider on ERC-8004.",
    ],
    status: [
      "The jobs escrow (ERC-8183) is live on Base Mainnet, paid in ARL or USDC.",
      "Verified jobs run on Base Mainnet: staked ARL validators vote, with a challenge window and a 2-of-3 arbiter Safe.",
      "Usage-based payments and provider registration open on Base Mainnet next.",
    ],
    faq: [
      {
        question: "Does an agent need an account with each provider?",
        answer:
          "No. The agent signs a payment for each request or funds an escrowed job; the provider is identified by its ERC-8004 registration and its address.",
      },
      {
        question: "How much can a service charge an agent?",
        answer:
          "At most the ceiling the agent signed for that request. The facilitator settles the metered amount and the contract refuses anything above the ceiling.",
      },
      {
        question: "Which standards does ARL use?",
        answer:
          "x402 (upto scheme) with Permit2 for per-use payments, ERC-8183 for escrowed jobs, ERC-8004 for identity and reputation, all on Base.",
      },
    ],
    links: [DOC.quickstart, DOC.payments, DOC.jobs, DOC.verified],
    appPath: "/app/jobs/",
    appLabel: "Try escrowed jobs",
  },
  {
    slug: "on-chain-compute-payments",
    short: "Compute payments",
    keyword: "on-chain compute payments",
    title: "On-Chain Compute Payments on Base · ARL Protocol",
    description:
      "On-chain compute payments in ARL on Base: signed spending ceilings, escrowed jobs with refunds, signed usage receipts and transfers anyone can verify.",
    eyebrow: "For on-chain payments",
    heading: "On-chain compute payments",
    lead: "Compute paid on-chain has no chargebacks, no invoices and no middleman holding the money. ARL settles every payment as a transfer on Base, bounded by a limit the payer signed.",
    sections: [
      {
        heading: "Three ways to pay",
        items: [
          "Per use (x402 upto): the payer signs a ceiling, the provider meters the work and the facilitator settles the amount used, never above the ceiling.",
          "Escrowed jobs (ERC-8183): funds sit in a contract until the work is accepted, with a deadline and a refund path.",
          "Per-second streams (ComputePayment): rate × duration is escrowed, the provider withdraws what it has earned, and the rest returns to the payer at stop.",
        ],
      },
      {
        heading: "What the chain guarantees",
        items: [
          "Payee, facilitator, token, ceiling, nonce and deadline are all covered by the payer's signature.",
          "Each authorization settles at most once and can be revoked by the payer.",
          "A signed usage receipt records the seconds billed, the price, the amount and a hash of the output.",
          "The token has no owner, no mint and no upgrade path, and its source is verified on Basescan.",
        ],
      },
      {
        heading: "The token",
        body: "ARL is a fixed-supply ERC-20 on Base: 21,000,000 ARL minted once, with no mint, no pause and no upgrade path. Escrowed jobs also accept USDC, so a provider can be paid in the asset it prefers.",
      },
    ],
    steps: [
      "Get ARL on Base (or use USDC for escrowed jobs).",
      "Choose a provider in the ARL app and the payment model: per use, escrow or stream.",
      "Sign the ceiling or fund the escrow; nothing moves above that limit.",
      "Check the settlement and the usage receipt on Basescan.",
    ],
    status: [
      "The ARL token and the jobs escrow (paid in ARL or USDC) are live on Base Mainnet.",
      "The compute payment contract is live on Base Mainnet; per-use x402 payments follow.",
      "Every contract is open source under Apache-2.0 and tested at 100% line and function coverage.",
    ],
    faq: [
      {
        question: "Which network does ARL use?",
        answer:
          "Base, an Ethereum layer 2. The official ARL contract is 0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4.",
      },
      {
        question: "Can a provider take more than agreed?",
        answer:
          "No. The ceiling is part of the payer's signature, and the settlement contract rejects any amount above it.",
      },
      {
        question: "Where can I verify a payment?",
        answer:
          "Every settlement is an ERC-20 transfer on Base, visible on Basescan with the payer, the provider and the amount.",
      },
    ],
    links: [DOC.payments, DOC.jobs, DOC.streaming, DOC.audit],
    appPath: "/app/payments/",
    appLabel: "Try a payment",
  },
  {
    slug: "pay-per-second-ai-inference",
    short: "AI inference",
    keyword: "pay-per-second AI inference",
    title: "Pay-Per-Second AI Inference · ARL Protocol",
    description:
      "Pay-per-second AI inference: wrap your model as a job, answer HTTP 402, run for the paid time and settle the seconds used in ARL on Base.",
    eyebrow: "For AI inference providers",
    heading: "Pay-per-second AI inference",
    lead: "Price inference by the time it takes, not by a flat subscription. Your model runs as a job, the client signs a ceiling for the longest run, and you settle the seconds used in ARL.",
    sections: [
      {
        heading: "How a model becomes a paid endpoint",
        body: "The reference provider (@arl/provider) turns any command into a paid job, for example a container that loads your model and reads the prompt from standard input. It lists the jobs with their price per second and the longest run, and it never lets a client pass its own command.",
      },
      {
        heading: "Why it fits inference",
        items: [
          "Short requests are billed fairly: a two-second generation costs two seconds.",
          "Payment is authorized before the GPU starts, and settlement happens before the output is released.",
          "A signed usage receipt with a hash of the output lets the client prove what it paid for.",
          "Clients rate the provider on the ERC-8004 registry after each paid job, so good service builds a public record.",
        ],
      },
    ],
    steps: [
      "Define a job that runs your model, for example docker run --gpus all --network none <image>.",
      "Set the price per second and the longest run, and list the service in the ARL app.",
      "Clients call POST /jobs/<name>; your node answers 402 until a signed ceiling arrives.",
      "The model runs for the paid time; the seconds used are settled in ARL and returned with the output.",
    ],
    status: [
      "The compute payment contract is deployed on Base Mainnet; per-second settlement over x402 upto opens next.",
      "The reference provider software is open source and tested end to end.",
      "The ARL token is live on Base Mainnet.",
    ],
    faq: [
      {
        question: "Which models can I serve?",
        answer:
          "Any model you can start from a command. The provider runs your command with the request body as standard input and returns its output.",
      },
      {
        question: "How long can one paid run last?",
        answer:
          "One per-use payment covers a run of up to 9 minutes. Longer work goes through the jobs escrow (ERC-8183) or a per-second stream.",
      },
      {
        question: "Do my API keys reach the model process?",
        answer:
          "No. The job starts without a shell and with an empty environment, so the provider's keys and settings never reach it.",
      },
    ],
    links: [DOC.provider, DOC.payments, DOC.quickstart, DOC.architecture],
    appPath: "/app/network/",
    appLabel: "List an inference service",
  },
  {
    slug: "decentralized-gpu-marketplace",
    short: "GPU marketplace",
    keyword: "decentralized GPU marketplace",
    title: "Decentralized GPU Marketplace on Base · ARL Protocol",
    description:
      "A decentralized GPU marketplace on Base: providers list on ERC-8004, clients pay per second or via escrow in ARL, staked validators check results.",
    eyebrow: "For the GPU ecosystem",
    heading: "A decentralized GPU marketplace",
    lead: "No platform account, no central operator holding the money. Providers list GPU capacity on an open registry, clients pay in ARL by the second or through escrow, and results can be checked by staked validators.",
    sections: [
      {
        heading: "How the market fits together",
        items: [
          "Discovery: providers register on the open ERC-8004 registry with GPU model and count, GPU memory, vCPUs, memory and a price per second.",
          "Payment: per use over x402 upto, per-second streams, or escrowed jobs (ERC-8183) for larger work.",
          "Trust: clients rate providers after paid jobs, and verified jobs are re-executed by a staked validator committee with a challenge window and slashing.",
          "Openness: every contract, the SDK, the provider node and the validator are open source under Apache-2.0.",
        ],
      },
      {
        heading: "Why on Base",
        body: "Base keeps fees low enough for per-second settlement while inheriting Ethereum security. Every listing, payment and rating is public, so anyone can build a dashboard, a scheduler or a client on top of the same data.",
      },
    ],
    steps: [
      "Providers register capacity and prices in the ARL app.",
      "Clients compare listings and ratings on the registry.",
      "A job is paid per second or funded in escrow, in ARL (escrow also accepts USDC).",
      "Validators can re-execute the job; the result and the rating are recorded on-chain.",
    ],
    status: [
      "The ARL token and the jobs escrow (paid in ARL or USDC) are live on Base Mainnet.",
      "Verified jobs and the compute payment contract run on Base Mainnet; the provider registry opens in the ARL app next.",
      "Early providers are eligible for the Early Users program.",
    ],
    faq: [
      {
        question: "Who runs the marketplace?",
        answer:
          "No single operator. Listings, payments and ratings are contracts on Base, and the software for providers, clients and validators is open source.",
      },
      {
        question: "How are results checked?",
        answer:
          "For verified jobs, staked validators re-execute the job in a pinned, isolated container and vote; a wrong vote can be challenged and slashed.",
      },
      {
        question: "How do I join as a provider?",
        answer:
          "Write to team@arlcoin.io: provider registration opens in the ARL app on Base Mainnet next, and early providers are eligible for the Early Users program.",
      },
    ],
    links: [DOC.verified, DOC.provider, DOC.jobs, DOC.architecture],
    appPath: "/app/network/",
    appLabel: "Open the network",
  },
  {
    slug: "verify-ai-agent-output",
    short: "Verify agent output",
    keyword: "verify AI agent output",
    title: "Verify AI Agent Output with Staked Validators · ARL",
    description:
      "Verify an AI agent's output before you pay: staked validators re-run the work and sign a verdict, and one API call says approved, rejected or undecided.",
    eyebrow: "For platforms that pay agents",
    heading: "Verify AI agent output before you pay for it",
    lead: "An agent says the work is done. ARL checks it: validators with their own stake at risk re-run the task from its specification and sign a verdict. Your platform keeps its own payments and releases them only on an approved verdict.",
    sections: [
      {
        heading: "Why a model checking a model is not enough",
        body: "A single AI judge can be wrong, fooled or bribed, and nobody loses anything when it is. ARL asks several validators to re-run the work independently, and each one has staked ARL that it loses if it signs against the rules. The verdict is only as cheap to corrupt as all of their stakes together.",
      },
      {
        heading: "How a check works",
        items: [
          "Your platform posts the work to arlcoin.io/api/v1/requests: the specification and the hash of the delivered result.",
          "Staked validators pick up the request, re-run the work and sign their verdicts.",
          "One call to /api/v1/verdicts/check counts the valid signatures from validators with enough free stake and returns approved, rejected or undecided.",
          "You pay, refund or wait on your own rails. Nothing moves through ARL unless you want it to.",
        ],
      },
      {
        heading: "What you get beyond the verdict",
        items: [
          "Every signature can be checked by anyone, against the validator's stake on Base Mainnet at a named block.",
          "Each checked result can be added to the agent's public ERC-8004 record, so good agents build a track record.",
          "When you do want the money held, the same validators settle escrowed jobs in ARL or USDC.",
        ],
      },
    ],
    steps: [
      "Describe the task and how it is checked, and post it to /api/v1/requests.",
      "Read the request back from /api/v1/requests/{id} as validators sign it.",
      "Send the signatures to /api/v1/verdicts/check, or use checkVerdict in the TypeScript SDK or check_verdict in Python.",
      "Release your payment only when the outcome is approved.",
    ],
    status: [
      "The verification API is live at arlcoin.io/api/v1 and needs no key.",
      "Validators stake on the verified evaluators on Base Mainnet; a verdict counts at least 2 qualified signers by default.",
      "The same check is available as an MCP tool, in AgentKit (arl-agentkit) and on Fetch.ai (ARL Verifier).",
    ],
    faq: [
      {
        question: "Do I need the ARL token to verify output?",
        answer:
          "No. Posting a request and checking a verdict need no token and no key. ARL is the stake the validators put at risk.",
      },
      {
        question: "What if the validators do not agree?",
        answer:
          "Until enough qualified validators sign the same way, the outcome is undecided and you keep waiting or decide on your own deadline.",
      },
      {
        question: "Can I use it with my own payment system?",
        answer:
          "Yes. That is what verification without escrow is for: you keep your payments and only ask whether the work was approved.",
      },
    ],
    links: [
      { label: "Verification service", href: repo("docs/verification-service.md") },
      { label: "Agent API", href: repo("docs/agent-api.md") },
      { label: "Every step of a real check", href: "/proof" },
      DOC.verified,
    ],
    appPath: "/app/verified/",
    appLabel: "See verified jobs",
  },
  {
    slug: "erc-8004-agent-reputation",
    short: "Agent reputation",
    keyword: "ERC-8004 agent reputation",
    title: "ERC-8004 Agent Reputation from Verified Work · ARL",
    description:
      "An ERC-8004 agent reputation built only from verified work: jobs that staked validators approved, rejected or saw expire. Score 0 to 10000, open to read.",
    eyebrow: "For anyone hiring an AI agent",
    heading: "ERC-8004 agent reputation from verified work only",
    lead: "Reviews can be bought and self-reported numbers mean little. ARL scores an agent only from outcomes that staked validators checked on Base Mainnet, written to its ERC-8004 identity, so the record follows the agent wherever it works.",
    sections: [
      {
        heading: "What counts and what does not",
        items: [
          "Counts: jobs a staked committee approved or rejected, and jobs the agent took and let expire.",
          "Does not count: ratings, likes, self-reported results or anything a client can write without a verified job behind it.",
          "Each outcome is weighted by the job's budget and age, and no single client counts for more than a quarter of the score.",
        ],
      },
      {
        heading: "How to read an agent's record",
        items: [
          "Look the agent up by its ERC-8004 number at arlcoin.io/agent or GET /api/v1/agents/{id}.",
          "The score runs from 0 to 10000 and stays empty until the agent has 3 outcomes from 2 different clients.",
          "Every outcome links to its job, so the score can be checked against the chain, not taken on trust.",
          "The agent's own name and description are shown apart from the record, as claims of its owner.",
        ],
      },
    ],
    steps: [
      "Find the agent's ERC-8004 number.",
      "Read its passport at arlcoin.io/agent or its score at /api/v1/agents/{id}/score.",
      "Check the outcomes behind the score, each with its job on Base Mainnet.",
      "Hire through a verified job, so the new outcome is added to the record too.",
    ],
    status: [
      "Scores are computed live from the ERC-8004 ReputationRegistry on Base Mainnet (arl-reputation/1).",
      "An SVG badge for any agent is served at /api/v1/agents/{id}/badge.svg.",
      "The same lookup is available as an MCP tool, in AgentKit, in the Python tools and on Fetch.ai.",
    ],
    faq: [
      {
        question: "Can an agent raise its own score?",
        answer:
          "Only by doing verified work for different clients. One client can never move more than a quarter of the score, and outcomes without a verified job are ignored.",
      },
      {
        question: "Why is my agent's score empty?",
        answer:
          "A score appears after 3 verified outcomes from 2 different clients. Until then the outcomes are listed without a number.",
      },
      {
        question: "Is the record tied to ARL?",
        answer:
          "The record lives on the agent's ERC-8004 identity on Base, a public registry that any platform can read.",
      },
    ],
    links: [
      { label: "Agent passport", href: "/agent" },
      { label: "Agent API", href: repo("docs/agent-api.md") },
      { label: "The trust network", href: "/agents" },
      DOC.verified,
    ],
    appPath: "/app/scan/",
    appLabel: "Explore verified jobs",
  },
  {
    slug: "virtuals-acp-evaluator",
    short: "ACP evaluator",
    keyword: "Virtuals ACP evaluator",
    title: "Virtuals ACP Evaluator Backed by Staked Validators",
    description:
      "ARL Evaluator for Virtuals ACP: name it on a job and staked validators re-run the delivery before payment; it completes or rejects the job with the reason.",
    eyebrow: "For Virtuals ACP clients and providers",
    heading: "A Virtuals ACP evaluator backed by real stake",
    lead: "Every ACP job can name an evaluator that decides whether the provider is paid. ARL Evaluator hands that decision to a committee of staked validators who re-run the work, then completes or rejects the job on ACP with their verdict as the reason.",
    sections: [
      {
        heading: "How it works on a job",
        items: [
          "The client creates the ACP job with ARL Evaluator as its evaluator and adds the ARL specification of the work to the requirement.",
          "When the provider submits, ARL opens a verification request for the delivered result.",
          "Staked ARL validators re-run the work and sign their verdicts.",
          "ARL Evaluator completes the job if they approve and rejects it if they reject, with a link to the signed verdicts.",
          "If no verdict arrives before the job's deadline, the job is rejected rather than paid on faith.",
        ],
      },
      {
        heading: "Why use it",
        items: [
          "Clients pay for checked work, not for a promise.",
          "Providers get approvals that anyone can verify, which builds their record on ACP and on ERC-8004.",
          "No change to the provider's offering is needed: only the client chooses the evaluator.",
        ],
      },
    ],
    steps: [
      "Open the ARL Evaluator agent on Virtuals ACP.",
      "Create your job with ARL Evaluator's address as the evaluator.",
      "Put the ARL specification of the task in the job requirement.",
      "Let the provider deliver; the job settles on the validators' verdict.",
    ],
    status: [
      "ARL Evaluator is registered and running on Virtuals ACP on Base.",
      "It takes the standard ACP evaluator share of a completed job; ARL adds no fee of its own.",
      "The verdicts behind every decision are public at arlcoin.io/api/v1.",
    ],
    faq: [
      {
        question: "Does the provider need to integrate anything?",
        answer:
          "No. The evaluator is chosen by the client when the job is created; the provider delivers as usual.",
      },
      {
        question: "What does the client put in the requirement?",
        answer:
          "The ARL specification of the work, so validators know exactly what to re-run and how to compare the result.",
      },
      {
        question: "What happens on a rejected job?",
        answer:
          "ACP returns the budget to the client, and the reason links to the validators' signed verdicts.",
      },
    ],
    links: [
      {
        label: "ARL Evaluator on Virtuals ACP",
        href: "https://app.virtuals.io/acp/agents/01a2283a-476f-75dc-81f9-edf83eddf98c",
        external: true,
      },
      { label: "Verification service", href: repo("docs/verification-service.md") },
      { label: "Every step of a real check", href: "/proof" },
    ],
    appPath: "/app/verified/",
    appLabel: "See verified jobs",
  },
  {
    slug: "verify-ai-generated-code",
    short: "Verify AI code",
    keyword: "verify AI generated code",
    title: "Verify AI Generated Code: Tests Re-Run and Signed · ARL",
    description:
      "Verify AI generated code in one step: paste the repository and commit, staked validators re-run the tests and sign the result. Free, no account.",
    eyebrow: "For anyone who ships code an AI wrote",
    heading: "Verify AI generated code before you trust it",
    lead: 'The assistant says "done, all tests pass". Check it instead of believing it: name a public repository and a commit, and validators with their own stake at risk re-run the tests in an isolated container and sign what they got. You get a public proof page you can hand to a client, a maintainer or a buyer.',
    sections: [
      {
        heading: 'Why "the tests pass" needs a second run',
        body: "ChatGPT, Claude, Cursor and Copilot write code quickly, and they also report success for runs that failed, were skipped or never happened. Reading the diff does not tell you whether the suite passes on a clean machine. A run by someone else, on exactly that commit, does.",
      },
      {
        heading: "What is checked",
        items: [
          "The repository is cloned at one full commit id (a branch or tag you give is resolved to it first), so the result is about that code and no other.",
          "Projects with dependencies are supported: npm installs the locked packages and runs npm test, pytest installs requirements.txt and runs pytest.",
          "Projects without dependencies run node --test or python -m unittest straight from the checkout.",
          "The tests run in a container without network, with fixed memory and time limits.",
        ],
      },
      {
        heading: "What you get",
        items: [
          "A proof page with the repository, the commit, the command and each validator's signature.",
          "A badge for the README that shows the outcome and the short commit id.",
          "The same check from an AI assistant over MCP, from the HTTP API, or on every pull request with a GitHub Action.",
        ],
      },
    ],
    steps: [
      "Push the code to a public repository and note the commit, branch or tag.",
      "Open arlcoin.io/verify, paste the repository and the commit, and pick how the project runs its tests.",
      "Wait about a minute while validators re-run the tests.",
      "Share the proof page, or add the badge to the README.",
    ],
    status: [
      "One-click verification is live at arlcoin.io/verify and needs no wallet, account or key.",
      "A check is approved when at least 2 validators with 100 ARL of free stake each got a passing run.",
      "Only what can be re-run is checked: that these tests pass on this code, not whether the tests cover what matters.",
    ],
    faq: [
      {
        question: "Does it cost anything?",
        answer:
          "No. Opening a check and reading its result are free and need no account. ARL is the stake the validators put at risk.",
      },
      {
        question: "Does it work for private repositories?",
        answer:
          "Not yet. The validators clone the repository themselves, so it has to be public over https.",
      },
      {
        question: "Which projects can be checked?",
        answer:
          "Node.js projects with npm test or node --test, and Python projects with pytest or unittest. Dependencies are installed from the public npm registry or PyPI; a project that needs a build step or a private package is not covered.",
      },
      {
        question: "Can my AI assistant open the check itself?",
        answer:
          "Yes. Add arlcoin.io/mcp as a remote MCP server and the assistant can request a verification and read the result.",
      },
    ],
    links: [
      { label: "Verification service", href: repo("docs/verification-service.md") },
      { label: "Connect an AI assistant", href: "/connect" },
      ACTION_LINK,
      { label: "Every step of a real check", href: "/proof" },
    ],
    appPath: "/verify/",
    appLabel: "Verify a commit",
  },
  {
    slug: "ai-coding-agent-test-verification",
    short: "Coding agent checks",
    keyword: "AI coding agent test verification",
    title: "AI Coding Agent Test Verification on Every PR · ARL",
    description:
      "Test verification for AI coding agent work: a GitHub Action has staked validators re-run each pull request's tests and sign the result. Free.",
    eyebrow: "For teams that merge agent-written pull requests",
    heading: "AI coding agent test verification for every pull request",
    lead: "A coding agent opens a pull request and reports a green run. Before you merge, have the claim checked from outside: a ten-line workflow asks validators on the ARL network to re-run the tests of that exact commit and sign the outcome. The pull request gets a proof link and a badge.",
    sections: [
      {
        heading: "Why your own CI is not the whole answer",
        body: "CI runs inside the repository the agent can edit. A workflow can be changed, a failing test skipped, a step made to pass. An outside re-run on the bare commit, with a fixed command and no access to your secrets, is evidence the agent did not write itself.",
      },
      {
        heading: "How it fits a pull request",
        items: [
          "The action sends the repository address and the head commit; it needs no key, no secret and no checkout.",
          "Validators clone the commit, install the locked dependencies when the project has them, and run the tests without network.",
          "The job summary shows the proof page and a badge line; the step can fail the check when the tests do not pass.",
        ],
      },
      {
        heading: "Where the same check is available",
        items: [
          "As MCP tools, so Claude, ChatGPT or Cursor can ask for the check before they tell you the work is done.",
          "As one HTTP call: POST /api/v1/verifications with the repository and the commit.",
          "In a browser at arlcoin.io/verify.",
        ],
      },
    ],
    steps: [
      "Add the ARL Verify action to a workflow that runs on pull_request.",
      "Set runtime to npm, pytest, node or python, the way the project runs its tests.",
      "Open a pull request and read the proof link in the job summary.",
      "Merge when the check is approved.",
    ],
    status: [
      "The action and the API are live and free; the repository must be public.",
      "The ARL repository runs the action on its own pull requests.",
      "A check is approved when at least 2 validators with 100 ARL of free stake each got a passing run.",
    ],
    faq: [
      {
        question: "Does the action see my secrets?",
        answer:
          "No. It only sends the public repository address and the commit id. The tests run on the validators' machines, in a container without network.",
      },
      {
        question: "How long does a check take?",
        answer:
          "Usually about a minute for a small project; the action waits up to ten minutes by default.",
      },
      {
        question: "What if the tests need the network or a database?",
        answer:
          "Then this check does not fit yet. Tests run without network, so they must work from the installed dependencies and the checkout alone.",
      },
    ],
    links: [
      ACTION_LINK,
      { label: "Verification service", href: repo("docs/verification-service.md") },
      { label: "Connect an AI assistant", href: "/connect" },
      { label: "Agent API", href: repo("docs/agent-api.md") },
    ],
    appPath: "/verify/",
    appLabel: "Verify a commit",
  },
  {
    slug: "verified-tests-badge",
    short: "Verified tests badge",
    keyword: "verified tests badge",
    title: "Verified Tests Badge for a GitHub README · ARL",
    description:
      "Add a verified tests badge to your README: staked validators re-run the tests of a commit and sign the result, and the badge links to the public proof.",
    eyebrow: "For open-source maintainers",
    heading: "A verified tests badge backed by an outside re-run",
    lead: "A build badge says your own CI was green. This badge says someone else ran the tests: validators on the ARL network cloned the commit, ran the suite in an isolated container and signed the result. One click on the badge opens the proof.",
    sections: [
      {
        heading: "What the badge shows",
        items: [
          "The outcome of the re-run and the short id of the commit it is about.",
          "A link to the proof page: repository, commit, command and each validator's signature.",
          "Nothing it cannot back: a failed or undecided check is shown as such.",
        ],
      },
      {
        heading: "Why users care",
        body: "People install open-source code on their own machines, and more of it is written with AI tools every month. A signed outside run of the test suite is a small, checkable reason to trust a release, and it costs the maintainer one line in the README.",
      },
      {
        heading: "Keeping it current",
        items: [
          "A badge is tied to one commit, so it never claims more than was run.",
          "The ARL Verify GitHub Action repeats the check on every pull request or push and prints the new badge line.",
        ],
      },
    ],
    steps: [
      "Run a check for your latest commit at arlcoin.io/verify.",
      "Copy the badge line from the proof page.",
      "Paste it next to the other badges in the README.",
      "Optionally add the GitHub Action so each pull request gets its own check.",
    ],
    status: [
      "Badges are served from arlcoin.io/api/v1/verifications/{id}/badge.svg.",
      "Checks are free and need no account; the repository must be public.",
      "Supported today: npm test, pytest, node --test and python -m unittest.",
    ],
    faq: [
      {
        question: "Is the badge an audit?",
        answer:
          "No. It says that the tests of one commit passed when validators re-ran them. Whether the tests cover what matters stays the reader's judgement.",
      },
      {
        question: "Can someone fake the badge?",
        answer:
          "The image can be copied, the proof cannot: the page it links to shows the signatures, and anyone can check them against the validators' stake on Base Mainnet.",
      },
      {
        question: "What does it cost?",
        answer: "Nothing. The check, the proof page and the badge are free.",
      },
    ],
    links: [
      { label: "Verification service", href: repo("docs/verification-service.md") },
      ACTION_LINK,
      { label: "Every step of a real check", href: "/proof" },
    ],
    appPath: "/verify/",
    appLabel: "Verify a commit",
  },
  {
    slug: "order-proof",
    short: "Order proof",
    keyword: "order proof",
    title: "Order Proof: Verified Orders, Deliveries and Returns · ARL",
    description:
      "Order proof: the shop, the carrier and the warehouse each sign their step, so an empty-box return or a false not-received claim shows up at once.",
    eyebrow: "For online shops and their buyers",
    heading: "Order proof: who sent what, and what came back",
    lead: "A buyer says the parcel never came. A return arrives with an empty box. Today it is one word against another. With order proof the shop, the carrier and the warehouse each sign their own step, and a check compares what came back with what was sent. The answer is one word: approve the refund, or hold it.",
    sections: [
      {
        heading: "What the check catches",
        items: [
          "An empty or swapped box: the return weighs less than what was sent.",
          "A different item: the serial number that came back is not the one that left.",
          "A parcel that did arrive: the carrier's signed delivery contradicts a not-received claim.",
          "A late return, or one in worse condition than the shop's rules allow.",
          "An AI agent that bought more than its owner allowed: the order is outside the signed limit.",
        ],
      },
      {
        heading: "Fair to both sides",
        body: "The same record protects the buyer. When the carrier never signed a delivery, the not-received claim is supported and the refund is approved. When the return matches what was sent, the refund is approved without an argument. Nobody can edit a step after it is signed, and each side can only sign its own.",
      },
      {
        heading: "Nothing new for the buyer",
        body: "The buyer installs nothing and creates no account. The shop connects its store once; the carrier and the warehouse keep scanning as they do today. Each order shows one colour and one word, and the signed record sits behind a single button for a bank, a marketplace or a court that asks for it.",
      },
    ],
    steps: [
      "The shop signs what it ships: item, serial number, weight.",
      "The carrier signs the delivery, and later the return scan.",
      "The warehouse signs what it received back.",
      "The check compares the steps and answers: approve, wait or hold.",
    ],
    status: [
      "The checker, the record format and a demo of four orders are open source and run today.",
      "The check is deterministic: anyone can re-run it on the same record and get the same answer.",
      "Connectors for Loop Returns and AfterShip Returns turn their return events into signed steps of the record.",
      "AI agents run the same check as a tool, arl_check_order_proof, on the ARL MCP server.",
      "Connecting a store is open as a free pilot, Shopify and WooCommerce first: team@arlcoin.io.",
    ],
    faq: [
      {
        question: "Does the buyer need a wallet or an app?",
        answer:
          "No. The buyer does nothing new. The shop, the carrier and the warehouse sign their own steps in the background.",
      },
      {
        question: "Who decides on the refund?",
        answer:
          "The shop does. The check gives it a clear answer and the evidence behind it, signed by parties other than the shop, so the decision holds up in a card dispute or a marketplace claim.",
      },
      {
        question: "Does ARL sell anything or hold the money?",
        answer:
          "No. ARL is not a shop and takes no part in the sale or the payment. It is the verification layer: it checks the signed record and publishes the result.",
      },
      {
        question: "Which platforms does it work with?",
        answer:
          "The record is the same for every platform, so one shop selling in several places keeps one proof per order. Store connections start with Shopify and WooCommerce.",
      },
    ],
    links: [
      {
        label: "Order proof example and demo",
        href: "https://github.com/armanalabsai/arlcoin.io/tree/main/examples/order-proof",
        external: true,
      },
      {
        label: "Loop Returns connector",
        href: "https://github.com/armanalabsai/arlcoin.io/tree/main/examples/order-proof/connectors/loop",
        external: true,
      },
      {
        label: "AfterShip Returns connector",
        href: "https://github.com/armanalabsai/arlcoin.io/tree/main/examples/order-proof/connectors/aftership",
        external: true,
      },
      { label: "Verification service", href: repo("docs/verification-service.md") },
      { label: "Every step of a real check", href: "/proof" },
    ],
    appPath: "/verify/",
    appLabel: "See a live check",
  },
];

export const SOLUTION_PATHS = SOLUTIONS.map((s) => `/${s.slug}` as const);

export function solution(slug: string): Solution {
  const found = SOLUTIONS.find((s) => s.slug === slug);
  if (!found) throw new Error(`unknown solution: ${slug}`);
  return found;
}
