import {layoutFor} from "./resumeLayout";
import { structureErrors } from "../resumeStructure";
/**
 * Zero-token checks that keep a tailored CV inside the master CV's "closed world" (no AI calls here).
 *  a) the "## " section headings match Master_CV.md exactly, in order
 *  b) every role header ("### Company | Title | Dates") is kept verbatim, in order, none dropped or added
 *  c) every number in the tailored CV exists in the master (400K = 400,000; 1.5M = 1.5 million; "three" = 3)
 * A CV written in another language than English (`translated`) has translated headings, so a) and b) compare structure
 * instead of wording: the same number of sections, and every role's company and dates in order. c) is unchanged.
 */

export type CvSkeleton = { headings: string[]; roles: string[] };

const ROLE_RE = /^###\s+(.+\|.+\|.*\b(?:19|20)\d{2}\b.*)$/;

/** A "## " section whose bullets are synthesized per job and must be bolded, e.g. "KEY ACHIEVEMENTS", "Selected Highlights". */
export const ACHIEVEMENTS_RE = /achievement|highlight|הישגים/i;

/** The locked skeleton: top-level "## " headings and role header lines, in document order. */
export function cvSkeleton(md: string): CvSkeleton {
  const lines = stripComments(md).split("\n").map((l) => l.trimEnd());
  return {
    headings: lines.filter((l) => /^##\s+\S/.test(l) && !l.startsWith("###")).map((l) => l.replace(/^##\s+/, "").trim()),
    roles: lines.flatMap((l) => (ROLE_RE.test(l) ? [l.replace(/^###\s+/, "").trim()] : [])),
  };
}

const stripComments = (md: string) => md.replace(/<!--[\s\S]*?-->/g, "");

// ---- numbers ----
const WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, hundred: 100, thousand: 1000, million: 1e6, dozen: 12, half: 0.5,
};
const MULT: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };

// A standalone number (not part of a word like "B2B" or "Web3"), with an optional magnitude suffix.
const NUM_RE = /(?<![\p{L}\d.,])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(?:\s?(k|m|mm|b|bn)(?![\p{L}])|\s(thousand|million|billion)\b)?(?![\p{L}\d])/giu;

export type NumberToken = { raw: string; value: number; base: number };

export function numbersIn(text: string): NumberToken[] {
  const out: NumberToken[] = [];
  for (const m of text.matchAll(NUM_RE)) {
    const base = Number(m[1].replace(/,/g, ""));
    const mult = MULT[(m[2] ?? m[3] ?? "").toLowerCase()] ?? 1;
    out.push({ raw: m[0].trim(), value: base * mult, base });
  }
  return out;
}

/** Every numeric value stated in the master (digits with magnitudes, plus number words). */
function groundedValues(master: string): Set<number> {
  const values = new Set<number>([0, 1]);
  for (const n of numbersIn(master)) {
    values.add(n.value);
    values.add(n.base);
  }
  for (const w of master.toLowerCase().match(/\b[a-z]+\b/g) ?? []) if (w in WORDS) values.add(WORDS[w]);
  return values;
}

const near = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * 1e-9;

export function ungroundedNumbers(master: string, generated: string): string[] {
  const values = [...groundedValues(master)];
  const bad = new Set<string>();
  for (const n of numbersIn(stripComments(generated))) {
    if (!values.some((v) => near(n.value, v) || near(n.base, v))) bad.add(n.raw);
  }
  return [...bad];
}

// ---- contact header ----
export type Contact = { phone: string; email: string; website: string; linkedin: string };

const CONTACT_LINE_RE = /@|\+?\d[\d\s().-]{7,}\d|linkedin\.com/i;

/** The header block: everything between the "# Name" line and the first "## " heading. */
function headerLines(md: string): string[] {
  const lines = md.split("\n");
  const h1 = lines.findIndex((l) => /^#\s+\S/.test(l));
  if (h1 < 0) return [];
  const end = lines.findIndex((l, i) => i > h1 && /^##\s/.test(l));
  return lines.slice(h1 + 1, end < 0 ? lines.length : end);
}

/** The contact line a CV must carry, from the verified config values (empty parts skipped). */
export const contactLineOf = (c: Contact) => [c.phone, c.email, c.website, c.linkedin].map((x) => x.trim()).filter(Boolean).join(" | ");

/**
 * Overwrite the contact line(s) below "# Name" with the verified values: zero model drift. Replaces the first header line that
 * looks like contact details (and drops further ones); when the model wrote none, inserts the line after the headline.
 */
export function normalizeContactLine(md: string, c: Contact): string {
  const line = contactLineOf(c);
  if (!line) return md;
  const lines = md.split("\n");
  const h1 = lines.findIndex((l) => /^#\s+\S/.test(l));
  if (h1 < 0) return md;
  const end = lines.findIndex((l, i) => i > h1 && /^##\s/.test(l));
  const stop = end < 0 ? lines.length : end;
  const hits: number[] = [];
  for (let i = h1 + 1; i < stop; i++) if (CONTACT_LINE_RE.test(lines[i])) hits.push(i);
  if (hits.length) {
    lines[hits[0]] = line;
    for (const i of hits.slice(1).reverse()) lines.splice(i, 1);
    return lines.join("\n");
  }
  let at = h1 + 1;
  while (at < stop && lines[at].trim()) at++; // after the headline block, before the first blank line
  lines.splice(at, 0, line);
  return lines.join("\n");
}

/** Hard check: phone digits, email and website appear verbatim in the header (a single wrong digit fails). */
export function contactViolations(md: string, c: Contact): string[] {
  const header = headerLines(md).join("\n");
  const out: string[] = [];
  const phone = c.phone.trim();
  if (phone && !header.includes(phone)) {
    out.push(`Contact header: the phone number must read exactly "${phone}".`);
  }
  if (c.email.trim() && !header.toLowerCase().includes(c.email.trim().toLowerCase())) out.push(`Contact header: the email must read exactly "${c.email.trim()}".`);
  if (c.website.trim() && !header.toLowerCase().includes(c.website.trim().toLowerCase())) out.push(`Contact header: the website must read exactly "${c.website.trim()}" (clean URL only, no marketing text).`);
  if (c.linkedin.trim() && !header.includes(c.linkedin.trim())) out.push(`Contact header: the LinkedIn URL must read exactly "${c.linkedin.trim()}".`);
  return out;
}

// ---- KEY ACHIEVEMENTS vs PROFESSIONAL EXPERIENCE anti-duplication ----
const STOP = new Set("a an and the of in to for with on at by from as is was were be been into across over that this its it their his her or per than then also".split(" "));
const tokens = (s: string) =>
  (s.toLowerCase().replace(/[*_`#]/g, " ").match(/[\p{L}\p{N}][\p{L}\p{N}.%$]*/gu) ?? []).filter((w) => !STOP.has(w));
const OPENING_WORDS = 4;

type Bullets = { heading: string; level: number; bullets: string[] };
function bulletsBySection(md: string): Bullets[] {
  const out: Bullets[] = [];
  for (const line of stripComments(md).split("\n")) {
    const h = /^(#{2,3})\s+(.+)$/.exec(line);
    if (h) out.push({ heading: h[2].trim(), level: h[1].length, bullets: [] });
    else if (/^\s*[-*+]\s+\S/.test(line)) out.at(-1)?.bullets.push(line.replace(/^\s*[-*+]\s+/, "").trim());
  }
  return out;
}

/** Bullet text after a leading "**Label:**" lead-in, so a label alone never counts as a shared opening. */
const body = (b: string) => b.replace(/^\*\*[^*]+:\*\*\s*/, "");

/**
 * Each KEY ACHIEVEMENTS bullet must synthesize macro scope: fail when it shares >55% of its tokens with any single
 * experience bullet (either direction, smaller set as the base) or repeats that bullet's opening phrase.
 */
export function achievementDuplicates(md: string, achievementsRe: RegExp = ACHIEVEMENTS_RE): string[] {
  const sections = bulletsBySection(md);
  const ach = sections.filter((s) => s.level === 2 && achievementsRe.test(s.heading)).flatMap((s) => s.bullets);
  const exp = sections.filter((s) => s.level === 3).flatMap((s) => s.bullets);
  const out: string[] = [];
  for (const a of ach) {
    const at = tokens(body(a));
    const aSet = new Set(at);
    const opening = at.slice(0, OPENING_WORDS).join(" ");
    for (const e of exp) {
      const et = tokens(body(e));
      const eSet = new Set(et);
      if (!aSet.size || !eSet.size) continue;
      const shared = [...aSet].filter((w) => eSet.has(w)).length;
      const overlap = shared / Math.min(aSet.size, eSet.size);
      const sameOpening = at.length >= OPENING_WORDS && et.length >= OPENING_WORDS && opening === et.slice(0, OPENING_WORDS).join(" ");
      if (overlap > 0.55 || sameOpening) {
        out.push(`KEY ACHIEVEMENTS bullet repeats a PROFESSIONAL EXPERIENCE bullet (${Math.round(overlap * 100)}% shared wording${sameOpening ? ", same opening" : ""}): "${a.slice(0, 80)}..." vs "${e.slice(0, 80)}...". Rewrite it as a macro cross-role synthesis (domain-level scope and business outcome) with a different lead-in; never restate a role bullet.`);
        break;
      }
    }
  }
  return out;
}

export type CvValidation = { ok: boolean; violations: string[] };

/** "Company | Title | 2022-2026" -> "Company | 2022-2026": what must survive translation unchanged. */
const roleKey = (r: string) => {
  const parts = r.split("|").map((p) => p.trim());
  return `${parts[0]} | ${parts[parts.length - 1]}`;
};

export function validateTailoredCv(masterMd: string, generatedMd: string, opts: { translated?: boolean; contact?: Contact } = {}): CvValidation {
  const violations: string[] = [];
  const layout=layoutFor(masterMd);
  const want = cvSkeleton(layout.template);
  const got = cvSkeleton(generatedMd);

  violations.push(...structureErrors(layout.template, generatedMd, opts.translated, layout.rules).map(message => "Required structure: " + message));
  if (opts.contact) violations.push(...contactViolations(generatedMd, opts.contact));
  violations.push(...achievementDuplicates(generatedMd));
  if (opts.translated) {
    if (want.headings.length !== got.headings.length) {
      violations.push(`Keep exactly ${want.headings.length} top-level "## " sections, one per master section, in this order (translated): ${want.headings.map((h) => `"${h}"`).join(", ")}. Found ${got.headings.length}.`);
    }
    if (want.roles.length) {
      const w = want.roles.map(roleKey);
      const g = got.roles.map(roleKey);
      const missing = want.roles.filter((r, i) => !g.includes(w[i]));
      if (missing.length) violations.push(`Role headers missing, or with a changed company name or dates (keep those verbatim): ${missing.map((r) => `"### ${r}"`).join("; ")}.`);
      else if (g.join("\n") !== w.join("\n")) violations.push("Roles must stay exactly the master CV's roles, in its reverse-chronological order.");
    }
    const numbers = ungroundedNumbers(masterMd, generatedMd);
    if (numbers.length) violations.push(`Numbers that do not appear in the master CV (remove them or use the master's exact figures): ${numbers.join(", ")}.`);
    return { ok: violations.length === 0, violations };
  }

  if (want.headings.join("\n") !== got.headings.join("\n")) {
    violations.push(
      `Section headings must be exactly, in this order: ${want.headings.map((h) => `"## ${h}"`).join(", ")}. Found: ${got.headings.map((h) => `"## ${h}"`).join(", ") || "none"}.`,
    );
  }
  if (want.roles.length) {
    const missing = want.roles.filter((r) => !got.roles.includes(r));
    const extra = got.roles.filter((r) => !want.roles.includes(r));
    if (missing.length) violations.push(`Role headers missing or altered (copy them verbatim): ${missing.map((r) => `"### ${r}"`).join("; ")}.`);
    if (extra.length) violations.push(`Role headers not in the master CV (remove or restore the original): ${extra.map((r) => `"### ${r}"`).join("; ")}.`);
    const kept = got.roles.filter((r) => want.roles.includes(r));
    if (!missing.length && kept.join("\n") !== want.roles.filter((r) => kept.includes(r)).join("\n")) {
      violations.push("Roles must stay in the master CV's reverse-chronological order.");
    }
  }
  const numbers = ungroundedNumbers(masterMd, generatedMd);
  if (numbers.length) violations.push(`Numbers that do not appear in the master CV (remove them or use the master's exact figures): ${numbers.join(", ")}.`);
  return { ok: violations.length === 0, violations };
}
