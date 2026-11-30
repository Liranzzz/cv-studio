import { runPythonJson } from "@/lib/server/settings";

/** "Test Scrape": fetch one source now (fetch_jobs.py --test-source) without saving candidates. */
export async function POST(req: Request) {
  const { source } = await req.json().catch(() => ({}));
  if (!source || typeof source !== "object" || !source.type) return Response.json({ error: "source required" }, { status: 400 });
  try {
    return Response.json(await runPythonJson("fetch_jobs.py", ["--test-source", JSON.stringify(source)], 150_000));
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
}
