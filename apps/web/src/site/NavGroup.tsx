"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

export interface NavItem {
  readonly label: string;
  readonly href: string;
  readonly note?: string;
}

/**
 * A header group. It opens on click or keyboard without script (a details element); with script
 * it also closes on a click outside, on Escape, on a choice and when the page changes. The two
 * groups share a name, so opening one closes the other.
 */
export function NavGroup({ label, items }: { label: string; items: readonly NavItem[] }) {
  const root = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    if (root.current) root.current.open = false;
  }, [pathname]);

  useEffect(() => {
    const close = () => {
      if (root.current?.open) root.current.open = false;
    };
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !root.current?.open) return;
      close();
      root.current.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <details ref={root} name="site-nav" className="nav-group group relative">
      <summary className="nav-tap cursor-pointer list-none">
        <span className="nav-pill">
          {label}
          <span
            aria-hidden="true"
            className="text-[11px] opacity-70 transition-transform group-open:rotate-180"
          >
            ▾
          </span>
        </span>
      </summary>
      <ul className="material-surface nav-menu absolute top-full left-1/2 z-40 mt-2 max-h-[calc(100dvh-5rem)] w-[260px] -translate-x-1/2 overflow-y-auto rounded-[18px] border border-line p-2">
        {items.map((i) => (
          <li key={i.href}>
            <Link
              href={i.href}
              prefetch={false}
              onClick={() => {
                if (root.current) root.current.open = false;
              }}
              className="flex min-h-11 flex-col justify-center rounded-[12px] px-3 py-2 hover:bg-accent-faint"
            >
              <span className="text-[14px] font-semibold text-heading">{i.label}</span>
              {i.note && <span className="text-[12px] text-fg-muted">{i.note}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
