import fs from "node:fs";
import path from "node:path";
import { CV_DIR } from "./folders";

/**
 * The Python that runs fetch_jobs.py / sync_gmail.py / cv_config.py: the project's own ~/CV/.venv (created by setup.sh
 * with Python 3.10+ and every package installed) when present, else whatever `python3` is on PATH.
 */
const VENV_BIN = path.join(CV_DIR, ".venv", "bin");

export function pythonBin(): string {
  const venv = path.join(VENV_BIN, "python3");
  return fs.existsSync(venv) ? venv : "python3";
}

/** PATH with the venv first (pandoc finds the venv's `weasyprint`) plus Homebrew's bin dirs. */
export function toolPath(base = process.env.PATH ?? ""): string {
  return [VENV_BIN, "/opt/homebrew/bin", "/usr/local/bin", base].join(path.delimiter);
}
