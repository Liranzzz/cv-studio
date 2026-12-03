import { scrapeJobUrl } from "@/lib/server/jobText";

/**
 * "Import from Link 🔗": POST {url} -> {company, title, description, url, source, complete}.
 * complete=false (login wall / too little text) is still a 200: the UI keeps the URL and asks for the JD text.
 */
export async function POST(req: Request) {
  const { url } = await req.json().catch(() => ({}));
  if (typeof url !== "string" || !url.trim()) return Response.json({ error: "Paste a job posting URL." }, { status: 400 });
  try {
    return Response.json(await scrapeJobUrl(url));
  } catch (e) {
    return Response.json({ error: (e as Error).message, url }, { status: 422 });
  }
}
