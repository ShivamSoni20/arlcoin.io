"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

// The header menu: the team first, then the main pages in three groups (use it, build on it, the company), and
// the token as a highlighted button at the bottom. It closes on a choice, on Escape, on a
// click outside, and when the page changes.
const GROUPS: readonly {
  readonly title: string;
  readonly items: readonly (readonly [string, string, string])[];
}[] = [
  {
    title: "Who we are",
    items: [
      ["Team", "/team", "The people building ARL"],
      ["About", "/about", "What ARL is and why"],
    ],
  },
  {
    title: "Use ARL",
    items: [
      ["Verify your code", "/verify", "Validators re-run your tests"],
      ["Hire the agent", "/hire", "Pay only for checked work"],
      ["Trust Explorer", "/explorer", "Scores, jobs and validators"],
    ],
  },
  {
    title: "Build and earn",
    items: [
      ["Build", "/build", "Add proof checks to your agent"],
      ["Run a validator", "/validator", "Stake ARL, check work, earn"],
      ["Docs", "/docs", "Guides and API"],
    ],
  },
  {
    title: "Company",
    items: [
      ["Proof", "/proof", "Verified jobs on Base Mainnet"],
      ["For companies", "/business", "ARL for your team"],
      ["Ecosystem", "/#ecosystem", "Partners and integrations"],
      ["Open source", "/open-source", "Popular projects, checked"],
      ["Education", "/education", "Free for universities"],
    ],
  },
];

export function SiteMenu({ current }: { current?: "contact" | "faq" | "about" | "buy" }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const root = useRef<HTMLDivElement>(null);
  const id = useId();

  // Close when the page changes (adjusting state during render, not in an effect).
  const [shownOn, setShownOn] = useState(pathname);
  if (shownOn !== pathname) {
    setShownOn(pathname);
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onClick = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onClick);
    };
  }, [open]);

  const here = (href: string) => pathname?.replace(/\/$/, "") === href || `/${current}` === href;

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-label="Menu"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex min-h-11 items-center"
      >
        <span className="glass-pill inline-flex h-10 items-center gap-2 rounded-full px-4 text-[15px] font-semibold text-[#f4efe6]">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none">
            <path
              d="M2 4h12M2 8h12M2 12h12"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
          <span className="hidden sm:inline">Menu</span>
        </span>
      </button>
      {open && (
        <nav
          id={id}
          aria-label="Menu"
          className="absolute top-full right-0 mt-2 max-h-[calc(100dvh-5rem)] w-72 overflow-y-auto rounded-[22px] border border-line bg-surface-1 p-3 shadow-2xl ring-1 ring-black/40"
        >
          {GROUPS.map((g) => (
            <div key={g.title} className="flex flex-col pb-2">
              <p className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wider text-fg-subtle uppercase">
                {g.title}
              </p>
              <ul className="flex flex-col">
                {g.items.map(([label, href, hint]) => (
                  <li key={href}>
                    <Link
                      href={href}
                      prefetch={false}
                      onClick={() => setOpen(false)}
                      aria-current={here(href) ? "page" : undefined}
                      className="menu-item flex min-h-11 flex-col justify-center rounded-xl px-3 py-1.5"
                    >
                      <span className="text-[14px] font-semibold text-fg">{label}</span>
                      <span className="text-[12px] text-fg-subtle">{hint}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <Link
            href="/buy"
            prefetch={false}
            onClick={() => setOpen(false)}
            aria-current={here("/buy") ? "page" : undefined}
            className="mt-1 flex min-h-11 items-center"
          >
            <span className="glass-tint flex h-11 w-full items-center justify-center rounded-full text-[14px] font-semibold">
              Token
            </span>
          </Link>
        </nav>
      )}
    </div>
  );
}
