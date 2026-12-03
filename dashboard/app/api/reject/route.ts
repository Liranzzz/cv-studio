import fs from "node:fs";
import { CANDIDATES_PATH } from "@/lib/server/folders";
import { findRawCandidate, jobId, readIgnored, writeIgnored } from "@/lib/server/jobs";
import { urlKey, type RejectedJob } from "@/lib/types";

const clean = (url: unknown) => urlKey(String(url ?? ""));

function candidateUrls(): Set<string> {
  try {
    return new Set((JSON.parse(fs.readFileSync(CANDIDATES_PATH, "utf8")).candidates ?? []).map((c: { url: string }) => clean(c.url)));
  } catch {
    return new Set();
  }
}

/** Rejected jobs, newest first, for the "🚫 X rejected hidden" drawer in Daily Triage. */
export async function GET() {
  const inCandidates = candidateUrls();
  const jobs: RejectedJob[] = readIgnored()
    .map((e) => ({
      url: e.url,
      company: e.company || "Unknown company",
      title: e.title || "",
      rejectedAt: e.rejected_at ?? null,
      restorable: Boolean(e.candidate) || inCandidates.has(clean(e.url)),
    }))
    .reverse();
  return Response.json(jobs);
}

/**
 * Reject: append the job to ~/CV/_ignored_jobs.json. fetch_jobs.py skips these URLs on every rescan, so the job
 * stays out of Daily Triage. A snapshot of the job is kept in the entry so it can be restored later.
 */
export async function POST(req: Request) {
  const { url, company, title } = await req.json();
  if (typeof url !== "string" || !url) return Response.json({ error: "url required" }, { status: 400 });
  const entries = readIgnored();
  if (!entries.some((e) => clean(e.url) === clean(url))) {
    const candidate = findRawCandidate(jobId(url)) ?? undefined;
    entries.push({ url: clean(url), company, title, rejected_at: new Date().toISOString(), candidate });
    writeIgnored(entries);
  }
  return Response.json({ ok: true });
}

/** Undo a reject / "Restore to Triage": un-ignore the URL and, if a rescan dropped the job, put the snapshot back. */
export async function DELETE(req: Request) {
  const { url } = await req.json();
  const target = clean(url);
  const entries = readIgnored();
  const entry = entries.find((e) => clean(e.url) === target);
  writeIgnored(entries.filter((e) => clean(e.url) !== target));

  let restored = candidateUrls().has(target);
  if (!restored && entry?.candidate) {
    try {
      const data = JSON.parse(fs.readFileSync(CANDIDATES_PATH, "utf8"));
      data.candidates = [entry.candidate, ...(data.candidates ?? [])];
      data.candidates_count = data.candidates.length;
      fs.writeFileSync(CANDIDATES_PATH, JSON.stringify(data, null, 2) + "\n");
      restored = true;
    } catch {
      /* no candidates.json: the job comes back on the next scan if it's still posted */
    }
  }
  return Response.json({ ok: true, restored });
}
