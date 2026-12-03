"use client";

import { useMemo, useState } from "react";
import { Check, ChevronDown, ChevronUp, ExternalLink, FileEdit, Link2, Loader2, RefreshCw, RotateCcw, Search, Sparkles, X } from "lucide-react";
import { DOMAIN_TAGS, type DomainTag, type Job, type RejectedJob } from "@/lib/types";
import { AddJobPanel } from "./AddJobPanel";
import { ExtrasCheckboxes, type ExtraOptions } from "./DocPanel";
import type { Onboarding } from "./SetupChecklist";
import { Badge, Button } from "./ui";

export type GenState = { status: "generating" } | { status: "done"; folder: string; cvFile: string } | { status: "error"; message: string };

type Props = {
  jobs: Job[];
  gen: Record<string, GenState>;
  onGenerate: (job: Job) => void;
  onReject: (job: Job) => void;
  onOpenEditor: (folder: string, cvFile: string) => void;
  onAdded: (id: string, thenGenerate: boolean) => Promise<unknown>;
  rejected: RejectedJob[];
  onRestore: (url: string) => Promise<unknown>;
  extras: ExtraOptions;
  onExtrasChange: (v: ExtraOptions) => void;
  hasScanned: boolean;
  scanning: boolean;
  onRunScan: () => void;
  onboarding: Onboarding | null;
  onSetup: () => void;
  onSandbox: () => void;
  sampleBusy: boolean;
};

export function TriageTab({ jobs, gen, onGenerate, onReject, onOpenEditor, onAdded, rejected, onRestore, extras, onExtrasChange, hasScanned, scanning, onRunScan, onboarding, onSetup, onSandbox, sampleBusy }: Props) {
  const [showRejected, setShowRejected] = useState(false);
  const [addSignal, setAddSignal] = useState(0);
  const [query, setQuery] = useState("");
  const [tags, setTags] = useState<DomainTag[]>([]);
  const [hideOld, setHideOld] = useState(false);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const seen = new Set<string>(); // one card per job id, even if the list ever arrives with a duplicate
    return jobs.filter((j) => {
      if (seen.has(j.id)) return false;
      seen.add(j.id);
      if (hideOld && (j.ageDays ?? 0) > 30) return false;
      if (tags.length && !tags.some((t) => j.tags.includes(t))) return false;
      if (q && !`${j.company} ${j.title} ${j.summary} ${j.requirements.join(" ")}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [jobs, query, tags, hideOld]);

  const toggleTag = (t: DomainTag) => setTags((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));

  return (
    <div className="space-y-4">
      <AddJobPanel
        openSignal={addSignal}
        onAdded={async (id, thenGenerate) => {
          // Clear filters so the new job (pinned as #1) is actually visible.
          setQuery("");
          setTags([]);
          setHideOld(false);
          await onAdded(id, thenGenerate);
        }}
      />

      <div className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-3 ring-1 ring-slate-200">
        <label className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search company, role or keyword…"
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-sm outline-none focus:border-sky-400 focus:bg-white"
          />
        </label>
        <div className="flex flex-wrap gap-1.5">
          {DOMAIN_TAGS.map((t) => (
            <button
              key={t}
              onClick={() => toggleTag(t)}
              className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition ${
                tags.includes(t) ? "bg-sky-700 text-white ring-sky-700" : "bg-white text-slate-600 ring-slate-300 hover:bg-slate-50"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
        <div className="w-full border-t border-slate-100 pt-2">
          <ExtrasCheckboxes value={extras} onChange={onExtrasChange} />
        </div>
        <label className="order-first ml-auto flex cursor-pointer items-center gap-2 text-sm text-slate-600 md:order-none md:ml-0">
          <input type="checkbox" checked={hideOld} onChange={(e) => setHideOld(e.target.checked)} className="size-4 accent-sky-700" />
          Hide &gt; 30 days old
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-slate-500">
          Showing {visible.length} of {jobs.length} new roles · newest first
        </p>
        {rejected.length > 0 && (
          <button
            onClick={() => setShowRejected((v) => !v)}
            className="ml-auto inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-200"
          >
            🚫 {rejected.length} rejected hidden — {showRejected ? "Hide" : "View / Restore"}
            {showRejected ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </button>
        )}
      </div>

      {showRejected && rejected.length > 0 && <RejectedDrawer rejected={rejected} onRestore={onRestore} onClose={() => setShowRejected(false)} />}

      {jobs.length === 0 && onboarding && !onboarding.complete ? (
        <div className="rounded-xl bg-white px-6 py-12 text-center ring-1 ring-slate-200">
          <p className="text-base font-semibold text-slate-900">Two quick steps and your Daily Triage fills itself</p>
          <p className="mx-auto mt-1 max-w-xl text-sm text-slate-500">
            Add your Master CV and the roles you&apos;re looking for. Scans then match new openings from {onboarding.atsBoards}+ company job boards, with no AI tokens used.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Button variant="primary" onClick={onSetup}>
              Step 1: Add Master CV &amp; Target Roles →
            </Button>
            <Button variant="secondary" onClick={onSandbox} disabled={sampleBusy}>
              {sampleBusy ? <Loader2 className="size-4 animate-spin" /> : null} Or Test Instant CV Tailoring (Sandbox) ✨
            </Button>
          </div>
        </div>
      ) : jobs.length === 0 ? (
        <div className="rounded-xl bg-white px-6 py-12 text-center ring-1 ring-slate-200">
          <p className="text-base font-semibold text-slate-900">{hasScanned ? "Inbox zero: no new roles right now" : "Your Daily Triage is empty"}</p>
          <p className="mx-auto mt-1 max-w-xl text-sm text-slate-500">
            {hasScanned
              ? "Every matching role has been triaged. Scan again later, or add a role you found yourself."
              : "A scan checks your job sources (company ATS boards, VC job boards, optional email alerts), filters by your target roles and lists matches here. No AI tokens are used for scanning."}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Button variant="primary" onClick={onRunScan} disabled={scanning}>
              {scanning ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {hasScanned ? "Run New Scan" : "Run First Job Scan"}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setAddSignal((n) => n + 1);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              <Link2 className="size-4" /> Import Job from URL
            </Button>
          </div>
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-xl bg-white p-10 text-center text-sm text-slate-500 ring-1 ring-slate-200">
          No roles match. Clear the filters or run a new scan.
        </div>
      ) : (
        <ol className="space-y-3">
          {visible.map((job, i) => (
            <JobCard
              key={`${job.id}-${i}`}
              n={i + 1}
              job={job}
              gen={gen[job.id]}
              onGenerate={() => onGenerate(job)}
              onReject={() => onReject(job)}
              onOpenEditor={onOpenEditor}
            />
          ))}
        </ol>
      )}
    </div>
  );
}

function RejectedDrawer({ rejected, onRestore, onClose }: { rejected: RejectedJob[]; onRestore: (url: string) => Promise<unknown>; onClose: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <div className="rounded-xl bg-white ring-1 ring-slate-200">
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Rejected jobs · kept out of every rescan</p>
        <button onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-slate-100" aria-label="Close">
          <X className="size-4" />
        </button>
      </div>
      <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
        {rejected.map((r) => (
          <li key={r.url} className="flex items-center gap-3 px-4 py-2 text-sm">
            <div className="min-w-0 flex-1">
              <span className="font-medium text-slate-900">{r.company}</span>
              {r.title && <span className="text-slate-600"> — {r.title}</span>}
              <div className="text-xs text-slate-400">
                {r.rejectedAt ? `Rejected ${r.rejectedAt.slice(0, 10)}` : "Rejected"}
                {!r.restorable && " · returns on the next scan if still posted"}
                {/^https?:/.test(r.url) && (
                  <a href={r.url} target="_blank" rel="noreferrer" className="ml-2 text-sky-700 hover:underline">
                    posting
                  </a>
                )}
              </div>
            </div>
            <Button
              variant="secondary"
              disabled={busy !== null}
              onClick={async () => {
                setBusy(r.url);
                await onRestore(r.url).finally(() => setBusy(null));
              }}
            >
              {busy === r.url ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />} Restore to Triage
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const fmtDay = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
function relDays(d: string) {
  const days = Math.floor((Date.now() - Date.parse(d.length === 10 ? `${d}T12:00:00` : d)) / 86_400_000);
  return days <= 0 ? "Today" : `${days}d ago`;
}

/** "Posted: Nov 28 (2d ago)" | "Email Alert: Nov 29 (1d ago)" | "Found: Nov 30 (Today)", with both timestamps on hover. */
function dateChip(job: Job): { label: string; tooltip: string } {
  const tooltip = [
    `Posted: ${job.postedAt ? fmtDay(job.postedAt) : job.postedLabel || "unknown"}`,
    job.alertAt ? `Email alert: ${new Date(job.alertAt).toLocaleString()}` : null,
    `Added to System: ${job.discoveredAt ? new Date(job.discoveredAt).toLocaleString() : "unknown"}`,
  ]
    .filter(Boolean)
    .join("\n");
  if (job.sourceType === "manual" && job.discoveredAt) return { label: `Added: ${fmtDay(job.discoveredAt)} (${relDays(job.discoveredAt)})`, tooltip };
  if (job.postedAt) return { label: `Posted: ${fmtDay(job.postedAt)} (${relDays(job.postedAt)})`, tooltip };
  const alert = job.alertAt ?? (job.sourceType === "email" ? job.discoveredAt : null);
  if (alert) return { label: `Email Alert: ${fmtDay(alert)} (${relDays(alert)})`, tooltip };
  if (job.discoveredAt) return { label: `Found: ${fmtDay(job.discoveredAt)} (${relDays(job.discoveredAt)})`, tooltip };
  return { label: job.postedLabel || "date unknown", tooltip };
}

function JobCard({ n, job, gen, onGenerate, onReject, onOpenEditor }: {
  n: number;
  job: Job;
  gen?: GenState;
  onGenerate: () => void;
  onReject: () => void;
  onOpenEditor: (folder: string, cvFile: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const done = gen?.status === "done" ? gen : null;
  const old = (job.ageDays ?? 0) > 30;
  const chip = dateChip(job);
  const hasLink = /^https?:\/\//.test(job.url);

  return (
    <li className="rounded-xl bg-white ring-1 ring-slate-200 transition hover:ring-slate-300">
      <div className="flex items-start gap-4 p-4">
        <span className="mt-0.5 w-9 shrink-0 font-mono text-sm font-semibold text-slate-400">#{n}</span>

        <button onClick={() => setOpen((o) => !o)} className="min-w-0 flex-1 text-left">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-slate-900">{job.company}</h3>
            <span className="text-slate-300">—</span>
            <span className="text-slate-700">{job.title}</span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {job.manual && <Badge tone="fuchsia">✍️ Added by you</Badge>}
            <Badge tone={job.stage === "0->1" ? "violet" : "sky"}>{job.stage}</Badge>
            <Badge tone={old ? "amber" : "slate"} title={chip.tooltip}>
              {old && "⚠️ "}
              {chip.label}
            </Badge>
            {job.seniorityFlag && (
              <Badge tone="rose" title="The posting targets junior / 1-4 year profiles">
                ⚠️ {job.seniorityFlag}
              </Badge>
            )}
            {job.draftFolder && (
              <Badge tone="sky" title="A CV was generated for this company but not marked as applied, so no cooldown applies">
                📝 Draft CV Ready
              </Badge>
            )}
            {job.cooldownOverride && (
              <Badge tone="amber" title="Added despite the 180-day cooldown">
                ⏳ Cooldown override · applied {job.cooldownOverride.lastApplied}
              </Badge>
            )}
            {job.reapply && (
              <Badge tone="emerald" title={`${job.reapply.daysAgo} days since last application`}>
                🔄 Re-Application · last {job.reapply.lastApplied}
              </Badge>
            )}
            {job.tags.map((t) => (
              <Badge key={t}>{t}</Badge>
            ))}
            <span className="ml-1 text-xs text-slate-500">
              {job.manual ? job.location : `${job.source} · ${job.location}`}
            </span>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-2">
          {done ? (
            <>
              <Button size="sm" variant="success" disabled>
                <Check className="size-4" /> Generated ✓
              </Button>
              <Button size="sm" variant="secondary" onClick={() => onOpenEditor(done.folder, done.cvFile)}>
                <FileEdit className="size-4" /> Open in Editor
              </Button>
            </>
          ) : gen?.status === "generating" ? (
            <Button size="sm" variant="primary" disabled>
              <Loader2 className="size-4 animate-spin" /> Tailoring CV…
            </Button>
          ) : (
            <>
              <Button size="sm" variant="primary" onClick={onGenerate}>
                {gen?.status === "error" ? <RefreshCw className="size-4" /> : <Sparkles className="size-4" />}
                {gen?.status === "error" ? "Retry" : "Approve & Generate CV"}
              </Button>
              <Button size="sm" variant="ghost" onClick={onReject} title="Reject (adds to _ignored_jobs.json)">
                <X className="size-4" /> Reject
              </Button>
            </>
          )}
          <button onClick={() => setOpen((o) => !o)} className="rounded-md p-1 text-slate-400 hover:bg-slate-100" aria-label="Toggle details">
            <ChevronDown className={`size-5 transition ${open ? "rotate-180" : ""}`} />
          </button>
        </div>
      </div>

      {gen?.status === "error" && <p className="mx-4 mb-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{gen.message}</p>}

      {open && (
        <div className="space-y-3 border-t border-slate-100 px-4 pb-4 pl-[4.25rem] pt-3 text-sm">
          {job.summary && (
            <p className="text-slate-700">
              <span className="font-medium text-slate-900">What they do: </span>
              {job.summary}
            </p>
          )}
          <div>
            <p className="font-medium text-slate-900">Top requirements</p>
            {job.requirements.length ? (
              <ul className="mt-1 list-disc space-y-1 pl-5 text-slate-700">
                {job.requirements.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-slate-500">Couldn&apos;t find a requirements section; open the posting.</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {hasLink ? (
              <a href={job.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium text-sky-700 hover:underline">
                <ExternalLink className="size-4" /> Open posting
              </a>
            ) : (
              <span className="text-xs text-slate-500">Added from pasted JD text (no link)</span>
            )}
            {job.alsoPostedAt.map((u, i) => (
              <a key={u} href={u} target="_blank" rel="noreferrer" className="text-xs text-slate-500 hover:underline">
                duplicate posting {i + 1}
              </a>
            ))}
          </div>
        </div>
      )}
    </li>
  );
}
