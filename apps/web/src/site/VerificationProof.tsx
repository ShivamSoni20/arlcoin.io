"use client";

import { useEffect, useRef, useState } from "react";

/** One request as `GET /api/v1/verifications/{requestId}` answers it. */
interface Verification {
  requestId: string;
  status: "approved" | "rejected" | "pending" | "undecided";
  claim:
    | { kind: "tests-pass"; repository: string; commit: string; directory: string; runtime: string }
    | {
        kind: "numbers-match";
        file: string;
        sha256: string;
        checks: { column: string; is: string; equals: string }[];
      }
    | { kind: "calc-match"; checks: { expr: string; equals: string }[] }
    | { kind: "source-match"; source: string; figures: { label: string; equals: string }[] }
    | { kind: "code-runs"; language: string; code: string; output: string; line?: number }
    | { kind: "custom" };
  meaning: string;
  approvals: string[];
  rejections: string[];
  threshold: number;
  specHash?: string;
  deliverable?: string;
  evaluator?: string;
  block?: string;
  createdAt?: number;
}

type State =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; v: Verification }
  | { kind: "error"; message: string };

const link = "text-accent underline underline-offset-4 [overflow-wrap:anywhere]";
const ext = { rel: "noopener noreferrer", target: "_blank" } as const;
const field =
  "h-11 rounded-[12px] border border-line bg-transparent px-3 font-mono text-[15px] text-fg";
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const ID = /^0x[0-9a-fA-F]{64}$/;
const FULL_COMMIT = /^[0-9a-fA-F]{40}$/;
/** A finished check, to look at before starting one. */
const EXAMPLE_PROOF =
  "/verify/?id=0xb5d6bbc2f0e9dfe3252a3bbe6b49e499e9fde1d50f620bfcb21a9237c56ae36e";

const HEADLINE = {
  approved: "Verified: the tests pass",
  rejected: "Not verified: the tests did not pass",
  pending: "Being checked",
  undecided: "Closed without a decision",
} as const;
const FIGURES_HEADLINE = {
  approved: "Verified: the figures match",
  rejected: "Not verified: the figures do not match",
  pending: "Being checked",
  undecided: "Closed without a decision",
} as const;
const CALC_HEADLINE = {
  approved: "Verified: the calculation holds",
  rejected: "Not verified: the calculation is wrong",
  pending: "Being checked",
  undecided: "Closed without a decision",
} as const;
const SOURCE_HEADLINE = {
  approved: "Verified: the figures are in the document",
  rejected: "Not verified: a figure is not in the document",
  pending: "Being checked",
  undecided: "Closed without a decision",
} as const;
const CODE_HEADLINE = {
  approved: "Verified: the code runs as stated",
  rejected: "Not verified: the code does not run as stated",
  pending: "Being checked",
  undecided: "Closed without a decision",
} as const;
const TONE = {
  approved: "text-[#7ee0a6]",
  rejected: "text-[#ff8a8a]",
  pending: "text-fg-muted",
  undecided: "text-fg-muted",
} as const;

function Signers({ label, list }: { label: string; list: string[] }) {
  if (list.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <dt className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">{label}</dt>
      <dd className="flex flex-wrap gap-x-4 gap-y-1 text-[14px]">
        {list.map((a) => (
          <a key={a} href={`https://basescan.org/address/${a}`} {...ext} className={link}>
            {short(a)}
          </a>
        ))}
      </dd>
    </div>
  );
}

/**
 * Ask for a check of "the tests pass at this commit" and show the outcome of the request named in
 * `?id=`. Both go through the Agent API; a pending request is read again every few seconds.
 */
export function VerificationProof() {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [sending, setSending] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function load(raw: string) {
    clearTimeout(timer.current);
    // Only a request id ever becomes part of the path: it is read as a number and written back
    // out as its 64 hex digits.
    const id = ID.test(raw) ? `0x${BigInt(raw).toString(16).padStart(64, "0")}` : undefined;
    if (id === undefined) {
      setState({ kind: "error", message: "No request with this id exists." });
      return;
    }
    void fetch(`/api/v1/verifications/${id}`)
      .then(async (r) => {
        const body = (await r.json()) as Verification & { error?: string };
        if (!r.ok) throw new Error(body.error ?? "failed");
        return body;
      })
      .then((v) => {
        setState({ kind: "ready", v });
        if (v.status === "pending") {
          timer.current = setTimeout(() => {
            load(id);
          }, 8000);
        }
      })
      .catch((e: unknown) => {
        const text = e instanceof Error ? e.message : "";
        setState({
          kind: "error",
          message: /no such request/.test(text)
            ? "No request with this id exists."
            : "The request could not be read just now. Try again in a moment.",
        });
      });
  }

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("id") ?? "";
    if (ID.test(id)) {
      // Deferred a tick so the first render matches the static page.
      void Promise.resolve().then(() => {
        setState({ kind: "loading" });
        load(id);
      });
    }
    return () => {
      clearTimeout(timer.current);
    };
    // Runs once: `load` only uses setters and the timer ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => {
      const v = data.get(name);
      return typeof v === "string" ? v.trim() : "";
    };
    const directory = text("directory");
    const assistant = text("assistant");
    const figures = event.currentTarget.dataset.claim === "figures";
    setSending(true);
    void fetch(figures ? "/api/v1/verifications/numbers" : "/api/v1/verifications", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        figures
          ? {
              file: text("file"),
              sha256: text("sha256").toLowerCase(),
              checks: [{ column: text("column"), is: text("is"), equals: text("equals") }],
            }
          : {
              repository: text("repository"),
              // A full id is sent in lower case; a branch or tag keeps its spelling and the
              // API resolves it to the full id before the request opens.
              commit: FULL_COMMIT.test(text("commit"))
                ? text("commit").toLowerCase()
                : text("commit"),
              runtime: text("runtime"),
              ...(directory === "" ? {} : { directory }),
              ...(assistant === "" ? {} : { assistant }),
            },
      ),
    })
      .then(async (r) => {
        const body = (await r.json()) as { requestId?: string; status?: string; error?: string };
        if (!r.ok) throw new Error(body.error ?? "failed");
        if (body.status !== "open" || !body.requestId) {
          throw new Error("The queue is not taking free requests right now.");
        }
        window.history.replaceState(null, "", `?id=${body.requestId}`);
        setState({ kind: "loading" });
        load(body.requestId);
      })
      .catch((e: unknown) => {
        const text = e instanceof Error ? e.message.replace(/^ToolInputError: /, "") : "";
        setState({
          kind: "error",
          message: text === "" || text === "failed" ? "The request could not be opened." : text,
        });
      })
      .finally(() => {
        setSending(false);
      });
  }

  const v = state.kind === "ready" ? state.v : undefined;

  return (
    <div className="flex flex-col gap-6">
      <form
        onSubmit={submit}
        className="glass grid gap-4 rounded-[22px] p-5 sm:grid-cols-2"
        data-testid="verify-form"
      >
        <p className="text-[14px] leading-[1.6] text-fg-muted sm:col-span-2">
          Pick how the project runs its tests. With dependencies: <code>npm test</code> after the
          locked packages are installed (needs <code>package-lock.json</code>), or{" "}
          <code>pytest</code> after <code>requirements.txt</code> is installed. Without any install:{" "}
          <code>node --test</code> or <code>python -m unittest discover</code>. The tests always run
          without network, and a repository with no tests cannot be checked.{" "}
          <a href={EXAMPLE_PROOF} className={link} data-testid="verify-example">
            See a finished check
          </a>
          .
        </p>
        <label className="flex flex-col gap-2 text-[14px] text-fg-muted sm:col-span-2">
          Public repository (https)
          <input
            name="repository"
            type="url"
            required
            pattern="https://.+"
            placeholder="https://github.com/owner/project"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-2 text-[14px] text-fg-muted sm:col-span-2">
          Commit, branch or tag
          <input
            name="commit"
            required
            maxLength={200}
            placeholder="main, v1.2.0 or 07d6c7859852c1d7657867bdfb3cee452e9420d6"
            className={field}
          />
          <span className="text-[13px] leading-[1.5]">
            A branch, a tag or a short id is resolved once to the full commit id it names now. The
            check is pinned to that id, and the proof shows it.
          </span>
        </label>
        <label className="flex flex-col gap-2 text-[14px] text-fg-muted">
          Tests
          <select name="runtime" defaultValue="node" className={field}>
            <option value="node">Node.js, no install (node --test)</option>
            <option value="npm">Node.js with dependencies (npm test)</option>
            <option value="python">Python, no install (unittest)</option>
            <option value="pytest">Python with dependencies (pytest)</option>
          </select>
        </label>
        <label className="flex flex-col gap-2 text-[14px] text-fg-muted">
          Folder (optional)
          <input name="directory" placeholder="repository root" className={field} />
        </label>
        <label className="flex flex-col gap-2 text-[14px] text-fg-muted sm:col-span-2">
          Written with (optional)
          <select name="assistant" defaultValue="" className={field}>
            <option value="">Prefer not to say</option>
            <option value="chatgpt">ChatGPT</option>
            <option value="claude">Claude</option>
            <option value="cursor">Cursor</option>
            <option value="copilot">GitHub Copilot</option>
            <option value="gemini">Gemini</option>
            <option value="other">Another AI assistant</option>
            <option value="human">A person</option>
          </select>
        </label>
        <button
          type="submit"
          disabled={sending}
          className="glass-pill inline-flex h-11 items-center justify-center rounded-full px-6 text-[15px] font-semibold text-fg disabled:opacity-60 sm:col-span-2 sm:justify-self-start"
        >
          {sending ? "Opening…" : "Check that the tests pass"}
        </button>
      </form>

      <form
        onSubmit={submit}
        data-claim="figures"
        className="glass grid gap-4 rounded-[22px] p-5 sm:grid-cols-3"
        data-testid="figures-form"
      >
        <p className="text-[15px] leading-[1.6] text-fg-muted sm:col-span-3">
          Not code? Check a figure from a spreadsheet export: a total, an average or a row count.
        </p>
        <label className="flex flex-col gap-2 text-[14px] text-fg-muted sm:col-span-3">
          CSV file (public https link)
          <input
            name="file"
            type="url"
            required
            pattern="https://.+"
            placeholder="https://example.com/invoices.csv"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-2 text-[14px] text-fg-muted sm:col-span-3">
          Fingerprint of the file (SHA-256). Pick the same file here to fill it in; it stays on your
          device.
          <input
            type="file"
            accept=".csv,text/csv"
            className="text-[14px] text-fg-muted"
            onChange={(event) => {
              const picked = event.currentTarget.files?.[0];
              const target = event.currentTarget.form?.elements.namedItem("sha256");
              if (!picked || !(target instanceof HTMLInputElement)) return;
              void picked
                .arrayBuffer()
                .then((bytes) => crypto.subtle.digest("SHA-256", bytes))
                .then((digest) => {
                  target.value = [...new Uint8Array(digest)]
                    .map((b) => b.toString(16).padStart(2, "0"))
                    .join("");
                });
            }}
          />
          <input
            name="sha256"
            required
            pattern="[0-9a-fA-F]{64}"
            placeholder="64 hex characters"
            className={field}
          />
        </label>
        <label className="flex flex-col gap-2 text-[14px] text-fg-muted">
          Column
          <input name="column" required placeholder="amount" className={field} />
        </label>
        <label className="flex flex-col gap-2 text-[14px] text-fg-muted">
          Figure
          <select name="is" defaultValue="sum" className={field}>
            <option value="sum">Total (sum)</option>
            <option value="count">Row count</option>
            <option value="mean">Average</option>
            <option value="min">Smallest</option>
            <option value="max">Largest</option>
          </select>
        </label>
        <label className="flex flex-col gap-2 text-[14px] text-fg-muted">
          Stated value
          <input
            name="equals"
            required
            pattern="-?[0-9]{1,30}([.][0-9]{1,12})?"
            placeholder="5000.00"
            className={field}
          />
        </label>
        <button
          type="submit"
          disabled={sending}
          className="glass-pill inline-flex h-11 items-center justify-center rounded-full px-6 text-[15px] font-semibold text-fg disabled:opacity-60 sm:col-span-3 sm:justify-self-start"
        >
          {sending ? "Opening…" : "Check the figure"}
        </button>
      </form>

      {state.kind === "loading" && (
        <p role="status" className="text-[15px] text-fg-muted">
          Reading the request…
        </p>
      )}
      {state.kind === "error" && (
        <p role="alert" className="text-[15px] text-fg-muted">
          {state.message}
        </p>
      )}

      {v && (
        <article
          className="glass flex flex-col gap-5 rounded-[22px] p-6"
          data-testid="verification"
        >
          <header className="flex flex-col gap-2">
            <p
              className={`font-mono text-[12px] tracking-[0.08em] uppercase ${TONE[v.status]}`}
              role="status"
            >
              {v.status}
              {v.status === "pending" &&
                ` · ${String(v.approvals.length + v.rejections.length)} of ${String(v.threshold)} validators so far`}
            </p>
            <h2 className="text-[28px] leading-[1.15] font-bold">
              {v.claim.kind === "tests-pass"
                ? HEADLINE[v.status]
                : v.claim.kind === "numbers-match"
                  ? FIGURES_HEADLINE[v.status]
                  : v.claim.kind === "calc-match"
                    ? CALC_HEADLINE[v.status]
                    : v.claim.kind === "source-match"
                      ? SOURCE_HEADLINE[v.status]
                      : v.claim.kind === "code-runs"
                        ? CODE_HEADLINE[v.status]
                        : `Request ${v.status}`}
            </h2>
            <p className="text-[15px] leading-[1.6] text-fg-muted">{v.meaning}</p>
          </header>

          {v.claim.kind === "tests-pass" && (
            <dl className="flex flex-col gap-3 text-[14px]">
              <div className="flex flex-col gap-1">
                <dt className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">
                  Repository
                </dt>
                <dd>
                  <a href={v.claim.repository} {...ext} className={link}>
                    {v.claim.repository}
                  </a>
                  {v.claim.directory !== "" && ` · ${v.claim.directory}`}
                </dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">
                  Commit · {v.claim.runtime}
                </dt>
                <dd className="font-mono [overflow-wrap:anywhere]">{v.claim.commit}</dd>
              </div>
            </dl>
          )}

          {v.claim.kind === "numbers-match" && (
            <dl className="flex flex-col gap-3 text-[14px]" data-testid="figures-claim">
              <div className="flex flex-col gap-1">
                <dt className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">
                  File
                </dt>
                <dd>
                  <a href={v.claim.file} {...ext} className={link}>
                    {v.claim.file}
                  </a>
                </dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">
                  SHA-256
                </dt>
                <dd className="font-mono [overflow-wrap:anywhere]">{v.claim.sha256}</dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">
                  Stated figures
                </dt>
                {v.claim.checks.map((c) => (
                  <dd key={`${c.is} ${c.column}`} className="font-mono [overflow-wrap:anywhere]">
                    {c.is} of {c.column} = {c.equals}
                  </dd>
                ))}
              </div>
            </dl>
          )}

          {v.claim.kind === "calc-match" && (
            <dl className="flex flex-col gap-3 text-[14px]" data-testid="calc-claim">
              <div className="flex flex-col gap-1">
                <dt className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">
                  Stated calculations
                </dt>
                {v.claim.checks.map((c) => (
                  <dd key={c.expr} className="font-mono [overflow-wrap:anywhere]">
                    {c.expr} = {c.equals}
                  </dd>
                ))}
              </div>
            </dl>
          )}

          {v.claim.kind === "source-match" && (
            <dl className="flex flex-col gap-3 text-[14px]" data-testid="source-claim">
              <div className="flex flex-col gap-1">
                <dt className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">
                  Stated figures
                </dt>
                {v.claim.figures.map((f) => (
                  <dd key={`${f.label} ${f.equals}`} className="font-mono [overflow-wrap:anywhere]">
                    {f.label !== "" ? `${f.label}: ` : ""}
                    {f.equals}
                  </dd>
                ))}
              </div>
              <div className="flex flex-col gap-1">
                <dt className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">
                  Document text
                </dt>
                <dd>
                  <pre className="max-h-[320px] overflow-auto rounded-[12px] border border-line p-3 font-mono text-[12px] whitespace-pre-wrap">
                    {v.claim.source}
                  </pre>
                </dd>
              </div>
            </dl>
          )}

          {v.claim.kind === "code-runs" && (
            <dl className="flex flex-col gap-3 text-[14px]" data-testid="code-claim">
              <div className="flex flex-col gap-1">
                <dt className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">
                  Code · {v.claim.language === "node" ? "Node.js" : "Python 3.12"}
                </dt>
                <dd>
                  <pre className="max-h-[320px] overflow-auto rounded-[12px] border border-line p-3 font-mono text-[12px]">
                    {v.claim.code}
                  </pre>
                </dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">
                  {v.claim.line === undefined
                    ? "Stated output"
                    : `Stated output, line ${String(v.claim.line)}`}
                </dt>
                <dd>
                  {v.claim.output === "" ? (
                    <span className="text-fg-muted">
                      None stated: only that it runs without error
                    </span>
                  ) : (
                    <pre className="max-h-[200px] overflow-auto rounded-[12px] border border-line p-3 font-mono text-[12px]">
                      {v.claim.output}
                    </pre>
                  )}
                </dd>
              </div>
            </dl>
          )}

          <dl className="flex flex-col gap-3">
            <Signers label="Approved by" list={v.approvals} />
            <Signers label="Rejected by" list={v.rejections} />
          </dl>

          {v.status === "approved" && v.claim.kind !== "custom" && (
            <div className="flex flex-col gap-2">
              <p className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">
                Badge for your README
              </p>
              <code
                className="block rounded-[12px] border border-line p-3 font-mono text-[12px] [overflow-wrap:anywhere]"
                data-testid="badge-markdown"
              >
                {`[![ARL check](https://arlcoin.io/api/v1/verifications/${v.requestId}/badge.svg)](https://arlcoin.io/verify/?id=${v.requestId})`}
              </code>
            </div>
          )}

          <footer className="flex flex-col gap-2 border-t border-line pt-4 text-[13px] text-fg-muted">
            <p className="[overflow-wrap:anywhere]">Request {v.requestId}</p>
            {v.block && (
              <p>
                Validator stake read at Base block {v.block}. Check it yourself:{" "}
                <a href={`/api/v1/requests/${v.requestId}`} {...ext} className={link}>
                  the signed verdicts
                </a>
                .
              </p>
            )}
          </footer>
        </article>
      )}
    </div>
  );
}
