import { SEARCH_INDEX } from "@/content/searchIndex.ts";
import { withBase } from "@/core/basePath.ts";

import { SiteMenu } from "./SiteMenu.tsx";
import { SiteSearch } from "./SiteSearch.tsx";

// Header actions shared by the Core and the standalone pages. Each link is at least 44px tall
// for touch; the visible pill inside it can be smaller. FAQ and Contact live in the footer only.
// Search (Ctrl+K), Team, Open app and the menu (with Token as its last item) always show.
const tap = "inline-flex min-h-11 items-center";

export function SiteLinks({ current }: { current?: "contact" | "faq" | "about" | "buy" }) {
  return (
    <div className="flex items-center gap-2 sm:gap-4">
      <SiteSearch index={SEARCH_INDEX} />
      {/* The app is a separate static export under /app, so a plain anchor loads it. */}
      <a href={withBase("/app/")} className={`${tap} group`}>
        <span className="glass-pill inline-flex h-10 items-center rounded-full px-3 text-[15px] font-semibold whitespace-nowrap text-[#f4efe6] min-[440px]:px-5">
          <span className="min-[440px]:hidden">App</span>
          <span className="hidden min-[440px]:inline">Open app</span>
        </span>
      </a>
      <SiteMenu current={current} />
    </div>
  );
}
