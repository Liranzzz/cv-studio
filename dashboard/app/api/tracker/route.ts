import { readTracker, safeFolder, writeTracker } from "@/lib/server/folders";
import { track } from "@/lib/server/telemetry";
import { TRACKER_STATUSES, type TrackerStatus } from "@/lib/types";

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Set a company's status in ~/CV/_tracker_status.json.
 * Moving to Applied (or any post-application status) from Draft stamps applied_at = today, which starts the 180-day cooldown.
 * Moving back to Draft clears applied_at.
 */
export async function PUT(req: Request) {
  const { folder, status } = await req.json();
  try {
    safeFolder(folder);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
  const data = readTracker();
  const prev = data[folder];
  if (status === null || status === "") delete data[folder];
  else if (TRACKER_STATUSES.includes(status as TrackerStatus)) {
    const applied_at = status === "Draft" ? null : prev?.status === "Draft" ? today() : (prev?.applied_at ?? null); // null = use the folder date
    data[folder] = { ...prev, status, applied_at };
  } else return Response.json({ error: "Unknown status" }, { status: 400 });
  writeTracker(data);
  if (status === "Applied" && prev?.status === "Draft") track("application_applied");
  return Response.json({ ok: true, entry: data[folder] ?? null });
}
