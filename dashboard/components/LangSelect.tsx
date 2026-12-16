"use client";

import { ChevronDown } from "lucide-react";
import { LANGUAGES, type Lang } from "@/lib/languages";

/**
 * Compact language picker ("🌐 EN ▾"). A native <select> sits invisibly on top of the short label, so the closed control
 * stays small while the open list shows full names ("עברית (Hebrew)"), with native keyboard and screen-reader support.
 */
export function LangSelect({ value, onChange, label, title }: { value: Lang; onChange: (l: Lang) => void; label: string; title?: string }) {
  return (
    <span
      className="relative inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-white px-2 text-xs font-semibold text-slate-700 shadow-sm ring-1 ring-inset ring-slate-300 focus-within:ring-2 focus-within:ring-sky-400 hover:bg-slate-50"
      title={title ?? label}
    >
      <span aria-hidden>🌐 {value.toUpperCase()}</span>
      <ChevronDown className="size-3.5 text-slate-400" aria-hidden />
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as Lang)} className="absolute inset-0 cursor-pointer opacity-0">
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.label}
          </option>
        ))}
      </select>
    </span>
  );
}
