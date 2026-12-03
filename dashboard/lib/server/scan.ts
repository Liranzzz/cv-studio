import type { ChildProcess } from "node:child_process";

/**
 * The running fetch_jobs.py, shared by /api/scan (starts it) and /api/scan/stop (ends it).
 * Kept on globalThis so dev-mode hot reloads, which re-create route modules, still see the same process.
 */
const state = globalThis as unknown as { __cvScan?: { proc: ChildProcess; stopping: boolean } | null };

export const currentScan = () => state.__cvScan ?? null;
export const setCurrentScan = (proc: ChildProcess | null) => {
  state.__cvScan = proc ? { proc, stopping: false } : null;
};

/**
 * "Stop Scan": SIGTERM makes fetch_jobs.py finish early and still save the jobs found so far
 * (merged with the previous results). If it hasn't exited after 20s, it is killed.
 */
export function stopScan(): boolean {
  const scan = currentScan();
  if (!scan || scan.proc.exitCode !== null) return false;
  if (!scan.stopping) {
    scan.stopping = true;
    scan.proc.kill("SIGTERM");
    const proc = scan.proc;
    setTimeout(() => {
      if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
    }, 20_000).unref();
  }
  return true;
}
