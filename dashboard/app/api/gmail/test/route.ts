import { lastSync, runSyncScript } from "@/lib/server/gmail";

/** "Test Gmail Connection": checks the existing Google OAuth connection (~/.gmail-mcp) that fetch_jobs.py uses. */
export async function GET() {
  try {
    const r = await runSyncScript<{ ok: boolean; email: string }>(["--test"]);
    return Response.json({ ok: true, email: r.email, lastSync: lastSync() });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message, lastSync: lastSync() }, { status: 502 });
  }
}
