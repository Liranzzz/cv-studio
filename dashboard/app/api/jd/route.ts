import { readTracker, safeFolder } from "@/lib/server/folders";
import { findJobForFolder, saveJobDescription } from "@/lib/server/jobText";

const fail = (e: unknown, status = 400) => Response.json({ error: (e as Error).message }, { status });

/**
 * The folder's job description for CV Studio's "Edit JD" panel: job_description.txt / jd.txt,
 * else the matching candidates.json description, else empty. `source` says which.
 */
export async function GET(req: Request) {
  try {
    const folder = new URL(req.url).searchParams.get("folder") ?? "";
    safeFolder(folder);
    const job = findJobForFolder(folder);
    return Response.json({ text: job?.jobText ?? "", source: job?.source ?? null, company: job?.company ?? null, title: job?.title ?? null });
  } catch (e) {
    return fail(e);
  }
}

/** Save the edited JD to <folder>/job_description.txt (keeping the Company / Role / URL header). */
export async function PUT(req: Request) {
  const { folder, text } = await req.json().catch(() => ({}));
  try {
    const dir = safeFolder(folder);
    if (typeof text !== "string" || !text.trim()) throw new Error("The job description is empty.");
    const job = findJobForFolder(folder);
    saveJobDescription(dir, {
      company: job?.company ?? String(folder).replace(/_/g, " "),
      title: job?.title ?? "",
      url: readTracker()[folder]?.job_url ?? undefined,
      jobText: text,
    });
    return Response.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
