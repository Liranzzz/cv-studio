import { applySchedule, readSchedule, validTime } from "@/lib/server/schedule";

/** Scheduled auto-scan status (Settings → Job Sources & Schedule → Advanced). */
export async function GET() {
  return Response.json(readSchedule());
}

/** Body {enabled, time: "HH:MM", days: "daily" | "weekdays"}: installs / updates / removes the launchd agent or cron line. */
export async function PUT(req: Request) {
  const { enabled, time, days } = await req.json().catch(() => ({}));
  if (typeof enabled !== "boolean") return Response.json({ error: "enabled must be true or false" }, { status: 400 });
  if (!validTime(time)) return Response.json({ error: "Time must look like 08:30 (24-hour)." }, { status: 400 });
  if (days !== "daily" && days !== "weekdays") return Response.json({ error: "days must be daily or weekdays" }, { status: 400 });
  try {
    return Response.json({ ok: true, ...(await applySchedule({ enabled, time, days })) });
  } catch (e) {
    return Response.json({ error: `Couldn't update the schedule: ${(e as Error).message}` }, { status: 500 });
  }
}
