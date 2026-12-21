/**
 * Past Applications CSV parser for messy real-world job trackers
 * (Google Sheets / Excel exports, Hebrew or English headers, title rows above
 * the table, secondary sub-tables below it).
 *
 * Pure functions only, so the API route and the Settings UI can share it.
 */
import type { TrackerStatus } from "./types";

export type ParsedApplication = {
  company: string;
  role?: string;
  date: string; // YYYY-MM-DD
  status: TrackerStatus;
  url?: string;
  notes?: string;
  /** Non-blocking notice shown in the preview (e.g. "no date, used today"). */
  warning?: string;
};

export type CsvParseResult = {
  rows: ParsedApplication[];
  /** Empty, repeated-header or other non-job rows that were skipped. */
  skipped: number;
  /** 1-based row number of the detected header, or null for the header-less quick-paste format. */
  headerRow: number | null;
  /** Columns recognised in the header (field -> header text as written). */
  columns: Partial<Record<Field, string>>;
  /** Set when parsing stopped at a secondary table (e.g. "Interview Questions"). */
  stoppedAt?: string;
  /** Actionable error when nothing usable could be read. */
  error?: string;
};

type Field = "company" | "role" | "date" | "status" | "url" | "notes";

export const SAMPLE_CSV_NAME = "sample_job_tracker.csv";
export const SAMPLE_CSV = [
  "Company,Role,Date,Status,URL,Notes",
  "Acme AI,Senior Product Manager,2026-09-14,Applied,https://acme.ai/careers/senior-pm,Referred by a former colleague",
  "Globex,Product Manager,2026-08-02,Interviewing,https://globex.com/jobs/1234,Second round scheduled",
  "Initech,Group Product Manager,2026-07-21,Rejected,,Rejected after the home assignment",
].join("\n") + "\n";

/* ---------- header detection ---------- */

const ALIASES: Record<Field, string[]> = {
  company: ["company", "company name", "employer", "organization", "organisation", "חברה", "שם חברה", "מעסיק"],
  role: ["role", "title", "job title", "position", "משרה", "תפקיד", "שם משרה"],
  date: ["date", "applied", "date applied", "applied on", "application date", "applied at", "תאריך", "תאריך הגשה"],
  status: ["status", "stage", "application status", "state", "סטטוס", "מצב", "שלב"],
  url: ["url", "link", "job link", "job url", "posting", "קישור", "לינק"],
  notes: ["notes", "note", "comments", "comment", "הערות", "הערה"],
};
const FIELDS = Object.keys(ALIASES) as Field[];
const HEBREW_PREFIXES = /^[הוב]/; // "החברה" = "the company", "ותאריך" = "and date"

const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[‎‏‪-‮]/g, "").trim();
const tokens = (s: string) => norm(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Which field (if any) a header cell names. Exact phrase first, then whole-word token match. */
function fieldOf(cell: string): Field | null {
  const n = norm(cell).replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
  if (!n || n.length > 40) return null;
  for (const f of FIELDS) if (ALIASES[f].includes(n)) return f;
  const toks = tokens(n);
  for (const f of FIELDS) {
    for (const alias of ALIASES[f]) {
      if (alias.includes(" ")) continue;
      if (toks.some((t) => t === alias || (HEBREW_PREFIXES.test(t) && t.slice(1) === alias))) return f;
    }
  }
  return null;
}

/** Column index per recognised field (first occurrence wins). */
function mapHeader(cells: string[]): Partial<Record<Field, number>> {
  const map: Partial<Record<Field, number>> = {};
  cells.forEach((c, i) => {
    const f = fieldOf(c);
    if (f && map[f] === undefined) map[f] = i;
  });
  return map;
}

const isHeaderLike = (cells: string[]) => {
  const m = mapHeader(cells);
  return m.company !== undefined && Object.keys(m).length >= 2;
};

/* ---------- CSV tokenizer (quotes, escaped quotes, newlines inside quotes, BOM) ---------- */

function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).slice(0, 12).join("\n");
  const count = (d: string) => sample.split(d).length - 1;
  const best = [",", ";", "\t"].map((d) => [d, count(d)] as const).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : ",";
}

export function parseCsv(text: string, delimiter = detectDelimiter(text)): string[][] {
  const src = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows;
}

/* ---------- value normalisation ---------- */

/** Hebrew / English / free-text tracker statuses -> tracker status. */
export function normalizeStatus(raw: string | undefined): TrackerStatus {
  const s = norm(raw ?? "");
  if (!s) return "Applied";
  if (s === "archived" || s === "ארכיון") return "Archived";
  if (/reject|declin|שלילי|נדח|דחייה|דחיה/.test(s)) return "Rejected";
  if (/interview|חיובי|ראיון|ראיונ/.test(s)) return "Interviewing";
  if (/draft|טיוטה/.test(s)) return "Draft";
  return "Applied"; // הוגש, טופס, קישור, applied, sent, ...
}

const pad2 = (n: number | string) => String(n).padStart(2, "0");

export function todayIso(now = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

function validYmd(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

/**
 * YYYY-MM-DD, YYYY/MM/DD, DD/MM/YYYY, DD.MM.YYYY, DD-MM-YYYY, MM/DD/YYYY (2-digit years allowed)
 * and Excel serial numbers. `monthFirst` resolves ambiguous a/b/yyyy dates (both parts <= 12).
 */
export function normalizeDate(raw: string | undefined, monthFirst = false): string | null {
  const t = (raw ?? "").trim();
  if (!t) return null;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(t);
  if (m) return validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:[ T].*)?$/.exec(t);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = fullYear(m[3]);
    if (a > 12) return validYmd(y, b, a); // must be DD/MM
    if (b > 12) return validYmd(y, a, b); // must be MM/DD
    return monthFirst ? validYmd(y, a, b) : validYmd(y, b, a);
  }
  if (/^\d{5}(\.\d+)?$/.test(t)) {
    const serial = Math.floor(Number(t)); // Excel / Sheets day count from 1899-12-30
    if (serial > 20000 && serial < 80000) return new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000).toISOString().slice(0, 10);
  }
  // "Sep 14, 2026", "14 September 2026": only with a month name and a 4-digit year
  if (!/[a-z]{3}/i.test(t) || !/\b\d{4}\b/.test(t)) return null;
  const parsed = Date.parse(t);
  return Number.isNaN(parsed) ? null : todayIso(new Date(parsed));
}

/** True when the column's unambiguous dates are all month-first (some second part > 12, no first part > 12). */
function inferMonthFirst(values: string[]): boolean {
  let dayFirst = 0;
  let monthFirst = 0;
  for (const v of values) {
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})/.exec(v.trim());
    if (!m) continue;
    if (Number(m[1]) > 12) dayFirst++;
    else if (Number(m[2]) > 12) monthFirst++;
  }
  return monthFirst > 0 && dayFirst === 0;
}

const cleanUrl = (s: string | undefined) => {
  const t = (s ?? "").trim();
  return /^https?:\/\/\S+$/i.test(t) ? t : undefined;
};

/* ---------- main entry ---------- */

const HEADER_SCAN_ROWS = 10;
const nonEmpty = (cells: string[]) => cells.filter((c) => c !== "").length;

export function parseApplicationsCsv(text: string, now = new Date()): CsvParseResult {
  const table = parseCsv(text);
  const today = todayIso(now);

  // 1. Find the real header row among the first 10 rows.
  let headerIdx = -1;
  let best = 0;
  for (let i = 0; i < Math.min(HEADER_SCAN_ROWS, table.length); i++) {
    const m = mapHeader(table[i]);
    const score = Object.keys(m).length;
    if (m.company !== undefined && score >= 2 && score > best) {
      headerIdx = i;
      best = score;
    }
  }

  if (headerIdx === -1) return parseHeaderless(table, today);

  const col = mapHeader(table[headerIdx]);
  const columns = Object.fromEntries(Object.entries(col).map(([f, i]) => [f, table[headerIdx][i as number]])) as CsvParseResult["columns"];
  const get = (cells: string[], f: Field) => (col[f] === undefined ? "" : (cells[col[f]!] ?? "").trim());

  // 2. Walk the data rows; stop at a secondary table after a blank separator.
  const body: string[][] = [];
  let skipped = 0;
  let stoppedAt: string | undefined;
  let afterBlank = false;
  for (let i = headerIdx + 1; i < table.length; i++) {
    const cells = table[i];
    if (nonEmpty(cells) === 0) {
      afterBlank = true;
      continue;
    }
    if (afterBlank && (isHeaderLike(cells) || nonEmpty(cells) === 1)) {
      stoppedAt = cells.find((c) => c !== "") ?? "";
      break;
    }
    afterBlank = false;
    const company = get(cells, "company");
    if (!company || fieldOf(company) === "company") {
      skipped++; // no company, or a repeated header row
      continue;
    }
    body.push(cells);
  }

  const monthFirst = inferMonthFirst(body.map((c) => get(c, "date")));
  const rows = body.map((cells): ParsedApplication => {
    const rawDate = get(cells, "date");
    const date = normalizeDate(rawDate, monthFirst);
    return {
      company: get(cells, "company"),
      role: get(cells, "role") || undefined,
      date: date ?? today,
      status: normalizeStatus(get(cells, "status")),
      url: cleanUrl(get(cells, "url")),
      notes: get(cells, "notes") || undefined,
      warning: date ? undefined : rawDate ? `Unreadable date "${rawDate}", using today` : "No date, using today",
    };
  });

  return { rows, skipped, headerRow: headerIdx + 1, columns, stoppedAt };
}

/** The original quick-paste format with no header: "Company, YYYY-MM-DD, Status" per line. */
function parseHeaderless(table: string[][], today: string): CsvParseResult {
  const lines = table.filter((c) => nonEmpty(c) > 0);
  const positional = lines.filter((c) => c[0] && normalizeDate(c[1]) !== null);
  // Only trust the positional format when most lines carry a date in column 2.
  if (!lines.length || positional.length < Math.ceil(lines.length / 2)) {
    return {
      rows: [],
      skipped: lines.length,
      headerRow: null,
      columns: {},
      error: lines.length
        ? "No Company column found in the first 10 rows. Add a header row with a column named Company (or חברה), plus Role, Date, Status, URL, Notes if you have them, or start from the sample CSV."
        : "The file is empty.",
    };
  }
  const monthFirst = inferMonthFirst(lines.map((c) => c[1] ?? ""));
  const rows: ParsedApplication[] = [];
  let skipped = 0;
  for (const c of lines) {
    if (!c[0]) {
      skipped++;
      continue;
    }
    const date = normalizeDate(c[1], monthFirst);
    rows.push({
      company: c[0],
      date: date ?? today,
      status: normalizeStatus(c[2]),
      warning: date ? undefined : c[1] ? `Unreadable date "${c[1]}", using today` : "No date, using today",
    });
  }
  return { rows, skipped, headerRow: null, columns: { company: "Column 1", date: "Column 2", status: "Column 3" } };
}
