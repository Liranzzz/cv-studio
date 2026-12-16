/** Runs once when the dashboard server starts: the anonymous `app_started` pulse (no-op when the pulse is off). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { track } = await import("./lib/server/telemetry");
  track("app_started");
}
