import fs from "node:fs";
import path from "node:path";
import { CV_DIR } from "@/lib/server/folders";
import { runPythonJson } from "@/lib/server/settings";
import { track } from "@/lib/server/telemetry";
import { readUserConfig, updateUserConfig, type JobSource } from "@/lib/server/userConfig";

type Listed = JobSource & { kind: "builtin" | "custom" | "harvested" };
const ATS = new Set(["greenhouse", "lever", "ashby", "workable", "comeet"]);

function harvested(): { company: string; ats: string; slug: string; uid?: string }[] {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(CV_DIR, "_ats_watchlist.json"), "utf8"));
    return Array.isArray(data) ? data : (data.companies ?? []);
  } catch {
    return [];
  }
}

/** Built-in boards + custom sources (user_config.job_sources) + ATS boards harvested into _ats_watchlist.json. */
export async function GET() {
  const cfg = readUserConfig();
  const byId = new Map(cfg.job_sources.map((s) => [s.id.toLowerCase(), s]));
  const listed: Listed[] = cfg.job_sources
    .filter((s) => s.builtin || s.url || s.slug) // plain {id, enabled:false} overrides are shown with their board below
    .map((s) => ({ ...s, kind: s.builtin ? "builtin" : "custom" }));
  const seen = new Set(listed.map((s) => s.id.toLowerCase()));
  for (const b of harvested()) {
    const id = `${b.ats}:${b.slug.toLowerCase()}`;
    if (seen.has(id)) continue;
    seen.add(id);
    listed.push({ id, type: b.ats, name: b.company, slug: b.slug, uid: b.uid, enabled: byId.get(id)?.enabled ?? true, kind: "harvested" });
  }
  return Response.json({ sources: listed });
}

/** "Add Job Source ➕": detect the provider from any careers / ATS URL (fetch_jobs.py --detect-source) and save it. */
export async function POST(req: Request) {
  const { url, name } = await req.json().catch(() => ({}));
  if (typeof url !== "string" || !/^https?:\/\/\S+$/.test(url.trim())) return Response.json({ error: "Paste a full careers or ATS URL (https://…)." }, { status: 400 });
  try {
    const { source } = await runPythonJson<{ source: JobSource }>("fetch_jobs.py", ["--detect-source", url.trim()], 60_000);
    const cfg = readUserConfig();
    if (cfg.job_sources.some((s) => s.id.toLowerCase() === source.id.toLowerCase() && (s.url || s.slug))) {
      return Response.json({ error: `Already in your sources (${source.id}).` }, { status: 409 });
    }
    const entry: JobSource = { ...source, name: String(name || source.name || source.id).trim(), enabled: true, builtin: false };
    updateUserConfig({ job_sources: [...cfg.job_sources.filter((s) => s.id.toLowerCase() !== source.id.toLowerCase()), entry] });
    track("job_source_added", { ats_type: ATS.has(entry.type) ? entry.type : entry.type === "careers" ? "careers" : "other" });
    return Response.json({ ok: true, source: entry });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 422 });
  }
}

/** Enable / disable any source (harvested boards get a small {id, enabled} override entry). */
export async function PATCH(req: Request) {
  const { id, enabled, type, name } = await req.json().catch(() => ({}));
  if (typeof id !== "string" || typeof enabled !== "boolean") return Response.json({ error: "id and enabled required" }, { status: 400 });
  const cfg = readUserConfig();
  const exists = cfg.job_sources.some((s) => s.id.toLowerCase() === id.toLowerCase());
  const job_sources = exists
    ? cfg.job_sources.map((s) => (s.id.toLowerCase() === id.toLowerCase() ? { ...s, enabled } : s))
    : [...cfg.job_sources, { id, type: String(type ?? id.split(":")[0]), name: String(name ?? id), enabled }];
  updateUserConfig({ job_sources });
  return Response.json({ ok: true });
}

/** Delete a custom source (built-in boards can only be disabled). */
export async function DELETE(req: Request) {
  const { id } = await req.json().catch(() => ({}));
  const cfg = readUserConfig();
  const target = cfg.job_sources.find((s) => s.id.toLowerCase() === String(id).toLowerCase());
  if (!target) return Response.json({ error: "Unknown source" }, { status: 404 });
  if (target.builtin) return Response.json({ error: "Built-in sources can be disabled, not deleted." }, { status: 400 });
  updateUserConfig({ job_sources: cfg.job_sources.filter((s) => s !== target) });
  return Response.json({ ok: true });
}
