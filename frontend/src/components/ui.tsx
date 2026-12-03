import Link from "next/link";
import clsx from "clsx";
import { Check, X } from "lucide-react";
import type { AgentModel, RiskDecision, Side } from "@/lib/types";
import { pct, signed } from "@/lib/format";

export function PageHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <h1 className="text-2xl font-bold tracking-tight sm:text-[1.75rem]">{title}</h1>
      {children}
    </div>
  );
}

export function Panel({
  title,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={clsx("panel rounded-xl border border-hairline bg-surface/80 backdrop-blur-sm", className)}>
      {title && (
        <div className="flex items-center justify-between gap-3 border-b border-hairline px-5 py-3">
          <h2 className="text-[0.95rem] font-semibold">{title}</h2>
          {action}
        </div>
      )}
      <div className={bodyClassName ?? "p-5"}>{children}</div>
    </section>
  );
}

/** Coloured +/− text. Never colour alone: the sign is always shown. */
export function Change({ value, kind = "pct", className }: { value: number; kind?: "pct" | "inr"; className?: string }) {
  return (
    <span className={clsx("num", value > 0 ? "text-gain" : value < 0 ? "text-loss" : "text-slate", className)}>
      {kind === "pct" ? pct(value) : signed(value)}
    </span>
  );
}

export function ModelChip({ model, link = true, size = "md" }: { model: AgentModel; link?: boolean; size?: "sm" | "md" }) {
  const body = (
    <span className={clsx("inline-flex items-center gap-2 font-medium", size === "sm" ? "text-sm" : "")}>
      <span
        className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
        style={{ background: model.color }}
        aria-hidden
      />
      {model.name}
    </span>
  );
  return link ? (
    <Link href={`/models/${model.id}`} className="hover:underline">
      {body}
    </Link>
  ) : (
    body
  );
}

export function SideTag({ side }: { side: Side }) {
  return (
    <span
      className={clsx(
        "rounded px-1.5 py-0.5 text-xs font-semibold",
        side === "long" ? "bg-gain-soft text-gain" : "bg-loss-soft text-loss",
      )}
    >
      {side === "long" ? "Long" : "Short"}
    </span>
  );
}

export function RiskTag({ risk, reason }: { risk: RiskDecision; reason?: string }) {
  return risk === "approved" ? (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-gain">
      <Check size={13} aria-hidden /> Approved
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-loss" title={reason}>
      <X size={13} aria-hidden /> Blocked
    </span>
  );
}

export function Tabs({
  items,
  active,
  label,
}: {
  items: { href: string; label: string; key: string }[];
  active: string;
  label: string;
}) {
  return (
    <nav aria-label={label} className="flex gap-1 overflow-x-auto rounded-lg bg-surface p-1 ring-1 ring-hairline">
      {items.map((it) => (
        <Link
          key={it.key}
          href={it.href}
          aria-current={active === it.key ? "page" : undefined}
          className={clsx(
            "shrink-0 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
            active === it.key ? "bg-peacock-soft text-peacock" : "text-slate hover:text-ink",
          )}
        >
          {it.label}
        </Link>
      ))}
    </nav>
  );
}

export function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-sm text-slate">{label}</div>
      <div className="mt-0.5 text-lg font-semibold">{children}</div>
    </div>
  );
}

export const th = "px-4 py-2.5 text-left text-xs font-medium text-slate whitespace-nowrap";
export const thR = "px-4 py-2.5 text-right text-xs font-medium text-slate whitespace-nowrap";
export const td = "px-4 py-3 whitespace-nowrap";
export const tdR = "px-4 py-3 text-right num whitespace-nowrap";
