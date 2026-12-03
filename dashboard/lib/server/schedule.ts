import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { CV_DIR } from "./folders";
import { pythonBin, toolPath } from "./python";
import { readUserConfig, updateUserConfig } from "./userConfig";

/**
 * Optional scheduled auto-scan (Settings → Job Sources & Schedule → Advanced): runs fetch_jobs.py daily or on weekdays
 * at a chosen time. macOS: a launchd agent (~/Library/LaunchAgents/com.cvstudio.scan.plist); elsewhere: a crontab line.
 * The schedule itself is stored in user_config.json (scan_schedule); output goes to ~/CV/_scan_schedule.log.
 */
export type ScanSchedule = { enabled: boolean; time: string; days: "daily" | "weekdays" };
export const DEFAULT_SCHEDULE: ScanSchedule = { enabled: false, time: "08:30", days: "weekdays" };

const LABEL = "com.cvstudio.scan";
const PLIST = path.join(os.homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const LOG = path.join(CV_DIR, "_scan_schedule.log");
const CRON_MARK = "# cvstudio-scan";
const run = promisify(execFile);
const isMac = process.platform === "darwin";

export const validTime = (t: unknown): t is string => typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

export function readSchedule(): ScanSchedule & { method: "launchd" | "cron"; installed: boolean; lastRun: string | null; log: string } {
  const saved = readUserConfig().scan_schedule ?? {};
  const s = { ...DEFAULT_SCHEDULE, ...saved };
  let lastRun: string | null = null;
  try {
    lastRun = fs.statSync(LOG).mtime.toISOString();
  } catch {
    /* never ran */
  }
  return { ...s, method: isMac ? "launchd" : "cron", installed: isMac ? fs.existsSync(PLIST) : cronLines().some((l) => l.includes(CRON_MARK)), lastRun, log: LOG };
}

/** The command a scheduled run executes: the project Python (or `python3` from PATH) on fetch_jobs.py. */
function command(): string[] {
  const py = pythonBin();
  return [...(path.isAbsolute(py) ? [py] : ["/usr/bin/env", "python3"]), path.join(CV_DIR, "fetch_jobs.py")];
}

const xml = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function plistFor(s: ScanSchedule): string {
  const [hour, minute] = s.time.split(":").map(Number);
  const slot = (weekday?: number) =>
    `<dict>${weekday ? `<key>Weekday</key><integer>${weekday}</integer>` : ""}<key>Hour</key><integer>${hour}</integer><key>Minute</key><integer>${minute}</integer></dict>`;
  const calendar = s.days === "weekdays" ? `<array>${[1, 2, 3, 4, 5].map(slot).join("")}</array>` : slot();
  const env = { CV_HOME: CV_DIR, PATH: toolPath("/usr/bin:/bin:/usr/sbin:/sbin"), PYTHONUNBUFFERED: "1", DYLD_FALLBACK_LIBRARY_PATH: "/opt/homebrew/lib" };
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>${command().map((a) => `<string>${xml(a)}</string>`).join("")}</array>
  <key>WorkingDirectory</key><string>${xml(CV_DIR)}</string>
  <key>EnvironmentVariables</key><dict>${Object.entries(env).map(([k, v]) => `<key>${k}</key><string>${xml(v)}</string>`).join("")}</dict>
  <key>StartCalendarInterval</key>${calendar}
  <key>StandardOutPath</key><string>${xml(LOG)}</string>
  <key>StandardErrorPath</key><string>${xml(LOG)}</string>
</dict>
</plist>
`;
}

function cronLines(): string[] {
  try {
    return execFileSync("crontab", ["-l"], { encoding: "utf8" }).split("\n");
  } catch {
    return []; // no crontab yet
  }
}

async function writeCron(lines: string[]) {
  await new Promise<void>((resolve, reject) => {
    const proc = execFile("crontab", ["-"], (err) => (err ? reject(err) : resolve()));
    proc.stdin?.end(lines.filter((l, i, a) => l || i < a.length - 1).join("\n") + "\n");
  });
}

const sh = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`;

/** Install, update or remove the schedule, then remember it in user_config.json. */
export async function applySchedule(s: ScanSchedule) {
  if (isMac) {
    const domain = `gui/${process.getuid?.() ?? 501}`;
    await run("launchctl", ["bootout", `${domain}/${LABEL}`]).catch(() => {}); // not loaded yet is fine
    if (s.enabled) {
      fs.mkdirSync(path.dirname(PLIST), { recursive: true });
      fs.writeFileSync(PLIST, plistFor(s));
      await run("launchctl", ["bootstrap", domain, PLIST]);
    } else {
      fs.rmSync(PLIST, { force: true });
    }
  } else {
    const kept = cronLines().filter((l) => !l.includes(CRON_MARK));
    if (s.enabled) {
      const [hour, minute] = s.time.split(":").map(Number);
      const env = `CV_HOME=${sh(CV_DIR)} PATH=${sh(toolPath("/usr/bin:/bin"))} PYTHONUNBUFFERED=1`;
      kept.push(`${minute} ${hour} * * ${s.days === "weekdays" ? "1-5" : "*"} cd ${sh(CV_DIR)} && ${env} ${command().map(sh).join(" ")} >> ${sh(LOG)} 2>&1 ${CRON_MARK}`);
    }
    await writeCron(kept);
  }
  updateUserConfig({ scan_schedule: s });
  return readSchedule();
}
