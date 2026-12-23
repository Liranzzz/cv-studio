/** Runs once when the dashboard server starts: the anonymous `app_started` pulse (no-op when the pulse is off). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { track } = await import("./lib/server/telemetry");
  track("app_started");

  // Interview loop: T-2h prep and T+5m debrief macOS notifications, even with no dashboard tab open.
  const g = globalThis as { __interviewTick?: ReturnType<typeof setInterval> };
  if (!g.__interviewTick) {
    const { tickNotifications } = await import("./lib/server/interviewLoop");
    g.__interviewTick = setInterval(() => {
      try {
        tickNotifications();
      } catch {}
    }, 60_000);
    g.__interviewTick.unref?.();
  }
}
