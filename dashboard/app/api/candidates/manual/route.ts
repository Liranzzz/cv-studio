import { jobId } from "@/lib/server/jobs";
import { MANUAL_SOURCE, checkCooldown, fetchJobPage, guessTitle, insertManualCandidate, seniorityFlag, type ManualCandidate } from "@/lib/server/manual";

/**
 * "+ Add Job Manually": body {company, title?, url?, jdText?, override?}.
 * 409 with {cooldown} when the company was applied to < 180 days ago and override isn't set.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const company = String(body.company ?? "").trim();
  let title = String(body.title ?? "").trim();
  const url = String(body.url ?? "").trim();
  let text = String(body.jdText ?? "").trim();

  if (!company) return Response.json({ error: "Company name is required." }, { status: 400 });
  if (!url && !text) return Response.json({ error: "Add a job URL or paste the JD text." }, { status: 400 });
  if (url && !/^https?:\/\/\S+$/i.test(url)) return Response.json({ error: "The job URL must start with http:// or https://." }, { status: 400 });

  const cooldown = checkCooldown(company);
  if (cooldown?.locked && !body.override) {
    return Response.json(
      { error: `Applied to ${cooldown.name} ${cooldown.daysAgo} days ago (${cooldown.lastApplied}). Cooldown is 180 days.`, cooldown },
      { status: 409 },
    );
  }

  if (url && (!text || !title)) {
    try {
      const page = await fetchJobPage(url);
      text ||= page.raw_text;
      title ||= page.title.replace(/\s+[@|].*$/, "").trim();
    } catch (e) {
      if (!text) {
        return Response.json({ error: `Couldn't read the job page (${(e as Error).message}). Paste the JD text instead.` }, { status: 422 });
      }
    }
  }
  title ||= guessTitle(text);

  const entry: ManualCandidate = {
    company,
    title,
    url: url || `manual:${company.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now()}`,
    source: MANUAL_SOURCE,
    manual: true,
    added_at: new Date().toISOString(),
    age_days: 0,
    posted_age: "Added today",
    raw_text: text.slice(0, 12000),
    seniority_flag: seniorityFlag(title, text),
  };
  if (cooldown?.locked) entry.cooldown_override = { last_applied: cooldown.lastApplied, days_ago: cooldown.daysAgo };
  else if (cooldown) entry.reapply_last_applied = cooldown.lastApplied;

  insertManualCandidate(entry);
  return Response.json({ ok: true, id: jobId(entry.url), title, cooldown });
}
