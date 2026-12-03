import { stopScan } from "@/lib/server/scan";

/** "Stop Scan ⏹": ends the running scan; the jobs found so far are still saved. */
export async function POST() {
  return stopScan() ? Response.json({ ok: true, stopping: true }) : Response.json({ ok: false, error: "No scan is running." }, { status: 409 });
}
