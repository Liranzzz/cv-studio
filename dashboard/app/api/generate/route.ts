import fs from "node:fs";
import path from "node:path";
import { CV_DIR, findFolderForCompany, folderNameFor, isLocked, listCompanyFolders, readTracker, writeTracker } from "@/lib/server/folders";
import { findRawCandidate } from "@/lib/server/jobs";
import { renderPdf } from "@/lib/server/pdf";
import { generateExtras } from "@/lib/server/docs";
import { saveJobDescription } from "@/lib/server/jobText";
import { track } from "@/lib/server/telemetry";
import { cvFileName, tailorCv } from "@/lib/server/tailor";
import { aiMode, aiSettings } from "@/lib/server/llm";
import { readUserConfig } from "@/lib/server/userConfig";
import { MANUAL_CV_PLACEHOLDER } from "@/lib/types";

// Hosted (serverless) deployments: allow up to 5 minutes for a full tailoring. Local `next dev` has no route time limit.
export const maxDuration = 300;

/**
 * Approve a job: tailor Master_CV.md with Claude, save the .md and render the .pdf. Body: {id, coverLetter?, outreachNote?}.
 * Only the CV by default; the cover letter / outreach note are generated only when their checkbox is ticked.
 */
export async function POST(req: Request) {
  const { id, coverLetter, outreachNote } = await req.json();
  const raw = findRawCandidate(String(id ?? ""));
  if (!raw) return Response.json({ error: "Job not found in candidates.json. Run a new scan?" }, { status: 404 });

  const company = (raw.company ?? "").trim() || "Unknown company";
  const title = raw.title.replace(/\s+[@|].*$/, "").trim();

  const manual = aiMode() === "manual";
  try {
    const lang = readUserConfig().cv_language; // Triage uses the Settings default; CV Studio can regenerate in another language
    const tailored = manual ? null : await tailorCv({ company, title, jobText: raw.raw_text, lang });

    // Re-applications reuse the company's existing folder; new companies get a clean new one.
    const existing = findFolderForCompany(company, listCompanyFolders());
    const folder = existing?.name ?? folderNameFor(company);
    const dir = path.join(CV_DIR, folder);
    fs.mkdirSync(dir, { recursive: true });

    const cvFile = cvFileName(title);
    const mdPath = path.join(dir, cvFile);
    saveJobDescription(dir, { company, title, url: raw.url, jobText: raw.raw_text }); // lets CV Studio regenerate later

    // A new CV is a Draft until the user confirms it was submitted (CV Studio's "Mark as Applied").
    // Exception: an application still inside its cooldown (Applied/Interviewing…) keeps its status and date.
    const tracker = readTracker();
    const prev = tracker[folder];
    if (existing && isLocked(existing) && prev && prev.status !== "Draft") tracker[folder] = { ...prev, job_url: prev.job_url ?? raw.url };
    else tracker[folder] = { status: "Draft", applied_at: null, job_url: /^https?:/.test(raw.url) ? raw.url : null };
    writeTracker(tracker);

    if (!tailored) {
      // Manual (copy-paste) mode: a placeholder CV puts the folder in CV Studio, which offers the prompt to copy and a
      // box for the AI's reply. An existing CV with the same name is never overwritten.
      if (!fs.existsSync(mdPath)) {
        fs.writeFileSync(mdPath, `${MANUAL_CV_PLACEHOLDER}\n<!-- In CV Studio: "Copy Full Tailoring Prompt", paste it into any AI chat, then paste the reply back. -->\n`);
      }
      track("cv_generated", { regenerate: false, manual: true, has_cover_letter: false, has_outreach_note: false, lang });
      return Response.json({ ok: true, manual: true, folder, cvFile, pages: null, validation: null, generated: [], errors: [] });
    }

    const { cvMarkdown, validation } = tailored;
    fs.writeFileSync(mdPath, cvMarkdown);
    const { pages } = await renderPdf(mdPath);

    const extras = await generateExtras(folder, cvFile, { coverLetter, outreachNote }, lang);
    track("cv_generated", { regenerate: false, has_cover_letter: extras.generated.includes("cover"), has_outreach_note: extras.generated.includes("note"), lang, provider: aiSettings().provider });
    return Response.json({ ok: true, folder, cvFile, pages, validation, ...extras });
  } catch (e) {
    console.error("[/api/generate]", e); // the full error (stack, API status) in the terminal running the dashboard
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
