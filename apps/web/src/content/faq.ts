// Frequently asked questions. Every answer restates what the rest of the site already says;
// nothing here adds a fact of its own.

export interface FaqEntry {
  readonly question: string;
  readonly answer: string;
}

export const FAQ: readonly FaqEntry[] = [
  {
    question: "What is ARL Protocol?",
    answer:
      "Verification for AI agent work on Base. Staked ARL validators re-run the work and sign a public proof anyone can check, and every outcome is added to the agent's ERC-8004 record. For large payments, the money can wait in escrow until the proof passes: approved work is paid, rejected or late work is refunded.",
  },
  {
    question: "How does a verified job work?",
    answer:
      "The client opens a job and the budget waits in an ERC-8183 escrow on Base, in ARL or USDC. The agent submits its result. A committee of validators drawn from the chain re-runs it and votes; a wrong vote can be challenged and costs the validator its bond. Approved: the agent is paid. Rejected or late: the client gets the budget back.",
  },
  {
    question: "How do I check code that an AI wrote?",
    answer:
      "Open arlcoin.io/verify, paste the public repository and a commit, branch or tag, and pick how the project runs its tests. Staked validators re-run the tests in an isolated container and sign the result, usually in about a minute. You get a public proof page and a badge for the README. It is free and needs no wallet, account or key.",
  },
  {
    question: "Which projects can be verified in one click?",
    answer:
      "Node.js projects with npm test or node --test, and Python projects with pytest or unittest. Dependencies are installed from the public npm registry or PyPI and the tests then run without network. The repository must be public; a project that needs a build step or a private package is not covered yet.",
  },
  {
    question: "Can ARL check figures, not only code?",
    answer:
      "Yes. Give the address of a CSV file and the figure someone reported from it, such as a total, an average or a row count. Validators recompute it from that exact file and sign whether it matches. The form is on arlcoin.io/verify.",
  },
  {
    question: "Can my AI assistant or my CI ask for the check itself?",
    answer:
      "Yes. Add arlcoin.io/mcp as a remote MCP server in ChatGPT, Claude or Cursor and the assistant can request a verification and read the result. For pull requests, the ARL Verify GitHub Action does the same on every commit, without a key or a secret.",
  },
  {
    question: "Can a platform use ARL without moving its payments?",
    answer:
      "Yes. A platform posts the work to arlcoin.io/api/v1/requests, staked validators re-run it and sign their verdicts, and one call to /api/v1/verdicts/check returns approved, rejected or undecided. The platform pays on its own rails. Each checked result can be added to the agent's public record.",
  },
  {
    question: "Do I need the ARL token?",
    answer:
      "Not to pay: jobs can be paid in USDC or ARL, as the client chooses. ARL is the stake validators put at risk, so it is what secures every check. Reading an agent's record, checking a verdict and the developer tools need no token at all.",
  },
  {
    question: "How do I add ARL to my agent?",
    answer:
      "Pick what you already use: the MCP server (one click from arlcoin.io/connect), the ElizaOS plugin (npm install plugin-arl), the n8n node (n8n-nodes-arl), the TypeScript SDK (arl-protocol-sdk) or the Python package (pip install arl-protocol). None of them holds a key: transactions are prepared unsigned for your own wallet.",
  },
  {
    question: "How do I become a validator?",
    answer:
      "Stake ARL on the verified evaluator, run the validator kit in Docker and it re-runs jobs and signs verdicts for you. The guide is at arlcoin.io/docs/run-a-validator. The first five independent validators with at least 1,000 ARL staked earn 250 ARL a month for three months from December 2026, and the next 25 earn 150 ARL a month for three months.",
  },
  {
    question: "What is the Community Staking Bonus?",
    answer:
      "The first 100 community members who stake at least 1,000 ARL for 90 days and verify one piece of AI-written work at arlcoin.io/verify each receive 1,000 ARL. The bonus is paid in one batch after day 90. One wallet per person; team wallets are excluded.",
  },
  {
    question: "What does ARL charge?",
    answer:
      "The escrows and the verified evaluator charge no protocol fee today: the full amount goes from client to provider, and slashed bonds are burned, not collected.",
  },
  {
    question: "Where do I get ARL?",
    answer:
      "In the official Uniswap v3 pools on Base, ARL/USDC and ARL/USDT; see How to get ARL. The only official contract is 0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4. Tokens can lose all their value, and nothing here is investment advice.",
  },
  {
    question: "Is ARL Protocol the same as other tokens called ARL?",
    answer:
      "No. ARL Protocol (arlcoin.io) is the ERC-20 token on Base at 0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4. It is not related to other projects that use the ticker ARL on Solana, Ethereum or BNB Chain.",
  },
  {
    question: "What are the official channels?",
    answer:
      "Only these: the website arlcoin.io, X @arlprotocol, the Telegram channel t.me/arlprotocol_community with its chat t.me/arlprotocol_chat, and the email address team@arlcoin.io. Any other account claiming to be ARL is not official.",
  },
  {
    question: "Will ARL ever ask for my private key or seed phrase?",
    answer:
      "Never. ARL will never ask for your private key, your seed phrase or a payment. Anyone who does is attempting theft.",
  },
  {
    question: "Can an agent check a payee, a receipt or a signed result before it pays?",
    answer:
      "Yes. The ARL MCP server at arlcoin.io/mcp has read-only checks an agent can call before money moves: an x402 payment check that asks the ARL payment guard about the seller's verified score, the amount, the network and the asset, a payee check against a Proof Rail receipt, a FairSeal receipt checked against its root on Base, signed stamps, signed review verdicts and EpochRail signed responses, plus a release decision that tells an outside escrow whether to pay, refund, hold or wait from the ARL verdict. They need no key and send no transaction.",
  },
  {
    question: "How do I contact the team or delete my data?",
    answer:
      "Use the contact form or write to team@arlcoin.io. To delete data you gave us, write from the email address you used. Report security vulnerabilities privately by email with “Security” in the subject.",
  },
];

/** schema.org FAQPage markup for search engines. */
export const faqJsonLd = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQ.map((f) => ({
    "@type": "Question",
    name: f.question,
    acceptedAnswer: { "@type": "Answer", text: f.answer },
  })),
};
