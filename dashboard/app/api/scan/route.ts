import { spawn } from "node:child_process";
import path from "node:path";
import { CV_DIR } from "@/lib/server/folders";

let running = false; // one scan at a time

/** Runs `python3 ~/CV/fetch_jobs.py` and streams its output to the browser as plain text. */
export async function POST() {
  if (running) return new Response("A scan is already running.\n", { status: 409 });
  running = true;

  const proc = spawn("python3", [path.join(CV_DIR, "fetch_jobs.py")], {
    cwd: CV_DIR,
    env: { ...process.env, PYTHONUNBUFFERED: "1" }, // print progress as it happens, not at exit
  });

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const enc = new TextEncoder();
      const send = (chunk: Buffer | string) => controller.enqueue(typeof chunk === "string" ? enc.encode(chunk) : chunk);
      proc.stdout.on("data", send);
      proc.stderr.on("data", send);
      proc.on("error", (err) => {
        running = false;
        send(`\nFailed to start scan: ${err.message}\n`);
        controller.close();
      });
      proc.on("close", (code) => {
        running = false;
        send(`\n[scan exited with code ${code}]\n`);
        controller.close();
      });
    },
    cancel() {
      proc.kill();
      running = false;
    },
  });

  return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
