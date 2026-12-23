"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { GROUPS, search, type SearchEntry } from "@/content/search.ts";
import { withBase } from "@/core/basePath.ts";

// The site search: a liquid-glass panel that opens from the magnifier in the header, from the
// search box on the home page, with Ctrl+K (Cmd+K on a Mac) or with "/" anywhere. It finds pages,
// tools, use cases, integrations and docs from a list built into the page, and opens an agent,
// job, wallet or check straight from its number. Nothing is sent anywhere while typing.

/** The event the home page's box sends to open the panel in the header. */
const OPEN_EVENT = "arl:search";

export function openSiteSearch() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

function Magnifier({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth="1.8" />
      <path d="M10.5 10.5 14 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/** "Ctrl K" or "⌘ K", decided after the page loads so the server and client render the same. */
function useShortcutLabel() {
  const [label, setLabel] = useState("Ctrl K");
  useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.platform))
      void Promise.resolve().then(() => setLabel("⌘ K"));
  }, []);
  return label;
}

const typing = (el: EventTarget | null) =>
  el instanceof HTMLInputElement ||
  el instanceof HTMLTextAreaElement ||
  el instanceof HTMLSelectElement ||
  (el instanceof HTMLElement && el.isContentEditable);

/** The magnifier in the header, and the panel it opens. One per page. */
export function SiteSearch({ index }: { index: readonly SearchEntry[] }) {
  const [open, setOpen] = useState(false);
  const shortcut = useShortcutLabel();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === "/" && !typing(e.target)) {
        e.preventDefault();
        setOpen(true);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, []);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          aria-label={`Search the site (${shortcut})`}
          className="inline-flex min-h-11 items-center"
          data-testid="site-search-button"
        >
          <span className="glass-pill inline-flex h-10 w-10 items-center justify-center rounded-full text-[#f4efe6] xl:w-auto xl:gap-2 xl:px-4">
            <Magnifier />
            <kbd className="hidden font-mono text-[12px] whitespace-nowrap text-fg-subtle xl:inline">
              {shortcut}
            </kbd>
          </span>
        </button>
      </Dialog.Trigger>
      {open ? <SearchPanel index={index} onClose={() => setOpen(false)} /> : null}
    </Dialog.Root>
  );
}

function SearchPanel({ index, onClose }: { index: readonly SearchEntry[]; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const results = useMemo(() => search(index, query), [index, query]);

  // A new query starts again at the first result (adjusting state during render).
  const [ranFor, setRanFor] = useState(query);
  if (ranFor !== query) {
    setRanFor(query);
    setActive(0);
  }

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const go = (entry: SearchEntry | undefined) => {
    if (!entry) return;
    onClose();
    // Pages that read their query when they load (explorer, passport, proof) get a full load,
    // so opening one record after another always shows the new one.
    if (entry.href.includes("?") || entry.href.includes("#")) {
      window.location.assign(withBase(entry.href));
    } else {
      router.push(entry.href);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (results.length ? (a + 1) % results.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (results.length ? (a - 1 + results.length) % results.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(results[active]);
    }
  };

  // Results keep their rank inside each group; the groups follow a fixed order.
  const grouped = GROUPS.map((g) => ({
    group: g,
    items: results.map((entry, i) => ({ entry, i })).filter((r) => r.entry.group === g),
  })).filter((g) => g.items.length > 0);

  return (
    <Dialog.Portal>
      <Dialog.Overlay className="search-overlay fixed inset-0 z-40" />
      <Dialog.Content
        aria-describedby={undefined}
        onKeyDown={onKeyDown}
        data-testid="site-search"
        className="search-panel material-surface fixed inset-0 z-50 flex flex-col overflow-hidden border-line-strong outline-none sm:inset-auto sm:top-[12vh] sm:left-1/2 sm:max-h-[min(640px,76vh)] sm:w-[min(680px,calc(100vw-48px))] sm:-translate-x-1/2 sm:rounded-[22px] sm:border"
      >
        <Dialog.Title className="sr-only">Search ARL</Dialog.Title>
        <div className="flex items-center gap-3 border-b border-line px-5">
          <span className="text-accent">
            <Magnifier size={20} />
          </span>
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search pages, tools, agent or job numbers…"
            aria-label="Search ARL"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={results.length ? `${listId}-${active}` : undefined}
            autoComplete="off"
            spellCheck={false}
            className="h-16 min-w-0 flex-1 bg-transparent text-[18px] text-heading placeholder:text-fg-subtle focus:outline-none"
          />
          <Dialog.Close asChild>
            <button
              type="button"
              className="glass-pill inline-flex h-8 shrink-0 items-center rounded-full px-3 text-[12px] font-semibold text-fg-muted"
            >
              <span className="hidden sm:inline">Esc</span>
              <span className="sm:hidden">Close</span>
            </button>
          </Dialog.Close>
        </div>

        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="Results"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2"
        >
          {grouped.length === 0 ? (
            <p className="px-4 py-10 text-center text-[15px] text-fg-muted">
              Nothing found for “{query.trim()}”. Try a word like verify, order, validator or an
              agent number.
            </p>
          ) : (
            grouped.map(({ group, items }) => (
              <div key={group} role="group" aria-label={group} className="pb-1">
                <p className="px-3 pt-3 pb-1 text-[11px] font-semibold tracking-wider text-fg-subtle uppercase">
                  {query.trim() ? group : "Start here"}
                </p>
                {items.map(({ entry, i }) => (
                  <div
                    key={`${entry.group}-${entry.href}`}
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === active}
                    data-index={i}
                    data-active={i === active || undefined}
                    onMouseMove={() => i !== active && setActive(i)}
                    onClick={() => go(entry)}
                    className="search-item flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl px-3 py-2"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold text-fg">
                        {entry.title}
                      </span>
                      <span className="block truncate text-[13px] text-fg-subtle">
                        {entry.hint}
                      </span>
                    </span>
                    <span aria-hidden="true" className="search-enter font-mono text-[12px]">
                      ↵
                    </span>
                  </div>
                ))}
              </div>
            ))
          )}
        </div>

        <div className="hidden items-center gap-5 border-t border-line px-5 py-2.5 text-[12px] text-fg-subtle sm:flex">
          <span>
            <kbd className="font-mono">↑ ↓</kbd> move
          </span>
          <span>
            <kbd className="font-mono">↵</kbd> open
          </span>
          <span>
            <kbd className="font-mono">Esc</kbd> close
          </span>
          <span className="ml-auto">Agent 1221687 · ARL 5 · 0x…</span>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  );
}

/** The wide search box on the home page. It opens the same panel as the header's magnifier. */
export function SiteSearchBox() {
  const shortcut = useShortcutLabel();
  return (
    <button
      type="button"
      onClick={openSiteSearch}
      data-testid="site-search-box"
      className="search-box glass-pill mx-auto flex h-14 w-full max-w-[600px] items-center gap-3 rounded-full px-5 text-left lg:mx-0"
    >
      <span className="text-accent">
        <Magnifier size={20} />
      </span>
      <span className="w-0 min-w-0 flex-1 truncate text-[16px] text-fg-muted">
        What are you looking for? Pages, tools, an agent or job number…
      </span>
      <kbd className="hidden shrink-0 rounded-md border border-line px-2 py-0.5 font-mono text-[12px] text-fg-subtle sm:inline">
        {shortcut}
      </kbd>
    </button>
  );
}
