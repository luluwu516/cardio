"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/search", label: "Search" },
  { href: "/collection", label: "Collection" },
  { href: "/decks", label: "Decks" },
];

const HIDE_ON_PREFIXES = ["/login", "/auth"];

export function BottomTabBar() {
  const pathname = usePathname();
  if (HIDE_ON_PREFIXES.some((p) => pathname.startsWith(p))) {
    return null;
  }

  return (
    <nav
      aria-label="Primary"
      // The trailing safe-area-inset-bottom padding adds the iOS home
      // indicator height (34px in standalone PWA mode, 0 in a normal
      // browser) so the tab labels aren't cut off. Requires
      // viewportFit: "cover" in app/layout.tsx's viewport export.
      className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur dark:border-zinc-800 dark:bg-black/95"
    >
      <ul className="mx-auto flex w-full max-w-3xl">
        {TABS.map((t) => {
          const active =
            pathname === t.href || pathname.startsWith(`${t.href}/`);
          return (
            <li key={t.href} className="flex-1">
              <Link
                href={t.href}
                onNavigate={(e) => {
                  if (pathname !== t.href) return;
                  // This page is on the screen, so only clear its filters: the page
                  // follows the URL. Without a request, because one that fails loads
                  // the whole page and drops quantities that aren't confirmed yet.
                  e.preventDefault();
                  window.history.replaceState(null, "", t.href);
                  window.scrollTo(0, 0);
                }}
                aria-current={active ? "page" : undefined}
                className={
                  "flex items-center justify-center py-3 text-xs font-medium transition-colors " +
                  (active
                    ? "text-zinc-900 dark:text-white"
                    : "text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300")
                }
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
