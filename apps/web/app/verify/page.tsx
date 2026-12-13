import type { Metadata } from "next";

import { breadcrumbJsonLd } from "@/content/seo.ts";
import { OG_IMAGE, SITE } from "@/content/site.ts";
import { JsonLd } from "@/site/JsonLd.tsx";
import { FactList, PageShell } from "@/site/PageShell.tsx";
import { VerificationProof } from "@/site/VerificationProof.tsx";

const title = "Verify AI-written code · ARL Protocol";
const description =
  "Your AI says the code works or the total is right. Have it checked: staked validators re-run the tests or recompute the figure and sign the result.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/verify" },
  openGraph: { title, description, url: "/verify", images: [OG_IMAGE] },
};

/** The check as a free web application, and how to use it, for search engines. */
const applicationJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "ARL Verify",
  url: `${SITE.url}/verify/`,
  description,
  applicationCategory: "DeveloperApplication",
  operatingSystem: "Any",
  browserRequirements: "Requires JavaScript",
  isAccessibleForFree: true,
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  publisher: { "@id": `${SITE.url}/#organization` },
} as const;

const howToJsonLd = {
  "@context": "https://schema.org",
  "@type": "HowTo",
  name: "How to verify AI-written code",
  description:
    "Have the tests of a public repository re-run at an exact commit by staked validators, and get a signed, public proof.",
  totalTime: "PT2M",
  step: [
    {
      "@type": "HowToStep",
      name: "Push the code",
      text: "Push the code to a public repository and note the commit, branch or tag.",
    },
    {
      "@type": "HowToStep",
      name: "Open the check",
      text: "Paste the repository address and the commit, branch or tag at arlcoin.io/verify and pick how the project runs its tests: npm test, pytest, node --test or python -m unittest. A branch or tag is resolved to its full commit id, and the check is pinned to it.",
    },
    {
      "@type": "HowToStep",
      name: "Wait for the validators",
      text: "Validators with ARL at stake clone the commit, run the tests in an isolated container and sign what they got, usually within about a minute.",
    },
    {
      "@type": "HowToStep",
      name: "Share the proof",
      text: "Share the proof page, or add the badge line it shows to the README.",
    },
  ],
} as const;

export default function VerifyPage() {
  return (
    <PageShell
      eyebrow="Verify"
      title="Did the AI really finish the job?"
      lead="An assistant can say the tests pass. Here the claim is checked instead of believed: independent validators with ARL at stake re-run the tests at the exact commit and sign what they got. A figure from a spreadsheet export is checked the same way. The page of a request is its proof, and anyone can open it."
      wide
    >
      <JsonLd data={breadcrumbJsonLd([["Verify", "/verify"]])} />
      <JsonLd data={applicationJsonLd} />
      <JsonLd data={howToJsonLd} />

      <p className="glass rounded-[22px] p-5 text-[15px] leading-[1.6] text-fg-muted">
        <strong className="text-fg">From an assistant.</strong> Add{" "}
        <code>https://arlcoin.io/mcp</code> as a connector in ChatGPT, Claude or Cursor and ask it
        to verify its own work. It calls <code>arl_request_verification</code> and{" "}
        <code>arl_get_verification</code>, and hands you the proof page.{" "}
        <a href="/connect/" className="text-accent underline underline-offset-4">
          How to connect
        </a>
        .
      </p>

      <VerificationProof />

      <FactList
        title="What is checked, and what is not"
        items={[
          "The claim is exact: the tests of this repository pass at this commit. The commit id pins the code, so nothing can be swapped after the check. A branch or tag is resolved to its commit id before the check starts.",
          "Each validator clones the commit and runs the tests in an isolated container without network. A run with no test at all does not pass.",
          "A signature counts only from a validator with ARL staked on the ARL evaluator on Base; two must agree. The stake is read from the chain when you open the page.",
          "Only what can be re-run is checked. Whether the tests are good tests, or an answer is wise, stays a human judgement.",
          "Figures work the same way: name a CSV file by its link and fingerprint, state a total, an average or a row count, and validators recompute it from that exact file.",
        ]}
      />
    </PageShell>
  );
}
