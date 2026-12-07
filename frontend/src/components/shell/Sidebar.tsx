"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { Trophy, CandlestickChart, Bot, ListOrdered, FileSearch, FlaskConical, ScanSearch, Sigma, SlidersHorizontal } from "lucide-react";

const NAV = [
  { href: "/leaderboard", label: "Leaderboard", icon: Trophy },
  { href: "/markets", label: "Markets", icon: CandlestickChart },
  { href: "/models", label: "Models", icon: Bot },
  { href: "/trades", label: "Trades", icon: ListOrdered },
  { href: "/inspector", label: "Inspector", icon: FileSearch },
  { href: "/screener", label: "Screener", icon: ScanSearch },
  { href: "/options", label: "Options", icon: Sigma },
  { href: "/backtests", label: "Backtests", icon: FlaskConical },
  { href: "/settings", label: "Settings", icon: SlidersHorizontal },
];

export function Sidebar() {
  return (
    <aside className="sticky top-0 z-20 border-b border-hairline bg-surface/70 backdrop-blur-md lg:h-screen lg:w-56 lg:shrink-0 lg:border-r lg:border-b-0">
      <div className="flex items-center gap-4 px-4 py-3 lg:flex-col lg:items-stretch lg:px-3 lg:py-5">
        <Link href="/" className="flex items-center gap-2 px-2 lg:mb-6">
          <Logo />
          <span className="text-lg font-extrabold tracking-tight">AlphaTrade</span>
        </Link>
        <nav aria-label="Main" className="-mx-1 flex flex-1 gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
          <Suspense fallback={<NavLinks pathname={null} />}>
            <ActiveNavLinks />
          </Suspense>
        </nav>
      </div>
    </aside>
  );
}

function ActiveNavLinks() {
  return <NavLinks pathname={usePathname()} />;
}

function NavLinks({ pathname }: { pathname: string | null }) {
  return (
    <>
          {NAV.map(({ href, label, icon: Icon }) => {
            const active = pathname !== null && pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={clsx(
                  "nav-link flex shrink-0 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium",
                  active ? "bg-peacock text-[#141005]" : "text-slate hover:bg-porcelain hover:text-ink",
                )}
              >
                <Icon size={17} strokeWidth={2} aria-hidden />
                {label}
              </Link>
            );
          })}
    </>
  );
}

function Logo() {
  // A rising step line: one move up per trading session.
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden>
      <rect width="26" height="26" rx="7" fill="#0b5d6b" />
      <path d="M5 18h4v-4h4v-3h4V7h4" fill="none" stroke="var(--marigold)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
