"use client";

import { useId, type ReactNode } from "react";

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

/** Product mark ("CV arrow monogram"): a C flowing into a V that rises as a growth arrow, indigo -> cyan -> emerald on dark navy. */
export function LogoMark({ size = 34 }: { size?: number }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, ""); // unique gradient id per instance (safe inside url(#…))
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" className="shrink-0" aria-hidden>
      <defs>
        <linearGradient id={`cvGrad${id}`} x1="5" y1="26" x2="31" y2="9" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4F46E5" />
          <stop offset="52%" stopColor="#06B6D4" />
          <stop offset="100%" stopColor="#10B981" />
        </linearGradient>
      </defs>
      <rect width="36" height="36" rx="9" fill="#0F172A" />
      <path
        d="M15.5 13.5C14.2 12 12.2 11.5 10.3 12C7.8 12.7 6.5 15.3 7 18C7.5 20.8 9.8 22.6 12.5 22.3C14.4 22.1 15.8 21 16.6 19.3L20.5 23.2L26.8 12.8"
        stroke={`url(#cvGrad${id})`}
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M22.5 12.5H27.3V17.3" stroke="#10B981" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
