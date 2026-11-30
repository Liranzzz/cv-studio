// Optional application documents (CLAUDE.md §6 and §7). Shared by the API routes and the CV Studio UI.

export type DocKind = "cover" | "note";

export const DOC_META: Record<DocKind, { file: string; legacyFile: string; label: string; generateLabel: string; checkbox: string; purpose: string }> = {
  cover: {
    file: "Cover_Letter.md",
    legacyFile: "cover_letter.txt",
    label: "Cover Letter",
    generateLabel: "Generate Cover Letter",
    checkbox: "Generate Cover Letter",
    purpose: "Cover letter tailored to the JD (your CLAUDE.md §6 voice) for application portals that require one.",
  },
  note: {
    file: "Personal_Note.md",
    legacyFile: "personal_notes.txt",
    label: "Personal Outreach Note",
    generateLabel: "Generate Outreach Note",
    checkbox: "Generate Personal Outreach Note",
    purpose: "Short, direct 3-4 sentence message for a LinkedIn DM or email to the recruiter / hiring manager: a sharp product hook and 1-2 relevant metrics, zero AI buzzwords.",
  },
};

export const COVER_LETTER_MIN_WORDS = 130;
export const COVER_LETTER_MAX_WORDS = 180;

const CLICHES = ["thrilled to apply", "perfect fit", "unique blend", "leverage my expertise", "drive transformative innovation"];
const BUZZWORDS = ["passionate", "leverage", "synergy", "cutting-edge", "cutting edge", "game-changer", "game changer", "thrilled"];

/** The cover letter body: everything between the "Hi … team" opening and the signature. */
export function letterBody(text: string): string {
  const lines = text.split("\n");
  const start = /^hi\b.*team/i.test(lines[0]?.trim() ?? "") ? 1 : 0;
  // The signature block starts at the line right before the first line with an email address.
  const mailAt = lines.findIndex((l, i) => i > start && /\S+@\S+\.\S+/.test(l));
  const sigAt = mailAt > start ? mailAt - 1 : -1;
  return lines.slice(start, sigAt >= 0 ? sigAt : undefined).join("\n").trim();
}

const words = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const sentences = (s: string) => s.split(/(?<=[.!?])\s+(?=[A-Z0-9"'])/).filter((x) => /[\p{L}]/u.test(x)).length;

/** A short status line for the UI ("152 words · target 130-180"). */
export function docStats(kind: DocKind, text: string): { label: string; ok: boolean } {
  if (kind === "cover") {
    const n = words(letterBody(text));
    return { label: `${n} words · target ${COVER_LETTER_MIN_WORDS}-${COVER_LETTER_MAX_WORDS}`, ok: n >= COVER_LETTER_MIN_WORDS && n <= COVER_LETTER_MAX_WORDS };
  }
  const n = sentences(text.trim());
  return { label: `${n} sentences · ${words(text)} words · target 3-4 sentences`, ok: n >= 3 && n <= 4 };
}

/** Hard-rule problems (shown as hints in the UI). */
export function docWarnings(kind: DocKind, text: string): string[] {
  const warnings: string[] = [];
  if (/[—–]/.test(text)) warnings.push("Contains an em or en dash.");
  const lower = text.toLowerCase();
  for (const c of kind === "cover" ? CLICHES : [...CLICHES, ...BUZZWORDS]) if (lower.includes(c)) warnings.push(`Contains "${c}".`);
  return warnings;
}
