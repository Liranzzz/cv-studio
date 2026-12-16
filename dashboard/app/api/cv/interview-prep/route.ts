import fs from "node:fs";
import { PrepValidationError, buildPrep, generatePrep, interviewPrepPrompt, parsePrepJson, prepHtmlPath } from "@/lib/server/interviewPrep";
import { aiMode } from "@/lib/server/llm";
import { readUserConfig } from "@/lib/server/userConfig";
import { toLang } from "@/lib/languages";

/**
 * Interview Prep workspace for one company folder.
 * GET  ?folder=<name>[&download=1]         -> the built <folder>/interview_prep.html, to open in a new browser tab (or save)
 * POST {folderName, company?, lang?}       -> generates it (lang: CV Studio's choice, else Settings' prep_language) with the configured AI provider; in Manual mode returns {manual, prompt}
 * POST {folderName, company?, manualJson}  -> builds it from the JSON pasted back from any AI chat (no AI call)
 */

// The page is self-contained (inline CSS/JS, no external resources). Its content comes from an AI reading a scraped job
// description, so even though the template escapes everything, it may not make network requests, submit forms or be
// framed: nothing on it can reach this dashboard's API. localStorage keeps working (checklist and Vault state).
const PAGE_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'";

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const folder = params.get("folder") ?? "";
  try {
    const file = prepHtmlPath(folder);
    if (!file) return new Response("No interview prep for this company yet. Generate it from CV Studio or Applied Radar.", { status: 404 });
    return new Response(fs.readFileSync(file), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": PAGE_CSP,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store",
        // ?download=1: save the file (InterviewHUD fallback when CV Studio is hosted rather than on this Mac).
        ...(params.get("download") ? { "Content-Disposition": `attachment; filename="${folder.replace(/[^\w.-]+/g, "_")}_interview_prep.html"` } : {}),
      },
    });
  } catch (e) {
    return new Response((e as Error).message, { status: 400 });
  }
}

export async function POST(req: Request) {
  const { folderName, company, manualJson, lang: rawLang } = await req.json().catch(() => ({}));
  const lang = toLang(rawLang, readUserConfig().prep_language);
  try {
    if (typeof folderName !== "string" || !folderName) throw new Error("Missing folderName.");
    const name = typeof company === "string" ? company : undefined;
    if (typeof manualJson === "string" && manualJson.trim()) {
      const { warnings } = await buildPrep(folderName, parsePrepJson(manualJson), lang);
      return Response.json({ ok: true, warnings });
    }
    if (aiMode() === "manual") return Response.json({ manual: true, prompt: interviewPrepPrompt(folderName, name, lang) });
    const { warnings } = await generatePrep(folderName, name, lang);
    return Response.json({ ok: true, warnings });
  } catch (e) {
    const problems = e instanceof PrepValidationError ? e.problems : undefined;
    return Response.json({ error: (e as Error).message, problems }, { status: 422 });
  }
}
