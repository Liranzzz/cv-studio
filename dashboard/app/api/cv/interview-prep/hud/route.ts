import { prepHtmlPath } from "@/lib/server/interviewPrep";

/**
 * GET ?folder=<name> -> where InterviewHUD (macOS companion app) should load this company's prep page from.
 * Local install: { local: true, path, link } where link = interviewhud://open?path=<encoded absolute path>.
 * Hosted (e.g. Vercel): the server's disk isn't the user's Mac, so { local: false } and the UI offers a download instead.
 * The prep HTML already embeds <script id="prep-data" type="application/json">, the format InterviewHUD reads.
 */
export async function GET(req: Request) {
  const folder = new URL(req.url).searchParams.get("folder") ?? "";
  try {
    const file = prepHtmlPath(folder);
    if (!file) return Response.json({ error: "No interview prep for this company yet. Generate it first." }, { status: 404 });
    if (process.env.VERCEL) return Response.json({ local: false });
    return Response.json({ local: true, path: file, link: `interviewhud://open?path=${encodeURIComponent(file)}` });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
