"use client";

import type { ReactNode } from "react";

export async function api<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.json !== undefined ? { "Content-Type": "application/json" } : init?.headers,
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `${res.status} ${res.statusText}`);
  return data as T;
}

const BADGE_TONES = {
  slate: "bg-slate-100 text-slate-700 ring-slate-200",
  sky: "bg-sky-50 text-sky-700 ring-sky-200",
  violet: "bg-violet-50 text-violet-700 ring-violet-200",
  amber: "bg-amber-50 text-amber-800 ring-amber-200",
  emerald: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  rose: "bg-rose-50 text-rose-700 ring-rose-200",
  fuchsia: "bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-200",
} as const;

export function Badge({ tone = "slate", children, title }: { tone?: keyof typeof BADGE_TONES; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${BADGE_TONES[tone]}`}>
      {children}
    </span>
  );
}

/** Toolbar actions use the default size (h-9); actions inside cards use size="sm" (h-8). Labels never wrap. */
export function Button({
  variant = "secondary",
  size = "md",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "success" | "danger"; size?: "md" | "sm" }) {
  const styles = {
    primary: "bg-sky-700 text-white hover:bg-sky-800 shadow-sm",
    secondary: "bg-white text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 shadow-sm",
    ghost: "text-slate-500 hover:bg-slate-100 hover:text-slate-800",
    success: "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200",
    danger: "bg-red-600 text-white hover:bg-red-700 shadow-sm",
  }[variant];
  return (
    <button
      {...props}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${size === "sm" ? "h-8 px-2.5 text-xs" : "h-9 px-3 text-sm"} ${styles} ${className}`}
    />
  );
}

/** An <a> styled like a secondary Button (downloads, external links). */
export function LinkButton({ className = "", size = "md", ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { size?: "md" | "sm" }) {
  return (
    <a
      {...props}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-white ${size === "sm" ? "h-8 px-2.5 text-xs" : "h-9 px-3 text-sm"} font-medium text-slate-700 shadow-sm ring-1 ring-inset ring-slate-300 transition hover:bg-slate-50 ${className}`}
    />
  );
}

export function relativeTime(iso: string | null) {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

/** Product mark: a CV page launching forward like a paper plane, with a small side smile. */
export function LogoMark({ size = 34 }: { size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50"
      style={{ width: size, height: size }}
      aria-hidden
    >
      <svg width={Math.round(size * 0.59)} height={Math.round(size * 0.59)} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M4 11.5L20 4L14.5 20L11 13.5L4 11.5Z" fill="#4F46E5" stroke="#4F46E5" strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M7.5 16.5C8.8 18.2 11.2 18.5 13 17.3" stroke="#F97316" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </span>
  );
}
