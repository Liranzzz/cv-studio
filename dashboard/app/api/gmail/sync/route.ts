import { syncGmail } from "@/lib/server/gmail";
import { track } from "@/lib/server/telemetry";

let running = false; // one sync at a time

/** "Sync Gmail 📬": scan the last 14 days for application emails, classify them, update _tracker_status.json. */
export async function POST() {
  if (running) return Response.json({ error: "A Gmail sync is already running." }, { status: 409 });
  running = true;
  try {
    const summary = await syncGmail();
    track("gmail_synced", { matched: summary.matched, updated: summary.updates.length });
    return Response.json(summary);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  } finally {
    running = false;
  }
}
