import { spawn } from "node:child_process";
import path from "node:path";
import { CV_DIR } from "@/lib/server/folders";
import { envWithLocal } from "@/lib/server/envLocal";
import { currentScan, setCurrentScan } from "@/lib/server/scan";
import { pythonBin } from "@/lib/server/python";
import { track } from "@/lib/server/telemetry";

/** Runs fetch_jobs.py (one scan at a time) and streams its output to the browser as plain text. */
export async function POST() {
  if (currentScan()) return new Response("A scan is already running.\n", { status: 409 });

  const proc = spawn(pythonBin(), [path.join(CV_DIR, "fetch_jobs.py")], {
    cwd: CV_DIR,
    env: { ...envWithLocal(), PYTHONUNBUFFERED: "1" }, // print progress as it happens, not at exit
  });
  setCurrentScan(proc);

  let open = true; // the browser may disconnect mid-scan; never write to a closed stream
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const enc = new TextEncoder();
      const send = (chunk: Buffer | string) => {
        if (open) controller.enqueue(typeof chunk === "string" ? enc.encode(chunk) : chunk);
      };
      const close = () => {
        if (open) controller.close();
        open = false;
      };
      proc.stdout.on("data", send);
      proc.stderr.on("data", send);
      proc.on("error", (err) => {
        setCurrentScan(null);
        send(`\nFailed to start scan: ${err.message}\n`);
        close();
      });
      proc.on("close", (code, signal) => {
        setCurrentScan(null);
        if (code === 0 || signal) track("scan_completed", { stopped: Boolean(signal) });
        send(signal ? `\n[scan stopped (${signal})]\n` : `\n[scan exited with code ${code}]\n`);
        close();
      });
    },
    cancel() {
      open = false;
      // The browser went away (tab closed / reload): stop gracefully so the jobs found so far are saved.
      if (proc.exitCode === null) proc.kill("SIGTERM");
    },
  });

  return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
