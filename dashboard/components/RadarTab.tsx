"use client";

import { Fragment, useMemo, useState } from "react";
import { ExternalLink, Loader2, Mail, Search, Settings, X } from "lucide-react";
import { COOLDOWN_DAYS, TRACKER_STATUSES, type CompanyFolder, type EmailInfo, type TrackerStatus } from "@/lib/types";
import { InterviewPrepButton } from "./InterviewPrepButton";
import { InterviewRowBadges, useInterviewLoopOptional } from "./InterviewLoop";
import { Badge, Button, api, relativeTime } from "./ui";

const EMAIL_PILL: Record<EmailInfo["signal"], { label: string; tone: "sky" | "violet" | "rose" }> = {
  RECEIVED: { label: "📩 CV Received", tone: "sky" },
  INTERVIEW: { label: "🎉 Interview Invite", tone: "violet" },
  REJECTED: { label: "❌ Rejected via Email", tone: "rose" },
};

type SyncSummary = {
  scanned: number;
  matched: number;
  classified: { company: string; subject: string; signal: string; reason: string }[];
  updates: { folder: string; signal: string; statusFrom: string | null; statusTo: string | null }[];
  interviews?: { company: string; startTime: string; created: boolean }[];
};

const STATUS_TONE: Record<string, "sky" | "emerald" | "violet" | "rose" | "slate"> = {
  Applied: "sky",
  Interviewing: "violet",
  Rejected: "rose",
  Archived: "slate",
};

/**
 * Tab 3: every submitted application (Applied, Interviewing, Rejected, Archived, plus pre-tracker folders).
 * Drafts live in Tab 2; choosing "Draft" in the dropdown moves a company back there and clears its cooldown.
 */
export function RadarTab({ folders, onStatusChange, onOpenEditor, onSynced, onFoldersChanged }: {
  folders: CompanyFolder[]; // already filtered to non-Draft
  onStatusChange: (folder: string, status: TrackerStatus | "") => void;
  onOpenEditor: (folder: string, cvFile: string) => void;
  onFoldersChanged: () => void;
  onSynced: (summary: string, ok: boolean) => void; // page banner + reload
}) {
  const [query, setQuery] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [openEmail, setOpenEmail] = useState<string | null>(null);
  const loop = useInterviewLoopOptional();

  async function syncGmail() {
    setSyncing(true);
    try {
      const r = await api<SyncSummary>("/api/gmail/sync", { method: "POST" });
      const counts = (sig: string) => r.updates.filter((u) => u.signal === sig).length;
      const parts = [
        counts("RECEIVED") && `📩 ${counts("RECEIVED")} received`,
        counts("INTERVIEW") && `🎉 ${counts("INTERVIEW")} interview`,
        counts("REJECTED") && `❌ ${counts("REJECTED")} rejected`,
      ].filter(Boolean);
      const times = r.interviews ?? [];
      if (times.length) void loop?.refresh();
      onSynced(
        `📬 Gmail synced: ${r.scanned} recent emails scanned, ${r.matched} matched your applications` +
          (parts.length ? `, updated ${parts.join(" · ")}.` : ", no new application updates.") +
          (times.length
            ? ` ⏰ Saved ${times.length} interview time${times.length > 1 ? "s" : ""} (${times.map((t) => `${t.company} ${new Date(t.startTime).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`).join(", ")}).`
            : ""),
        true,
      );
    } catch (e) {
      onSynced(`📬 Gmail sync failed: ${(e as Error).message}`, false);
    } finally {
      setSyncing(false);
    }
  }
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return folders
      .filter((f) => f.name.toLowerCase().includes(q))
      .sort((a, b) => (b.appliedAt ?? "").localeCompare(a.appliedAt ?? "")); // newest application first
  }, [folders, query]);
  const isLocked = (f: CompanyFolder) => f.cooldownDaysAgo !== null && f.cooldownDaysAgo < COOLDOWN_DAYS;
  const locked = folders.filter(isLocked).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-4">
        <label className="relative w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search companies…"
            className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-9 pr-3 text-sm outline-none focus:border-sky-400"
          />
        </label>
        <div className="ml-auto flex items-center gap-2 md:order-last">
          <Button variant="primary" onClick={syncGmail} disabled={syncing} title="Scan the last 14 days of Gmail for replies to your applications">
            {syncing ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />}
            {syncing ? "Syncing Gmail…" : "Sync Gmail 📬"}
          </Button>
          <GmailSettings />
        </div>
        <p className="text-sm text-slate-500">
          {folders.length} applications · <span className="font-medium text-slate-700">{locked} in cooldown</span> ·{" "}
          <span className="font-medium text-slate-700">{folders.length - locked} eligible to re-apply</span>
        </p>
      </div>

      <div className="overflow-hidden rounded-xl bg-white ring-1 ring-slate-200">
        <table className="w-full table-fixed text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="w-[18%] px-4 py-2.5">Company</th>
              <th className="w-[11%] px-4 py-2.5">Applied date</th>
              <th className="w-[22%] px-4 py-2.5">180-day cooldown remaining</th>
              <th className="w-[11%] px-4 py-2.5">Files</th>
              <th className="w-[38%] px-4 py-2.5">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((f) => {
              const days = f.cooldownDaysAgo ?? 0;
              const lockedRow = isLocked(f);
              const remaining = Math.max(0, COOLDOWN_DAYS - days);
              const pct = Math.min(100, (days / COOLDOWN_DAYS) * 100);
              // The whole row opens the job in CV Studio (all lifecycle tabs); inline controls stop propagation.
              // Folders without a tailored .md (e.g. a PDF-only import) still open: Interview Prep / Review / Outreach work per folder.
              const open = () => onOpenEditor(f.name, f.cvFiles[0] ?? "");
              return (
                <Fragment key={f.name}>
                <tr
                  className="group cursor-pointer transition-colors hover:bg-sky-50/70 focus-visible:bg-sky-50/70 focus-visible:outline-none"
                  onClick={open}
                  onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); open(); } }}
                  tabIndex={0}
                  title={`Open ${f.name.replace(/_/g, " ")} in CV Studio`}
                >
                  <td className="px-4 py-2.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          open();
                        }}
                        className="min-w-0 truncate text-left font-semibold text-slate-900 hover:text-indigo-600 hover:underline focus:outline-none focus-visible:text-indigo-600 focus-visible:underline"
                        title={`Open ${f.name.replace(/_/g, " ")} in CV Studio`}
                      >
                        {f.name.replace(/_/g, " ")}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          open();
                        }}
                        className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200 transition hover:bg-indigo-100 focus:outline-none focus:ring-2 focus:ring-indigo-300"
                        aria-label={`Open ${f.name.replace(/_/g, " ")} in CV Studio`}
                      >
                        Studio ↗
                      </button>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 tabular-nums text-slate-600" title={f.status === null ? "No tracker entry: dated from the folder" : undefined}>
                    {f.appliedAt ?? "—"}
                    {f.status === null && <span className="ml-1 text-xs text-slate-400">(folder date)</span>}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-3">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                        <div className={`h-full rounded-full ${lockedRow ? "bg-amber-400" : "bg-emerald-500"}`} style={{ width: `${pct}%` }} />
                      </div>
                      {lockedRow ? (
                        <Badge tone="amber">🔒 {remaining}d left</Badge>
                      ) : (
                        <Badge tone="emerald">✅ Eligible to re-apply</Badge>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex gap-1">
                      <FilePill on={f.hasMd} label=".md" />
                      <FilePill on={f.hasPdf} label=".pdf" />
                      <FilePill on={f.hasNotes} label="notes" />
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    {/* Status, Interview Prep and email controls keep working without opening the job. */}
                    <div className="flex cursor-auto flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                      <select
                        value={f.status ?? ""}
                        onChange={(e) => onStatusChange(f.name, e.target.value as TrackerStatus | "")}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm outline-none focus:border-sky-400"
                        aria-label={`Status for ${f.name}`}
                      >
                        {f.status === null && <option value="">Applied (legacy)</option>}
                        {TRACKER_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s === "Draft" ? "↩ Draft (move back)" : s}
                          </option>
                        ))}
                      </select>
                      {f.status && <Badge tone={STATUS_TONE[f.status] ?? "slate"}>{f.status}</Badge>}
                      {f.status === "Interviewing" && (
                        <InterviewPrepButton size="sm" showFile={false} folder={f.name} company={f.name.replace(/_/g, " ")} prepAt={f.prepAt} onChanged={onFoldersChanged} />
                      )}
                      {f.status === "Interviewing" && <InterviewRowBadges folder={f.name} company={f.name.replace(/_/g, " ")} prepAt={f.prepAt} />}
                      {f.email && (
                        <button
                          onClick={() => setOpenEmail(openEmail === f.name ? null : f.name)}
                          className="rounded-full focus:outline-none focus:ring-2 focus:ring-sky-300"
                          title={`${f.email.subject} (${f.email.date.slice(0, 10)}) · View Email`}
                        >
                          <Badge tone={EMAIL_PILL[f.email.signal].tone}>{EMAIL_PILL[f.email.signal].label}</Badge>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                {openEmail === f.name && f.email && (
                  <tr className="bg-slate-50/80">
                    <td colSpan={5} className="px-4 py-3">
                      <div className="relative rounded-lg bg-white p-3 text-sm ring-1 ring-slate-200">
                        <button onClick={() => setOpenEmail(null)} className="absolute right-2 top-2 rounded-md p-1 text-slate-400 hover:bg-slate-100" aria-label="Close email">
                          <X className="size-4" />
                        </button>
                        <p className="pr-8 font-medium text-slate-900">{f.email.subject || "(no subject)"}</p>
                        <p className="text-xs text-slate-500">
                          {f.email.from} · {new Date(f.email.date).toLocaleString()}
                        </p>
                        <p className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap text-slate-700">{f.email.snippet}</p>
                        {f.email.url && (
                          <a href={f.email.url} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-sky-700 hover:underline">
                            <ExternalLink className="size-4" /> Open in Gmail
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-6 py-12 text-center">
                  <p className="text-base font-semibold text-slate-900">No submitted applications yet</p>
                  <p className="mx-auto mt-2 max-w-2xl text-sm text-slate-500">
                    Every role you tailor gets its own folder in your CV folder (for example <code className="rounded bg-slate-100 px-1">Acme_Robotics/</code>) holding the job description, the
                    tailored CV and the exported PDF, so you can re-read exactly what you sent before a recruiter call. When you mark a draft as{" "}
                    <b>Applied</b> in CV Studio (you&apos;re asked after downloading the PDF), it moves here with its date, starts the 180-day cooldown that stops duplicate
                    applications, and, if email sync is on, gets updated when replies, interview invites or rejections arrive.
                  </p>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** "Gmail Settings ⚙️": shows which Gmail account the sync reads, with a connection test. */
function GmailSettings() {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ busy: boolean; ok?: boolean; email?: string; error?: string; lastSync?: string | null }>({ busy: false });

  async function test() {
    setState({ busy: true });
    const res = await fetch("/api/gmail/test", { cache: "no-store" });
    const d = await res.json().catch(() => ({ ok: false, error: `${res.status} ${res.statusText}` }));
    setState({ busy: false, ok: d.ok, email: d.email, error: d.error, lastSync: d.lastSync });
  }

  return (
    <div className="relative">
      <Button variant="secondary" onClick={() => setOpen((o) => !o)} title="Gmail Settings">
        <Settings className="size-4" /> Gmail Settings ⚙️
      </Button>
      {open && (
        <div className="absolute right-0 top-full z-20 mt-2 w-96 space-y-3 rounded-xl bg-white p-4 text-sm shadow-lg ring-1 ring-slate-200">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold text-slate-900">Gmail connection</p>
            <button onClick={() => setOpen(false)} className="rounded-md p-1 text-slate-400 hover:bg-slate-100" aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
          <p className="text-slate-600">
            The sync reads mail through the same Google connection <code className="text-xs">fetch_jobs.py</code> uses for your job alerts
            (<code className="text-xs">~/.gmail-mcp</code>). No password is stored, and it only reads: nothing is sent, labeled or deleted.
          </p>
          <p className="text-xs text-slate-500">
            Scans the last 14 days for emails about companies marked Applied or Interviewing, then Claude classifies only those.
          </p>
          <Button variant="primary" onClick={test} disabled={state.busy}>
            {state.busy ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />} Test Gmail Connection 📬
          </Button>
          {state.ok === true && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-emerald-800">✅ Connected as {state.email}</p>}
          {state.ok === false && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-rose-700">
              ❌ {state.error} Re-connect Gmail for fetch_jobs.py (the Gmail MCP login), then test again.
            </p>
          )}
          {state.lastSync !== undefined && <p className="text-xs text-slate-500">Last sync: {relativeTime(state.lastSync ?? null)}</p>}
        </div>
      )}
    </div>
  );
}

function FilePill({ on, label }: { on: boolean; label: string }) {
  return (
    <span className={`rounded px-1.5 py-0.5 font-mono text-[11px] ${on ? "bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-200" : "bg-slate-50 text-slate-300"}`}>{label}</span>
  );
}
